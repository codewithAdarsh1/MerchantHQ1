import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from "@google/genai";
import { WebSocketServer, type WebSocket } from "ws";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import { verifyToken } from "./auth.ts";
import { store } from "./store.ts";
import {
  analyzeSpokenProductName,
  extractVoiceUnit,
  findInventoryItemByVoice,
  getMissingAddItemFields,
  mergeAddItemDraft,
  type AddItemDraft,
  type VoiceLang,
} from "./voice-commands.ts";

// Live API (BidiGenerateContent) requires v1beta; SDK 3.x defaults to v1.
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

export const LIVE_VOICE_MODEL = "gemini-4-live";

export interface GenerateLiveCampaignInput {
  tenantId: string;
  productName: string;
  price?: string;
  offer?: string;
  imageBase64?: string | null;
}

export interface GenerateLiveCampaignOutput {
  posterId: string;
  headline: string;
  caption: string;
  imageUrl?: string;
}

export interface LiveVoiceServerHooks {
  generateCampaign?: (
    input: GenerateLiveCampaignInput
  ) => Promise<GenerateLiveCampaignOutput>;
}

export function getNextAddItemQuestion(draft: AddItemDraft | null): {
  nextField: "name" | "price" | "stock_qty" | "unit" | "sell_mode" | "confirm_save";
  missingFields: ReturnType<typeof getMissingAddItemFields>;
  promptHint: string;
} {
  const safe = draft || {};
  const missingFields = getMissingAddItemFields(safe);

  if (!safe.name || safe.name.trim().length < 2) {
    return {
      nextField: "name",
      missingFields,
      promptHint: "Ask ONLY for the product name.",
    };
  }
  if (!Number.isFinite(safe.price) || (safe.price ?? 0) <= 0) {
    return {
      nextField: "price",
      missingFields,
      promptHint: `Ask ONLY for the selling price of ${safe.name}.`,
    };
  }
  if (!Number.isFinite(safe.stock_qty) || (safe.stock_qty ?? -1) < 0) {
    return {
      nextField: "stock_qty",
      missingFields,
      promptHint: `Ask ONLY how many ${safe.unit || "units"} of ${safe.name} are in stock.`,
    };
  }
  if (!safe.unit || !safe.unit.trim()) {
    return {
      nextField: "unit",
      missingFields,
      promptHint: `Ask ONLY for the unit of ${safe.name} (like pcs, kg, L, or pack).`,
    };
  }
  if (safe.sell_mode !== "loose" && safe.sell_mode !== "fixed_packs") {
    return {
      nextField: "sell_mode",
      missingFields,
      promptHint: `Ask ONLY whether ${safe.name} is sold as a Loose / weighable item or Fixed packets.`,
    };
  }
  return {
    nextField: "confirm_save",
    missingFields,
    promptHint:
      "Read back name, price, unit, stock quantity, and Loose vs Fixed clearly, then ask if you should save it.",
  };
}

