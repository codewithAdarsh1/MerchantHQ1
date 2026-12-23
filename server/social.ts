import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { resolvePersistentSecret } from "./server-secret.ts";
import type {
  PosterRecord,
  SocialAccountRecord,
  SocialPlatform,
} from "./types.ts";

const META_GRAPH_VERSION = "v22.0";

function resolveEncryptionKey(): Buffer {
  return crypto
    .createHash("sha256")
    .update(resolvePersistentSecret(true))
    .digest();
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", resolveEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted token format");
  }
  const [ivStr, tagStr, dataStr] = parts;
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    resolveEncryptionKey(),
    Buffer.from(ivStr, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagStr, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataStr, "base64url")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

interface OAuthStatePayload {
  tenantId: string;
  provider: "meta" | "linkedin";
  origin: string;
  nonce: string;
  exp: number;
}

const usedOAuthNonces = new Set<string>();

export function createOAuthStateToken(params: {
  tenantId: string;
  provider: "meta" | "linkedin";
  origin: string;
}): string {
  const payload: OAuthStatePayload = {
    tenantId: params.tenantId,
    provider: params.provider,
    origin: params.origin,
    nonce: crypto.randomUUID(),
    exp: Date.now() + 10 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", resolveEncryptionKey())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyOAuthStateToken(
  state: string,
  expectedProvider: "meta" | "linkedin"
): OAuthStatePayload | null {
  try {
    const parts = state.split(".");
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac("sha256", resolveEncryptionKey())
      .update(encoded)
      .digest("base64url");
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (
      sigBuf.length !== expBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expBuf)
    ) {
      return null;
    }
    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as OAuthStatePayload;
    if (
      !payload ||
      payload.provider !== expectedProvider ||
      typeof payload.exp !== "number" ||
      payload.exp < Date.now() ||
      !payload.tenantId ||
      !payload.nonce ||
      usedOAuthNonces.has(payload.nonce)
    ) {
      return null;
    }
    usedOAuthNonces.add(payload.nonce);
    if (usedOAuthNonces.size > 5000) {
      usedOAuthNonces.clear();
    }
    return payload;
  } catch {
    return null;
  }
}

export async function resolvePosterRasterBuffer(
  poster: PosterRecord,
  rootDir: string
): Promise<{
  buffer: Buffer;
  mimeType: "image/png" | "image/jpeg";
  ext: "png" | "jpg";
} | null> {
  if (poster.svg_markup && poster.svg_markup.trim()) {
    const resvg = new Resvg(poster.svg_markup, {
      fitTo: { mode: "width", value: 1200 },
    });
    const pngData = resvg.render().asPng();
    return {
      buffer: Buffer.from(pngData),
      mimeType: "image/png",
      ext: "png",
    };
  }

  const imageUrl = (poster.image_url || "").trim();
  const dataMatch = imageUrl.match(/^data:(image\/(?:png|jpeg|jpg));base64,(.+)$/i);
  if (dataMatch) {
    const isPng = dataMatch[1].toLowerCase().includes("png");
    return {
      buffer: Buffer.from(dataMatch[2], "base64"),
      mimeType: isPng ? "image/png" : "image/jpeg",
      ext: isPng ? "png" : "jpg",
    };
  }

  if (imageUrl.startsWith("/src/assets/images/")) {
    const filename = path.basename(imageUrl.split("?")[0]);
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
      return null;
    }
    const assetsDir = path.resolve(rootDir, "src", "assets", "images");
    const resolved = path.resolve(assetsDir, filename);
    if (!resolved.startsWith(assetsDir + path.sep) || !fs.existsSync(resolved)) {
      return null;
    }
    const buffer = fs.readFileSync(resolved);
    const isPng = filename.toLowerCase().endsWith(".png");
    return {
      buffer,
      mimeType: isPng ? "image/png" : "image/jpeg",
      ext: isPng ? "png" : "jpg",
    };
  }

  return null;
}

export function serializeSocialAccount(account: SocialAccountRecord) {
  return {
    id: account.id,
    platform: account.platform,
    account_name: account.account_name,
    handle: account.handle,
    external_account_id: account.external_account_id,
    avatar_url: account.avatar_url,
    scopes: account.scopes,
    status: account.status,
    last_error: account.last_error,
    token_expires_at: account.token_expires_at,
    connected_at: account.connected_at,
    updated_at: account.updated_at,
  };
}

export function getSocialProviderAvailability() {
  return {
    meta_oauth_configured: Boolean(
      process.env.META_APP_ID?.trim() && process.env.META_APP_SECRET?.trim()
    ),
    linkedin_oauth_configured: Boolean(
      process.env.LINKEDIN_CLIENT_ID?.trim() &&
        process.env.LINKEDIN_CLIENT_SECRET?.trim()
    ),
    telegram_ready: true,
    whatsapp_cloud_webhook_configured: Boolean(
      process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() || true
    ),
    whatsapp_evolution_configured: Boolean(
      process.env.EVOLUTION_API_URL?.trim() &&
        process.env.EVOLUTION_API_KEY?.trim()
    ),
  };
}

