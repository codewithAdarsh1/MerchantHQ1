export type AiProviderId = "gemini" | "openai" | "groq" | "openrouter";

export interface ResolvedAiProvider {
  id: AiProviderId;
  label: string;
  apiKey: string;
  model: string;
  fastModel: string;
  visionModel: string | null;
  baseUrl?: string;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsJsonMode: boolean;
}

export interface OpenAiToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface OpenAiChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content:
    | string
    | null
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      >;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}

export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";
export const DEFAULT_GROQ_BASE_URL = "https://api.groq.com/openai/v1";
export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-4o-mini";
export const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const DEFAULT_GEMINI_PRIMARY_MODEL = "gemini-4-hydrogen";
export const DEFAULT_GEMINI_FAST_MODEL = "gemini-3.5-flash-lite";

const DEFAULT_PRIORITY: AiProviderId[] = ["gemini", "openai", "groq", "openrouter"];

const providerCooldownUntil = new Map<AiProviderId, number>();

export function isRealEnvSecret(value: string | undefined, placeholders: string[] = []): boolean {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  if (/^(MY_|YOUR_|REPLACE_|REPLACE_ME|CHANGE_ME|CHANGEME|TEST_PLACEHOLDER)/i.test(trimmed)) {
    return false;
  }
  const upper = trimmed.toUpperCase();
  for (const p of placeholders) {
    if (upper === p.toUpperCase()) return false;
  }
  return true;
}

export function getConfiguredAiProviders(
  env: NodeJS.ProcessEnv = process.env
): ResolvedAiProvider[] {
  const map = new Map<AiProviderId, ResolvedAiProvider>();

  if (isRealEnvSecret(env.GEMINI_API_KEY, ["MY_GEMINI_API_KEY"])) {
    const customGemini = env.GEMINI_MODEL?.trim();
    map.set("gemini", {
      id: "gemini",
      label: "Google Gemini",
      apiKey: env.GEMINI_API_KEY!.trim(),
      model: customGemini || DEFAULT_GEMINI_PRIMARY_MODEL,
      fastModel: env.GEMINI_FAST_MODEL?.trim() || customGemini || DEFAULT_GEMINI_FAST_MODEL,
      visionModel: customGemini || DEFAULT_GEMINI_PRIMARY_MODEL,
      supportsVision: true,
      supportsTools: true,
      supportsJsonMode: true,
    });
  }

  // OpenAI (or any custom OpenAI-compatible endpoint via OPENAI_BASE_URL)
  const openaiBase = env.OPENAI_BASE_URL?.trim().replace(/\/+$/, "") || DEFAULT_OPENAI_BASE_URL;
  const hasCustomOpenAiBase = Boolean(env.OPENAI_BASE_URL?.trim());
  if (
    isRealEnvSecret(env.OPENAI_API_KEY, ["MY_OPENAI_API_KEY", "sk-your-openai-key"]) ||
    (hasCustomOpenAiBase && env.OPENAI_API_KEY?.trim())
  ) {
    const model = env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
    const fastModel = env.OPENAI_FAST_MODEL?.trim() || model;
    const visionModel = env.OPENAI_VISION_MODEL?.trim() || model;
    map.set("openai", {
      id: "openai",
      label: hasCustomOpenAiBase ? "OpenAI-Compatible" : "OpenAI",
      apiKey: env.OPENAI_API_KEY!.trim(),
      model,
      fastModel,
      visionModel,
      baseUrl: openaiBase,
      supportsVision: true,
      supportsTools: true,
      supportsJsonMode: true,
    });
  }

  if (isRealEnvSecret(env.GROQ_API_KEY, ["MY_GROQ_API_KEY"])) {
    const model = env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
    const visionModel = env.GROQ_VISION_MODEL?.trim() || null;
    map.set("groq", {
      id: "groq",
      label: "Groq",
      apiKey: env.GROQ_API_KEY!.trim(),
      model,
      fastModel: env.GROQ_FAST_MODEL?.trim() || model,
      visionModel,
      baseUrl: env.GROQ_BASE_URL?.trim().replace(/\/+$/, "") || DEFAULT_GROQ_BASE_URL,
      supportsVision: Boolean(visionModel),
      supportsTools: true,
      supportsJsonMode: true,
    });
  }

  if (isRealEnvSecret(env.OPENROUTER_API_KEY, ["MY_OPENROUTER_API_KEY"])) {
    const model = env.OPENROUTER_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL;
    map.set("openrouter", {
      id: "openrouter",
      label: "OpenRouter",
      apiKey: env.OPENROUTER_API_KEY!.trim(),
      model,
      fastModel: env.OPENROUTER_FAST_MODEL?.trim() || model,
      visionModel: model,
      baseUrl:
        env.OPENROUTER_BASE_URL?.trim().replace(/\/+$/, "") || DEFAULT_OPENROUTER_BASE_URL,
      supportsVision: true,
      supportsTools: true,
      supportsJsonMode: true,
    });
  }

  const rawPref = (env.AI_PROVIDER || "auto").trim().toLowerCase();
  const preferredId: AiProviderId | null =
    rawPref === "gemini" ||
    rawPref === "openai" ||
    rawPref === "groq" ||
    rawPref === "openrouter"
      ? rawPref
      : null;

  const orderedIds: AiProviderId[] = preferredId
    ? [preferredId, ...DEFAULT_PRIORITY.filter((id) => id !== preferredId)]
    : [...DEFAULT_PRIORITY];

  const now = Date.now();
  const configured = orderedIds
    .map((id) => map.get(id))
    .filter((p): p is ResolvedAiProvider => Boolean(p));

  // Move any temporarily cooled-down provider behind healthy configured providers
  const healthy = configured.filter((p) => (providerCooldownUntil.get(p.id) ?? 0) <= now);
  const cooled = configured.filter((p) => (providerCooldownUntil.get(p.id) ?? 0) > now);
  return [...healthy, ...cooled];
}

