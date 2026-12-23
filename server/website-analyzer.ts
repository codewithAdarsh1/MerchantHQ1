import dns from "node:dns/promises";
import net from "node:net";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import type { BusinessCategory, ExtractedOffering } from "./types.ts";
import {
  DEFAULT_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
  isFallbackableGeminiError,
  markHydrogenCooldown,
  selectGeminiModelForRequest,
} from "./gemini.ts";
import {
  callOpenAiCompatibleCompletion,
  extractJsonObjectString,
  isFailoverProviderError,
  markProviderCooldown,
  selectProvidersForTask,
} from "./ai-providers.ts";

export interface WebsiteAnalysisResult {
  website_url: string;
  suggested_business_name: string | null;
  suggested_category: BusinessCategory;
  summary: string;
  brand_tone: string;
  working_hours: string | null;
  delivery_policy: string | null;
  return_refund_policy: string | null;
  offerings: ExtractedOffering[];
  source_method:
    | "html_and_gemini"
    | "url_context_gemini"
    | "html_and_ai"
    | "html_metadata_fallback";
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // Carrier-grade NAT 100.64.0.0/10
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (!ip) return true;

  if (net.isIPv4(ip)) {
    return isBlockedIpv4(ip);
  }

  if (net.isIPv6(ip)) {
    if (ip === "::1" || ip === "::") return true;
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice(7);
      if (net.isIPv4(mapped)) return isBlockedIpv4(mapped);
    }
    if (ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) {
      return true; // fe80::/10 link-local
    }
    if (ip.startsWith("fc") || ip.startsWith("fd")) {
      return true; // fc00::/7 unique local address
    }
    return false;
  }

  return true;
}