// ============================================================================
// Official Meta Graph API (Facebook Pages + Instagram Business/Creator) — Free
// ============================================================================
export function buildMetaOAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const query = new URLSearchParams({
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    state: params.state,
    response_type: "code",
    scope: [
      "pages_show_list",
      "pages_manage_posts",
      "pages_read_engagement",
      "instagram_basic",
      "instagram_content_publish",
    ].join(","),
  });
  return `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth?${query.toString()}`;
}

export interface DiscoveredMetaAccount {
  platform: "facebook_page" | "instagram";
  externalAccountId: string;
  accountName: string;
  handle: string | null;
  avatarUrl: string | null;
  accessToken: string;
  expiresAt: string | null;
  scopes: string[];
  metadata?: Record<string, string | null>;
}

export async function exchangeMetaCodeAndFetchAccounts(params: {
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
}): Promise<DiscoveredMetaAccount[]> {
  const tokenQuery = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    code: params.code,
  });
  const tokenRes = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/oauth/access_token?${tokenQuery.toString()}`,
    { signal: AbortSignal.timeout(12_000) }
  );
  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: { message?: string };
  };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      tokenData.error?.message || "Failed to exchange Meta authorization code"
    );
  }

  // Upgrade to long-lived user token (60 days); derived Page tokens never expire unless revoked
  let userToken = tokenData.access_token;
  let expiresAt: string | null = tokenData.expires_in
    ? new Date(Date.now() + tokenData.expires_in * 1000).toISOString()
    : null;

  const longQuery = new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: params.clientId,
    client_secret: params.clientSecret,
    fb_exchange_token: userToken,
  });
  const longRes = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/oauth/access_token?${longQuery.toString()}`,
    { signal: AbortSignal.timeout(12_000) }
  );
  if (longRes.ok) {
    const longData = (await longRes.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (longData.access_token) {
      userToken = longData.access_token;
      expiresAt = longData.expires_in
        ? new Date(Date.now() + longData.expires_in * 1000).toISOString()
        : null;
    }
  }

  const pagesQuery = new URLSearchParams({
    fields:
      "id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}",
    access_token: userToken,
  });
  const pagesRes = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/me/accounts?${pagesQuery.toString()}`,
    { signal: AbortSignal.timeout(12_000) }
  );
  const pagesData = (await pagesRes.json()) as {
    data?: Array<{
      id: string;
      name: string;
      access_token?: string;
      picture?: { data?: { url?: string } };
      instagram_business_account?: {
        id: string;
        username?: string;
        name?: string;
        profile_picture_url?: string;
      };
    }>;
    error?: { message?: string };
  };
  if (!pagesRes.ok) {
    throw new Error(
      pagesData.error?.message || "Failed to load connected Facebook Pages"
    );
  }

  const discovered: DiscoveredMetaAccount[] = [];
  for (const page of pagesData.data || []) {
    const pageToken = page.access_token || userToken;
    discovered.push({
      platform: "facebook_page",
      externalAccountId: page.id,
      accountName: page.name || `Facebook Page ${page.id}`,
      handle: null,
      avatarUrl: page.picture?.data?.url || null,
      accessToken: pageToken,
      expiresAt: null,
      scopes: ["pages_manage_posts", "pages_read_engagement"],
      metadata: { page_id: page.id },
    });

    if (page.instagram_business_account?.id) {
      const ig = page.instagram_business_account;
      discovered.push({
        platform: "instagram",
        externalAccountId: ig.id,
        accountName: ig.name || (ig.username ? `@${ig.username}` : page.name),
        handle: ig.username ? `@${ig.username}` : null,
        avatarUrl: ig.profile_picture_url || page.picture?.data?.url || null,
        accessToken: pageToken,
        expiresAt,
        scopes: ["instagram_basic", "instagram_content_publish"],
        metadata: { linked_page_id: page.id },
      });
    }
  }

  return discovered;
}

export async function publishToFacebookPage(params: {
  pageId: string;
  pageAccessToken: string;
  caption: string;
  imageBuffer: Buffer;
  mimeType: "image/png" | "image/jpeg";
  ext: "png" | "jpg";
}): Promise<{ postId: string; permalink: string | null }> {
  const form = new FormData();
  form.append(
    "source",
    new Blob([new Uint8Array(params.imageBuffer)], { type: params.mimeType }),
    `campaign.${params.ext}`
  );
  form.append("message", params.caption);
  form.append("published", "true");
  form.append("access_token", params.pageAccessToken);

  const res = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.pageId)}/photos`,
    {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(20_000),
    }
  );
  const data = (await res.json()) as {
    id?: string;
    post_id?: string;
    error?: { message?: string };
  };
  if (!res.ok || (!data.id && !data.post_id)) {
    throw new Error(
      data.error?.message || `Facebook Page photo upload failed (${res.status})`
    );
  }
  const postId = data.post_id || data.id!;
  return {
    postId,
    permalink: `https://www.facebook.com/${postId}`,
  };
}