export function selectProvidersForTask(
  options: { requireVision?: boolean } = {},
  env: NodeJS.ProcessEnv = process.env
): ResolvedAiProvider[] {
  const all = getConfiguredAiProviders(env);
  if (!options.requireVision) return all;
  return all.filter((p) => p.supportsVision);
}

export function isFailoverProviderError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /401|402|403|429|500|502|503|504|quota|rate.?limit|insufficient|credit|billing|overloaded|UNAVAILABLE|RESOURCE_EXHAUSTED|ETIMEDOUT|ECONNRESET|ECONNREFUSED|timeout|fetch failed/i.test(
    msg
  );
}

export function markProviderCooldown(
  id: AiProviderId,
  err: unknown,
  nowMs = Date.now()
): number {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const isBillingOrAuth = /401|402|403|insufficient|credit|billing|invalid.*key/i.test(msg);
  const isQuota = /429|RESOURCE_EXHAUSTED|quota/i.test(msg);
  const durationMs = isBillingOrAuth ? 15 * 60_000 : isQuota ? 5 * 60_000 : 60_000;
  const until = nowMs + durationMs;
  providerCooldownUntil.set(id, Math.max(providerCooldownUntil.get(id) ?? 0, until));
  return until;
}

export function resetProviderCooldownsForTest(): void {
  providerCooldownUntil.clear();
}

export function getAiProviderStatusSummary(env: NodeJS.ProcessEnv = process.env): {
  configured: boolean;
  mode: string;
  active_provider: AiProviderId | null;
  active_label: string | null;
  active_model: string | null;
  available_providers: Array<{ id: AiProviderId; label: string; model: string; vision: boolean }>;
} {
  const providers = getConfiguredAiProviders(env);
  const active = providers[0] || null;
  return {
    configured: providers.length > 0,
    mode: (env.AI_PROVIDER || "auto").trim().toLowerCase() || "auto",
    active_provider: active?.id ?? null,
    active_label: active?.label ?? null,
    active_model: active?.model ?? null,
    available_providers: providers.map((p) => ({
      id: p.id,
      label: p.label,
      model: p.model,
      vision: p.supportsVision,
    })),
  };
}

