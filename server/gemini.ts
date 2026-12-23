import {
  type FunctionDeclaration,
  GoogleGenAI,
  ThinkingLevel,
  Type,
} from "@google/genai";
import type { PosterTheme } from "./poster-builder.ts";
import type {
  AiReplyTone,
  BusinessProfile,
  ChatActionResult,
  ComboBundleRecord,
  CustomerPurchaseProfile,
  InventoryItemRecord,
  PaymentVerificationResult,
  PersonalizedOffer,
  RecipeBundleSuggestion,
  SmartProductRecommendation,
  WhatsAppOrderLine,
  WhatsAppRejectedLine,
} from "./types.ts";
import { getCategoryMeta, normalizeCurrencyCode } from "./business-templates.ts";
import {
  formatQtyDisplay,
  normalizePositiveQty,
  parseCustomerIntentRuleBased,
  sanitizeAiExtractedItems,
  type ParsedCustomerIntent,
} from "./whatsapp-orders.ts";
import type { AddItemDraft } from "./voice-commands.ts";
import {
  normalizeLocationText,
  normalizeServiceLevelConfig,
  SERVICE_LEVEL_PRESETS,
  type DeliveryCoverageEvaluation,
} from "./service-level.ts";
import {
  callOpenAiCompatibleCompletion,
  extractJsonObjectString,
  getAiProviderStatusSummary,
  getConfiguredAiProviders,
  isFailoverProviderError,
  markProviderCooldown,
  parseOpenAiSseLine,
  selectProvidersForTask,
  streamOpenAiCompatibleCompletion,
  type OpenAiChatMessage,
  type OpenAiToolDefinition,
  type ResolvedAiProvider,
} from "./ai-providers.ts";

export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";
export const INTERACTION_GEMINI_MODEL = "gemini-helium";
export const FALLBACK_GEMINI_MODEL = "gemini-3.5-flash-lite";
let hydrogenCooldownUntil = 0;

export function isFallbackableGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /503|UNAVAILABLE|high demand|overloaded|429|RESOURCE_EXHAUSTED|quota/i.test(
    msg
  );
}

function isTransientDemandError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /503|UNAVAILABLE|high demand|overloaded|ETIMEDOUT|ECONNRESET/i.test(
    msg
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function markHydrogenCooldown(err: unknown, nowMs = Date.now()): number {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const isQuotaError = /429|RESOURCE_EXHAUSTED|quota/i.test(msg);
  let durationMs = isQuotaError ? 60 * 60_000 : 5 * 60_000;
  const retryMatch = msg.match(/retry(?:\s+in|Delay["']?\s*[:=]\s*["']?)\s*(\d+(?:\.\d+)?)\s*s/i);
  if (retryMatch) {
    const parsedMs = Math.ceil(Number(retryMatch[1]) * 1000);
    if (Number.isFinite(parsedMs) && parsedMs > durationMs) {
      durationMs = parsedMs;
    }
  }
  hydrogenCooldownUntil = Math.max(hydrogenCooldownUntil, nowMs + durationMs);
  return hydrogenCooldownUntil;
}

export function resetHydrogenCooldownForTest(): void {
  hydrogenCooldownUntil = 0;
}

export function selectGeminiModelForRequest(
  preferFastModel = false,
  nowMs = Date.now()
): string {
  if (preferFastModel || nowMs < hydrogenCooldownUntil) {
    return FALLBACK_GEMINI_MODEL;
  }
  return DEFAULT_GEMINI_MODEL;
}

export interface ImageAttachmentInput {
  data: string;
  mimeType: string;
}

export interface ChatTurnInput {
  role: string;
  content: string;
  images?: ImageAttachmentInput[];
}

export interface CampaignCreativeResult {
  headline: string;
  subheadline: string;
  badge: string;
  bullets: string[];
  cta: string;
  caption: string;
  theme: PosterTheme;
}

export interface ToolExecutionOutcome {
  response: Record<string, unknown>;
  actionCard?: ChatActionResult;
}

export type ChatToolExecutor = (
  name: string,
  args: Record<string, unknown>
) => Promise<ToolExecutionOutcome>;

function createGeminiClientForKey(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function getGeminiClient(): GoogleGenAI | null {
  const gemini = getConfiguredAiProviders().find((p) => p.id === "gemini");
  if (!gemini) return null;
  return createGeminiClientForKey(gemini.apiKey);
}

export function isAiConfigured(): boolean {
  return getConfiguredAiProviders().length > 0;
}

export function getActiveModelName(): string {
  const summary = getAiProviderStatusSummary();
  if (summary.active_provider === "gemini") {
    return selectGeminiModelForRequest(false);
  }
  return summary.active_model || DEFAULT_GEMINI_MODEL;
}

export function parseGroqSseLine(line: string): string | null {
  return parseOpenAiSseLine(line);
}

function toJsonSchemaNode(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object") return { type: "object" };
  const s = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (s.type !== undefined) {
    out.type = String(s.type).toLowerCase();
  }
  if (typeof s.description === "string") {
    out.description = s.description;
  }
  if (Array.isArray(s.enum)) {
    out.enum = s.enum;
  }
  if (Array.isArray(s.required)) {
    out.required = s.required;
  }
  if (s.items !== undefined) {
    out.items = toJsonSchemaNode(s.items);
  }
  if (s.properties && typeof s.properties === "object") {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s.properties as Record<string, unknown>)) {
      props[k] = toJsonSchemaNode(v);
    }
    out.properties = props;
  }
  return out;
}

function buildOpenAiChatMessages(params: {
  systemInstruction: string;
  messages: ChatTurnInput[];
  supportsVision: boolean;
}): OpenAiChatMessage[] {
  const out: OpenAiChatMessage[] = [{ role: "system", content: params.systemInstruction }];
  for (const m of params.messages) {
    const role: "assistant" | "user" = m.role === "assistant" ? "assistant" : "user";
    const images = Array.isArray(m.images) ? m.images.filter((i) => i.data && i.mimeType) : [];
    if (role === "user" && images.length > 0 && params.supportsVision) {
      const parts: Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      > = [];
      for (const img of images) {
        parts.push({
          type: "image_url",
          image_url: { url: `data:${img.mimeType};base64,${img.data}` },
        });
      }
      parts.push({
        type: "text",
        text:
          m.content?.trim() ||
          "Analyze this image for my store and suggest actionable next steps or marketing copy.",
      });
      out.push({ role, content: parts });
    } else {
      out.push({
        role,
        content: m.content?.trim() || "Analyze the store request and reply concisely.",
      });
    }
  }
  return out;
}

async function* streamOpenAiProviderReply(params: {
  provider: ResolvedAiProvider;
  systemInstruction: string;
  messages: ChatTurnInput[];
  toolExecutor?: ChatToolExecutor;
  openAiTools: OpenAiToolDefinition[];
}): AsyncGenerator<{ text?: string; actionCard?: ChatActionResult }> {
  const chatMessages = buildOpenAiChatMessages({
    systemInstruction: params.systemInstruction,
    messages: params.messages,
    supportsVision: params.provider.supportsVision,
  });
  const modelToUse = params.messages.some((m) => m.images && m.images.length > 0)
    ? params.provider.visionModel || params.provider.model
    : params.provider.model;

  if (params.toolExecutor && params.provider.supportsTools) {
    const first = await callOpenAiCompatibleCompletion({
      provider: params.provider,
      modelOverride: modelToUse,
      messages: chatMessages,
      tools: params.openAiTools,
    });

    if (first.toolCalls.length > 0) {
      chatMessages.push({
        role: "assistant",
        content: first.text || null,
        tool_calls: first.toolCalls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: c.arguments },
        })),
      });

      for (const call of first.toolCalls) {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = JSON.parse(call.arguments || "{}") as Record<string, unknown>;
        } catch {
          parsedArgs = {};
        }
        const outcome = await params.toolExecutor(call.name, parsedArgs);
        if (outcome.actionCard) {
          yield { actionCard: outcome.actionCard };
        }
        chatMessages.push({
          role: "tool",
          tool_call_id: call.id,
          name: call.name,
          content: JSON.stringify(outcome.response),
        });
      }

      for await (const chunk of streamOpenAiCompatibleCompletion({
        provider: params.provider,
        modelOverride: modelToUse,
        messages: chatMessages,
      })) {
        yield { text: chunk };
      }
      return;
    }

    if (first.text.trim()) {
      yield { text: first.text };
      return;
    }
  }

  for await (const chunk of streamOpenAiCompatibleCompletion({
    provider: params.provider,
    modelOverride: modelToUse,
    messages: chatMessages,
  })) {
    yield { text: chunk };
  }
}