export function isPublicHttpsImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.endsWith(".local")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function publishToInstagram(params: {
  igUserId: string;
  accessToken: string;
  caption: string;
  publicImageUrl: string;
}): Promise<{ postId: string; permalink: string | null }> {
  if (!isPublicHttpsImageUrl(params.publicImageUrl)) {
    throw new Error(
      "Instagram's official API requires a public HTTPS poster URL. Deploy or set APP_URL to your HTTPS URL to publish directly to Instagram."
    );
  }

  const containerParams = new URLSearchParams({
    image_url: params.publicImageUrl,
    caption: params.caption,
    access_token: params.accessToken,
  });
  const containerRes = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.igUserId)}/media`,
    {
      method: "POST",
      body: containerParams,
      signal: AbortSignal.timeout(20_000),
    }
  );
  const containerData = (await containerRes.json()) as {
    id?: string;
    error?: { message?: string };
  };
  if (!containerRes.ok || !containerData.id) {
    throw new Error(
      containerData.error?.message ||
        `Instagram media container creation failed (${containerRes.status})`
    );
  }

  const publishParams = new URLSearchParams({
    creation_id: containerData.id,
    access_token: params.accessToken,
  });
  const publishRes = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.igUserId)}/media_publish`,
    {
      method: "POST",
      body: publishParams,
      signal: AbortSignal.timeout(20_000),
    }
  );
  const publishData = (await publishRes.json()) as {
    id?: string;
    error?: { message?: string };
  };
  if (!publishRes.ok || !publishData.id) {
    throw new Error(
      publishData.error?.message ||
        `Instagram media publish failed (${publishRes.status})`
    );
  }

  let permalink: string | null = null;
  try {
    const infoRes = await fetch(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(publishData.id)}?fields=permalink&access_token=${encodeURIComponent(params.accessToken)}`,
      { signal: AbortSignal.timeout(8_000) }
    );
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { permalink?: string };
      if (info.permalink) permalink = info.permalink;
    }
  } catch {
    // Non-fatal
  }

  return { postId: publishData.id, permalink };
}

// ============================================================================
// Official LinkedIn Share API (Free, Self-Approved `w_member_social`)
// ============================================================================
export function buildLinkedInOAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    state: params.state,
    scope: "openid profile w_member_social",
  });
  return `https://www.linkedin.com/oauth/v2/authorization?${query.toString()}`;
}

export async function exchangeLinkedInCodeAndFetchProfile(params: {
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
}) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: params.clientId,
    client_secret: params.clientSecret,
  });

  const tokenRes = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(12_000),
  });
  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      tokenData.error_description || "Failed to exchange LinkedIn auth code"
    );
  }

  const profileRes = await fetch("https://api.linkedin.com/v2/userinfo", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
    signal: AbortSignal.timeout(10_000),
  });
  const profile = (await profileRes.json()) as {
    sub?: string;
    name?: string;
    picture?: string;
  };
  if (!profileRes.ok || !profile.sub) {
    throw new Error("Failed to read LinkedIn member profile");
  }

  return {
    personSub: profile.sub,
    accountName: profile.name || "LinkedIn Member",
    avatarUrl: profile.picture || null,
    accessToken: tokenData.access_token,
    expiresAt: tokenData.expires_in
      ? new Date(Date.now() + tokenData.expires_in * 1000).toISOString()
      : null,
  };
}