export async function validateSafePublicUrl(rawInput: string): Promise<URL> {
  let normalized = rawInput.trim();
  if (!normalized) {
    throw new Error("Please enter a website URL.");
  }
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("Invalid website URL format.");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only http:// and https:// website URLs are supported.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs containing embedded credentials are not allowed.");
  }

  const host = parsed.hostname.trim().toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("Private or local network URLs cannot be scanned.");
  }

  if (net.isIP(host)) {
    if (isBlockedIpAddress(host)) {
      throw new Error("Private or internal IP addresses are not allowed.");
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }> = [];
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Could not resolve domain "${host}". Check the spelling and try again.`);
  }

  if (!records || records.length === 0) {
    throw new Error(`No public DNS records found for "${host}".`);
  }

  for (const rec of records) {
    if (isBlockedIpAddress(rec.address)) {
      throw new Error("Target domain resolves to a private or restricted IP range.");
    }
  }

  return parsed;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

export function extractSanitizedPageDigest(html: string): {
  title: string;
  metaDescription: string;
  bodyText: string;
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : "";

  const metaDescMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i) ||
    html.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["'][^>]*>/i) ||
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i);

  const metaDescription = metaDescMatch
    ? decodeHtmlEntities(metaDescMatch[1].replace(/\s+/g, " ").trim())
    : "";

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const bodyText = decodeHtmlEntities(stripped).slice(0, 9000);
  return { title, metaDescription, bodyText };
}

async function fetchPublicWebsiteDigest(initialUrl: URL): Promise<{
  finalUrl: string;
  title: string;
  metaDescription: string;
  bodyText: string;
} | null> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop < 4; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8500);
    try {
      const resp = await fetch(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "MerchantHQ-SiteAnalyzer/1.0 (+https://merchanthq.app)",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
        },
      });
      clearTimeout(timer);

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get("location");
        if (!loc) break;
        const resolved = new URL(loc, currentUrl);
        currentUrl = await validateSafePublicUrl(resolved.toString());
        continue;
      }

      if (!resp.ok) {
        return null;
      }

      const contentType = resp.headers.get("content-type") || "";
      if (!/text\/html|application\/xhtml\+xml|text\/plain/i.test(contentType)) {
        return null;
      }

      const reader = resp.body?.getReader();
      if (!reader) {
        const txt = await resp.text();
        const digest = extractSanitizedPageDigest(txt.slice(0, 300_000));
        return { finalUrl: currentUrl.toString(), ...digest };
      }

      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      while (totalBytes < 300_000) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          totalBytes += value.byteLength;
        }
      }
      try {
        await reader.cancel();
      } catch {
        // ignore cancel error
      }
      const html = Buffer.concat(chunks).toString("utf8");
      const digest = extractSanitizedPageDigest(html);
      return { finalUrl: currentUrl.toString(), ...digest };
    } catch {
      clearTimeout(timer);
      return null;
    }
  }

  return null;
}

function getGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function normalizeCategory(raw?: string): BusinessCategory {
  const valid: BusinessCategory[] = [
    "grocery_mart",
    "apparel_fashion",
    "cafe_restaurant",
    "electronics",
    "beauty_salon",
    "services",
    "general_retail",
    "other",
  ];
  return valid.includes(raw as BusinessCategory)
    ? (raw as BusinessCategory)
    : "general_retail";
}

function sanitizeOfferings(rawList: unknown): ExtractedOffering[] {
  if (!Array.isArray(rawList)) return [];
  const results: ExtractedOffering[] = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name) continue;
    const unit =
      typeof item.unit === "string" && item.unit.trim()
        ? item.unit.trim().slice(0, 20)
        : "unit";
    const numPrice = Number(item.price);
    const price = Number.isFinite(numPrice) && numPrice > 0 ? Math.round(numPrice * 100) / 100 : 0;
    const description =
      typeof item.description === "string" && item.description.trim()
        ? item.description.trim().slice(0, 140)
        : undefined;
    const sell_mode =
      item.sell_mode === "loose" ? "loose" : "fixed_packs";
    results.push({ name: name.slice(0, 80), unit, price, description, sell_mode });
    if (results.length >= 12) break;
  }
  return results;
}

type ParsedWebsiteProfile = {
  suggested_business_name?: string;
  suggested_category?: string;
  summary?: string;
  brand_tone?: string;
  working_hours?: string | null;
  delivery_policy?: string | null;
  return_refund_policy?: string | null;
  offerings?: unknown;
};

export async function analyzeBusinessWebsite(params: {
  url: string;
  currency?: string;
  extraNotes?: string;
}): Promise<WebsiteAnalysisResult> {
  const safeUrl = await validateSafePublicUrl(params.url);
  const canonicalUrl = safeUrl.toString();

  const digest = await fetchPublicWebsiteDigest(safeUrl);
  const providers = selectProvidersForTask();

  const hasReadableBody = Boolean(digest && digest.bodyText.length >= 180);

  if (providers.length === 0) {
    if (!digest) {
      throw new Error(
        "Could not fetch website content and no AI provider key is configured. Add GEMINI_API_KEY, OPENAI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in .env."
      );
    }
    const hostnameLabel = safeUrl.hostname.replace(/^www\./i, "");
    return {
      website_url: digest.finalUrl,
      suggested_business_name: digest.title.split(/[|\-–—]/)[0]?.trim() || hostnameLabel,
      suggested_category: "general_retail",
      summary:
        digest.metaDescription ||
        digest.bodyText.slice(0, 260) ||
        `Business storefront at ${hostnameLabel}`,
      brand_tone: "Helpful, clear, and customer-oriented",
      working_hours: null,
      delivery_policy: null,
      return_refund_policy: null,
      offerings: [],
      source_method: "html_metadata_fallback",
    };
  }

  let urlContextNotes = "";
  let sourceMethod: WebsiteAnalysisResult["source_method"] =
    providers[0].id === "gemini" ? "html_and_gemini" : "html_and_ai";

  // If HTML fetch had minimal body (e.g., SPA/JS-rendered site or bot block) and Gemini is available, use urlContext tool first
  const geminiProvider = providers.find((p) => p.id === "gemini");
  if (!hasReadableBody && geminiProvider) {
    sourceMethod = "url_context_gemini";
    try {
      const ai = getGeminiClient(geminiProvider.apiKey);
      const model = selectGeminiModelForRequest(false);
      const urlResp = await ai.models.generateContent({
        model,
        contents: `Inspect this business website URL thoroughly and summarize what the business sells, its brand tone, products/services with prices if visible, working hours, delivery/shipping rules, and return policy:\nURL: ${canonicalUrl}${params.extraNotes?.trim() ? `\nOwner notes: ${params.extraNotes.trim()}` : ""}`,
        config: {
          tools: [{ urlContext: {} }],
          thinkingConfig: {
            thinkingLevel:
              model === DEFAULT_GEMINI_MODEL ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
          },
        },
      });
      urlContextNotes = (urlResp.text || "").trim();
    } catch (err) {
      if (isFallbackableGeminiError(err)) {
        markHydrogenCooldown(err);
      }
    }
  }

  const promptSource = [
    `Website URL: ${digest?.finalUrl || canonicalUrl}`,
    digest?.title ? `Page Title: ${digest.title}` : "",
    digest?.metaDescription ? `Meta Description: ${digest.metaDescription}` : "",
    digest?.bodyText ? `Extracted Website Text:\n${digest.bodyText}` : "",
    urlContextNotes ? `Gemini URL Context Notes:\n${urlContextNotes}` : "",
    params.extraNotes?.trim() ? `Merchant Extra Notes: ${params.extraNotes.trim()}` : "",
    `Preferred Store Currency: ${params.currency || "NPR"}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const systemInstruction =
    "You extract structured merchant business profiles from website content. Never invent fake prices if none exist (use 0 when price is unknown). Keep summary, brand tone, and policies crisp, factual, and grounded only in the provided text.";

  let parsed: ParsedWebsiteProfile | null = null;
  let lastError: unknown = null;

  for (const provider of providers) {
    try {
      if (provider.id === "gemini") {
        const ai = getGeminiClient(provider.apiKey);
        const extractWithSchema = async (model: string) =>
          ai.models.generateContent({
            model,
            contents: `Analyze this business website data and extract an accurate structured profile so an AI sales & operations assistant can represent the business on chat, WhatsApp, and marketing campaigns.\n\n${promptSource}`,
            config: {
              systemInstruction,
              thinkingConfig: {
                thinkingLevel:
                  model === DEFAULT_GEMINI_MODEL ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
              },
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  suggested_business_name: { type: Type.STRING },
                  suggested_category: {
                    type: Type.STRING,
                    enum: [
                      "grocery_mart",
                      "apparel_fashion",
                      "cafe_restaurant",
                      "electronics",
                      "beauty_salon",
                      "services",
                      "general_retail",
                      "other",
                    ],
                  },
                  summary: { type: Type.STRING },
                  brand_tone: { type: Type.STRING },
                  working_hours: { type: Type.STRING, nullable: true },
                  delivery_policy: { type: Type.STRING, nullable: true },
                  return_refund_policy: { type: Type.STRING, nullable: true },
                  offerings: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        unit: { type: Type.STRING },
                        price: { type: Type.NUMBER },
                        description: { type: Type.STRING },
                        sell_mode: {
                          type: Type.STRING,
                          enum: ["fixed_packs", "loose"],
                        },
                      },
                      required: ["name", "unit", "price"],
                    },
                  },
                },
                required: ["suggested_category", "summary", "brand_tone", "offerings"],
              },
            },
          });

        const primaryModel = selectGeminiModelForRequest(false);
        let resp;
        try {
          resp = await extractWithSchema(primaryModel);
        } catch (err) {
          if (primaryModel === DEFAULT_GEMINI_MODEL && isFallbackableGeminiError(err)) {
            markHydrogenCooldown(err);
            resp = await extractWithSchema(FALLBACK_GEMINI_MODEL);
          } else {
            throw err;
          }
        }
        parsed = JSON.parse((resp.text ?? "{}").trim()) as ParsedWebsiteProfile;
        sourceMethod = urlContextNotes ? "url_context_gemini" : "html_and_gemini";
        break;
      }

      const completion = await callOpenAiCompatibleCompletion({
        provider,
        jsonMode: true,
        timeoutMs: 25_000,
        messages: [
          {
            role: "system",
            content: `${systemInstruction}\nReturn strictly valid JSON with keys: suggested_business_name (string), suggested_category (one of "grocery_mart","apparel_fashion","cafe_restaurant","electronics","beauty_salon","services","general_retail","other"), summary (string), brand_tone (string), working_hours (string|null), delivery_policy (string|null), return_refund_policy (string|null), offerings (array of { name, unit, price, description?, sell_mode: "fixed_packs"|"loose" }).`,
          },
          {
            role: "user",
            content: `Analyze this business website data and extract the structured profile JSON.\n\n${promptSource}`,
          },
        ],
      });
      parsed = JSON.parse(extractJsonObjectString(completion.text)) as ParsedWebsiteProfile;
      sourceMethod = "html_and_ai";
      break;
    } catch (err) {
      lastError = err;
      if (isFailoverProviderError(err)) {
        markProviderCooldown(provider.id, err);
        continue;
      }
      throw err;
    }
  }

  if (!parsed) {
    if (digest) {
      const hostnameLabel = safeUrl.hostname.replace(/^www\./i, "");
      return {
        website_url: digest.finalUrl,
        suggested_business_name: digest.title.split(/[|\-–—]/)[0]?.trim() || hostnameLabel,
        suggested_category: "general_retail",
        summary:
          digest.metaDescription ||
          digest.bodyText.slice(0, 260) ||
          `Business storefront at ${hostnameLabel}`,
        brand_tone: "Helpful, clear, and customer-oriented",
        working_hours: null,
        delivery_policy: null,
        return_refund_policy: null,
        offerings: [],
        source_method: "html_metadata_fallback",
      };
    }
    throw lastError instanceof Error
      ? lastError
      : new Error("Failed to analyze website with configured AI providers.");
  }

  return {
    website_url: digest?.finalUrl || canonicalUrl,
    suggested_business_name:
      parsed.suggested_business_name?.trim() ||
      digest?.title?.split(/[|\-–—]/)[0]?.trim() ||
      null,
    suggested_category: normalizeCategory(parsed.suggested_category),
    summary:
      parsed.summary?.trim() ||
      digest?.metaDescription ||
      `Online storefront at ${safeUrl.hostname}`,
    brand_tone:
      parsed.brand_tone?.trim() || "Warm, clear, and customer-focused",
    working_hours: parsed.working_hours?.trim() || null,
    delivery_policy: parsed.delivery_policy?.trim() || null,
    return_refund_policy: parsed.return_refund_policy?.trim() || null,
    offerings: sanitizeOfferings(parsed.offerings),
    source_method: sourceMethod,
  };
}