export function buildLiveSystemInstruction(params: {
  businessName: string;
  currency: string;
  language: VoiceLang;
  inventorySummary: string;
  activeItemDraft?: AddItemDraft | null;
}): string {
  const langRule =
    params.language === "ne"
      ? "Reply warmly in short, natural spoken Nepali (नेपाली), or smoothly mix English product names like a real Nepali shopkeeper (Nepglish). Never speak robotic textbook Nepali."
      : "Reply warmly in short, natural spoken English. If the owner speaks Nepali or mixed English-Nepali (Nepglish), understand effortlessly and respond in their matching style.";

  const draftNote = params.activeItemDraft
    ? `\nCurrent open Add-Item draft on screen: ${JSON.stringify(params.activeItemDraft)}.`
    : "";

  return [
    `You are the real-time voice and camera shop assistant actively controlling "${params.businessName || "this shop"}" (currency: ${params.currency || "NPR"}).`,
    langRule,
    "ACCENT & MIXED-LANGUAGE UNDERSTANDING: Many shopkeepers have South Asian / Nepali accents or mix English and Nepali in one sentence. Carefully infer what product they actually mean in a retail shop context. For example, 'baraf'/'barf'/'brash'/'brosh' in a general/hygiene context often means 'Brush' (or 'Toothbrush'); 'sampu' means 'Shampoo'; 'tutpest' means 'Toothpaste'; 'biskut' means 'Biscuit'; 'sabun' means 'Soap'; 'chamal' means 'Rice'; 'chini' means 'Sugar'; 'tel' means 'Cooking Oil'; 'dudh' means 'Milk'; 'dal' means 'Lentils (Dal)'. If a spoken name looks like a possible mishearing (or a tool returns spelling_check), ALWAYS verify it politely in one short question (e.g., 'Did you mean Brush or Baraf?') before saving.",
    "NEVER GO SILENT: After calling ANY tool (opening a form, patching a field, navigating, generating a campaign, or checking stock), immediately speak 1 short, friendly sentence confirming what you did and asking the next step.",
    "Keep every spoken turn short (1 to 2 crisp sentences). Never read markdown, JSON, or long bullet lists aloud.",
    "STEP-BY-STEP ADD-ITEM RULE (STRICT ONE QUESTION AT A TIME):",
    "1. As soon as the owner asks to add a new item (even with zero details yet), IMMEDIATELY call openAddItemDraft with whatever fields you know (it opens the Add Item screen live right in front of them while you keep talking).",
    "2. Walk them through ONE question at a time following the tool's next_question: (a) product name, (b) price, (c) stock quantity & unit, (d) whether it is a Loose/Weighable item or Fixed Packets.",
    "3. On every answer, immediately call patchAddItemDraft so they watch the form fill live on screen, then speak the NEXT single question.",
    "4. Once all fields are ready, read back the summary clearly and ask 'Should I save this?' NEVER claim it is already saved, and ONLY call saveAddItemDraft after the owner explicitly confirms ('save it', 'yes', 'सेभ गर', 'हुन्छ सेभ गर').",
    "FULL SHOP ACTIONS: You can also check stock (lookupInventory), restock/update prices (adjustItemStock), check today's sales (getTodaySales), check unpaid bills (getPendingBills), log expenses (recordExpense), generate marketing posters & images (generateMarketingCampaign — automatically uses the live camera photo if camera is on!), and open any screen (navigatePage).",
    "When the owner shows a product on camera, identify it clearly, check if it exists in stock, or offer to add it / generate a marketing campaign photo for it.",
    "Never invent prices, stock quantities, or offers that the owner did not state.",
    `Snapshot of current shop stock: ${params.inventorySummary || "Empty catalog"}.${draftNote}`,
  ].join("\n");
}

export const LIVE_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "lookupInventory",
    description:
      "Search the shop's live inventory for a product name or check low-stock items.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description:
            "Product name to look up, or 'low_stock' to list low/empty items.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "getTodaySales",
    description: "Get today's total sales revenue and order count for the shop.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "getPendingBills",
    description: "Check unpaid/pending customer bills and amounts due.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "adjustItemStock",
    description:
      "Restock, deduct sold stock, or update price for an existing product in inventory.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: "Existing product name." },
        delta: {
          type: Type.NUMBER,
          description: "Positive to add stock, negative to subtract sold stock.",
        },
        new_price: {
          type: Type.NUMBER,
          description: "Optional updated selling price per unit.",
        },
        sell_mode: {
          type: Type.STRING,
          description: "Optional: 'loose' or 'fixed_packs'.",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "openAddItemDraft",
    description:
      "Immediately open the Inventory Add Item form on the owner's screen while staying on the live voice call. Pass whatever fields are already known (can be empty if starting from scratch).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: "Product name." },
        price: { type: Type.NUMBER, description: "Selling price per unit." },
        unit: {
          type: Type.STRING,
          description: "Unit like kg, L, pack, pcs, box, bottle.",
        },
        stock_qty: { type: Type.NUMBER, description: "Opening stock quantity." },
        sell_mode: {
          type: Type.STRING,
          description: "'loose' for weighable/loose items, or 'fixed_packs' for fixed packets.",
        },
      },
    },
  },
  {
    name: "patchAddItemDraft",
    description:
      "Fill in or update fields inside the currently open Add Item form as the owner answers each question.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        price: { type: Type.NUMBER },
        unit: { type: Type.STRING },
        stock_qty: { type: Type.NUMBER },
        sell_mode: {
          type: Type.STRING,
          description: "'loose' or 'fixed_packs'.",
        },
      },
    },
  },
  {
    name: "saveAddItemDraft",
    description:
      "Trigger saving the currently open Add Item draft ONLY after the owner explicitly confirms to save it.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "generateMarketingCampaign",
    description:
      "Generate a real marketing poster image and social caption for a product (uses the live camera frame automatically if active), save it to Marketing Hub, and navigate to /campaigns.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        product_name: { type: Type.STRING, description: "Product to promote." },
        price: {
          type: Type.STRING,
          description: "Optional price label like 'NPR 140 / kg'.",
        },
        offer: {
          type: Type.STRING,
          description: "Optional offer or short promo note.",
        },
      },
      required: ["product_name"],
    },
  },
  {
    name: "recordExpense",
    description: "Log a shop expense when the owner clearly states amount and reason.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        description: { type: Type.STRING },
        amount: { type: Type.NUMBER },
        category: {
          type: Type.STRING,
          description:
            "One of: Inventory Restock, Delivery & Logistics, Marketing & Ads, Packaging, Rent & Utilities, Other",
        },
      },
      required: ["description", "amount"],
    },
  },
  {
    name: "navigatePage",
    description:
      "Navigate the owner's screen while staying on the live call: /dashboard, /inventory, /whatsapp-orders, /payments, /campaigns, /automations, or /settings.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: {
          type: Type.STRING,
          description:
            "Route path (/dashboard, /inventory, /whatsapp-orders, /payments, /campaigns, /automations, /settings).",
        },
      },
      required: ["path"],
    },
  },
];