export async function publishToLinkedIn(params: {
  personSub: string;
  accessToken: string;
  caption: string;
  imageBuffer: Buffer;
  mimeType: "image/png" | "image/jpeg";
}): Promise<{ postId: string; permalink: string | null }> {
  const ownerUrn = `urn:li:person:${params.personSub}`;
  const commonHeaders = {
    Authorization: `Bearer ${params.accessToken}`,
    "LinkedIn-Version": "202411",
    "X-Restli-Protocol-Version": "2.0.0",
    "Content-Type": "application/json",
  };

  const initRes = await fetch(
    "https://api.linkedin.com/rest/images?action=initializeUpload",
    {
      method: "POST",
      headers: commonHeaders,
      body: JSON.stringify({
        initializeUploadRequest: { owner: ownerUrn },
      }),
      signal: AbortSignal.timeout(15_000),
    }
  );
  const initData = (await initRes.json()) as {
    value?: { uploadUrl?: string; image?: string };
    message?: string;
  };
  if (!initRes.ok || !initData.value?.uploadUrl || !initData.value?.image) {
    throw new Error(
      initData.message || `LinkedIn image init failed (${initRes.status})`
    );
  }

  const uploadRes = await fetch(initData.value.uploadUrl, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      "Content-Type": params.mimeType,
    },
    body: new Uint8Array(params.imageBuffer),
    signal: AbortSignal.timeout(20_000),
  });
  if (!uploadRes.ok) {
    throw new Error(`LinkedIn image upload failed (${uploadRes.status})`);
  }

  const postRes = await fetch("https://api.linkedin.com/rest/posts", {
    method: "POST",
    headers: commonHeaders,
    body: JSON.stringify({
      author: ownerUrn,
      commentary: params.caption,
      visibility: "PUBLIC",
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      content: {
        media: {
          title: "Campaign Poster",
          id: initData.value.image,
        },
      },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!postRes.ok) {
    const errText = await postRes.text().catch(() => "");
    throw new Error(errText || `LinkedIn post publish failed (${postRes.status})`);
  }

  const postId = postRes.headers.get("x-restli-id") || `li-${Date.now()}`;
  return {
    postId,
    permalink: postId.startsWith("urn:li:")
      ? `https://www.linkedin.com/feed/update/${encodeURIComponent(postId)}`
      : null,
  };
}

// ============================================================================
// Official Telegram Bot API (100% Free, Zero App Review)
// ============================================================================
export function normalizeTelegramChatId(input: string): string {
  const trimmed = input.trim();
  if (/^-?\d+$/.test(trimmed)) return trimmed;
  const cleaned = trimmed
    .replace(/^https?:\/\/t\.me\//i, "")
    .replace(/^@+/, "");
  return `@${cleaned}`;
}

export async function verifyTelegramBotChannel(params: {
  botToken: string;
  channelIdOrHandle: string;
}) {
  const token = params.botToken.trim();
  const chatId = normalizeTelegramChatId(params.channelIdOrHandle);

  const meRes = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
    signal: AbortSignal.timeout(10_000),
  });
  const meData = (await meRes.json()) as {
    ok?: boolean;
    description?: string;
    result?: { username?: string; first_name?: string };
  };
  if (!meRes.ok || !meData.ok || !meData.result) {
    throw new Error(
      meData.description || "Invalid Telegram Bot Token from @BotFather"
    );
  }

  const chatRes = await fetch(
    `https://api.telegram.org/bot${token}/getChat?chat_id=${encodeURIComponent(chatId)}`,
    { signal: AbortSignal.timeout(10_000) }
  );
  const chatData = (await chatRes.json()) as {
    ok?: boolean;
    description?: string;
    result?: { id: number; title?: string; username?: string; type?: string };
  };
  if (!chatRes.ok || !chatData.ok || !chatData.result) {
    throw new Error(
      chatData.description ||
        "Could not access Telegram channel. Make sure your bot is added as an Administrator in the channel."
    );
  }

  return {
    botUsername: meData.result.username || "bot",
    chatId: String(chatData.result.id),
    chatTitle:
      chatData.result.title ||
      (chatData.result.username ? `@${chatData.result.username}` : chatId),
    chatUsername: chatData.result.username
      ? `@${chatData.result.username}`
      : chatId,
  };
}

export async function publishToTelegramChannel(params: {
  botToken: string;
  chatId: string;
  caption: string;
  imageBuffer: Buffer;
  mimeType: "image/png" | "image/jpeg";
  ext: "png" | "jpg";
  channelUsername?: string | null;
}): Promise<{ postId: string; permalink: string | null }> {
  const form = new FormData();
  form.append("chat_id", params.chatId);
  form.append("caption", params.caption.slice(0, 1024));
  form.append(
    "photo",
    new Blob([new Uint8Array(params.imageBuffer)], { type: params.mimeType }),
    `campaign.${params.ext}`
  );

  const res = await fetch(
    `https://api.telegram.org/bot${params.botToken.trim()}/sendPhoto`,
    {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(20_000),
    }
  );
  const data = (await res.json()) as {
    ok?: boolean;
    description?: string;
    result?: { message_id?: number };
  };
  if (!res.ok || !data.ok || !data.result?.message_id) {
    throw new Error(
      data.description || `Telegram sendPhoto failed (${res.status})`
    );
  }

  const msgId = String(data.result.message_id);
  const cleanHandle = params.channelUsername?.replace(/^@/, "");
  return {
    postId: msgId,
    permalink: cleanHandle ? `https://t.me/${cleanHandle}/${msgId}` : null,
  };
}

// ============================================================================
// Official Meta WhatsApp Cloud API (Free 24h Service Replies / Free Tier)
// ============================================================================
export async function verifyWhatsAppCloudCredentials(params: {
  phoneNumberId: string;
  accessToken: string;
}): Promise<{
  id: string;
  displayPhoneNumber: string;
  verifiedName: string;
}> {
  const res = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.phoneNumberId.trim())}?fields=id,display_phone_number,verified_name,quality_rating`,
    {
      headers: { Authorization: `Bearer ${params.accessToken.trim()}` },
      signal: AbortSignal.timeout(12_000),
    }
  );
  const data = (await res.json()) as {
    id?: string;
    display_phone_number?: string;
    verified_name?: string;
    error?: { message?: string };
  };
  if (!res.ok || !data.id) {
    throw new Error(
      data.error?.message ||
        "Could not verify WhatsApp Phone Number ID & Access Token with Meta Graph API."
    );
  }
  return {
    id: data.id,
    displayPhoneNumber: data.display_phone_number || data.id,
    verifiedName: data.verified_name || "WhatsApp Business",
  };
}

export interface WhatsAppCloudHealthBlocker {
  entity_type: string;
  entity_id?: string;
  error_code?: number;
  description: string;
  solution?: string;
}

export interface WhatsAppCloudHealthStatus {
  can_send_message: "AVAILABLE" | "LIMITED" | "BLOCKED" | "UNKNOWN";
  account_mode?: string;
  status?: string;
  waba_id?: string;
  business_id?: string;
  app_id?: string;
  webhook_subscribed: boolean;
  blockers: WhatsAppCloudHealthBlocker[];
  summary: string | null;
}

interface MetaHealthApiResponse {
  status?: string;
  account_mode?: string;
  health_status?: {
    can_send_message?: string;
    entities?: Array<{
      entity_type?: string;
      id?: string;
      can_send_message?: string;
      errors?: Array<{
        error_code?: number;
        error_description?: string;
        possible_solution?: string;
      }>;
      additional_info?: string[];
    }>;
  };
}

export function parseWhatsAppCloudHealthStatus(
  data: MetaHealthApiResponse,
  options?: { subscribedAppIds?: string[] }
): WhatsAppCloudHealthStatus {
  const rawCanSend = (
    data.health_status?.can_send_message || "UNKNOWN"
  ).toUpperCase();
  const can_send_message =
    rawCanSend === "AVAILABLE" ||
    rawCanSend === "LIMITED" ||
    rawCanSend === "BLOCKED"
      ? rawCanSend
      : "UNKNOWN";

  const entities = data.health_status?.entities || [];
  const wabaEntity = entities.find((e) => e.entity_type === "WABA");
  const businessEntity = entities.find((e) => e.entity_type === "BUSINESS");
  const appEntity = entities.find((e) => e.entity_type === "APP");

  const blockers: WhatsAppCloudHealthBlocker[] = [];
  for (const entity of entities) {
    const entityCanSend = (entity.can_send_message || "").toUpperCase();
    // Ignore VoIP/SIP-only errors when messaging on that entity is AVAILABLE
    if (entityCanSend === "AVAILABLE") continue;
    for (const err of entity.errors || []) {
      const desc = (err.error_description || "").trim();
      if (!desc) continue;
      blockers.push({
        entity_type: entity.entity_type || "ACCOUNT",
        ...(entity.id ? { entity_id: entity.id } : {}),
        ...(err.error_code !== undefined ? { error_code: err.error_code } : {}),
        description: desc,
        ...(err.possible_solution
          ? { solution: err.possible_solution.trim() }
          : {}),
      });
    }
  }

  const appAdditional = (appEntity?.additional_info || []).join(" ");
  let webhookSubscribed = !/not subscribed to the message webhook/i.test(
    appAdditional
  );
  if (
    options?.subscribedAppIds &&
    appEntity?.id &&
    !options.subscribedAppIds.includes(appEntity.id)
  ) {
    webhookSubscribed = false;
  }

  const summary =
    blockers.length > 0
      ? blockers
          .map((b) =>
            b.error_code
              ? `(#${b.error_code} ${b.entity_type}) ${b.description}`
              : `(${b.entity_type}) ${b.description}`
          )
          .join(" ")
      : can_send_message === "BLOCKED"
        ? "Meta Cloud API account is currently blocked from sending messages."
        : null;

  return {
    can_send_message,
    ...(data.account_mode ? { account_mode: data.account_mode } : {}),
    ...(data.status ? { status: data.status } : {}),
    ...(wabaEntity?.id ? { waba_id: wabaEntity.id } : {}),
    ...(businessEntity?.id ? { business_id: businessEntity.id } : {}),
    ...(appEntity?.id ? { app_id: appEntity.id } : {}),
    webhook_subscribed: webhookSubscribed,
    blockers,
    summary,
  };
}