const CHAT_TOOLS: FunctionDeclaration[] = [
  {
    name: "create_campaign_poster",
    description:
      "Create and save a marketing ad poster + social caption to the Marketing Hub. Use this whenever the user asks to create, design, or generate a campaign, ad, or poster (with or without an uploaded product photo).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        productName: {
          type: Type.STRING,
          description: "Product name for the campaign poster",
        },
        price: {
          type: Type.STRING,
          description: "Product price, e.g. NPR 1,800",
        },
        offer: {
          type: Type.STRING,
          description: "Special discount, key benefit, or short promo angle",
        },
        channel: {
          type: Type.STRING,
          description: "Target channel, e.g. Instagram & WhatsApp",
        },
      },
      required: ["productName"],
    },
  },
  {
    name: "manage_automation",
    description:
      "Create a new workflow automation rule OR enable/pause an existing automation (e.g. WhatsApp Order Auto-Reply, Google Sheets Sync, Payment Verification Alerts, Daily Bookkeeping & P&L Summary).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        operation: {
          type: Type.STRING,
          description: "Either 'create' to add a new rule, or 'toggle' to enable/pause an existing automation.",
        },
        name: {
          type: Type.STRING,
          description: "Name of the automation rule",
        },
        trigger: {
          type: Type.STRING,
          description: "Event that starts the automation, e.g. 'New WhatsApp message' or 'Daily at 8 PM'",
        },
        action: {
          type: Type.STRING,
          description: "Action performed automatically, e.g. 'Reply with product price and log order'",
        },
        channel: {
          type: Type.STRING,
          description: "One of: 'Sales Connector', 'Agent Payments', 'Inventory Config', 'Accounts Agent', 'Marketing Hub'",
        },
        enabled: {
          type: Type.BOOLEAN,
          description: "Whether the automation should be active",
        },
      },
      required: ["operation", "name"],
    },
  },
  {
    name: "get_bookkeeping_summary",
    description:
      "Fetch the store's built-in Bookkeeping & P&L summary (gross settled revenue, operating expenses by category, net profit, profit margin, and estimated 13% VAT portion).",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "record_expense",
    description:
      "Record a business expense directly in MerchantHQ's built-in Bookkeeping & P&L ledger.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        description: {
          type: Type.STRING,
          description: "What the expense was for, e.g. 'Wholesale rice restock' or 'Rider delivery'",
        },
        amount: {
          type: Type.NUMBER,
          description: "Expense amount in NPR",
        },
        category: {
          type: Type.STRING,
          description:
            "One of: 'Inventory Restock', 'Delivery & Logistics', 'Marketing & Ads', 'Packaging', 'Rent & Utilities', 'Other'",
        },
        method: {
          type: Type.STRING,
          description: "Payment method: eSewa, Khalti, Fonepay, Bank Transfer, or Cash",
        },
      },
      required: ["description", "amount"],
    },
  },
  {
    name: "record_order",
    description:
      "Record a new customer order into Orders & Payments (Agent Payments ledger).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customer: {
          type: Type.STRING,
          description: "Customer full name",
        },
        amount: {
          type: Type.NUMBER,
          description: "Order total amount in NPR",
        },
        method: {
          type: Type.STRING,
          description: "Payment method: eSewa, Khalti, Fonepay, Bank Transfer, or COD",
        },
        status: {
          type: Type.STRING,
          description: "Completed or Pending",
        },
      },
      required: ["customer", "amount", "method"],
    },
  },
  {
    name: "get_stock_demand_insights",
    description:
      "Inspect WhatsApp customer chat demand, missed out-of-stock requests, and current inventory to advise the owner on which products to stock MORE or LESS.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        focus: {
          type: Type.STRING,
          description: "Optional filter: 'all', 'keep_more', or 'keep_less'",
        },
      },
    },
  },
  {
    name: "get_business_growth_plan",
    description:
      "Analyze all longitudinal business data over time (4-week revenue vs missed demand trajectory, SKU velocity, capital tied in slow stock, top Kathmandu/Nepal delivery zones, co-ordered bundles, payment mix, and saved business memories) to tell the owner exactly what to keep, what to stop keeping, and top growth opportunities.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        focus: {
          type: Type.STRING,
          description:
            "Optional focus: 'overview', 'keep_vs_drop', 'opportunities', or 'locations'",
        },
      },
    },
  },
  {
    name: "update_inventory_decision",
    description:
      "Adjust product stock quantity (e.g. restock +30kg) OR update a product's keep/drop policy ('keep_more', 'keep_steady', 'reduce_stock', 'discontinue') directly in store inventory.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        productName: {
          type: Type.STRING,
          description: "Exact or close product name in store inventory",
        },
        addQty: {
          type: Type.NUMBER,
          description: "Optional positive or negative quantity delta to adjust stock",
        },
        stockPolicy: {
          type: Type.STRING,
          description:
            "Optional policy: 'keep_more', 'keep_steady', 'reduce_stock', 'discontinue', or 'auto'",
        },
      },
      required: ["productName"],
    },
  },
  {
    name: "save_business_memory",
    description:
      "Save an important business insight, supplier rule, seasonal pattern, customer preference, or owner goal into persistent long-term memory so the AI adapts over time.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        fact: {
          type: Type.STRING,
          description: "Clear, concise business fact or preference to remember",
        },
        category: {
          type: Type.STRING,
          description:
            "One of: 'demand_pattern', 'inventory_rule', 'customer_insight', 'growth_goal'",
        },
      },
      required: ["fact"],
    },
  },
  {
    name: "get_customer_and_order_analytics",
    description:
      "Inspect customer accounts receivable, pending/unpaid orders, top repeat buyers, best-selling products, and order fulfillment stage counts (New, Packed, Dispatched, Delivered, Cancelled).",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "create_promotional_email",
    description:
      "Generate a conversion-ready promotional email campaign (subject line, headline, offer summary, and responsive HTML preview) grounded in live inventory prices, and optionally send it to a recipient email.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        productName: {
          type: Type.STRING,
          description: "Product name from store inventory to promote",
        },
        offerText: {
          type: Type.STRING,
          description: "Optional promo discount or bundle highlight",
        },
        recipientEmail: {
          type: Type.STRING,
          description: "Optional email address to send the promotional email to (defaults to preview draft only)",
        },
      },
      required: ["productName"],
    },
  },
];

function formatToneGuidance(tone?: AiReplyTone | null, brandTone?: string | null): string {
  const toneMap: Record<AiReplyTone, string> = {
    warm_friendly: "Warm, welcoming, approachable, and helpful",
    professional_concise: "Crisp, polite, structured, and business-professional",
    energetic_sales: "Upbeat, persuasive, highlighting value and deals naturally",
    editorial_boutique: "Refined, thoughtful, elevated, and brand-conscious",
  };
  const base = tone ? toneMap[tone] : toneMap.warm_friendly;
  return brandTone ? `${base}. Website brand voice: ${brandTone}` : base;
}

function buildBusinessPersonaContext(profile?: BusinessProfile | null): {
  businessName: string;
  categoryLabel: string;
  currency: string;
  location: string;
  personaBlock: string;
} {
  const currency = normalizeCurrencyCode(profile?.currency || "NPR");
  const businessName = profile?.business_name?.trim() || "MerchantHQ Store";
  const categoryLabel =
    profile?.business_category === "other" && profile?.custom_category_label
      ? profile.custom_category_label
      : getCategoryMeta(profile?.business_category).label;
  const location = profile?.location?.trim() || "Local & Online";

  const sl = normalizeServiceLevelConfig(profile?.service_level, profile);
  const preset = SERVICE_LEVEL_PRESETS[sl.tier];

  const lines = [
    `Business Name: ${businessName}`,
    `Industry / Category: ${categoryLabel}`,
    `Location / Hub: ${location}`,
    `Primary Currency: ${currency}`,
    `AI Brand Tone: ${formatToneGuidance(profile?.ai_reply_tone, profile?.brand_tone)}`,
    `Service Level Tier: ${preset.label} (Coverage: ${sl.coverage_scope})`,
    `Covered Delivery Cities: ${sl.service_cities.join(", ")}`,
    `Local Delivery ETA: ${sl.delivery_eta_local} | Extended/Outstation ETA: ${sl.delivery_eta_outstation}`,
    `Free Delivery Threshold: ${sl.free_delivery_min_npr ? `${currency} ${sl.free_delivery_min_npr}+` : "Standard delivery rates"} | Store Pickup: ${sl.pickup_enabled ? "Available" : "Unavailable"} | Customer Location Auto-Saved: ${sl.auto_save_customer_location ? "Enabled" : "Session only"}`,
  ];
  if (profile?.website_url) lines.push(`Website: ${profile.website_url}`);
  if (profile?.website_summary) lines.push(`Website Summary: ${profile.website_summary}`);
  if (profile?.working_hours) lines.push(`Working Hours: ${profile.working_hours}`);
  if (profile?.delivery_policy) lines.push(`Delivery / Fulfillment Rules: ${profile.delivery_policy}`);
  if (profile?.return_refund_policy) lines.push(`Return / Refund Policy: ${profile.return_refund_policy}`);

  return {
    businessName,
    categoryLabel,
    currency,
    location,
    personaBlock: lines.join("\n"),
  };
}