export function parseOpenAiSseLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === "[DONE]") return null;
  try {
    const parsed = JSON.parse(payload) as {
      choices?: Array<{ delta?: { content?: string | null } }>;
    };
    const content = parsed.choices?.[0]?.delta?.content;
    return typeof content === "string" && content.length > 0 ? content : null;
  } catch {
    return null;
  }
}

export function extractJsonObjectString(raw: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "{}";
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function buildProviderHeaders(provider: ResolvedAiProvider): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${provider.apiKey}`,
  };
  if (provider.id === "openrouter") {
    headers["HTTP-Referer"] = process.env.APP_URL?.trim() || "http://localhost:3000";
    headers["X-Title"] = "MerchantHQ";
  }
  return headers;
}

export async function callOpenAiCompatibleCompletion(params: {
  provider: ResolvedAiProvider;
  messages: OpenAiChatMessage[];
  modelOverride?: string;
  jsonMode?: boolean;
  tools?: OpenAiToolDefinition[];
  timeoutMs?: number;
}): Promise<{
  text: string;
  toolCalls: Array<{ id: string; name: string; arguments: string }>;
}> {
  const baseUrl = (params.provider.baseUrl || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, "");
  const model = params.modelOverride || params.provider.model;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 20_000);

  try {
    const bodyPayload: Record<string, unknown> = {
      model,
      messages: params.messages,
      stream: false,
    };
    if (params.jsonMode && params.provider.supportsJsonMode) {
      bodyPayload.response_format = { type: "json_object" };
    }
    if (params.tools && params.tools.length > 0) {
      bodyPayload.tools = params.tools;
      bodyPayload.tool_choice = "auto";
    }

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: buildProviderHeaders(params.provider),
      body: JSON.stringify(bodyPayload),
      signal: controller.signal,
    });

    if (!response.ok) {
      let detail = `${params.provider.label} API request failed (${response.status})`;
      try {
        const errJson = (await response.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) {
          detail = `${params.provider.label} (${response.status}): ${errJson.error.message}`;
        }
      } catch {
        // Ignore body parse error
      }
      throw new Error(detail);
    }

    const json = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id?: string;
            type?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
    };

    const msg = json.choices?.[0]?.message;
    const rawCalls = Array.isArray(msg?.tool_calls) ? msg!.tool_calls : [];
    const toolCalls = rawCalls
      .filter((c) => c?.function?.name)
      .map((c, idx) => ({
        id: c.id || `call_${idx}`,
        name: String(c.function!.name),
        arguments: String(c.function!.arguments || "{}"),
      }));

    return {
      text: typeof msg?.content === "string" ? msg.content : "",
      toolCalls,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function* streamOpenAiCompatibleCompletion(params: {
  provider: ResolvedAiProvider;
  messages: OpenAiChatMessage[];
  modelOverride?: string;
  timeoutMs?: number;
}): AsyncGenerator<string> {
  const baseUrl = (params.provider.baseUrl || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, "");
  const model = params.modelOverride || params.provider.model;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 45_000);

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: buildProviderHeaders(params.provider),
      body: JSON.stringify({
        model,
        messages: params.messages,
        stream: true,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      let detail = `${params.provider.label} stream failed (${response.status})`;
      try {
        const errJson = (await response.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) {
          detail = `${params.provider.label} (${response.status}): ${errJson.error.message}`;
        }
      } catch {
        // Ignore parse failure
      }
      throw new Error(detail);
    }

    if (!response.body) {
      throw new Error(`${params.provider.label} API returned an empty stream`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const text = parseOpenAiSseLine(line);
        if (text) yield text;
      }
    }

    if (buffer.trim()) {
      const text = parseOpenAiSseLine(buffer);
      if (text) yield text;
    }
  } finally {
    clearTimeout(timer);
  }
}