export async function fetchWhatsAppCloudHealthStatus(params: {
  phoneNumberId: string;
  accessToken: string;
}): Promise<WhatsAppCloudHealthStatus | null> {
  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.phoneNumberId.trim())}?fields=id,status,account_mode,health_status`,
      {
        headers: { Authorization: `Bearer ${params.accessToken.trim()}` },
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as MetaHealthApiResponse;
    const preliminary = parseWhatsAppCloudHealthStatus(data);

    let subscribedAppIds: string[] | undefined;
    if (preliminary.waba_id) {
      try {
        const subRes = await fetch(
          `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(preliminary.waba_id)}/subscribed_apps`,
          {
            headers: { Authorization: `Bearer ${params.accessToken.trim()}` },
            signal: AbortSignal.timeout(8_000),
          }
        );
        if (subRes.ok) {
          const subJson = (await subRes.json()) as {
            data?: Array<{
              whatsapp_business_api_data?: { id?: string };
              id?: string;
            }>;
          };
          subscribedAppIds = (subJson.data || [])
            .map((d) => d.whatsapp_business_api_data?.id || d.id || "")
            .filter(Boolean);
        }
      } catch {
        subscribedAppIds = undefined;
      }
    }

    return parseWhatsAppCloudHealthStatus(data, { subscribedAppIds });
  } catch {
    return null;
  }
}

export function formatMetaCloudSendError(params: {
  code?: number;
  message?: string;
  status?: number;
  recipientPhone?: string;
}): string {
  const code = params.code;
  const raw = (params.message || "").trim();
  const phoneLabel = params.recipientPhone
    ? `+${params.recipientPhone.replace(/\D/g, "")}`
    : "this phone number";

  if (code === 131030 || /#131030|not in allowed list/i.test(raw)) {
    return `(#131030) ${phoneLabel} is not in Meta's test recipient allowlist yet. In Meta App → WhatsApp → API Setup → To → Manage phone number list, add ${phoneLabel} and confirm the OTP on WhatsApp.`;
  }
  if (
    code === 190 ||
    /Error validating access token|Session has expired/i.test(raw)
  ) {
    return `(#190) Your Meta WhatsApp access token expired (Meta test tokens expire every 24h). Generate a fresh token in Meta App → WhatsApp → API Setup and paste it under Edit keys.`;
  }
  if (code === 131047 || /#131047|Re-engagement/i.test(raw)) {
    return `(#131047) More than 24 hours passed since ${phoneLabel} messaged your WhatsApp number. Have them message your WhatsApp number first.`;
  }
  if (code === 131026 || /#131026/i.test(raw)) {
    return `(#131026) Meta could not deliver to ${phoneLabel}. Confirm the country code and that this number is active on WhatsApp.`;
  }
  return raw || `WhatsApp Cloud API returned ${params.status ?? 400}`;
}