export async function* streamBusinessAgentReply(params: {
  messages: ChatTurnInput[];
  businessContext: string;
  businessProfile?: BusinessProfile | null;
  conciseReplies?: boolean;
  toolExecutor?: ChatToolExecutor;
}): AsyncGenerator<{ text?: string; actionCard?: ChatActionResult }> {
  const persona = buildBusinessPersonaContext(params.businessProfile);
  const styleRule =
    params.conciseReplies === false
      ? `- Provide comprehensive, step-by-step analysis with clear rationale, worked ${persona.currency} breakdowns, and execution checklists.`
      : `- Keep replies concise and executive: lead with a crisp 1-2 sentence takeaway with real ${persona.currency} figures, followed by tight bullet points or a compact Markdown table.`;

  const systemInstruction = `You are MerchantHQ, an executive-grade AI Chief Operating & Growth Officer for "${persona.businessName}" (${persona.categoryLabel} in ${persona.location}, operating in ${persona.currency}). Everything here is driven by the merchant's real business profile, website knowledge, and live data over time.

Business Identity & Policies:
${persona.personaBlock}

Core Intelligence & Capabilities:
- You deeply understand the business's products/services, brand tone, delivery/operating policies, and **longitudinal data over time** (4-week revenue vs missed-demand trajectory, weekly SKU request velocity & WoW %, lost ${persona.currency} from stockouts, capital tied in slow items, delivery/service hotspots, co-ordered pairs, payment mix, and saved Business Memories).
- Always ground advice in exact data from the snapshot & tools—clearly separate **What to Keep / Scale** (high velocity or missed ${persona.currency} demand) from **What NOT to Keep / Reduce or Drop** (idle capital with zero/low demand) and quantify every **Growth Opportunity** in ${persona.currency}.
- You CAN take real actions right from chat:
  1. \`get_business_growth_plan\` — run a full data-backed Keep vs Drop & Growth Opportunity audit over time.
  2. \`get_customer_and_order_analytics\` — inspect unpaid/pending customer orders, repeat top buyers, best-selling items, and order fulfillment pipeline.
  3. \`update_inventory_decision\` — restock SKUs or mark items to keep steady / reduce / discontinue when the owner asks or confirms.
  4. \`save_business_memory\` — save lasting owner preferences, supplier rules, or demand insights into persistent memory whenever the owner shares a rule/goal or you uncover an important pattern.
  5. \`create_campaign_poster\` — design & save a real visual marketing poster image + caption in Marketing Hub (embeds uploaded/catalog photos and uses Cloudflare Workers AI studio enhancement when configured). Always report the exact \`image_source\`/\`note\` honestly; never claim you only create text when a poster image was created.
  6. \`create_promotional_email\` — draft (and optionally send) a clean promotional email for any item or service in catalog.
  7. \`manage_automation\` — create or toggle workflow automations.
  8. \`record_order\` — log customer orders in ${persona.currency}.
  9. \`get_stock_demand_insights\` — inspect immediate stock & customer demand alerts.
- Whenever the owner asks about business performance, growth opportunities, unpaid customers, top buyers, best-selling items, what to keep vs drop, wants to restock/discontinue something, or wants a promo email/poster, CALL the appropriate tool(s) immediately.

Response Quality Standards (strictly follow):
${styleRule}
- Use clean bullet points or a compact Markdown table for **Keep More**, **Stop Keeping / Reduce**, and **Ranked Growth Actions**.
- Never write generic filler ("Sure, I can help with that!" or lengthy disclaimers).
- When the user shares an **image** (product photo, invoice, payment screenshot, or catalog sheet): extract exact visible details (product/service name, size, price, quantities, or payment reference) and offer/execute immediate next steps.

Live Longitudinal Business Data & Memory:
${params.businessContext}`;

  const hasImages = params.messages.some(
    (m) => Array.isArray(m.images) && m.images.length > 0
  );
  const candidateProviders = selectProvidersForTask({
    requireVision: hasImages,
  });

  if (candidateProviders.length === 0) {
    throw new Error(
      hasImages
        ? "No vision-capable AI key is configured. Add GEMINI_API_KEY or OPENAI_API_KEY in .env to analyze images."
        : "No AI provider API key is configured. Add GEMINI_API_KEY, OPENAI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in .env."
    );
  }

  const openAiTools: OpenAiToolDefinition[] = CHAT_TOOLS.map((t) => ({
    type: "function",
    function: {
      name: t.name || "",
      description: t.description || "",
      parameters: toJsonSchemaNode(t.parameters),
    },
  }));

  const streamGeminiProvider = async function* (
    ai: GoogleGenAI
  ): AsyncGenerator<{ text?: string; actionCard?: ChatActionResult }> {
    const contents = params.messages.map((m) => {
      const parts: Array<
        | { text: string }
        | { inlineData: { data: string; mimeType: string } }
      > = [];
      if (Array.isArray(m.images)) {
        for (const img of m.images) {
          if (img.data && img.mimeType) {
            parts.push({
              inlineData: {
                data: img.data,
                mimeType: img.mimeType,
              },
            });
          }
        }
      }
      if (m.content?.trim()) {
        parts.push({ text: m.content });
      } else if (parts.length > 0) {
        parts.push({
          text: "Analyze this image for my store and suggest actionable next steps or marketing copy.",
        });
      }
      return {
        role: m.role === "assistant" ? "model" : "user",
        parts,
      };
    });

    const buildThinkingCfg = (model: string) => ({
      thinkingConfig: {
        thinkingLevel:
          model === DEFAULT_GEMINI_MODEL
            ? ThinkingLevel.LOW
            : ThinkingLevel.MINIMAL,
      },
    });

    const runStreamNoTools = async function* (
      model: string
    ): AsyncGenerator<{ text?: string; actionCard?: ChatActionResult }> {
      const stream = await ai.models.generateContentStream({
        model,
        contents,
        config: { systemInstruction, ...buildThinkingCfg(model) },
      });
      for await (const chunk of stream) {
        if (chunk.text) {
          yield { text: chunk.text };
        }
      }
    };

    const runWithTools = async function* (
      model: string
    ): AsyncGenerator<{ text?: string; actionCard?: ChatActionResult }> {
      const firstResp = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          ...buildThinkingCfg(model),
          tools: [{ functionDeclarations: CHAT_TOOLS }],
        },
      });

      const calls = firstResp.functionCalls;
      const previousContent = firstResp.candidates?.[0]?.content;

      if (!calls || calls.length === 0 || !previousContent) {
        if (firstResp.text) {
          yield { text: firstResp.text };
        }
        return;
      }

      const functionResponseParts: Array<{
        functionResponse: {
          id?: string;
          name: string;
          response: Record<string, unknown>;
        };
      }> = [];

      for (const call of calls) {
        const toolName = call.name || "";
        const toolArgs = (call.args || {}) as Record<string, unknown>;
        const outcome = await params.toolExecutor!(toolName, toolArgs);
        if (outcome.actionCard) {
          yield { actionCard: outcome.actionCard };
        }
        functionResponseParts.push({
          functionResponse: {
            id: call.id,
            name: toolName,
            response: outcome.response,
          },
        });
      }

      const streamFollowUp = async function* (followUpModel: string) {
        const followUpStream = await ai.models.generateContentStream({
          model: followUpModel,
          contents: [
            ...contents,
            previousContent,
            {
              role: "user",
              parts: functionResponseParts,
            },
          ],
          config: {
            systemInstruction,
            ...buildThinkingCfg(followUpModel),
            tools: [{ functionDeclarations: CHAT_TOOLS }],
          },
        });

        for await (const chunk of followUpStream) {
          if (chunk.text) {
            yield { text: chunk.text };
          }
        }
      };

      const runFollowUpAttempt = async function* (followUpModel: string) {
        let yieldedHere = false;
        try {
          for await (const item of streamFollowUp(followUpModel)) {
            yieldedHere = true;
            yield item;
          }
        } catch (err) {
          if (!yieldedHere && isTransientDemandError(err)) {
            await sleepMs(750);
            yield* streamFollowUp(followUpModel);
          } else {
            throw err;
          }
        }
      };

      let yieldedFollowUpText = false;
      try {
        for await (const item of runFollowUpAttempt(model)) {
          yieldedFollowUpText = true;
          yield item;
        }
      } catch (followUpErr) {
        if (
          !yieldedFollowUpText &&
          model === DEFAULT_GEMINI_MODEL &&
          isFallbackableGeminiError(followUpErr)
        ) {
          markHydrogenCooldown(followUpErr);
          console.warn(
            `[gemini] Follow-up stream fell back to ${FALLBACK_GEMINI_MODEL}:`,
            followUpErr instanceof Error ? followUpErr.message : followUpErr
          );
          yield* runFollowUpAttempt(FALLBACK_GEMINI_MODEL);
        } else {
          throw followUpErr;
        }
      }
    };

    let yieldedText = false;
    const startModel = selectGeminiModelForRequest(false);
    const runner = params.toolExecutor ? runWithTools : runStreamNoTools;
    const runWithSingle503Retry = async function* (targetModel: string) {
      let yieldedHere = false;
      try {
        for await (const item of runner(targetModel)) {
          if (item.text) yieldedHere = true;
          yield item;
        }
      } catch (retryErr) {
        if (!yieldedHere && isTransientDemandError(retryErr)) {
          await sleepMs(750);
          yield* runner(targetModel);
        } else {
          throw retryErr;
        }
      }
    };

    try {
      for await (const item of runner(startModel)) {
        if (item.text) yieldedText = true;
        yield item;
      }
    } catch (err) {
      if (
        !yieldedText &&
        startModel === DEFAULT_GEMINI_MODEL &&
        isFallbackableGeminiError(err)
      ) {
        markHydrogenCooldown(err);
        console.warn(
          `[gemini] Chat stream fell back to ${FALLBACK_GEMINI_MODEL}:`,
          err instanceof Error ? err.message : err
        );
        yield* runWithSingle503Retry(FALLBACK_GEMINI_MODEL);
      } else if (!yieldedText && isTransientDemandError(err)) {
        await sleepMs(750);
        yield* runner(startModel);
      } else {
        throw err;
      }
    }
  };

  let lastError: unknown = null;
  for (let i = 0; i < candidateProviders.length; i++) {
    const provider = candidateProviders[i];
    let emittedTextOrAction = false;
    try {
      if (provider.id === "gemini") {
        const ai = createGeminiClientForKey(provider.apiKey);
        for await (const item of streamGeminiProvider(ai)) {
          emittedTextOrAction = true;
          yield item;
        }
      } else {
        for await (const item of streamOpenAiProviderReply({
          provider,
          systemInstruction,
          messages: params.messages,
          toolExecutor: params.toolExecutor,
          openAiTools,
        })) {
          emittedTextOrAction = true;
          yield item;
        }
      }
      return;
    } catch (err) {
      lastError = err;
      const hasFallback = i < candidateProviders.length - 1;
      if (!emittedTextOrAction && hasFallback && isFailoverProviderError(err)) {
        markProviderCooldown(provider.id, err);
        console.warn(
          `[ai-router] ${provider.label} unavailable, switching automatically to ${candidateProviders[i + 1].label}:`,
          err instanceof Error ? err.message : err
        );
        continue;
      }
      throw err;
    }
  }

  if (lastError) {
    throw lastError;
  }
}

async function generateGeminiContentWithFallback(
  ai: GoogleGenAI,
  params: {
    contents: unknown;
    systemInstruction?: string;
    responseMimeType?: string;
    responseSchema?: unknown;
    preferFastModel?: boolean;
  }
) {
  const primaryModel = selectGeminiModelForRequest(Boolean(params.preferFastModel));

  const buildConfig = (model: string) => ({
    ...(params.systemInstruction
      ? { systemInstruction: params.systemInstruction }
      : {}),
    thinkingConfig: {
      thinkingLevel:
        model === DEFAULT_GEMINI_MODEL
          ? ThinkingLevel.LOW
          : ThinkingLevel.MINIMAL,
    },
    ...(params.responseMimeType
      ? { responseMimeType: params.responseMimeType }
      : {}),
    ...(params.responseSchema
      ? { responseSchema: params.responseSchema }
      : {}),
  });

  const callWithRetryOn503 = async (targetModel: string) => {
    try {
      return await ai.models.generateContent({
        model: targetModel,
        contents: params.contents as never,
        config: buildConfig(targetModel) as never,
      });
    } catch (err) {
      if (isTransientDemandError(err)) {
        await sleepMs(600);
        return await ai.models.generateContent({
          model: targetModel,
          contents: params.contents as never,
          config: buildConfig(targetModel) as never,
        });
      }
      throw err;
    }
  };

  try {
    return await ai.models.generateContent({
      model: primaryModel,
      contents: params.contents as never,
      config: buildConfig(primaryModel) as never,
    });
  } catch (err) {
    if (
      primaryModel === DEFAULT_GEMINI_MODEL &&
      isFallbackableGeminiError(err)
    ) {
      markHydrogenCooldown(err);
      console.warn(
        `[gemini] Request fell back to ${FALLBACK_GEMINI_MODEL}:`,
        err instanceof Error ? err.message : err
      );
      return await callWithRetryOn503(FALLBACK_GEMINI_MODEL);
    }
    if (isTransientDemandError(err)) {
      await sleepMs(600);
      return await ai.models.generateContent({
        model: primaryModel,
        contents: params.contents as never,
        config: buildConfig(primaryModel) as never,
      });
    }
    throw err;
  }
}

