import fs from "node:fs";
import path from "node:path";
import pino from "pino";
import QRCode from "qrcode";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type proto,
  type WASocket,
} from "@whiskeysockets/baileys";

export interface BaileysInboundPayload {
  tenantId: string;
  remoteJid: string;
  phone: string;
  customerName: string;
  text: string;
  imageBase64?: string;
  imageMimeType?: string;
}

export type BaileysInboundHandler = (
  payload: BaileysInboundPayload
) => Promise<void>;

interface BaileysTenantSession {
  tenantId: string;
  sock: WASocket | null;
  state: "open" | "connecting" | "close";
  qrBase64: string | null;
  qrUpdatedAt: number;
  pairingCode: string | null;
  businessPhone: string | null;
  lastError: string | null;
  stoppedByUser: boolean;
  connectingPromise: Promise<void> | null;
  remoteJidByDigits: Map<string, string>;
  seenMessageIds: Set<string>;
  sentBotMessageIds: Set<string>;
  recentSentTexts: Map<string, number>;
}

const sessions = new Map<string, BaileysTenantSession>();
let inboundHandler: BaileysInboundHandler | null = null;
const silentLogger = pino({ level: "silent" });

export function setBaileysInboundHandler(handler: BaileysInboundHandler): void {
  inboundHandler = handler;
}

export function getBaileysAuthDir(tenantId: string): string {
  const safe = tenantId.replace(/[^a-zA-Z0-9_-]/g, "") || "tenant";
  return path.resolve(process.cwd(), "data", "wa-baileys", safe);
}

export function normalizePhoneFromWaJid(jid: string | undefined | null): string {
  if (!jid) return "";
  const rawUser = jid.split("@")[0] || "";
  const phonePart = rawUser.split(":")[0] || "";
  const digits = phonePart.replace(/\D/g, "");
  if (digits.length < 6 || digits.length > 16) return "";
  return `+${digits}`;
}