export async function sendWhatsAppCloudText(params: {
  phoneNumberId: string;
  accessToken: string;
  toPhone: string;
  text: string;
}): Promise<{ sent: boolean; messageId?: string; detail?: string }> {
  const cleanPhone = params.toPhone.replace(/\D/g, "");
  if (!cleanPhone || !params.text.trim()) {
    return { sent: false, detail: "Missing recipient phone number or text" };
  }
  const res = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.phoneNumberId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanPhone,
        type: "text",
        text: { body: params.text },
      }),
      signal: AbortSignal.timeout(12_000),
    }
  );
  const data = (await res.json()) as {
    messages?: Array<{ id?: string }>;
    error?: { code?: number; message?: string };
  };
  if (!res.ok) {
    return {
      sent: false,
      detail: formatMetaCloudSendError({
        code: data.error?.code,
        message: data.error?.message,
        status: res.status,
        recipientPhone: cleanPhone,
      }),
    };
  }
  return { sent: true, messageId: data.messages?.[0]?.id };
}

export async function sendWhatsAppCloudTemplate(params: {
  phoneNumberId: string;
  accessToken: string;
  toPhone: string;
  templateName?: string;
  languageCode?: string;
}): Promise<{ sent: boolean; messageId?: string; detail?: string }> {
  const cleanPhone = params.toPhone.replace(/\D/g, "");
  const templateName = (params.templateName || "hello_world").trim();
  const languageCode = (params.languageCode || "en_US").trim();
  if (!cleanPhone || !templateName) {
    return { sent: false, detail: "Missing recipient phone number or template name" };
  }
  const res = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.phoneNumberId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanPhone,
        type: "template",
        template: {
          name: templateName,
          language: { code: languageCode },
        },
      }),
      signal: AbortSignal.timeout(12_000),
    }
  );
  const data = (await res.json()) as {
    messages?: Array<{ id?: string; message_status?: string }>;
    error?: { code?: number; message?: string };
  };
  if (!res.ok) {
    return {
      sent: false,
      detail: formatMetaCloudSendError({
        code: data.error?.code,
        message: data.error?.message,
        status: res.status,
        recipientPhone: cleanPhone,
      }),
    };
  }
  return { sent: true, messageId: data.messages?.[0]?.id };
}