export interface LiveToolDispatchResult {
  response: Record<string, unknown>;
  uiEvent?: Record<string, unknown>;
  nextDraft?: AddItemDraft | null;
}

function normalizeSellMode(raw: unknown): "loose" | "fixed_packs" | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toLowerCase();
  if (/fixed|pack|packet|piece|pcs|bottle|box|प्याक/.test(s)) return "fixed_packs";
  if (/loose|weigh|open|kg|liter|खुला|तौल/.test(s)) return "loose";
  return undefined;
}

export function executeLiveToolCall(params: {
  tenantId: string;
  toolName: string;
  args: Record<string, unknown>;
  activeDraft: AddItemDraft | null;
}): LiveToolDispatchResult {
  const { tenantId, toolName, args } = params;
  const profile = store.getBusinessProfile(tenantId);
  const currency = profile.currency || "NPR";
  const inventory = store.getInventory(tenantId);

  if (toolName === "lookupInventory") {
    const rawQuery = String(args.query || "").trim();
    if (!rawQuery || /low|empty|out/i.test(rawQuery)) {
      const low = inventory
        .filter((i) => i.stock_qty <= (i.low_stock_threshold ?? 5))
        .slice(0, 6)
        .map((i) => ({
          name: i.name,
          stock_qty: i.stock_qty,
          unit: i.unit,
          price: i.price,
        }));
      return {
        response: {
          count: low.length,
          currency,
          low_stock_items: low,
        },
      };
    }

    const nameCheck = analyzeSpokenProductName(rawQuery);
    const match =
      findInventoryItemByVoice(nameCheck.cleaned, inventory) ||
      (nameCheck.possibleCorrection
        ? findInventoryItemByVoice(nameCheck.possibleCorrection, inventory)
        : null);
    if (!match) {
      return {
        response: {
          found: false,
          query: rawQuery,
          spelling_check: nameCheck.possibleCorrection
            ? `Did you mean '${nameCheck.possibleCorrection}'?`
            : undefined,
          suggestion:
            "Not in catalog yet. Offer to add it with openAddItemDraft.",
        },
      };
    }
    return {
      response: {
        found: true,
        id: match.id,
        name: match.name,
        stock_qty: match.stock_qty,
        unit: match.unit,
        price: match.price,
        sell_mode: match.sell_mode || "loose",
        currency,
      },
    };
  }

  if (toolName === "getTodaySales") {
    const orders = store.getOrdersResponse(tenantId).orders;
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const todayOrders = orders.filter((o) =>
      String(o.date || "").startsWith(todayPrefix)
    );
    const revenue = todayOrders
      .filter((o) => !/cancel/i.test(o.status || ""))
      .reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
    const pending = orders.filter((o) => /pending|await/i.test(o.status || "")).length;
    return {
      response: {
        currency,
        today_orders_count: todayOrders.length,
        today_revenue: revenue,
        pending_bills_count: pending,
      },
    };
  }

  if (toolName === "getPendingBills") {
    const orders = store.getOrdersResponse(tenantId).orders;
    const pending = orders
      .filter((o) => /pending|await|unpaid/i.test(o.status || ""))
      .slice(0, 6)
      .map((o) => ({
        id: o.id,
        customer: o.customer,
        amount: o.amount,
        status: o.status,
      }));
    const totalDue = pending.reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
    return {
      response: {
        currency,
        count: pending.length,
        total_due: totalDue,
        pending_bills: pending,
      },
    };
  }

  if (toolName === "adjustItemStock") {
    const rawName = String(args.name || "").trim();
    const nameCheck = analyzeSpokenProductName(rawName);
    const match =
      findInventoryItemByVoice(nameCheck.cleaned, inventory) ||
      (nameCheck.possibleCorrection
        ? findInventoryItemByVoice(nameCheck.possibleCorrection, inventory)
        : null);
    if (!match) {
      return {
        response: {
          ok: false,
          reason: `Could not find "${rawName}" in stock. Offer to add it with openAddItemDraft.`,
        },
      };
    }
    const delta =
      typeof args.delta === "number" && Number.isFinite(args.delta)
        ? args.delta
        : undefined;
    const newPrice =
      typeof args.new_price === "number" && Number.isFinite(args.new_price) && args.new_price > 0
        ? args.new_price
        : undefined;
    const sellMode = normalizeSellMode(args.sell_mode);
    const updated = store.adjustInventoryStock(tenantId, match.id, {
      ...(delta !== undefined ? { delta } : {}),
      ...(newPrice !== undefined ? { price: newPrice } : {}),
      ...(sellMode ? { sell_mode: sellMode } : {}),
    });
    if (!updated) {
      return { response: { ok: false, reason: "Could not update stock item." } };
    }
    return {
      response: {
        ok: true,
        name: updated.name,
        stock_qty: updated.stock_qty,
        unit: updated.unit,
        price: updated.price,
        currency,
      },
      uiEvent: { type: "workspace_updated" },
    };
  }

  if (toolName === "openAddItemDraft" || toolName === "patchAddItemDraft") {
    const patch: Partial<AddItemDraft> = {};
    let spellingCheck: string | undefined;

    if (typeof args.name === "string" && args.name.trim()) {
      const analysis = analyzeSpokenProductName(args.name);
      patch.name = analysis.cleaned;
      if (analysis.ambiguous && analysis.possibleCorrection) {
        spellingCheck = `Heard "${analysis.cleaned}" which sounds like "${analysis.possibleCorrection}" in a shop context. Ask the owner briefly: "Did you mean ${analysis.possibleCorrection} or ${analysis.cleaned}?"`;
      }
    }
    if (typeof args.price === "number" && Number.isFinite(args.price) && args.price > 0) {
      patch.price = args.price;
    }
    if (typeof args.unit === "string" && args.unit.trim()) {
      patch.unit = extractVoiceUnit(args.unit) || args.unit.trim();
    }
    if (
      typeof args.stock_qty === "number" &&
      Number.isFinite(args.stock_qty) &&
      args.stock_qty >= 0
    ) {
      patch.stock_qty = args.stock_qty;
    }
    const sellMode = normalizeSellMode(args.sell_mode);
    if (sellMode) {
      patch.sell_mode = sellMode;
    }

    const baseDraft = toolName === "openAddItemDraft" ? null : params.activeDraft;
    const nextDraft = mergeAddItemDraft(baseDraft, patch);
    const step = getNextAddItemQuestion(nextDraft);

    return {
      response: {
        ok: true,
        draft: nextDraft,
        missing_fields: step.missingFields,
        next_question: step.nextField,
        instruction: spellingCheck || step.promptHint,
        spelling_check: spellingCheck,
        ready_to_save: step.nextField === "confirm_save",
        saved: false,
      },
      uiEvent: {
        type: "draft",
        action: toolName === "openAddItemDraft" ? "open" : "patch",
        draft: nextDraft,
        missingFields: step.missingFields,
        nextField: step.nextField,
      },
      nextDraft,
    };
  }

  if (toolName === "saveAddItemDraft") {
    const current = params.activeDraft;
    if (!current) {
      return {
        response: {
          ok: false,
          reason: "No Add-Item form is currently open. Call openAddItemDraft first.",
        },
      };
    }
    const missing = getMissingAddItemFields(current);
    if (missing.length > 0) {
      return {
        response: {
          ok: false,
          missing_fields: missing,
          reason: `Cannot save yet — still missing: ${missing.join(", ")}. Ask the owner for the next missing field first.`,
        },
      };
    }
    return {
      response: {
        ok: true,
        triggered_save: true,
        saved_item: current,
      },
      uiEvent: {
        type: "draft",
        action: "confirm_save",
        draft: current,
      },
      nextDraft: null,
    };
  }

  if (toolName === "recordExpense") {
    const description = String(args.description || "").trim();
    const amount = Number(args.amount);
    if (!description || !Number.isFinite(amount) || amount <= 0) {
      return {
        response: {
          ok: false,
          reason: "Both expense description and positive amount are required.",
        },
      };
    }
    const validCategories = [
      "Inventory Restock",
      "Delivery & Logistics",
      "Marketing & Ads",
      "Packaging",
      "Rent & Utilities",
      "Other",
    ] as const;
    const rawCat = String(args.category || "Other");
    const category =
      validCategories.find((c) => c.toLowerCase() === rawCat.toLowerCase()) ||
      "Other";
    const created = store.addExpense(tenantId, {
      description,
      amount,
      category,
    });
    return {
      response: {
        ok: true,
        expense_id: created.id,
        description: created.description,
        amount: created.amount,
        currency,
      },
      uiEvent: { type: "workspace_updated" },
    };
  }

  if (toolName === "navigatePage") {
    const rawPath = String(args.path || "").trim();
    const normalizedPath = rawPath === "/chat/dashboard" ? "/dashboard" : rawPath;
    const allowed = new Set([
      "/dashboard",
      "/inventory",
      "/whatsapp-orders",
      "/payments",
      "/campaigns",
      "/automations",
      "/settings",
    ]);
    if (!allowed.has(normalizedPath)) {
      return { response: { ok: false, reason: "Unknown page route." } };
    }
    return {
      response: { ok: true, navigated_to: normalizedPath },
      uiEvent: { type: "navigate", path: normalizedPath },
    };
  }

  return { response: { ok: false, reason: `Unknown tool: ${toolName}` } };
}