export function extractBaileysInboundMessage(
  msg: proto.IWebMessageInfo,
  options?: {
    ownPhoneDigits?: string;
    ownLidUser?: string;
    sentBotMessageIds?: Set<string>;
    recentSentTexts?: Map<string, number>;
  }
): {
  messageId: string;
  remoteJid: string;
  phone: string;
  customerName: string;
  text: string;
  hasImage: boolean;
  imageMimeType: string;
  timestampMs: number;
} | null {
  const key = msg.key as
    | (proto.IMessageKey & { remoteJidAlt?: string })
    | undefined;
  if (!key) return null;

  const remoteJid = String(key.remoteJid || "").trim();
  const remoteUser = remoteJid.split("@")[0]?.split(":")[0] || "";
  const remoteDigits = remoteUser.replace(/\D/g, "");
  const altDigits = normalizePhoneFromWaJid(key.remoteJidAlt).replace(/\D/g, "");
  const isSelfChat =
    Boolean(
      options?.ownPhoneDigits &&
        (remoteDigits === options.ownPhoneDigits ||
          altDigits === options.ownPhoneDigits)
    ) ||
    Boolean(
      options?.ownLidUser &&
        remoteJid.endsWith("@lid") &&
        remoteUser === options.ownLidUser
    );

  if (key.fromMe) {
    if (!isSelfChat) return null;
    if (key.id && options?.sentBotMessageIds?.has(key.id)) return null;
  }
  if (
    !remoteJid ||
    remoteJid.endsWith("@g.us") ||
    remoteJid === "status@broadcast" ||
    remoteJid.endsWith("@newsletter")
  ) {
    return null;
  }

  const rawMsg = msg.message;
  if (!rawMsg) return null;

  const unwrapped =
    rawMsg.ephemeralMessage?.message ||
    rawMsg.viewOnceMessage?.message ||
    rawMsg.viewOnceMessageV2?.message ||
    rawMsg;

  if (!unwrapped) return null;

  const text = (
    unwrapped.conversation ||
    unwrapped.extendedTextMessage?.text ||
    unwrapped.imageMessage?.caption ||
    unwrapped.videoMessage?.caption ||
    unwrapped.documentMessage?.caption ||
    unwrapped.buttonsResponseMessage?.selectedDisplayText ||
    unwrapped.listResponseMessage?.title ||
    unwrapped.templateButtonReplyMessage?.selectedDisplayText ||
    ""
  ).trim();

  const hasImage = Boolean(unwrapped.imageMessage);
  const imageMimeType =
    unwrapped.imageMessage?.mimetype?.split(";")[0]?.trim() || "image/jpeg";

  if (!text && !hasImage) {
    return null;
  }

  // Skip bot echoes sent inside self-chat within the last 15 seconds
  if (key.fromMe && text && options?.recentSentTexts) {
    const sentAt = options.recentSentTexts.get(text);
    if (sentAt && Date.now() - sentAt < 15_000) {
      return null;
    }
  }

  // Baileys v7 may deliver @lid remoteJid alongside remoteJidAlt with @s.whatsapp.net phone
  const altPhone = normalizePhoneFromWaJid(key.remoteJidAlt);
  const directPhone = remoteJid.endsWith("@s.whatsapp.net")
    ? normalizePhoneFromWaJid(remoteJid)
    : "";
  const fallbackLidDigits = remoteJid.split("@")[0]?.replace(/\D/g, "") || "";
  const phone =
    (isSelfChat && options?.ownPhoneDigits
      ? `+${options.ownPhoneDigits}`
      : "") ||
    altPhone ||
    directPhone ||
    (fallbackLidDigits ? `+${fallbackLidDigits}` : remoteJid);

  const pushName =
    typeof msg.pushName === "string" && msg.pushName.trim()
      ? msg.pushName.trim()
      : phone;

  const rawTs = msg.messageTimestamp;
  const tsSeconds =
    typeof rawTs === "number"
      ? rawTs
      : rawTs && typeof rawTs === "object" && "toNumber" in rawTs
        ? (rawTs as { toNumber(): number }).toNumber()
        : Number(rawTs || 0);
  const timestampMs =
    tsSeconds > 1_000_000_000_000
      ? tsSeconds
      : tsSeconds > 0
        ? tsSeconds * 1000
        : Date.now();

  return {
    messageId: key.id || `${remoteJid}-${timestampMs}`,
    remoteJid,
    phone,
    customerName: pushName,
    text: text || "Payment screenshot",
    hasImage,
    imageMimeType,
    timestampMs,
  };
}

function getOrCreateSession(tenantId: string): BaileysTenantSession {
  let session = sessions.get(tenantId);
  if (!session) {
    session = {
      tenantId,
      sock: null,
      state: "close",
      qrBase64: null,
      qrUpdatedAt: 0,
      pairingCode: null,
      businessPhone: null,
      lastError: null,
      stoppedByUser: false,
      connectingPromise: null,
      remoteJidByDigits: new Map(),
      seenMessageIds: new Set(),
      sentBotMessageIds: new Set(),
      recentSentTexts: new Map(),
    };
    sessions.set(tenantId, session);
  }
  return session;
}

function rememberSeenId(session: BaileysTenantSession, id: string): boolean {
  if (session.seenMessageIds.has(id)) return false;
  session.seenMessageIds.add(id);
  if (session.seenMessageIds.size > 500) {
    const oldest = session.seenMessageIds.values().next().value;
    if (oldest) session.seenMessageIds.delete(oldest);
  }
  return true;
}