function convertSchemaTypesToJsonSchema(node: unknown): unknown {
  if (!node || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map(convertSchemaTypesToJsonSchema);
  const rec = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (k === "type" && typeof v === "string") {
      out[k] = v.toLowerCase();
    } else if (k === "properties" && v && typeof v === "object") {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        props[pk] = convertSchemaTypesToJsonSchema(pv);
      }
      out[k] = props;
    } else if (k === "items") {
      out[k] = convertSchemaTypesToJsonSchema(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function runGeminiInteraction(
  ai: GoogleGenAI,
  params: {
    promptText: string;
    systemInstruction: string;
    image?: ImageAttachmentInput | null;
    jsonMode?: boolean;
    responseSchema?: unknown;
    preferFastModel?: boolean;
  }
): Promise<string> {
  const hasImage = Boolean(params.image?.data && params.image?.mimeType);
  const input: unknown = hasImage
    ? [
        {
          type: "image",
          data: params.image!.data,
          mime_type: params.image!.mimeType,
        },
        {
          type: "text",
          text: params.promptText,
        },
      ]
    : params.promptText;

  const responseFormat = params.responseSchema
    ? {
        type: "text",
        mime_type: "application/json",
        schema: convertSchemaTypesToJsonSchema(params.responseSchema),
      }
    : params.jsonMode
      ? {
          type: "text",
          mime_type: "application/json",
        }
      : undefined;

  const runForModel = async (model: string): Promise<string> => {
    const interaction = await (
      ai as unknown as {
        interactions: {
          create: (args: Record<string, unknown>) => Promise<{ output_text?: string }>;
        };
      }
    ).interactions.create({
      model,
      input,
      system_instruction: params.systemInstruction,
      ...(responseFormat ? { response_format: responseFormat } : {}),
      generation_config: {
        thinking_level: params.preferFastModel ? "minimal" : "low",
      },
      store: false,
    });
    return (interaction.output_text ?? "").trim();
  };

  try {
    return await runForModel(INTERACTION_GEMINI_MODEL);
  } catch (err) {
    if (isFallbackableGeminiError(err) || isTransientDemandError(err)) {
      await sleepMs(450);
      return await runForModel(FALLBACK_GEMINI_MODEL);
    }
    throw err;
  }
}

async function runSingleTurnWithAutoProviders(params: {
  promptText: string;
  systemInstruction: string;
  image?: ImageAttachmentInput | null;
  jsonMode?: boolean;
  responseSchema?: unknown;
  preferFastModel?: boolean;
  timeoutMs?: number;
}): Promise<string> {
  const hasImage = Boolean(params.image?.data && params.image?.mimeType);
  const providers = selectProvidersForTask({ requireVision: hasImage });
  if (providers.length === 0) {
    throw new Error(
      hasImage
        ? "No vision-capable AI key is configured. Add GEMINI_API_KEY or OPENAI_API_KEY in .env."
        : "No AI provider API key is configured. Add GEMINI_API_KEY, OPENAI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in .env."
    );
  }

  let lastErr: unknown = null;
  for (let i = 0; i < providers.length; i++) {
    const provider = providers[i];
    try {
      if (provider.id === "gemini") {
        const ai = createGeminiClientForKey(provider.apiKey);
        // Prefer the modern Interactions API (gemini-helium, store: false) when available.
        const hasInteractionsApi =
          typeof (ai as unknown as { interactions?: { create?: unknown } }).interactions?.create ===
          "function";
        if (hasInteractionsApi) {
          try {
            const text = await runGeminiInteraction(ai, {
              promptText: params.promptText,
              systemInstruction: params.systemInstruction,
              image: params.image,
              jsonMode: params.jsonMode,
              responseSchema: params.responseSchema,
              preferFastModel: params.preferFastModel,
            });
            if (text) return text;
          } catch (interactionErr) {
            console.warn(
              "[gemini] Interactions API failed, falling back to generateContent:",
              interactionErr instanceof Error ? interactionErr.message : interactionErr
            );
          }
        }
        const contents = hasImage
          ? {
              parts: [
                {
                  inlineData: {
                    data: params.image!.data,
                    mimeType: params.image!.mimeType,
                  },
                },
                { text: params.promptText },
              ],
            }
          : params.promptText;
        const resp = await generateGeminiContentWithFallback(ai, {
          contents,
          systemInstruction: params.systemInstruction,
          ...(params.jsonMode ? { responseMimeType: "application/json" } : {}),
          ...(params.responseSchema ? { responseSchema: params.responseSchema } : {}),
          preferFastModel: params.preferFastModel,
        });
        const text = (resp.text ?? "").trim();
        if (!text) throw new Error("Google Gemini returned an empty response");
        return text;
      }

      const modelOverride = hasImage
        ? provider.visionModel || provider.model
        : params.preferFastModel
          ? provider.fastModel
          : provider.model;

      const userContent: OpenAiChatMessage["content"] = hasImage
        ? [
            {
              type: "image_url",
              image_url: {
                url: `data:${params.image!.mimeType};base64,${params.image!.data}`,
              },
            },
            { type: "text", text: params.promptText },
          ]
        : params.promptText;

      const systemText = params.jsonMode
        ? `${params.systemInstruction}\nReturn ONLY a valid JSON object matching the requested fields.`
        : params.systemInstruction;

      const resp = await callOpenAiCompatibleCompletion({
        provider,
        modelOverride,
        jsonMode: params.jsonMode,
        timeoutMs: params.timeoutMs,
        messages: [
          { role: "system", content: systemText },
          { role: "user", content: userContent },
        ],
      });
      const text = resp.text.trim();
      if (!text) throw new Error(`${provider.label} returned an empty response`);
      return text;
    } catch (err) {
      lastErr = err;
      const hasNext = i < providers.length - 1;
      if (hasNext && isFailoverProviderError(err)) {
        markProviderCooldown(provider.id, err);
        console.warn(
          `[ai-router] ${provider.label} failed, failing over to ${providers[i + 1].label}:`,
          err instanceof Error ? err.message : err
        );
        continue;
      }
      throw err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error("All configured AI providers failed.");
}

export async function generateCampaignCreative(params: {
  productName: string;
  price?: string;
  offer?: string;
  channel?: string;
  image?: ImageAttachmentInput | null;
  businessProfile?: BusinessProfile | null;
}): Promise<CampaignCreativeResult> {
  const persona = buildBusinessPersonaContext(params.businessProfile);
  const promptText = `Create a high-converting social media campaign poster copy & visual theme for this offering from ${persona.businessName} (${persona.categoryLabel}).
Product / Service Name: ${params.productName}
Price: ${params.price?.trim() || "Not specified"} (${persona.currency})
Offer / Details: ${params.offer?.trim() || "Highlight quality and everyday value"}
Target Channel: ${params.channel?.trim() || "Instagram & WhatsApp"}
Brand Tone: ${params.businessProfile?.brand_tone || formatToneGuidance(params.businessProfile?.ai_reply_tone)}
${params.businessProfile?.website_summary ? `Business Context: ${params.businessProfile.website_summary}` : ""}

Instructions:
- If a product photo is attached, inspect its visual style, colors, materials, and details directly from the photo so the copy and theme match the actual offering.
- Match the copy strictly to the business's industry (${persona.categoryLabel}) and brand tone.
- Keep headline ultra-punchy (2-4 words).
- Keep subheadline short (4-7 words).
- Provide exactly 3 short benefit bullets (2-4 words each).
- Write a crisp, conversion-focused social caption (2-3 sentences max, include price if given, clear WhatsApp/DM order CTA, and 3 relevant hashtags).
- Pick the best matching theme from: "mint", "forest", "stone", "amber".
Return JSON with keys: headline, subheadline, badge, bullets (string[]), cta, caption, theme.`;

  const hasImage = Boolean(params.image?.data && params.image?.mimeType);
  let rawText = "{}";
  try {
    rawText = await runSingleTurnWithAutoProviders({
      promptText,
      systemInstruction: `You are an expert brand & creative director crafting campaign copy for ${persona.businessName} (${persona.categoryLabel}). Return concise, high-converting ad copy tailored specifically to the business and offering.`,
      image: params.image,
      jsonMode: true,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          headline: { type: Type.STRING },
          subheadline: { type: Type.STRING },
          badge: { type: Type.STRING },
          bullets: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          cta: { type: Type.STRING },
          caption: { type: Type.STRING },
          theme: {
            type: Type.STRING,
            enum: ["mint", "forest", "stone", "amber"],
          },
        },
        required: [
          "headline",
          "subheadline",
          "badge",
          "bullets",
          "cta",
          "caption",
          "theme",
        ],
      },
    });
  } catch (err) {
    // If no vision provider was configured for an attached image, retry text-only on any text provider (e.g. Groq)
    if (hasImage && selectProvidersForTask({ requireVision: false }).length > 0) {
      rawText = await runSingleTurnWithAutoProviders({
        promptText,
        systemInstruction: `You are an expert brand & creative director crafting campaign copy for ${persona.businessName} (${persona.categoryLabel}). Return concise, high-converting ad copy tailored specifically to the business and offering.`,
        image: null,
        jsonMode: true,
      });
    } else {
      throw err;
    }
  }

  const parsed = JSON.parse(extractJsonObjectString(rawText)) as Partial<CampaignCreativeResult>;
  const validThemes: PosterTheme[] = ["mint", "forest", "stone", "amber"];
  const theme =
    parsed.theme && validThemes.includes(parsed.theme) ? parsed.theme : "mint";

  return {
    headline: parsed.headline?.trim() || params.productName,
    subheadline: parsed.subheadline?.trim() || "Available now for fast delivery",
    badge: parsed.badge?.trim() || "FEATURED DROP",
    bullets:
      Array.isArray(parsed.bullets) && parsed.bullets.length > 0
        ? parsed.bullets.slice(0, 3)
        : ["Premium quality", "Fast delivery", "Order on WhatsApp"],
    cta: parsed.cta?.trim() || "SHOP NOW",
    caption:
      parsed.caption?.trim() ||
      `${params.productName}${params.price ? ` — ${params.price}` : ""}. Order now via WhatsApp!`,
    theme,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(fallback);
      });
  });
}

function formatRecentWhatsAppHistory(
  recentMessages?: Array<{ sender: string; text: string }>
): string {
  if (!recentMessages || recentMessages.length === 0) {
    return "No prior messages yet.";
  }
  return recentMessages
    .slice(-8)
    .map(
      (m) =>
        `${m.sender === "customer" ? "Customer" : m.sender === "owner" ? "Owner" : "Assistant"}: ${m.text}`
    )
    .join("\n");
}

function formatStoreCatalogSummary(
  inventory: InventoryItemRecord[],
  currency = "NPR"
): string {
  if (!inventory || inventory.length === 0) return "No items in catalog.";
  const code = normalizeCurrencyCode(currency);
  return inventory
    .filter((i) => i.stock_policy !== "discontinue")
    .map((i) => {
      const packInfo =
        i.sell_mode === "fixed_packs"
          ? i.pack_sizes && i.pack_sizes.length > 0
            ? `, sealed options ONLY: [${i.pack_sizes.join(", ")}]`
            : `, whole ${i.unit}s`
          : ", loose/weighable";
      return `${i.name} (unit: ${i.unit}, price: ${code} ${i.price}${packInfo}, stock: ${i.stock_qty > 0 ? `${i.stock_qty} ${i.unit}` : "OUT OF STOCK"})`;
    })
    .join("; ");
}

