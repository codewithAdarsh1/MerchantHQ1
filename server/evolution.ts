export interface EvolutionConfig {
  baseUrl: string;
  apiKey: string;
  webhookSecret: string | null;
}

export interface NormalizedEvolutionState {
  instance_exists: boolean;
  is_connected: boolean;
  state: "open" | "connecting" | "close" | "not_found";
}

export type ParsedEvolutionWebhookEvent =
  | {
      kind: "message";
      instanceName: string | null;
      remoteJid: string;
      phone: string;
      customerName: string;
      text: string;
      imageBase64?: string;
      imageMimeType?: string;
    }
  | {
      kind: "outbound_sync";
      instanceName: string | null;
      remoteJid: string;
      phone: string;
      customerName: string;
      text: string;
    }
  | {
      kind: "connection";
      instanceName: string | null;
      state: "open" | "connecting" | "close";
    }
  | {
      kind: "ignored";
      reason: string;
    };

export function getEvolutionConfig(): EvolutionConfig | null {
  const rawUrl = process.env.EVOLUTION_API_URL?.trim();
  const apiKey = process.env.EVOLUTION_API_KEY?.trim();
  if (!rawUrl || !apiKey) {
    return null;
  }
  const baseUrl = rawUrl.replace(/\/+$/, "");
  const webhookSecret = process.env.EVOLUTION_WEBHOOK_SECRET?.trim() || null;
  return { baseUrl, apiKey, webhookSecret };
}

export function getTenantInstanceName(tenantId: string): string {
  const safe = tenantId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12) || "store";
  return `merchanthq-${safe}`;
}

export function stripDataUriPrefix(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/);
  return match ? match[1] : trimmed;
}

export function extractQrCodeFromEvolutionResponse(payload: unknown): {
  qrcode: string | null;
  pairingCode: string | null;
} {
  if (!payload || typeof payload !== "object") {
    return { qrcode: null, pairingCode: null };
  }
  const obj = payload as Record<string, unknown>;
  const nestedQr =
    obj.qrcode && typeof obj.qrcode === "object"
      ? (obj.qrcode as Record<string, unknown>)
      : null;
  const nestedData =
    obj.data && typeof obj.data === "object"
      ? (obj.data as Record<string, unknown>)
      : null;

  const candidateQr =
    (typeof obj.base64 === "string" && obj.base64) ||
    (nestedQr && typeof nestedQr.base64 === "string" && nestedQr.base64) ||
    (nestedQr && typeof nestedQr.code === "string" && nestedQr.code) ||
    (typeof obj.qrcode === "string" && obj.qrcode) ||
    (typeof obj.qrCode === "string" && obj.qrCode) ||
    (nestedData && typeof nestedData.base64 === "string" && nestedData.base64) ||
    (nestedData && typeof nestedData.qrcode === "string" && nestedData.qrcode) ||
    null;

  const candidatePairing =
    (typeof obj.pairingCode === "string" && obj.pairingCode) ||
    (nestedQr && typeof nestedQr.pairingCode === "string" && nestedQr.pairingCode) ||
    null;

  const cleanedQr =
    candidateQr && candidateQr.trim().length > 20
      ? stripDataUriPrefix(candidateQr)
      : null;

  return {
    qrcode: cleanedQr,
    pairingCode: candidatePairing ? candidatePairing.trim() : null,
  };
}

export function normalizeEvolutionState(payload: unknown): NormalizedEvolutionState {
  if (!payload || typeof payload !== "object") {
    return { instance_exists: false, is_connected: false, state: "not_found" };
  }
  const obj = payload as Record<string, unknown>;
  const instanceObj =
    obj.instance && typeof obj.instance === "object"
      ? (obj.instance as Record<string, unknown>)
      : null;
  const rawObj =
    obj.raw && typeof obj.raw === "object"
      ? (obj.raw as Record<string, unknown>)
      : null;
  const rawInstance =
    rawObj?.instance && typeof rawObj.instance === "object"
      ? (rawObj.instance as Record<string, unknown>)
      : null;

  const rawState = String(
    instanceObj?.state ?? obj.state ?? rawInstance?.state ?? ""
  )
    .trim()
    .toLowerCase();

  if (rawState === "open" || rawState === "connected") {
    return { instance_exists: true, is_connected: true, state: "open" };
  }
  if (rawState === "connecting" || rawState === "qr" || rawState === "pairing") {
    return { instance_exists: true, is_connected: false, state: "connecting" };
  }
  if (rawState === "close" || rawState === "closed" || rawState === "disconnected") {
    return { instance_exists: true, is_connected: false, state: "close" };
  }
  return { instance_exists: false, is_connected: false, state: "not_found" };
}