async function openSocketForTenant(
  tenantId: string,
  callbacks?: {
    onConnected?: (businessPhone: string | null) => void;
    onDisconnected?: (loggedOut: boolean) => void;
  },
  options?: {
    pairingPhoneDigits?: string;
    forceRestart?: boolean;
  }
): Promise<void> {
  const session = getOrCreateSession(tenantId);
  if (session.connectingPromise && !options?.forceRestart) {
    return session.connectingPromise;
  }

  const run = (async () => {
    session.stoppedByUser = false;
    session.state = "connecting";
    session.lastError = null;
    session.qrBase64 = null;
    session.qrUpdatedAt = 0;
    session.pairingCode = null;

    const authDir = getBaileysAuthDir(tenantId);
    if (options?.forceRestart) {
      const existingCredsPath = path.join(authDir, "creds.json");
      if (fs.existsSync(existingCredsPath)) {
        try {
          const raw = JSON.parse(fs.readFileSync(existingCredsPath, "utf8")) as {
            registered?: boolean;
          };
          if (!raw.registered) {
            fs.rmSync(authDir, { recursive: true, force: true });
          }
        } catch {
          fs.rmSync(authDir, { recursive: true, force: true });
        }
      }
    }
    fs.mkdirSync(authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    if (session.sock) {
      try {
        session.sock.end(undefined);
      } catch {
        // Ignore cleanup errors on stale socket
      }
      session.sock = null;
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: silentLogger,
      browser: Browsers.macOS("Chrome"),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
    });
    session.sock = sock;

    let pairingCodeRequested = false;

    sock.ev.on("creds.update", () => {
      void saveCreds().catch(() => undefined);
    });

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        try {
          const dataUrl = await QRCode.toDataURL(qr, {
            margin: 2,
            width: 320,
          });
          session.qrBase64 = dataUrl.replace(/^data:image\/png;base64,/, "");
          session.qrUpdatedAt = Date.now();
          session.state = "connecting";
        } catch {
          // Ignore QR PNG encode error
        }

        if (
          options?.pairingPhoneDigits &&
          !pairingCodeRequested &&
          !state.creds?.registered
        ) {
          pairingCodeRequested = true;
          try {
            const code = await sock.requestPairingCode(
              options.pairingPhoneDigits
            );
            session.pairingCode = code;
          } catch (pairErr) {
            session.lastError =
              pairErr instanceof Error
                ? pairErr.message
                : "Could not generate WhatsApp pairing code for this number.";
          }
        }
      }

      if (connection === "open") {
        session.state = "open";
        session.qrBase64 = null;
        session.pairingCode = null;
        session.lastError = null;
        const phone =
          normalizePhoneFromWaJid(sock.user?.id) ||
          normalizePhoneFromWaJid(state.creds?.me?.id) ||
          null;
        session.businessPhone = phone;
        callbacks?.onConnected?.(phone);
      } else if (connection === "close") {
        const errObj = lastDisconnect?.error as
          | { output?: { statusCode?: number }; message?: string }
          | undefined;
        const statusCode = errObj?.output?.statusCode;
        const loggedOut =
          statusCode === DisconnectReason.loggedOut ||
          statusCode === DisconnectReason.forbidden ||
          statusCode === DisconnectReason.multideviceMismatch;

        session.sock = null;

        if (session.stoppedByUser) {
          session.state = "close";
          session.qrBase64 = null;
          session.pairingCode = null;
          return;
        }

        if (loggedOut) {
          session.state = "close";
          session.qrBase64 = null;
          session.pairingCode = null;
          session.businessPhone = null;
          session.lastError =
            "WhatsApp Web session was logged out from your phone.";
          fs.rmSync(authDir, { recursive: true, force: true });
          callbacks?.onDisconnected?.(true);
          return;
        }

        // WhatsApp frequently emits restartRequired (515) immediately after scanning QR
        const shouldReconnect =
          statusCode === DisconnectReason.restartRequired ||
          Boolean(state.creds?.registered);

        if (shouldReconnect) {
          session.state = "connecting";
          setTimeout(() => {
            if (!session.stoppedByUser && !session.sock) {
              void openSocketForTenant(tenantId, callbacks).catch(() => undefined);
            }
          }, 1200);
        } else {
          session.state = "close";
          session.qrBase64 = null;
          session.pairingCode = null;
          session.lastError =
            errObj?.message ||
            "WhatsApp QR pairing timed out. Click Show QR Code to retry.";
          callbacks?.onDisconnected?.(false);
        }
      }
    });

    sock.ev.on("messages.upsert", async (upsert) => {
      if (upsert.type !== "notify" || !inboundHandler) return;
      const ownPhoneDigits = (
        session.businessPhone ||
        normalizePhoneFromWaJid(sock.user?.id) ||
        normalizePhoneFromWaJid(state.creds?.me?.id) ||
        ""
      ).replace(/\D/g, "");
      const rawOwnLid = (sock.user as { lid?: string } | undefined)?.lid || "";
      const ownLidUser = rawOwnLid.split("@")[0]?.split(":")[0] || "";

      for (const msg of upsert.messages) {
        const extracted = extractBaileysInboundMessage(msg, {
          ownPhoneDigits: ownPhoneDigits || undefined,
          ownLidUser: ownLidUser || undefined,
          sentBotMessageIds: session.sentBotMessageIds,
          recentSentTexts: session.recentSentTexts,
        });
        if (!extracted) continue;
        // Skip historical sync messages older than 2 minutes
        if (Date.now() - extracted.timestampMs > 120_000) continue;
        if (!rememberSeenId(session, extracted.messageId)) continue;

        const phoneDigits = extracted.phone.replace(/\D/g, "");
        if (phoneDigits) {
          session.remoteJidByDigits.set(phoneDigits, extracted.remoteJid);
        }

        let imageBase64: string | undefined;
        if (extracted.hasImage) {
          try {
            const buf = await downloadMediaMessage(
              msg,
              "buffer",
              {},
              {
                logger: silentLogger,
                reuploadRequest: sock.updateMediaMessage,
              }
            );
            if (Buffer.isBuffer(buf) && buf.length > 0) {
              imageBase64 = buf.toString("base64");
            }
          } catch {
            // Proceed with caption if media download fails
          }
        }

        await inboundHandler({
          tenantId,
          remoteJid: extracted.remoteJid,
          phone: extracted.phone,
          customerName: extracted.customerName,
          text: extracted.text,
          imageBase64,
          imageMimeType: extracted.imageMimeType,
        }).catch((err) => {
          console.error(
            `[wa-baileys] inbound error tenant=${tenantId}:`,
            err instanceof Error ? err.message : err
          );
        });
      }
    });
  })();

  session.connectingPromise = run;
  try {
    await run;
  } finally {
    session.connectingPromise = null;
  }
}