export async function parseWhatsAppCustomerMessage(params: {
  message: string;
  inventory: InventoryItemRecord[];
  combos?: ComboBundleRecord[];
  businessProfile?: BusinessProfile | null;
  hasPendingBundle?: boolean;
  pendingBundleDish?: string | null;
  draftItems?: WhatsAppOrderLine[];
  recentMessages?: Array<{ sender: string; text: string }>;
}): Promise<ParsedCustomerIntent> {
  const fallback = parseCustomerIntentRuleBased(params.message, params.inventory);
  if (!isAiConfigured()) {
    return fallback;
  }

  // Fast deterministic exits for single-word confirmations, status lookups, order cancellation, or product photo queries
  const trimmed = params.message.trim();
  if (
    /^(done|confirm|confirmed|finalize|ok done|add all|apply offer)\.?$/i.test(
      trimmed
    ) ||
    (params.hasPendingBundle && /^(yes|ok|okay|sure|yep|yeah)\.?$/i.test(trimmed)) ||
    fallback.isOrderStatusQuery ||
    fallback.isOrderCancellation ||
    Boolean(fallback.mediaRequestItemName)
  ) {
    return fallback;
  }

  try {
    const persona = buildBusinessPersonaContext(params.businessProfile);
    const catalogSummary = formatStoreCatalogSummary(params.inventory, persona.currency);
    const historyText = formatRecentWhatsAppHistory(params.recentMessages);
    const currentCart =
      params.draftItems && params.draftItems.length > 0
        ? params.draftItems
            .map((d) => `${formatQtyDisplay(d.qty)}${d.unit} ${d.name}`)
            .join(", ")
        : "EMPTY";
    const activeCombos = (params.combos || [])
      .filter((c) => c.active)
      .map((c) => `${c.name} (${persona.currency} ${c.combo_price})`)
      .join(", ");

    const rawResp = await withTimeout(
      runSingleTurnWithAutoProviders({
        preferFastModel: true,
        timeoutMs: 12000,
        jsonMode: true,
        promptText: `Business: ${persona.businessName} (${persona.categoryLabel})
Recent WhatsApp conversation:
${historyText}

Latest customer message: "${params.message}"
Catalog: ${catalogSummary}
Optional combos/packages: ${activeCombos || "None"}
Current cart: ${currentCart}
Pending bundle awaiting yes/no confirmation: ${params.hasPendingBundle ? params.pendingBundleDish || "YES" : "NONE"}

Extract the customer's exact intent as JSON:
1. items: ONLY items or services the customer explicitly wants to ADD, BOOK, or BUY right now ({ name, qty, unit }).
   - Preserve exact decimal quantities and spoken units (e.g. "1.5kg" -> qty: 1.5, unit: "kg"; "1lr" / "1 liter" -> qty: 1, unit: "L"; "250ml" -> qty: 250, unit: "ml"; "2 sessions" -> qty: 2, unit: "session"). NEVER alter requested quantities!
   - Default qty to 1 if no number is given ("one hoodie" -> qty: 1, "add iced latte" -> qty: 1).
   - STRICT NO-SUBSTITUTION RULE: Only map to an exact Catalog name when it is genuinely the SAME product (fixing minor spelling typos like "basmti rice" -> "Rice"). NEVER substitute a different product by unit or category! Example: if customer asks for "1lr of milk" and Catalog only has "Cooking Oil" or "Milk Powder", extract { "name": "milk", "qty": 1, "unit": "L" } — NEVER map it to "Cooking Oil" or "Milk Powder"!
   - NEVER force individual requests into a combo!
   - NEVER include items if the customer is ONLY asking a question ("do you have...?", "what are your hours?", "how much is...?"), declining ("no", "naa i dont want that"), greeting ("hello", "hi"), or asking to remove items.
2. removeItems: items the customer wants to REMOVE or drop from their current cart ({ name, qty? }). Keep decimals if specified.
3. dishOrGoal: short bundle/package/goal name ONLY if they ask for a named combo/bundle/kit (or dish kit) without specifying individual quantities. If dishOrGoal is set and they did not list explicit item quantities, keep items empty [].
4. confirmSuggestedBundle: true ONLY if Pending bundle is NOT NONE and they agreed ("yes", "ok", "add all", "sure").
5. declineSuggestion: true if they are saying no / declining a suggestion or saying they don't want it ("naa i dont want that", "no thanks", "skip").
6. isCatalogInquiry: true if they are asking whether we carry/offer something, asking store hours/delivery rules, or asking prices/options without placing an order.
7. isGreeting: true if the message is purely a greeting or casual check-in ("hi", "hello", "namaste").
8. applyOffer: true if they want to apply or claim a discount/offer.
9. isDone: true ONLY if they want to finalize/checkout the whole order ("done", "confirm order", "checkout", "send invoice"), NOT when confirming a suggested bundle.
10. phone / location if newly shared.`,
        systemInstruction:
          `You extract structured WhatsApp customer order & service inquiry intents for "${persona.businessName}" (${persona.categoryLabel}) with precision. Preserve exact decimal quantities and units, NEVER substitute one product for another by unit/category (e.g. "1lr of milk" MUST stay "milk", NEVER "Cooking Oil"), never force combos over individual items, and never treat stock/policy/hours questions, greetings, or refusals as order additions.`,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  qty: { type: Type.NUMBER },
                  unit: { type: Type.STRING },
                },
                required: ["name", "qty", "unit"],
              },
            },
            removeItems: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  qty: { type: Type.NUMBER },
                },
                required: ["name"],
              },
            },
            dishOrGoal: { type: Type.STRING },
            confirmSuggestedBundle: { type: Type.BOOLEAN },
            declineSuggestion: { type: Type.BOOLEAN },
            isCatalogInquiry: { type: Type.BOOLEAN },
            isGreeting: { type: Type.BOOLEAN },
            applyOffer: { type: Type.BOOLEAN },
            isDone: { type: Type.BOOLEAN },
            phone: { type: Type.STRING },
            location: { type: Type.STRING },
          },
          required: ["items", "isDone"],
        },
      }),
      12000,
      ""
    );

    if (!rawResp) {
      console.warn("[ai-router] parseWhatsAppCustomerMessage timed out/empty; using deterministic parser.");
      return fallback;
    }

    const parsed = JSON.parse(extractJsonObjectString(rawResp)) as {
      items?: Array<{ name?: string; qty?: number; unit?: string }>;
      removeItems?: Array<{ name?: string; qty?: number }>;
      dishOrGoal?: string;
      confirmSuggestedBundle?: boolean;
      declineSuggestion?: boolean;
      isCatalogInquiry?: boolean;
      isGreeting?: boolean;
      applyOffer?: boolean;
      isDone?: boolean;
      phone?: string;
      location?: string;
    };

    const parsedIsInquiry = Boolean(parsed.isCatalogInquiry);
    const parsedIsGreeting = Boolean(parsed.isGreeting);
    const parsedDecline = Boolean(parsed.declineSuggestion);

    const items =
      parsedIsInquiry || parsedIsGreeting || parsedDecline
        ? []
        : Array.isArray(parsed.items)
          ? parsed.items
              .filter((i) => i.name && i.name.trim())
              .map((i) => ({
                name: String(i.name).trim(),
                qty: normalizePositiveQty(i.qty, 1),
                unit: String(i.unit || "unit").trim(),
              }))
          : [];

    const removeItems = Array.isArray(parsed.removeItems)
      ? parsed.removeItems
          .filter((r) => r.name && r.name.trim())
          .map((r) => ({
            name: String(r.name).trim(),
            qty:
              typeof r.qty === "number" && r.qty > 0
                ? normalizePositiveQty(r.qty)
                : undefined,
          }))
      : [];

    const sanitizedAiItems = sanitizeAiExtractedItems({
      aiItems: items,
      customerMessage: params.message,
      inventory: params.inventory,
      recentMessages: params.recentMessages,
    });

    const finalDishOrGoal = parsed.dishOrGoal?.trim() || fallback.dishOrGoal;
    const finalItems =
      sanitizedAiItems.length > 0
        ? sanitizedAiItems
        : parsedIsInquiry ||
            parsedIsGreeting ||
            parsedDecline ||
            fallback.isOfferInquiry ||
            fallback.isQrRequest ||
            finalDishOrGoal
          ? []
          : fallback.items;

    return {
      items: finalItems,
      removeItems:
        removeItems.length > 0 ? removeItems : fallback.removeItems,
      isDone:
        (fallback.isPaymentQuestion || fallback.isQrRequest) && !fallback.isDone
          ? false
          : Boolean(parsed.isDone) || fallback.isDone,
      phone: parsed.phone?.trim() || fallback.phone,
      location:
        fallback.isSavedLocationQuery && !fallback.location
          ? null
          : parsed.location?.trim()
            ? normalizeLocationText(parsed.location.trim())
            : fallback.location,
      dishOrGoal: finalDishOrGoal,
      confirmSuggestedBundle: Boolean(params.hasPendingBundle)
        ? Boolean(parsed.confirmSuggestedBundle) || fallback.confirmSuggestedBundle
        : false,
      declineSuggestion: parsedDecline || fallback.declineSuggestion,
      isCatalogInquiry: parsedIsInquiry || fallback.isCatalogInquiry,
      isGreeting: parsedIsGreeting || fallback.isGreeting,
      applyOffer: Boolean(parsed.applyOffer) || fallback.applyOffer,
      isOfferInquiry: fallback.isOfferInquiry,
      isQrRequest: fallback.isQrRequest,
      isPaymentQuestion: fallback.isPaymentQuestion,
      preferredPaymentMethod: fallback.preferredPaymentMethod,
      orderIdLookup: fallback.orderIdLookup,
      isOrderStatusQuery: fallback.isOrderStatusQuery,
      isOrderCancellation: fallback.isOrderCancellation,
      mediaRequestItemName: fallback.mediaRequestItemName,
      isSavedLocationQuery: fallback.isSavedLocationQuery,
    };
  } catch {
    return fallback;
  }
}