export function formatWhatsAppPhoneFromJid(remoteJid: string): string {
  const base = remoteJid.split("@")[0] || "";
  const digits = base.replace(/\D/g, "");
  if (!digits) return "";
  return `+${digits}`;
}

function extractMessageText(messageObj: Record<string, unknown>): string {
  if (typeof messageObj.conversation === "string") {
    return messageObj.conversation.trim();
  }
  const extended =
    messageObj.extendedTextMessage && typeof messageObj.extendedTextMessage === "object"
      ? (messageObj.extendedTextMessage as Record<string, unknown>)
      : null;
  if (extended && typeof extended.text === "string") {
    return extended.text.trim();
  }
  const imageMsg =
    messageObj.imageMessage && typeof messageObj.imageMessage === "object"
      ? (messageObj.imageMessage as Record<string, unknown>)
      : null;
  if (imageMsg && typeof imageMsg.caption === "string") {
    return imageMsg.caption.trim();
  }
  const docMsg =
    messageObj.documentMessage && typeof messageObj.documentMessage === "object"
      ? (messageObj.documentMessage as Record<string, unknown>)
      : null;
  if (docMsg && typeof docMsg.caption === "string") {
    return docMsg.caption.trim();
  }
  return "";
}

function extractImagePayload(
  msgEntry: Record<string, unknown>,
  msgContent: Record<string, unknown>
): { imageBase64: string; imageMimeType: string } | null {
  const imageMsg =
    msgContent.imageMessage && typeof msgContent.imageMessage === "object"
      ? (msgContent.imageMessage as Record<string, unknown>)
      : null;

  const rawBase64 =
    (typeof msgEntry.base64 === "string" && msgEntry.base64) ||
    (imageMsg && typeof imageMsg.base64 === "string" && imageMsg.base64) ||
    (typeof msgContent.base64 === "string" && msgContent.base64) ||
    null;

  if (!rawBase64 || rawBase64.trim().length < 16) {
    return null;
  }

  const trimmed = rawBase64.trim();
  const dataUriMatch = trimmed.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  const mimeFromMsg =
    imageMsg && typeof imageMsg.mimetype === "string" && imageMsg.mimetype.startsWith("image/")
      ? imageMsg.mimetype.split(";")[0].trim()
      : "image/jpeg";

  return {
    imageBase64: dataUriMatch ? dataUriMatch[2] : trimmed,
    imageMimeType: dataUriMatch ? dataUriMatch[1] : mimeFromMsg,
  };
}

export function parseEvolutionWebhookPayload(
  body: unknown
): ParsedEvolutionWebhookEvent {
  if (!body || typeof body !== "object") {
    return { kind: "ignored", reason: "empty_payload" };
  }
  const payload = body as Record<string, unknown>;
  const rawEvent = String(payload.event || "").trim().toLowerCase();
  const instanceName =
    typeof payload.instance === "string" ? payload.instance.trim() : null;

  if (
    rawEvent === "connection.update" ||
    rawEvent === "connection_update"
  ) {
    const data =
      payload.data && typeof payload.data === "object"
        ? (payload.data as Record<string, unknown>)
        : payload;
    const normalized = normalizeEvolutionState(data);
    if (normalized.state === "not_found") {
      return { kind: "ignored", reason: "unknown_connection_state" };
    }
    return {
      kind: "connection",
      instanceName,
      state: normalized.state,
    };
  }

  if (
    rawEvent === "messages.upsert" ||
    rawEvent === "messages_upsert" ||
    (!rawEvent && payload.data && typeof payload.data === "object")
  ) {
    const dataRaw = Array.isArray(payload.data) ? payload.data[0] : payload.data;
    if (!dataRaw || typeof dataRaw !== "object") {
      return { kind: "ignored", reason: "missing_message_data" };
    }
    const msgEntry = dataRaw as Record<string, unknown>;
    const key =
      msgEntry.key && typeof msgEntry.key === "object"
        ? (msgEntry.key as Record<string, unknown>)
        : null;
    if (!key) {
      return { kind: "ignored", reason: "missing_key" };
    }
    const isFromMe = key.fromMe === true;
    const remoteJid = String(key.remoteJid || "").trim();
    if (
      !remoteJid ||
      remoteJid.endsWith("@g.us") ||
      remoteJid === "status@broadcast"
    ) {
      return { kind: "ignored", reason: "non_direct_chat" };
    }
    const msgContent =
      msgEntry.message && typeof msgEntry.message === "object"
        ? (msgEntry.message as Record<string, unknown>)
        : null;
    if (!msgContent) {
      return { kind: "ignored", reason: "no_message_body" };
    }
    const text = extractMessageText(msgContent);
    const phone = formatWhatsAppPhoneFromJid(remoteJid);
    const pushName =
      typeof msgEntry.pushName === "string" && msgEntry.pushName.trim()
        ? msgEntry.pushName.trim()
        : phone || "WhatsApp Customer";

    if (isFromMe) {
      if (!text) {
        return { kind: "ignored", reason: "from_me_empty" };
      }
      return {
        kind: "outbound_sync",
        instanceName,
        remoteJid,
        phone,
        customerName: pushName,
        text,
      };
    }

    const image = extractImagePayload(msgEntry, msgContent);
    if (!text && !image) {
      return { kind: "ignored", reason: "empty_text" };
    }

    return {
      kind: "message",
      instanceName,
      remoteJid,
      phone,
      customerName: pushName,
      text: text || "Payment screenshot",
      ...(image ? image : {}),
    };
  }

  return { kind: "ignored", reason: `unhandled_event:${rawEvent || "none"}` };
}