export async function createOrConnectBaileysQR(
  tenantId: string,
  callbacks?: {
    onConnected?: (businessPhone: string | null) => void;
    onDisconnected?: (loggedOut: boolean) => void;
  },
  options?: {
    pairingPhone?: string;
    forceRefresh?: boolean;
  }
): Promise<{
  qrcode: string | null;
  pairingCode: string | null;
  state: "open" | "connecting" | "close";
  is_connected: boolean;
  businessPhone: string | null;
  error?: string | null;
}> {
  const session = getOrCreateSession(tenantId);
  if (session.state === "open" && session.sock) {
    return {
      qrcode: null,
      pairingCode: null,
      state: "open",
      is_connected: true,
      businessPhone: session.businessPhone,
    };
  }

  const pairingDigits = options?.pairingPhone
    ? options.pairingPhone.replace(/\D/g, "")
    : "";

  // Reuse active QR if generated within last 20 seconds and no pairing phone or refresh was requested
  if (
    !options?.forceRefresh &&
    !pairingDigits &&
    session.state === "connecting" &&
    session.sock &&
    session.qrBase64 &&
    Date.now() - session.qrUpdatedAt < 20_000
  ) {
    return {
      qrcode: session.qrBase64,
      pairingCode: session.pairingCode,
      state: "connecting",
      is_connected: false,
      businessPhone: null,
    };
  }

  await openSocketForTenant(tenantId, callbacks, {
    pairingPhoneDigits:
      pairingDigits.length >= 7 && pairingDigits.length <= 15
        ? pairingDigits
        : undefined,
    forceRestart: Boolean(options?.forceRefresh || pairingDigits),
  });

  // Wait up to 12 seconds for QR + optional pairing code, or immediate open connection
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    if (session.state === "open") {
      return {
        qrcode: null,
        pairingCode: null,
        state: "open",
        is_connected: true,
        businessPhone: session.businessPhone,
      };
    }
    if (pairingDigits) {
      if (session.pairingCode) {
        return {
          qrcode: session.qrBase64,
          pairingCode: session.pairingCode,
          state: "connecting",
          is_connected: false,
          businessPhone: null,
        };
      }
    } else if (session.qrBase64) {
      return {
        qrcode: session.qrBase64,
        pairingCode: session.pairingCode,
        state: "connecting",
        is_connected: false,
        businessPhone: null,
      };
    }
    if (session.state === "close" && session.lastError) {
      return {
        qrcode: null,
        pairingCode: null,
        state: "close",
        is_connected: false,
        businessPhone: null,
        error: session.lastError,
      };
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  return {
    qrcode: session.qrBase64,
    pairingCode: session.pairingCode,
    state: session.state,
    is_connected: session.state === "open",
    businessPhone: session.businessPhone,
    error: session.lastError,
  };
}

export function getBaileysConnectionStatus(tenantId: string): {
  instance_exists: boolean;
  is_connected: boolean;
  state: "open" | "connecting" | "close" | "not_found";
  qrcode: string | null;
  pairingCode: string | null;
  businessPhone: string | null;
  lastError: string | null;
} {
  const session = sessions.get(tenantId);
  if (!session) {
    const hasSavedCreds = fs.existsSync(
      path.join(getBaileysAuthDir(tenantId), "creds.json")
    );
    return {
      instance_exists: hasSavedCreds,
      is_connected: false,
      state: hasSavedCreds ? "close" : "not_found",
      qrcode: null,
      pairingCode: null,
      businessPhone: null,
      lastError: null,
    };
  }
  return {
    instance_exists: true,
    is_connected: session.state === "open",
    state: session.state,
    qrcode: session.qrBase64,
    pairingCode: session.pairingCode,
    businessPhone: session.businessPhone,
    lastError: session.lastError,
  };
}

function resolveLocalImageBuffer(mediaUrl: string): Buffer | null {
  const cleanUrl = mediaUrl.split("?")[0].trim();
  if (!cleanUrl.startsWith("/src/assets/images/")) {
    return null;
  }
  const filename = path.basename(cleanUrl);
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return null;
  const assetsDir = path.resolve(process.cwd(), "src", "assets", "images");
  const resolved = path.resolve(assetsDir, filename);
  if (!resolved.startsWith(assetsDir + path.sep) || !fs.existsSync(resolved)) {
    return null;
  }
  return fs.readFileSync(resolved);
}

export async function sendBaileysMessage(params: {
  tenantId: string;
  phone: string;
  remoteJid?: string;
  text: string;
  mediaUrl?: string | null;
  mediaBuffer?: Buffer | null;
}): Promise<{ sent: boolean; messageId?: string; detail?: string }> {
  const session = sessions.get(params.tenantId);
  if (!session?.sock || session.state !== "open") {
    return {
      sent: false,
      detail: "WhatsApp QR session is not connected right now.",
    };
  }

  const digits = params.phone.replace(/\D/g, "");
  const targetJid =
    params.remoteJid ||
    (digits ? session.remoteJidByDigits.get(digits) : undefined) ||
    (digits ? `${digits}@s.whatsapp.net` : "");

  if (!targetJid) {
    return { sent: false, detail: "Missing recipient WhatsApp number" };
  }

  const recordBotSent = (
    sentRes: { key?: { id?: string | null } } | undefined,
    sentText: string
  ): { sent: true; messageId?: string } => {
    const cleanText = sentText.trim();
    if (cleanText) {
      session.recentSentTexts.set(cleanText, Date.now());
      if (session.recentSentTexts.size > 100) {
        const oldest = session.recentSentTexts.keys().next().value;
        if (oldest) session.recentSentTexts.delete(oldest);
      }
    }
    const id = sentRes?.key?.id || undefined;
    if (id) {
      session.sentBotMessageIds.add(id);
      if (session.sentBotMessageIds.size > 500) {
        const oldest = session.sentBotMessageIds.values().next().value;
        if (oldest) session.sentBotMessageIds.delete(oldest);
      }
    }
    return { sent: true, ...(id ? { messageId: id } : {}) };
  };

  try {
    if (params.mediaBuffer && params.mediaBuffer.length > 0) {
      const sentRes = await session.sock.sendMessage(targetJid, {
        image: params.mediaBuffer,
        caption: params.text,
      });
      return recordBotSent(sentRes, params.text);
    }

    if (params.mediaUrl) {
      if (/^data:image\/svg\+xml;base64,(.+)$/i.test(params.mediaUrl)) {
        const svgMatch = params.mediaUrl.match(/^data:image\/svg\+xml;base64,(.+)$/i);
        const svgText = svgMatch ? Buffer.from(svgMatch[1], "base64").toString("utf8") : "";
        const labelMatch = svgText.match(/aria-label="([^"]+)"/i);
        const qrText = labelMatch?.[1] || "MerchantHQ Payment QR";
        const pngBuf = await QRCode.toBuffer(qrText, { width: 420, margin: 3 });
        const sentRes = await session.sock.sendMessage(targetJid, {
          image: pngBuf,
          caption: params.text,
        });
        return recordBotSent(sentRes, params.text);
      }

      const localBuf = resolveLocalImageBuffer(params.mediaUrl);
      if (localBuf && localBuf.length > 0) {
        const sentRes = await session.sock.sendMessage(targetJid, {
          image: localBuf,
          caption: params.text,
        });
        return recordBotSent(sentRes, params.text);
      }

      const dataMatch = params.mediaUrl.match(
        /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/
      );
      if (dataMatch) {
        const buffer = Buffer.from(dataMatch[2], "base64");
        const sentRes = await session.sock.sendMessage(targetJid, {
          image: buffer,
          caption: params.text,
        });
        return recordBotSent(sentRes, params.text);
      }
      if (/^https?:\/\//i.test(params.mediaUrl)) {
        const sentRes = await session.sock.sendMessage(targetJid, {
          image: { url: params.mediaUrl },
          caption: params.text,
        });
        return recordBotSent(sentRes, params.text);
      }
    }

    const sentRes = await session.sock.sendMessage(targetJid, { text: params.text });
    return recordBotSent(sentRes, params.text);
  } catch (err) {
    return {
      sent: false,
      detail:
        err instanceof Error ? err.message : "Failed to send WhatsApp message",
    };
  }
}

export async function disconnectBaileysSession(
  tenantId: string
): Promise<void> {
  const session = sessions.get(tenantId);
  if (session) {
    session.stoppedByUser = true;
    session.state = "close";
    session.qrBase64 = null;
    session.pairingCode = null;
    session.businessPhone = null;
    if (session.sock) {
      try {
        await session.sock.logout();
      } catch {
        try {
          session.sock.end(undefined);
        } catch {
          // Ignore close error
        }
      }
      session.sock = null;
    }
    sessions.delete(tenantId);
  }
  const authDir = getBaileysAuthDir(tenantId);
  fs.rmSync(authDir, { recursive: true, force: true });
}

export function resumePersistedBaileysSessions(
  tenantIds: string[],
  callbacksForTenant: (tenantId: string) => {
    onConnected?: (businessPhone: string | null) => void;
    onDisconnected?: (loggedOut: boolean) => void;
  }
): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  for (const tid of tenantIds) {
    const credsPath = path.join(getBaileysAuthDir(tid), "creds.json");
    if (fs.existsSync(credsPath)) {
      void openSocketForTenant(tid, callbacksForTenant(tid)).catch(() => undefined);
    }
  }
}