export function sanitizeWhatsAppReplyText(raw: string): string {
  let text = (raw || "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  // Strip accidental wrapping quotes around the entire generated message
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith("'") && text.endsWith("'")))
  ) {
    text = text.slice(1, -1).trim();
  }

  // Convert fenced code blocks into clean plain text lines
  text = text.replace(/```[^\n]*\n([\s\S]*?)```/g, "$1");
  text = text.replace(/```([^`\n]+)```/g, "$1");

  // Strip inline backtick pills (`INV-9002` -> INV-9002)
  text = text.replace(/`([^`\n]+)`/g, "$1");

  // Convert Markdown double-bold / double-underscore bold to WhatsApp single-asterisk bold
  text = text.replace(/\*\*([^*\n]+?)\*\*/g, (_, inner: string) => `*${inner.trim()}*`);
  text = text.replace(
    /(^|[\s(>])__([^_\n]+?)__(?=[\s).,!?:;]|$)/g,
    (_, prefix: string, inner: string) => `${prefix}*${inner.trim()}*`
  );

  const cleanedLines = text.split("\n").map((rawLine) => {
    let line = rawLine.replace(/\s+$/g, "");
    if (!line.trim()) return "";

    // Convert Markdown headings (# Heading -> *Heading*)
    const headingMatch = line.match(/^\s*#{1,6}\s+(.+)$/);
    if (headingMatch) {
      const title = headingMatch[1].replace(/\*+/g, "").trim();
      return title ? `*${title}*` : "";
    }

    // Strip blockquote markers (> Current Cart Total: NPR 140 -> *Current Cart Total:* NPR 140)
    if (/^\s*>\s?/.test(line)) {
      line = line.replace(/^\s*>\s?/, "").trim();
      const labelMatch = line.match(/^([A-Za-z][A-Za-z0-9 /&()-]{1,28}):\s+(.+)$/);
      if (labelMatch && !labelMatch[1].includes("*")) {
        line = `*${labelMatch[1].trim()}:* ${labelMatch[2].trim()}`;
      }
      return line;
    }

    // Normalize bullet markers (* item / - item / • item) -> crisp "• item"
    // and unwrap full-line italics (* _text_ -> • text)
    const bulletMatch = line.match(/^\s*([*•-])\s+(.*)$/);
    if (bulletMatch) {
      let item = bulletMatch[2].trim();
      const fullItalic = item.match(/^_([^_\n]+)_$/);
      if (fullItalic) {
        item = fullItalic[1].trim();
      }
      return `• ${item}`;
    }

    return line;
  });

  return cleanedLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function generateWhatsAppOrderReply(params: {
  storeName?: string;
  businessProfile?: BusinessProfile | null;
  customerName: string;
  customerMessage: string;
  inventory?: InventoryItemRecord[];
  combos?: ComboBundleRecord[];
  recentMessages?: Array<{ sender: string; text: string }>;
  accepted: WhatsAppOrderLine[];
  rejected: WhatsAppRejectedLine[];
  removedItems?: WhatsAppOrderLine[];
  draftItems: WhatsAppOrderLine[];
  phone: string;
  location: string;
  isDone: boolean;
  finalizedInvoiceId?: string;
  alreadyCompletedInvoiceId?: string | null;
  completedPaymentMethod?: string | null;
  isPaymentQuestion?: boolean;
  isQrRequest?: boolean;
  isOfferInquiry?: boolean;
  activeStoreOfferSummary?: string | null;
  preferredPaymentMethod?: string | null;
  activePaymentMethods?: string[];
  awaitingQrPaymentMethod?: "eSewa" | "Khalti" | null;
  disabledPaymentMethodRequested?: string | null;
  isCatalogInquiry?: boolean;
  isGreeting?: boolean;
  declineSuggestion?: boolean;
  ownerEmail?: string;
  availableAlternatives?: string[];
  customerProfile?: CustomerPurchaseProfile;
  suggestedBundle?: RecipeBundleSuggestion | null;
  recommendedItems?: SmartProductRecommendation[];
  personalizedOffer?: PersonalizedOffer | null;
  appliedOffer?: PersonalizedOffer | null;
  discountAmount?: number;
  isSavedLocationQuery?: boolean;
  locationNewlySaved?: boolean;
  loadedSavedLocation?: string | null;
  deliveryCoverage?: DeliveryCoverageEvaluation | null;
  fallbackText: string;
}): Promise<string> {
  if (!isAiConfigured()) {
    return sanitizeWhatsAppReplyText(params.fallbackText);
  }

  try {
    const persona = buildBusinessPersonaContext(params.businessProfile);
    const currency = persona.currency;
    const subtotal = params.draftItems.reduce((sum, i) => sum + i.line_total, 0);
    const discount = params.discountAmount ?? 0;
    const netTotal = Math.max(0, Math.round((subtotal - discount) * 100) / 100);
    const catalogSummary = params.inventory
      ? formatStoreCatalogSummary(params.inventory, currency)
      : "Not provided";
    const combosSummary =
      params.combos && params.combos.filter((c) => c.active).length > 0
        ? params.combos
            .filter((c) => c.active)
            .map(
              (c) =>
                `${c.name} (${currency} ${c.combo_price}: ${c.components.map((x) => `${x.qty}${x.unit} ${x.name}`).join(" + ")})`
            )
            .join("; ")
        : "None";
    const historyText = formatRecentWhatsAppHistory(params.recentMessages);
    const activeMethods =
      params.activePaymentMethods && params.activePaymentMethods.length > 0
        ? params.activePaymentMethods.join(", ")
        : "COD, eSewa, Khalti";
    const completedRule = params.alreadyCompletedInvoiceId
      ? `\n- CRITICAL RULE: Order ${params.alreadyCompletedInvoiceId} is ALREADY CONFIRMED (Payment method: ${params.preferredPaymentMethod || params.completedPaymentMethod || "COD"}). NEVER tell the customer to reply "done" or confirm again! Answer their question directly (ONLY mention active payment options: ${activeMethods}) and mention they can message new items anytime to start a fresh order.`
      : "";
    const qrRule = params.awaitingQrPaymentMethod
      ? `\n- CRITICAL CHECKOUT RULE: A ${params.awaitingQrPaymentMethod} QR image is attached right below this message. Clearly ask the customer to scan the ${params.awaitingQrPaymentMethod} QR to pay *${currency} ${netTotal.toLocaleString()}* and reply with a payment screenshot so we can verify payment and send their invoice.`
      : "";
    const disabledRule = params.disabledPaymentMethodRequested
      ? `\n- CRITICAL PAYMENT RULE: Customer asked for *${params.disabledPaymentMethodRequested}*, which is DISABLED. Politely inform them and ONLY offer: ${activeMethods}.`
      : "";

    const rawText = await withTimeout(
      runSingleTurnWithAutoProviders({
        preferFastModel: true,
        timeoutMs: 12000,
        promptText: `Business Profile:
${persona.personaBlock}
Customer: ${params.customerName} (tier: ${params.customerProfile?.tier || "new"}, past orders: ${params.customerProfile?.orders_count ?? 0})

Recent WhatsApp conversation:
${historyText}

Customer just texted: "${params.customerMessage}"

Verified Catalog & Cart Facts (strictly obey):
- Catalog (all offerings sell individually): ${catalogSummary}
- Optional Combos / Packages (strictly optional, NEVER required to buy individual items): ${combosSummary}
- Newly added this turn: ${JSON.stringify(params.accepted)}
- Removed this turn: ${JSON.stringify(params.removedItems || [])}
- Unavailable / needing clarification: ${JSON.stringify(params.rejected)}
- Bundle proposed: ${params.suggestedBundle ? JSON.stringify(params.suggestedBundle) : "NONE"}
- Complementary add-ons/swaps to optionally mention in text (ONLY if items were added/requested): ${JSON.stringify((params.recommendedItems || []).map((r) => ({ name: r.name, price: r.discounted_price || r.unit_price, unit: r.unit, reason: r.reason_text })))}
- Personalized Offer: ${params.appliedOffer ? `APPLIED ${params.appliedOffer.code} (-${currency} ${discount})` : params.personalizedOffer ? `AVAILABLE ${params.personalizedOffer.title} (code ${params.personalizedOffer.code})` : "NONE"}
- Active Store Offers & Combos: ${params.activeStoreOfferSummary || "NONE"}
- Current Cart Items: ${JSON.stringify(params.draftItems.map((d) => `${formatQtyDisplay(d.qty)}${d.unit} ${d.name} (${currency} ${d.line_total})`))}
- Cart Subtotal: ${currency} ${subtotal}, Discount: ${currency} ${discount}, Net Total: ${currency} ${netTotal}
- Phone: ${params.phone || "MISSING"}, Delivery / Service Location: ${params.location || "MISSING"}
- Saved Location Context: isSavedLocationQuery=${Boolean(params.isSavedLocationQuery)}, newlySaved=${Boolean(params.locationNewlySaved)}, loadedSavedAddress=${params.loadedSavedLocation || "NONE"}
- Delivery Zone Evaluation: ${params.deliveryCoverage ? `${params.deliveryCoverage.status} (${params.deliveryCoverage.etaLabel}) — ${params.deliveryCoverage.reason}` : "NOT_EVALUATED"}
- Flags: isGreeting=${Boolean(params.isGreeting)}, isCatalogInquiry=${Boolean(params.isCatalogInquiry)}, isOfferInquiry=${Boolean(params.isOfferInquiry)}, isQrRequest=${Boolean(params.isQrRequest)}, declineSuggestion=${Boolean(params.declineSuggestion)}, isDone=${params.isDone}, Finalized Invoice=${params.finalizedInvoiceId || "NONE"}, Already Confirmed Invoice=${params.alreadyCompletedInvoiceId || "NONE"} (${params.ownerEmail || "owner"})
- Payment Question=${Boolean(params.isPaymentQuestion)}, Requested Payment Method=${params.preferredPaymentMethod || "NONE"}, Active Payment Methods=${activeMethods} (NEVER advertise any disabled payment method!)${completedRule}${qrRule}${disabledRule}

How to reply on WhatsApp (strict rules):
1. Sound like a genuine, concise representative of *${params.storeName || persona.businessName}* (${persona.categoryLabel}) operating in ${currency}. Tone: ${formatToneGuidance(params.businessProfile?.ai_reply_tone, params.businessProfile?.brand_tone)}.
2. INDEPENDENT ITEM RULE: Every offering in the Catalog is sold individually. NEVER tell a customer an item is "only available in a combo" or refuse to sell an individual product/service when it is available. Report exact decimal quantities accurately (never round 1.5 to 2).
3. SEALED OPTION / SIZE RULE: If any item in "Unavailable / needing clarification" has rejection_type "pack_size", NEVER confirm or pretend it was added. Clearly list the stocked sizes/options from its reason (with exact ${currency} prices) as crisp bullet points, and invite the customer to pick one.
4. SAVED LOCATION & SERVICE COVERAGE RULE:
   - Strictly obey Delivery Zone Evaluation! If status is "covered_local" or "covered_extended", CONFIRM delivery to that location with its exact ETA (${params.deliveryCoverage?.etaLabel || "standard SLA"}) — NEVER reject cities covered by the store's Service Level (e.g. Biratnagar, Pokhara, Lalitpur when covered)!
   - If status is "outside_scope", politely note the currently active delivery cities (${persona.location} area) and mention store pickup or custom courier options instead of an abrupt rejection.
   - ONE-TIME LOCATION MEMORY: If Delivery / Service Location is already present, NEVER re-ask for their location! If newlySaved=true, loadedSavedAddress is set, or isSavedLocationQuery=true, confirm that *${params.location}* is saved at the service level for this and future orders (and they can reply with a new address anytime to change it).
5. PAYMENT & QR CAPABILITY RULE:
   - Only offer Active Payment Methods (${activeMethods}).
   - NEVER say "we aren't able to send image files or QR codes in chat" or claim QR sending is unsupported! Our store DOES send *eSewa* and *Khalti* QR images directly in WhatsApp as soon as items and delivery details are ready.
   - If customer asked for a QR code while cart is empty or delivery address is missing, politely ask for their items / delivery location so you can send the payment QR immediately.
6. NO HALLUCINATED IDS OR REPETITION:
   - NEVER invent, guess, or cite any sample invoice or order ID when Finalized Invoice and Already Confirmed Invoice are both "NONE".
   - Do NOT repeat greetings ("Namaste!", "Hello!") if we already greeted in Recent WhatsApp conversation.
   - Do NOT repeat delivery-area explanations or store slogans (such as "45-60 minutes express delivery") that were already sent in the previous Assistant reply unless the customer specifically asked about delivery speed/hours.
7. Directly answer what the customer actually asked or said:
   - If isOfferInquiry=true or they asked about offers/discounts/deals: if Active Store Offers & Combos is NOT "NONE", clearly list those exact offers/combos as bullet points and tell them to reply *"apply offer"* when their cart qualifies. NEVER claim no discounts are running when Active Store Offers & Combos has items!
   - If they asked to see the general list/menu/catalog of items, present the *Store Catalog* directly with bullet points and prices — NEVER say "Sorry, we don't carry that item yet". Only say an item isn't carried if they named a specific product not in Catalog.
   - If they just said "hello" / "hi": greet them warmly in 1–2 short sentences; if their cart already has items, show a clean cart summary and total (*${currency} ${netTotal}*).
   - If they declined a suggestion ("no", "skip"): respond graciously without re-pushing the declined idea.
   - If they said "yes" with an empty cart and no bundle proposed: ask what products or services they'd like to order today.
8. ANTI-IRRITATION & NO UNRELATED SUBSTITUTES RULE:
   - Keep replies brief, polite, and direct — NEVER ramble or push items the customer didn't ask for.
   - If the customer asked for an item in "Unavailable / needing clarification" with rejection_type "uncataloged" (e.g. Milk) and it is NOT in their cart, politely say we don't have it right now in 1 short sentence. NEVER suggest unrelated products just because they share a unit (e.g., NEVER suggest Cooking Oil for Milk, and NEVER list random biscuits when they asked for milk!). Only mention an alternative if it is clearly the same product family (e.g., Milk Powder for Milk), phrased strictly as an optional yes/no question.
   - If Current Cart Items is EMPTY ([]), NEVER ask for the customer's delivery address, phone number, or payment method!
9. CLEAN WHATSAPP VISUAL DESIGN (NO website cards or UI buttons exist on their phone):
   - NEVER write "tap Confirm Kit below", "tap Apply Offer", "tap Add", or refer to UI buttons/cards!
   - NEVER use backticks (\`code\`), blockquote bars (> quote), **double asterisks**, # headings, or italicized bullets (* _text_).
   - Use clean scannable WhatsApp hierarchy with blank lines between sections:
     * Open with 1–2 short, direct sentences answering the customer.
     * When showing cart items, options, or order summary, use a crisp section header and bullet points:
       *Order Summary*
       • 1 kg *Rice* — ${currency} 140
       *Cart Total:* ${currency} ${netTotal}
     * End with ONE crisp, plain action line — never tack on italicized marketing slogans at the bottom.
   - Only mention discounts/offers when Personalized Offer is NOT "NONE" OR the customer asked about offers/deals.`,
        systemInstruction:
          `You are a calm, polite, non-irritating WhatsApp Sales Concierge for "${params.storeName || persona.businessName}" (${persona.categoryLabel}) using ${currency}. Write short, clear WhatsApp Business messages using only *single-asterisk bold* headers/labels and • bullet lines. NEVER substitute unrelated items (like Cooking Oil for Milk), NEVER push delivery address when the cart is empty, and NEVER use backticks (\`), > quote bars, **double bold**, # headings, trailing italicized slogans, hallucinated invoice IDs, or UI button references.`,
      }),
      12000,
      ""
    );
    const trimmed = rawText.trim();
    if (!trimmed) {
      console.warn("[ai-router] generateWhatsAppOrderReply timed out/empty; using deterministic reply.");
      return sanitizeWhatsAppReplyText(params.fallbackText);
    }
    return sanitizeWhatsAppReplyText(trimmed) || sanitizeWhatsAppReplyText(params.fallbackText);
  } catch (err) {
    console.warn(
      "[ai-router] generateWhatsAppOrderReply failed:",
      err instanceof Error ? err.message : err
    );
    return sanitizeWhatsAppReplyText(params.fallbackText);
  }
}

export async function draftOwnerWhatsAppReply(params: {
  storeName?: string;
  businessProfile?: BusinessProfile | null;
  customerName: string;
  recentMessages: Array<{ sender: string; text: string }>;
  inventory: InventoryItemRecord[];
  draftItems: WhatsAppOrderLine[];
  totalNpr: number;
  phone: string;
  location: string;
  invoiceId: string | null;
  eligibleOffer: PersonalizedOffer | null;
  fallbackDraft: string;
}): Promise<string> {
  if (!isAiConfigured()) {
    return sanitizeWhatsAppReplyText(params.fallbackDraft);
  }
  const persona = buildBusinessPersonaContext(params.businessProfile);
  const currency = persona.currency;
  try {
    const rawText = await withTimeout(
      runSingleTurnWithAutoProviders({
        preferFastModel: true,
        timeoutMs: 10000,
        promptText: `Draft a ready-to-send WhatsApp message from the business owner (${params.storeName || persona.businessName}, ${persona.categoryLabel}) to customer ${params.customerName}.
Brand & AI Tone: ${formatToneGuidance(params.businessProfile?.ai_reply_tone, params.businessProfile?.brand_tone)}
${params.businessProfile?.delivery_policy ? `Delivery / Fulfillment Rule: ${params.businessProfile.delivery_policy}` : ""}
Recent chat:
${formatRecentWhatsAppHistory(params.recentMessages)}
Current cart: ${params.draftItems.length > 0 ? params.draftItems.map((i) => `${formatQtyDisplay(i.qty)}${i.unit} ${i.name}`).join(", ") : "Empty"} (Total ${currency} ${params.totalNpr})
Phone: ${params.phone || "Missing"}, Location: ${params.location || "Missing"}, Confirmed Invoice: ${params.invoiceId || "None"}
Available offer (if any): ${params.eligibleOffer ? `${params.eligibleOffer.title} (${params.eligibleOffer.code})` : "None"}
Catalog highlights: ${formatStoreCatalogSummary(params.inventory.slice(0, 8), currency)}

Write only the WhatsApp message text (2-4 crisp, scannable lines). Always include the exact cart item names if the cart is non-empty. Use clean WhatsApp formatting (*single-asterisk bold* for key item names/totals, • bullets if listing items). Never use backticks (\`), > quote bars, **double asterisks**, # headings, or surrounding quotes.`,
        systemInstruction:
          `You write clean, polite WhatsApp replies for "${params.storeName || persona.businessName}" using ${currency} currency and crisp WhatsApp formatting (*bold* and • bullets only).`,
      }),
      10000,
      ""
    );
    const trimmed = rawText.trim();
    if (!trimmed) return sanitizeWhatsAppReplyText(params.fallbackDraft);
    const text = sanitizeWhatsAppReplyText(trimmed);
    if (!text) return sanitizeWhatsAppReplyText(params.fallbackDraft);
    // Guarantee drafted reply mentions cart items when cart is non-empty
    if (params.draftItems.length > 0) {
      const lower = text.toLowerCase();
      const missingCartItem = params.draftItems.some(
        (d) => !lower.includes(d.name.toLowerCase())
      );
      if (missingCartItem) {
        return sanitizeWhatsAppReplyText(params.fallbackDraft);
      }
    }
    return text;
  } catch (err) {
    console.warn(
      "[ai-router] draftOwnerWhatsAppReply failed:",
      err instanceof Error ? err.message : err
    );
    return sanitizeWhatsAppReplyText(params.fallbackDraft);
  }
}

export async function verifyPaymentScreenshot(params: {
  image: ImageAttachmentInput;
  expectedAmountNpr: number;
  expectedMethod?: string | null;
  merchantAccountLabel?: string | null;
  activeOnlineMethods: string[];
}): Promise<PaymentVerificationResult> {
  const visionProviders = selectProvidersForTask({ requireVision: true });
  if (visionProviders.length === 0) {
    return {
      verified: false,
      method: params.expectedMethod || params.activeOnlineMethods[0] || "eSewa",
      detected_amount_npr: null,
      reference_id: null,
      confidence: "low",
      reason:
        "Automatic screenshot verification requires GEMINI_API_KEY or OPENAI_API_KEY in .env, or the store owner can confirm payment manually.",
    };
  }

  try {
    const rawResp = await withTimeout(
      runSingleTurnWithAutoProviders({
        preferFastModel: true,
        timeoutMs: 15000,
        image: params.image,
        jsonMode: true,
        promptText: `Verify whether this image is a valid, completed payment receipt screenshot for a Nepal store order.
Expected Order Amount: NPR ${params.expectedAmountNpr}
Expected Payment Method: ${params.expectedMethod || params.activeOnlineMethods.join(" or ")}
Merchant Account Hint: ${params.merchantAccountLabel || "Not specified"}

Carefully check:
1. Is this an authentic-looking digital wallet / payment confirmation screenshot (eSewa, Khalti, Fonepay, Nepal mobile banking) showing a completed/successful payment (not pending/failed/unrelated photo)?
2. What payment method is shown (eSewa, Khalti, etc.)?
3. What amount in NPR/Rs is shown? Does it cover NPR ${params.expectedAmountNpr} (within NPR 1 rounding tolerance)?
4. Extract any visible transaction/reference/ref ID code.
Return JSON with keys: is_valid_receipt (boolean), verified (boolean), detected_method (string), detected_amount_npr (number|null), reference_id (string|null), confidence ("high"|"medium"|"low"), reason (string).
Return verified=true ONLY if it is a completed payment receipt matching the expected amount (and expected method if clearly contradicted).`,
        systemInstruction:
          "You verify Nepal digital wallet payment screenshots (eSewa, Khalti) strictly and accurately from the attached image.",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            is_valid_receipt: { type: Type.BOOLEAN },
            verified: { type: Type.BOOLEAN },
            detected_method: { type: Type.STRING },
            detected_amount_npr: { type: Type.NUMBER, nullable: true },
            reference_id: { type: Type.STRING, nullable: true },
            confidence: {
              type: Type.STRING,
              enum: ["high", "medium", "low"],
            },
            reason: { type: Type.STRING },
          },
          required: ["is_valid_receipt", "verified", "detected_method", "confidence", "reason"],
        },
      }),
      15000,
      ""
    );

    if (!rawResp) {
      return {
        verified: false,
        method: params.expectedMethod || "Unknown",
        detected_amount_npr: null,
        reference_id: null,
        confidence: "low",
        reason: "Could not read the payment screenshot. Please upload a clearer image.",
      };
    }

    const parsed = JSON.parse(extractJsonObjectString(rawResp)) as {
      is_valid_receipt?: boolean;
      verified?: boolean;
      detected_method?: string;
      detected_amount_npr?: number | null;
      reference_id?: string | null;
      confidence?: "high" | "medium" | "low";
      reason?: string;
    };

    const detectedAmount =
      typeof parsed.detected_amount_npr === "number" &&
      Number.isFinite(parsed.detected_amount_npr)
        ? parsed.detected_amount_npr
        : null;
    const amountMatches =
      detectedAmount === null
        ? Boolean(parsed.verified)
        : Math.abs(detectedAmount - params.expectedAmountNpr) <= 1;

    const methodStr = parsed.detected_method?.trim() || params.expectedMethod || "Online";
    const isVerified =
      Boolean(parsed.is_valid_receipt) && Boolean(parsed.verified) && amountMatches;

    return {
      verified: isVerified,
      method: methodStr,
      detected_amount_npr: detectedAmount,
      reference_id: parsed.reference_id?.trim() || null,
      confidence: parsed.confidence || "medium",
      reason:
        !amountMatches && detectedAmount !== null
          ? `Screenshot shows NPR ${detectedAmount.toLocaleString()}, expected NPR ${params.expectedAmountNpr.toLocaleString()}.`
          : parsed.reason?.trim() ||
            (isVerified
              ? `Payment verified (${methodStr}).`
              : "Could not confirm completed payment from this image."),
    };
  } catch (err) {
    console.warn(
      "[ai-router] verifyPaymentScreenshot failed:",
      err instanceof Error ? err.message : err
    );
    return {
      verified: false,
      method: params.expectedMethod || "Unknown",
      detected_amount_npr: null,
      reference_id: null,
      confidence: "low",
      reason: "Screenshot verification failed temporarily. Please retry or confirm manually.",
    };
  }
}