async function evolutionRequest(
  config: EvolutionConfig,
  path: string,
  init: RequestInit = {}
): Promise<{ status: number; data: unknown }> {
  const response = await fetch(`${config.baseUrl}${path}`, {
    ...init,
    signal: AbortSignal.timeout(12_000),
    headers: {
      "Content-Type": "application/json",
      apikey: config.apiKey,
      ...(init.headers || {}),
    },
  });
  let data: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { rawText: text };
    }
  }
  return { status: response.status, data };
}

export async function configureEvolutionWebhook(
  config: EvolutionConfig,
  params: { instanceName: string; webhookUrl: string }
): Promise<void> {
  const webhookBody = {
    enabled: true,
    url: params.webhookUrl,
    webhookByEvents: false,
    webhookBase64: true,
    events: ["MESSAGES_UPSERT", "CONNECTION_UPDATE"],
    ...(config.webhookSecret
      ? { headers: { "x-evolution-webhook-secret": config.webhookSecret } }
      : {}),
  };

  // Evolution v2 accepts /webhook/set/:instance with { webhook: ... } or flat body; v1 uses /webhook/set/:instance flat
  const v2Attempt = await evolutionRequest(
    config,
    `/webhook/set/${encodeURIComponent(params.instanceName)}`,
    {
      method: "POST",
      body: JSON.stringify({ webhook: webhookBody }),
    }
  );
  if (v2Attempt.status >= 400) {
    await evolutionRequest(
      config,
      `/webhook/set/${encodeURIComponent(params.instanceName)}`,
      {
        method: "POST",
        body: JSON.stringify(webhookBody),
      }
    );
  }
}

export async function fetchEvolutionConnectionState(
  config: EvolutionConfig,
  instanceName: string
): Promise<NormalizedEvolutionState> {
  const resp = await evolutionRequest(
    config,
    `/instance/connectionState/${encodeURIComponent(instanceName)}`,
    { method: "GET" }
  );
  if (resp.status === 404) {
    return { instance_exists: false, is_connected: false, state: "not_found" };
  }
  if (resp.status >= 400) {
    throw new Error(`Evolution API status check failed (${resp.status})`);
  }
  return normalizeEvolutionState(resp.data);
}