export async function uploadWhatsAppCloudMedia(params: {
  phoneNumberId: string;
  accessToken: string;
  buffer: Buffer;
  mimeType: string;
  fileName?: string;
}): Promise<string | null> {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append(
    "file",
    new Blob([new Uint8Array(params.buffer)], {
      type: params.mimeType || "image/png",
    }),
    params.fileName || "campaign.png"
  );
  const res = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.phoneNumberId)}/media`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
      },
      body: form,
      signal: AbortSignal.timeout(20_000),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { id?: string };
  return data.id || null;
}

export async function sendWhatsAppCloudImage(params: {
  phoneNumberId: string;
  accessToken: string;
  toPhone: string;
  imageUrl?: string | null;
  imageBuffer?: Buffer | null;
  mimeType?: string;
  fileName?: string;
  caption: string;
}): Promise<{ sent: boolean; messageId?: string; detail?: string }> {
  const cleanPhone = params.toPhone.replace(/\D/g, "");
  if (!cleanPhone) {
    return { sent: false, detail: "Missing recipient phone number" };
  }

  let imagePayload: { id?: string; link?: string; caption: string } | null = null;
  if (params.imageBuffer && params.imageBuffer.length > 0) {
    const mediaId = await uploadWhatsAppCloudMedia({
      phoneNumberId: params.phoneNumberId,
      accessToken: params.accessToken,
      buffer: params.imageBuffer,
      mimeType: params.mimeType || "image/png",
      fileName: params.fileName,
    }).catch(() => null);
    if (mediaId) {
      imagePayload = {
        id: mediaId,
        caption: params.caption.slice(0, 1024),
      };
    }
  }

  if (!imagePayload && params.imageUrl && isPublicHttpsImageUrl(params.imageUrl)) {
    imagePayload = {
      link: params.imageUrl,
      caption: params.caption.slice(0, 1024),
    };
  }

  if (!imagePayload) {
    return sendWhatsAppCloudText({
      phoneNumberId: params.phoneNumberId,
      accessToken: params.accessToken,
      toPhone: params.toPhone,
      text: params.caption,
    });
  }

  const res = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.phoneNumberId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanPhone,
        type: "image",
        image: imagePayload,
      }),
      signal: AbortSignal.timeout(15_000),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>;
  };
  if (res.ok) {
    return { sent: true, messageId: data.messages?.[0]?.id };
  }
  return sendWhatsAppCloudText({
    phoneNumberId: params.phoneNumberId,
    accessToken: params.accessToken,
    toPhone: params.toPhone,
    text: params.caption,
  });
}

export async function fetchWhatsAppCloudBusinessProfile(params: {
  phoneNumberId: string;
  accessToken: string;
}): Promise<{
  about?: string;
  vertical?: string;
  description?: string;
  email?: string;
  websites?: string[];
} | null> {
  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.phoneNumberId.trim())}/whatsapp_business_profile?fields=about,address,description,email,vertical,websites`,
      {
        headers: { Authorization: `Bearer ${params.accessToken.trim()}` },
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      data?: Array<{
        about?: string;
        vertical?: string;
        description?: string;
        email?: string;
        websites?: string[];
      }>;
    };
    return data.data?.[0] || null;
  } catch {
    return null;
  }
}

export async function downloadWhatsAppCloudMedia(params: {
  mediaId: string;
  accessToken: string;
}): Promise<{ data: string; mimeType: string } | null> {
  try {
    const metaRes = await fetch(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.mediaId.trim())}`,
      {
        headers: { Authorization: `Bearer ${params.accessToken.trim()}` },
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!metaRes.ok) return null;
    const meta = (await metaRes.json()) as {
      url?: string;
      mime_type?: string;
    };
    if (!meta.url) return null;
    const binRes = await fetch(meta.url, {
      headers: { Authorization: `Bearer ${params.accessToken.trim()}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!binRes.ok) return null;
    const buf = Buffer.from(await binRes.arrayBuffer());
    const mimeType =
      meta.mime_type ||
      binRes.headers.get("content-type")?.split(";")[0]?.trim() ||
      "image/jpeg";
    return {
      data: buf.toString("base64"),
      mimeType,
    };
  } catch {
    return null;
  }
}