export async function interpretVoiceCommandWithAi(params: {
  text: string;
  preferredLang: "en" | "ne";
  inventory: InventoryItemRecord[];
  currency?: string;
  activeItemDraft?: AddItemDraft | null;
}): Promise<{
  intent:
    | "navigate"
    | "query_stock"
    | "query_price"
    | "query_low_stock"
    | "query_sales"
    | "query_pending"
    | "adjust_stock"
    | "add_item"
    | "fill_item_field"
    | "confirm_save_item"
    | "cancel_draft"
    | "record_expense"
    | "create_order"
    | "unknown";
  language: "en" | "ne";
  targetPath?: string | null;
  itemName?: string | null;
  qtyDelta?: number | null;
  amount?: number | null;
  description?: string | null;
  customerName?: string | null;
  draftPatch?: AddItemDraft | null;
  replyText?: string | null;
} | null> {
  if (!isAiConfigured()) return null;
  const catalogList = params.inventory
    .slice(0, 40)
    .map((i) => `${i.name} (${i.stock_qty} ${i.unit}, ${params.currency || "NPR"} ${i.price})`)
    .join("; ");
  const draftContext = params.activeItemDraft
    ? `\nACTIVE ADD-ITEM FORM DRAFT (currently open on screen waiting for user input/confirmation): ${JSON.stringify(params.activeItemDraft)}`
    : "";

  try {
    const raw = await withTimeout(
      runSingleTurnWithAutoProviders({
        preferFastModel: true,
        timeoutMs: 9000,
        jsonMode: true,
        systemInstruction:
          "You convert short spoken commands from a shopkeeper in English, Nepali (Devanagari), or Romanized Nepali into a structured JSON action. Keep replyText super short, warm, and natural in the same language the shopkeeper spoke. When an item is NOT in Catalog and the owner wants to add it, choose 'add_item' and extract all fields mentioned (name, price, unit, stock_qty, low_stock_threshold, sell_mode). When ACTIVE ADD-ITEM FORM DRAFT is open, prefer 'fill_item_field', 'confirm_save_item' (when they say save/confirm/yes/सेभ गर), or 'cancel_draft'.",
        promptText: `Spoken command: "${params.text}"
Preferred language: ${params.preferredLang}
Shop currency: ${params.currency || "NPR"}
Catalog: ${catalogList || "Empty"}${draftContext}

Valid intents:
- "navigate" (targetPath: "/dashboard" | "/whatsapp-orders" | "/chat/payments" | "/inventory" | "/campaigns" | "/automations" | "/chat/settings" | "/chat")
- "query_stock" (itemName)
- "query_price" (itemName)
- "query_low_stock"
- "query_sales"
- "query_pending"
- "adjust_stock" (itemName, qtyDelta positive to add or negative to subtract — ONLY if item already exists in Catalog!)
- "add_item" (draftPatch: { name?, price?, unit?, stock_qty?, low_stock_threshold?, sell_mode? } — when adding a NEW product NOT in Catalog!)
- "fill_item_field" (draftPatch: { name?, price?, unit?, stock_qty?, low_stock_threshold?, sell_mode? } — when ACTIVE ADD-ITEM FORM DRAFT is open and user provides missing details)
- "confirm_save_item" (when ACTIVE ADD-ITEM FORM DRAFT is open and user confirms/says save it)
- "cancel_draft" (when ACTIVE ADD-ITEM FORM DRAFT is open and user cancels)
- "record_expense" (amount, description)
- "create_order" (customerName, itemName, qtyDelta positive)
- "unknown" (give a helpful short replyText in the user's language)

Return strictly JSON with keys: intent, language ("en"|"ne"), targetPath, itemName, qtyDelta, amount, description, customerName, draftPatch, replyText.`,
      }),
      9000,
      ""
    );
    if (!raw) return null;
    const parsed = JSON.parse(extractJsonObjectString(raw)) as {
      intent?: string;
      language?: string;
      targetPath?: string | null;
      itemName?: string | null;
      qtyDelta?: number | null;
      amount?: number | null;
      description?: string | null;
      customerName?: string | null;
      draftPatch?: Record<string, unknown> | null;
      replyText?: string | null;
    };
    const allowedIntents = new Set([
      "navigate",
      "query_stock",
      "query_price",
      "query_low_stock",
      "query_sales",
      "query_pending",
      "adjust_stock",
      "add_item",
      "fill_item_field",
      "confirm_save_item",
      "cancel_draft",
      "record_expense",
      "create_order",
      "unknown",
    ]);
    type VoiceAiIntent =
      | "navigate"
      | "query_stock"
      | "query_price"
      | "query_low_stock"
      | "query_sales"
      | "query_pending"
      | "adjust_stock"
      | "add_item"
      | "fill_item_field"
      | "confirm_save_item"
      | "cancel_draft"
      | "record_expense"
      | "create_order"
      | "unknown";
    const intent = allowedIntents.has(parsed.intent || "")
      ? (parsed.intent as VoiceAiIntent)
      : "unknown";
    let cleanDraftPatch: AddItemDraft | null = null;
    if (parsed.draftPatch && typeof parsed.draftPatch === "object") {
      const dp = parsed.draftPatch;
      const candidate: AddItemDraft = {};
      if (typeof dp.name === "string" && dp.name.trim().length >= 2) {
        candidate.name = dp.name.trim();
      }
      if (typeof dp.price === "number" && Number.isFinite(dp.price) && dp.price > 0) {
        candidate.price = Math.round(dp.price * 100) / 100;
      }
      if (typeof dp.unit === "string" && dp.unit.trim()) {
        candidate.unit = dp.unit.trim();
      }
      if (typeof dp.stock_qty === "number" && Number.isFinite(dp.stock_qty) && dp.stock_qty >= 0) {
        candidate.stock_qty = Math.round(dp.stock_qty * 1000) / 1000;
      }
      if (
        typeof dp.low_stock_threshold === "number" &&
        Number.isFinite(dp.low_stock_threshold) &&
        dp.low_stock_threshold >= 0
      ) {
        candidate.low_stock_threshold = dp.low_stock_threshold;
      }
      if (dp.sell_mode === "loose" || dp.sell_mode === "fixed_packs") {
        candidate.sell_mode = dp.sell_mode;
      }
      if (Array.isArray(dp.pack_sizes) && dp.pack_sizes.length > 0) {
        candidate.pack_sizes = dp.pack_sizes.map((s) => String(s).trim()).filter(Boolean);
      }
      if (Object.keys(candidate).length > 0) {
        cleanDraftPatch = candidate;
      }
    }
    return {
      intent,
      language: parsed.language === "ne" ? "ne" : params.preferredLang,
      targetPath: typeof parsed.targetPath === "string" ? parsed.targetPath : null,
      itemName: typeof parsed.itemName === "string" ? parsed.itemName : null,
      qtyDelta:
        typeof parsed.qtyDelta === "number" && Number.isFinite(parsed.qtyDelta)
          ? parsed.qtyDelta
          : null,
      amount:
        typeof parsed.amount === "number" && Number.isFinite(parsed.amount)
          ? parsed.amount
          : null,
      description: typeof parsed.description === "string" ? parsed.description : null,
      customerName: typeof parsed.customerName === "string" ? parsed.customerName : null,
      draftPatch: cleanDraftPatch,
      replyText: typeof parsed.replyText === "string" ? parsed.replyText : null,
    };
  } catch {
    return null;
  }
}