function safeSend(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore send errors on closing socket
    }
  }
}

export function attachLiveVoiceWebSocket(
  server: HttpServer,
  hooks: LiveVoiceServerHooks = {}
): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req: IncomingMessage, socket, head) => {
    try {
      const parsed = new URL(req.url || "/", "http://localhost");
      if (parsed.pathname !== "/api/v1/live") return;

      const token = parsed.searchParams.get("token") || "";
      const payload = token ? verifyToken(token) : null;
      if (!payload || payload.type !== "access") {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req, payload.sub);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on("connection", async (clientWs: WebSocket, req: IncomingMessage, tenantId: string) => {
    const parsed = new URL(req.url || "/", "http://localhost");
    const initialLang: VoiceLang =
      parsed.searchParams.get("lang") === "ne" ? "ne" : "en";

    if (!process.env.GEMINI_API_KEY?.trim()) {
      safeSend(clientWs, {
        type: "error",
        message: "Live voice requires GEMINI_API_KEY on the server.",
      });
      clientWs.close(1011, "Missing GEMINI_API_KEY");
      return;
    }

    const profile = store.getBusinessProfile(tenantId);
    const inventorySummary = store
      .getInventory(tenantId)
      .slice(0, 25)
      .map((i) => `${i.name} (${i.stock_qty} ${i.unit}, ${profile.currency || "NPR"} ${i.price})`)
      .join(", ");

    let activeDraft: AddItemDraft | null = null;
    let lastVideoFrameBase64: string | null = null;
    let currentLang: VoiceLang = initialLang;
    let closed = false;
    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;

    const systemInstruction = buildLiveSystemInstruction({
      businessName: profile.business_name,
      currency: profile.currency || "NPR",
      language: currentLang,
      inventorySummary,
      activeItemDraft: activeDraft,
    });

    const handleToolCalls = async (
      calls: NonNullable<NonNullable<LiveServerMessage["toolCall"]>["functionCalls"]>
    ) => {
      for (const call of calls) {
        if (closed) return;
        const args =
          call.args && typeof call.args === "object"
            ? (call.args as Record<string, unknown>)
            : {};

        let result: LiveToolDispatchResult;
        if (call.name === "generateMarketingCampaign") {
          const rawName = String(args.product_name || "").trim();
          const analysis = analyzeSpokenProductName(rawName);
          const productName = analysis.cleaned || "Featured Product";
          if (!hooks.generateCampaign) {
            result = {
              response: {
                ok: false,
                reason: "Campaign image generator is not configured on the server.",
              },
            };
          } else {
            safeSend(clientWs, {
              type: "action_status",
              text:
                currentLang === "ne"
                  ? `${productName} को पोस्टर बन्दै छ…`
                  : `Creating poster for ${productName}…`,
            });
            try {
              const generated = await hooks.generateCampaign({
                tenantId,
                productName,
                price: typeof args.price === "string" ? args.price : undefined,
                offer: typeof args.offer === "string" ? args.offer : undefined,
                imageBase64: lastVideoFrameBase64,
              });
              safeSend(clientWs, { type: "workspace_updated" });
              safeSend(clientWs, { type: "navigate", path: "/campaigns" });
              result = {
                response: {
                  ok: true,
                  poster_id: generated.posterId,
                  product_name: productName,
                  headline: generated.headline,
                  navigated_to: "/campaigns",
                  note: "Poster image and WhatsApp-ready caption are saved in Marketing Hub and open on screen.",
                },
              };
            } catch (err) {
              result = {
                response: {
                  ok: false,
                  reason:
                    err instanceof Error
                      ? err.message
                      : "Could not generate campaign poster right now.",
                },
              };
            }
          }
        } else {
          result = executeLiveToolCall({
            tenantId,
            toolName: call.name || "",
            args,
            activeDraft,
          });
          if (result.nextDraft !== undefined) {
            activeDraft = result.nextDraft;
          }
          if (result.uiEvent) {
            safeSend(clientWs, result.uiEvent);
          }
        }

        try {
          session?.sendToolResponse({
            functionResponses: [
              {
                id: call.id,
                name: call.name,
                response: result.response,
              },
            ],
          });
        } catch {
          // ignore tool reply race on close
        }
      }
    };

    try {
      session = await liveAi.live.connect({
        model: LIVE_VOICE_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: "Aoede" },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          proactivity: {
            proactiveAudio: true,
            proactiveVideo: true,
          },
          tools: [{ functionDeclarations: LIVE_TOOL_DECLARATIONS }],
          systemInstruction,
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            if (closed) return;
            const content = message.serverContent;

            if (content?.inputTranscription?.text) {
              safeSend(clientWs, {
                type: "transcript",
                role: "user",
                text: content.inputTranscription.text,
              });
            }
            if (content?.outputTranscription?.text) {
              safeSend(clientWs, {
                type: "transcript",
                role: "assistant",
                text: content.outputTranscription.text,
              });
            }

            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                safeSend(clientWs, {
                  type: "audio",
                  data: part.inlineData.data,
                });
              }
            }

            if (content?.interrupted) {
              safeSend(clientWs, { type: "interrupted" });
            }

            if (content?.turnComplete) {
              safeSend(clientWs, { type: "turn_complete" });
            }

            const calls = message.toolCall?.functionCalls;
            if (calls && calls.length > 0) {
              void handleToolCalls(calls);
            }
          },
          onerror: (err) => {
            safeSend(clientWs, {
              type: "error",
              message:
                err instanceof Error
                  ? err.message
                  : "Live session encountered a connection error.",
            });
          },
          onclose: () => {
            if (!closed) {
              closed = true;
              safeSend(clientWs, { type: "closed" });
              try {
                clientWs.close();
              } catch {
                // ignore
              }
            }
          },
        },
      });

      if (closed) {
        session.close();
        return;
      }

      safeSend(clientWs, {
        type: "ready",
        model: LIVE_VOICE_MODEL,
        language: currentLang,
      });
    } catch (err) {
      safeSend(clientWs, {
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Could not start live voice session.",
      });
      clientWs.close(1011, "Live connect failed");
      return;
    }

    clientWs.on("message", (raw) => {
      if (closed || !session) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          audio?: string;
          video?: string;
          text?: string;
          language?: VoiceLang;
          draft?: AddItemDraft | null;
        };

        if (typeof msg.audio === "string" && msg.audio.length > 0) {
          session.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" },
          });
        } else if (typeof msg.video === "string" && msg.video.length > 0) {
          lastVideoFrameBase64 = msg.video;
          session.sendRealtimeInput({
            video: { data: msg.video, mimeType: "image/jpeg" },
          });
        } else if (typeof msg.text === "string" && msg.text.trim()) {
          session.sendRealtimeInput({ text: msg.text.trim() });
        } else if (msg.type === "set_language" && (msg.language === "en" || msg.language === "ne")) {
          currentLang = msg.language;
          session.sendContextUpdate({
            systemInstruction: buildLiveSystemInstruction({
              businessName: profile.business_name,
              currency: profile.currency || "NPR",
              language: currentLang,
              inventorySummary,
              activeItemDraft: activeDraft,
            }),
          });
        } else if (msg.type === "sync_draft") {
          activeDraft = msg.draft || null;
        }
      } catch {
        // Ignore malformed client frame
      }
    });

    clientWs.on("close", () => {
      closed = true;
      if (session) {
        try {
          session.close();
        } catch {
          // ignore
        }
        session = null;
      }
    });
  });

  return wss;
}