export function verifyMetaWebhookSignature(params: {
  rawBody: Buffer | string;
  signatureHeader: string | undefined;
  appSecret: string;
}): boolean {
  if (!params.signatureHeader) return false;
  const expected =
    "sha256=" +
    crypto
      .createHmac("sha256", params.appSecret)
      .update(params.rawBody)
      .digest("hex");
  const sigBuf = Buffer.from(params.signatureHeader);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export interface ParsedWhatsAppCloudInbound {
  messageId?: string;
  phone: string;
  customerName: string;
  text: string;
  phoneNumberId?: string;
  imageId?: string;
  imageMimeType?: string;
}

export interface ParsedWhatsAppCloudStatus {
  messageId: string;
  status: "sent" | "delivered" | "read" | "failed";
  recipientPhone?: string;
  phoneNumberId?: string;
  errorCode?: number;
  errorMessage?: string;
}

export interface ParsedWhatsAppCloudWebhookEvents {
  messages: ParsedWhatsAppCloudInbound[];
  statuses: ParsedWhatsAppCloudStatus[];
  phoneNumberId?: string;
}

export function parseWhatsAppCloudWebhookEvents(
  body: unknown
): ParsedWhatsAppCloudWebhookEvents {
  const empty: ParsedWhatsAppCloudWebhookEvents = {
    messages: [],
    statuses: [],
  };
  if (!body || typeof body !== "object") return empty;
  const root = body as {
    entry?: Array<{
      changes?: Array<{
        value?: {
          metadata?: {
            phone_number_id?: string;
            display_phone_number?: string;
          };
          contacts?: Array<{
            wa_id?: string;
            profile?: { name?: string };
          }>;
          messages?: Array<{
            id?: string;
            from?: string;
            type?: string;
            text?: { body?: string };
            image?: { id?: string; mime_type?: string; caption?: string };
            document?: { id?: string; filename?: string; caption?: string };
            video?: { id?: string; caption?: string };
            audio?: { id?: string };
            sticker?: { id?: string };
            button?: { text?: string; payload?: string };
            interactive?: {
              button_reply?: { title?: string; id?: string };
              list_reply?: { title?: string; id?: string };
            };
            location?: { name?: string; address?: string; latitude?: number; longitude?: number };
            contacts?: Array<{ name?: { formatted_name?: string } }>;
          }>;
          statuses?: Array<{
            id?: string;
            status?: string;
            recipient_id?: string;
            errors?: Array<{
              code?: number;
              title?: string;
              message?: string;
              error_data?: { details?: string };
            }>;
          }>;
        };
      }>;
    }>;
  };

  let firstPhoneNumberId: string | undefined;
  const messages: ParsedWhatsAppCloudInbound[] = [];
  const statuses: ParsedWhatsAppCloudStatus[] = [];

  for (const entry of root.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value;
      if (!value) continue;
      const phoneNumberId = value.metadata?.phone_number_id;
      if (!firstPhoneNumberId && phoneNumberId) {
        firstPhoneNumberId = phoneNumberId;
      }

      const contactMap = new Map<string, string>();
      for (const c of value.contacts || []) {
        if (c.wa_id && c.profile?.name) {
          contactMap.set(c.wa_id, c.profile.name);
        }
      }

      for (const msg of value.messages || []) {
        const from = (msg.from || "").replace(/\D/g, "");
        if (!from) continue;

        const imageId = msg.image?.id;
        const imageMimeType = msg.image?.mime_type;
        let text =
          msg.text?.body?.trim() ||
          msg.image?.caption?.trim() ||
          msg.document?.caption?.trim() ||
          msg.video?.caption?.trim() ||
          msg.button?.text?.trim() ||
          msg.interactive?.button_reply?.title?.trim() ||
          msg.interactive?.list_reply?.title?.trim() ||
          msg.location?.address?.trim() ||
          msg.location?.name?.trim() ||
          "";

        if (!text && imageId) {
          text = "Sent image";
        } else if (!text && msg.type === "document") {
          text = msg.document?.filename
            ? `[Document: ${msg.document.filename}]`
            : "[Document received]";
        } else if (!text && msg.type === "audio") {
          text = "[Voice message received]";
        } else if (!text && msg.type === "video") {
          text = "[Video received]";
        } else if (!text && msg.type === "sticker") {
          text = "[Sticker received]";
        } else if (!text && msg.location?.latitude !== undefined) {
          text = `Location: ${msg.location.latitude}, ${msg.location.longitude}`;
        } else if (!text && msg.contacts?.[0]?.name?.formatted_name) {
          text = `[Contact: ${msg.contacts[0].name.formatted_name}]`;
        }

        if (!text) continue;

        messages.push({
          ...(msg.id ? { messageId: msg.id } : {}),
          phone: `+${from}`,
          customerName: contactMap.get(msg.from || "") || `+${from}`,
          text,
          ...(phoneNumberId ? { phoneNumberId } : {}),
          ...(imageId ? { imageId, imageMimeType } : {}),
        });
      }

      for (const st of value.statuses || []) {
        if (!st.id || !st.status) continue;
        if (
          st.status !== "sent" &&
          st.status !== "delivered" &&
          st.status !== "read" &&
          st.status !== "failed"
        ) {
          continue;
        }
        const err = st.errors?.[0];
        const recipientDigits = (st.recipient_id || "").replace(/\D/g, "");
        statuses.push({
          messageId: st.id,
          status: st.status,
          ...(recipientDigits ? { recipientPhone: `+${recipientDigits}` } : {}),
          ...(phoneNumberId ? { phoneNumberId } : {}),
          ...(err?.code !== undefined ? { errorCode: err.code } : {}),
          ...(err
            ? {
                errorMessage: formatMetaCloudSendError({
                  code: err.code,
                  message:
                    err.error_data?.details || err.message || err.title,
                  recipientPhone: recipientDigits,
                }),
              }
            : {}),
        });
      }
    }
  }

  return {
    messages,
    statuses,
    ...(firstPhoneNumberId ? { phoneNumberId: firstPhoneNumberId } : {}),
  };
}

export function parseWhatsAppCloudWebhookPayload(
  body: unknown
): ParsedWhatsAppCloudInbound[] {
  return parseWhatsAppCloudWebhookEvents(body).messages;
}

export function renderOAuthCallbackHtml(params: {
  ok: boolean;
  provider: "meta" | "linkedin";
  count?: number;
  message: string;
}): string {
  const safePayload = JSON.stringify({
    type: params.ok ? "OAUTH_AUTH_SUCCESS" : "OAUTH_AUTH_ERROR",
    provider: params.provider,
    count: params.count ?? 0,
    message: params.message,
  }).replace(/</g, "\\u003c");

  const safeText = params.message
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>MerchantHQ Connection</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; padding: 32px; color: #0f172a; background: #f8fafc; }
      .card { max-width: 420px; margin: 40px auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; }
    </style>
  </head>
  <body>
    <div class="card">
      <p>${safeText}</p>
      <p style="font-size: 13px; color: #64748b;">This window will close automatically.</p>
    </div>
    <script>
      (function () {
        var payload = ${safePayload};
        if (window.opener) {
          window.opener.postMessage(payload, "*");
          window.close();
        } else {
          window.location.href = "/chat/settings?tab=connections";
        }
      })();
    </script>
  </body>
</html>`;
}