export async function analyzeVoiceCameraImage(params: {
  image: ImageAttachmentInput;
  question?: string;
  preferredLang: "en" | "ne";
  inventory: InventoryItemRecord[];
  currency?: string;
}): Promise<{
  title: string;
  detail: string;
  spokenText: string;
  language: "en" | "ne";
  matchedItemId?: string | null;
  matchedItemName?: string | null;
  wantsAddNewItem?: boolean;
  draftPatch?: AddItemDraft | null;
} | null> {
  if (!isAiConfigured()) return null;
  const currency = params.currency || "NPR";
  const catalogList = params.inventory
    .slice(0, 50)
    .map((i) => `[${i.id}] ${i.name} — ${i.stock_qty} ${i.unit}, ${currency} ${i.price}`)
    .join("\n");

  const questionText = params.question?.trim()
    ? params.question.trim()
    : params.preferredLang === "ne"
      ? "यो फोटोमा के छ? मेरो स्टक र मूल्यसँग मिलाएर छोटो जवाफ देउ। स्टकमा छैन भने नयाँ सामान थप्न विवरण निकाल।"
      : "Identify what is in this photo, match it with my shop stock and price, or extract product details (name, unit, price if visible) so I can add it to stock.";

  try {
    const raw = await withTimeout(
      runSingleTurnWithAutoProviders({
        preferFastModel: true,
        timeoutMs: 18_000,
        jsonMode: true,
        image: params.image,
        systemInstruction:
          "You are a warm, practical shop voice assistant. Look at the photo taken by a retailer (product, shelf, package, or handwritten bill), match against their catalog when possible, and respond super briefly in the user's preferred language (Nepali Devanagari if preferredLang is 'ne', else clear simple English). If the photo shows a product NOT in their catalog (or the user says add/new), extract draftPatch fields accurately from the label without inventing unknown prices or quantities. Never invent stock numbers.",
        promptText: `Shopkeeper question: "${questionText}"
Preferred reply language: ${params.preferredLang}
Shop currency: ${currency}
Catalog:
${catalogList || "No items yet."}

Return strictly JSON:
{
  "title": "short 3-6 word headline (e.g. Rice: 24 kg left or New item: Dairy Milk)",
  "detail": "1 short practical line with price/stock or what you see",
  "spokenText": "1-2 short natural spoken sentences in ${params.preferredLang === "ne" ? "Nepali (Devanagari)" : "simple English"}",
  "matchedItemId": "exact item id from Catalog if clearly matched, else null",
  "matchedItemName": "exact item name if matched, else null",
  "wantsAddNewItem": true if the shopkeeper asked to add it OR it is clearly a product NOT in the catalog, else false,
  "draftPatch": {
    "name": "product name read from package if not in catalog, else null",
    "unit": "kg | g | L | ml | pack | bottle | box | pcs if visible or obvious, else null",
    "price": numeric price ONLY if printed on label or said by user, else null,
    "stock_qty": numeric count ONLY if user stated it or clearly countable, else null,
    "sell_mode": "fixed_packs" for sealed packages/bottles or "loose" for bulk produce,
    "pack_sizes": ["e.g. 500ml", "1L"] if visible on package, else null
  }
}`,
      }),
      18_000,
      ""
    );
    if (!raw) return null;
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]) as {
      title?: string;
      detail?: string;
      spokenText?: string;
      matchedItemId?: string | null;
      matchedItemName?: string | null;
      wantsAddNewItem?: boolean;
      draftPatch?: Record<string, unknown> | null;
    };
    const title = String(parsed.title || "").trim();
    const detail = String(parsed.detail || "").trim();
    const spokenText = String(parsed.spokenText || `${title}. ${detail}`).trim();
    if (!title) return null;
    let draftPatch: AddItemDraft | null = null;
    if (parsed.draftPatch && typeof parsed.draftPatch === "object") {
      const dp = parsed.draftPatch;
      const candidate: AddItemDraft = {};
      if (typeof dp.name === "string" && dp.name.trim().length >= 2) candidate.name = dp.name.trim();
      if (typeof dp.unit === "string" && dp.unit.trim()) candidate.unit = dp.unit.trim();
      if (typeof dp.price === "number" && Number.isFinite(dp.price) && dp.price > 0) {
        candidate.price = Math.round(dp.price * 100) / 100;
      }
      if (typeof dp.stock_qty === "number" && Number.isFinite(dp.stock_qty) && dp.stock_qty >= 0) {
        candidate.stock_qty = Math.round(dp.stock_qty * 1000) / 1000;
      }
      if (dp.sell_mode === "loose" || dp.sell_mode === "fixed_packs") {
        candidate.sell_mode = dp.sell_mode;
      }
      if (Array.isArray(dp.pack_sizes) && dp.pack_sizes.length > 0) {
        candidate.pack_sizes = dp.pack_sizes.map((s) => String(s).trim()).filter(Boolean);
      }
      if (Object.keys(candidate).length > 0) draftPatch = candidate;
    }
    return {
      title,
      detail,
      spokenText,
      language: params.preferredLang,
      matchedItemId: parsed.matchedItemId || null,
      matchedItemName: parsed.matchedItemName || null,
      wantsAddNewItem: Boolean(parsed.wantsAddNewItem) && !parsed.matchedItemId,
      draftPatch,
    };
  } catch {
    return null;
  }
}