export async function createOrConnectEvolutionInstance(
  config: EvolutionConfig,
  params: { instanceName: string; webhookUrl: string }
): Promise<{
  qrcode: string | null;
  pairingCode: string | null;
  state: NormalizedEvolutionState;
}> {
  const createBody: Record<string, unknown> = {
    instanceName: params.instanceName,
    qrcode: true,
    integration: "WHATSAPP-BAILEYS",
    webhook: {
      url: params.webhookUrl,
      byEvents: false,
      base64: true,
      events: ["MESSAGES_UPSERT", "CONNECTION_UPDATE"],
      ...(config.webhookSecret
        ? { headers: { "x-evolution-webhook-secret": config.webhookSecret } }
        : {}),
    },
  };

  const created = await evolutionRequest(config, "/instance/create", {
    method: "POST",
    body: JSON.stringify(createBody),
  });

  if (created.status >= 200 && created.status < 300) {
    const qrInfo = extractQrCodeFromEvolutionResponse(created.data);
    if (qrInfo.qrcode) {
      return {
        ...qrInfo,
        state: { instance_exists: true, is_connected: false, state: "connecting" },
      };
    }
  }

  // Instance may already exist or create did not return QR immediately -> call /instance/connect
  const connectResp = await evolutionRequest(
    config,
    `/instance/connect/${encodeURIComponent(params.instanceName)}`,
    { method: "GET" }
  );

  // Ensure webhook stays attached to our live endpoint
  await configureEvolutionWebhook(config, {
    instanceName: params.instanceName,
    webhookUrl: params.webhookUrl,
  }).catch(() => undefined);

  if (connectResp.status >= 400) {
    throw new Error(
      `Evolution API failed to generate QR code (${connectResp.status})`
    );
  }

  const state = normalizeEvolutionState(connectResp.data);
  const qrInfo = extractQrCodeFromEvolutionResponse(connectResp.data);
  return {
    ...qrInfo,
    state:
      state.state === "not_found"
        ? { instance_exists: true, is_connected: false, state: "connecting" }
        : state,
  };
}

export async function sendEvolutionTextMessage(
  config: EvolutionConfig,
  params: { instanceName: string; number: string; text: string }
): Promise<{ sent: boolean; detail?: string }> {
  const cleanNumber = params.number.replace(/\D/g, "");
  if (!cleanNumber || !params.text.trim()) {
    return { sent: false, detail: "Missing recipient phone number or text" };
  }

  const resp = await evolutionRequest(
    config,
    `/message/sendText/${encodeURIComponent(params.instanceName)}`,
    {
      method: "POST",
      body: JSON.stringify({
        number: cleanNumber,
        text: params.text,
        delay: 600,
      }),
    }
  );

  if (resp.status >= 200 && resp.status < 300) {
    return { sent: true };
  }
  return {
    sent: false,
    detail: `Evolution sendText returned status ${resp.status}`,
  };
}

export async function sendEvolutionMediaMessage(
  config: EvolutionConfig,
  params: {
    instanceName: string;
    number: string;
    media: string;
    caption: string;
    fileName?: string;
  }
): Promise<{ sent: boolean; detail?: string }> {
  const cleanNumber = params.number.replace(/\D/g, "");
  if (!cleanNumber || !params.media.trim()) {
    return { sent: false, detail: "Missing recipient phone number or media" };
  }

  // WhatsApp/Evolution media supports raster formats (PNG/JPEG/WebP); SVG falls back to text message
  const isSvg = /^data:image\/svg\+xml/i.test(params.media.trim());
  if (isSvg) {
    return sendEvolutionTextMessage(config, {
      instanceName: params.instanceName,
      number: cleanNumber,
      text: params.caption,
    });
  }

  const mimeMatch = params.media.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  const mimetype = mimeMatch ? mimeMatch[1] : "image/png";
  const mediaPayload = mimeMatch ? mimeMatch[2] : params.media;

  const resp = await evolutionRequest(
    config,
    `/message/sendMedia/${encodeURIComponent(params.instanceName)}`,
    {
      method: "POST",
      body: JSON.stringify({
        number: cleanNumber,
        mediatype: "image",
        mimetype,
        caption: params.caption,
        media: mediaPayload,
        fileName: params.fileName || "payment-qr.png",
      }),
    }
  );

  if (resp.status >= 200 && resp.status < 300) {
    return { sent: true };
  }

  // Fallback to text caption if Evolution instance rejected binary media
  return sendEvolutionTextMessage(config, {
    instanceName: params.instanceName,
    number: cleanNumber,
    text: params.caption,
  });
}

export async function logoutAndDeleteEvolutionInstance(
  config: EvolutionConfig,
  instanceName: string
): Promise<void> {
  await evolutionRequest(
    config,
    `/instance/logout/${encodeURIComponent(instanceName)}`,
    { method: "DELETE" }
  ).catch(() => undefined);

  await evolutionRequest(
    config,
    `/instance/delete/${encodeURIComponent(instanceName)}`,
    { method: "DELETE" }
  ).catch(() => undefined);
}
