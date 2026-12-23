import crypto from "node:crypto";
import QRCode from "qrcode";
import type {
  PaymentMethodSettings,
  SupportedPaymentMethod,
  TenantPreferences,
} from "./types.ts";

export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function getDefaultPaymentMethodSettings(
  storeName = "MerchantHQ Store"
): PaymentMethodSettings {
  return {
    cod_enabled: true,
    esewa_enabled: true,
    esewa_account_label: `${storeName} · 9841000000`,
    esewa_qr_image_url: null,
    khalti_enabled: true,
    khalti_account_label: `${storeName} · 9841000000`,
    khalti_qr_image_url: null,
  };
}

export function getActivePaymentMethodsList(
  prefs?: Pick<TenantPreferences, "payment_methods"> | null
): SupportedPaymentMethod[] {
  const pm = prefs?.payment_methods;
  if (!pm) {
    return ["COD", "eSewa", "Khalti"];
  }
  const active: SupportedPaymentMethod[] = [];
  if (pm.cod_enabled) active.push("COD");
  if (pm.esewa_enabled) active.push("eSewa");
  if (pm.khalti_enabled) active.push("Khalti");
  return active.length > 0 ? active : ["COD"];
}

export function isPaymentMethodEnabled(
  prefs: Pick<TenantPreferences, "payment_methods"> | null | undefined,
  method: string | null | undefined
): boolean {
  if (!method) return false;
  const active = getActivePaymentMethodsList(prefs);
  return active.some((m) => m.toLowerCase() === method.trim().toLowerCase());
}

export function buildMerchantQrPayload(params: {
  provider: "eSewa" | "Khalti";
  accountLabel: string;
  storeName?: string;
  amountNpr?: number;
}): string {
  const store = (params.storeName || "MerchantHQ Store").trim();
  const account = (params.accountLabel || store).trim();
  return JSON.stringify({
    wallet: params.provider,
    merchant: store,
    account,
    currency: "NPR",
    ...(typeof params.amountNpr === "number" && params.amountNpr > 0
      ? { amount: params.amountNpr }
      : {}),
  });
}

export async function buildMerchantQrPngBuffer(params: {
  provider: "eSewa" | "Khalti";
  accountLabel: string;
  storeName?: string;
  amountNpr?: number;
}): Promise<Buffer> {
  const payload = buildMerchantQrPayload(params);
  const darkColor = params.provider === "eSewa" ? "#14532d" : "#4c1d95";
  return QRCode.toBuffer(payload, {
    type: "png",
    width: 440,
    margin: 3,
    errorCorrectionLevel: "M",
    color: {
      dark: darkColor,
      light: "#ffffff",
    },
  });
}

export function buildMerchantQrSvg(params: {
  provider: "eSewa" | "Khalti";
  accountLabel: string;
  storeName?: string;
  amountNpr?: number;
}): string {
  const isEsewa = params.provider === "eSewa";
  const accent = isEsewa ? "#1f8f4e" : "#5c2d91";
  const softBg = isEsewa ? "#ecfdf3" : "#f5f3ff";
  const seed = crypto
    .createHash("sha256")
    .update(`${params.provider}|${params.accountLabel}|${params.storeName || ""}`)
    .digest();

  const size = 21;
  const cell = 7;
  const originX = 46;
  const originY = 66;

  const isFinder = (r: number, c: number) => {
    const inTopLeft = r < 7 && c < 7;
    const inTopRight = r < 7 && c >= size - 7;
    const inBottomLeft = r >= size - 7 && c < 7;
    return inTopLeft || inTopRight || inBottomLeft;
  };

  const modules: string[] = [];
  const drawFinder = (rx: number, ry: number) => {
    const x = originX + rx * cell;
    const y = originY + ry * cell;
    modules.push(
      `<rect x="${x}" y="${y}" width="${cell * 7}" height="${cell * 7}" rx="3" fill="${accent}"/>`,
      `<rect x="${x + cell}" y="${y + cell}" width="${cell * 5}" height="${cell * 5}" rx="2" fill="#ffffff"/>`,
      `<rect x="${x + cell * 2}" y="${y + cell * 2}" width="${cell * 3}" height="${cell * 3}" rx="1.5" fill="${accent}"/>`
    );
  };

  drawFinder(0, 0);
  drawFinder(size - 7, 0);
  drawFinder(0, size - 7);

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (isFinder(r, c)) continue;
      // Leave center badge clean
      if (r >= 8 && r <= 12 && c >= 8 && c <= 12) continue;
      const idx = (r * size + c) % seed.length;
      const bit = (seed[idx] >> ((r + c) % 8)) & 1;
      if (bit === 1 || (r === 6 && c % 2 === 0) || (c === 6 && r % 2 === 0)) {
        const x = originX + c * cell;
        const y = originY + r * cell;
        modules.push(
          `<rect x="${x}" y="${y}" width="${cell - 0.8}" height="${cell - 0.8}" rx="1.2" fill="#0f172a"/>`
        );
      }
    }
  }

  const labelText = escapeXml(params.accountLabel || params.storeName || "MerchantHQ");
  const storeText = escapeXml(params.storeName || "MerchantHQ Store");
  const amountLine =
    typeof params.amountNpr === "number" && params.amountNpr > 0
      ? `Pay NPR ${params.amountNpr.toLocaleString()}`
      : `Scan with ${params.provider} App`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="290" viewBox="0 0 240 290" role="img" aria-label="${escapeXml(params.provider)} Merchant QR">
  <rect width="240" height="290" rx="16" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.5"/>
  <rect x="0" y="0" width="240" height="48" rx="16" fill="${softBg}"/>
  <rect x="0" y="34" width="240" height="14" fill="${softBg}"/>
  <text x="120" y="24" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="700" fill="${accent}">${escapeXml(params.provider)} Merchant QR</text>
  <text x="120" y="40" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="10.5" font-weight="600" fill="#475569">${storeText}</text>
  <rect x="38" y="58" width="164" height="164" rx="10" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>
  ${modules.join("\n  ")}
  <rect x="97" y="122" width="46" height="34" rx="7" fill="${accent}"/>
  <text x="120" y="143" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="#ffffff">${isEsewa ? "eSewa" : "Khalti"}</text>
  <text x="120" y="244" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="11.5" font-weight="700" fill="#0f172a">${escapeXml(amountLine)}</text>
  <text x="120" y="262" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="10" fill="#64748b">${labelText}</text>
  <text x="120" y="278" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" fill="${accent}">Reply with payment screenshot</text>
</svg>`;
}

export function resolvePaymentQrDataUrl(params: {
  prefs?: Pick<TenantPreferences, "payment_methods"> | null;
  provider: "eSewa" | "Khalti";
  storeName?: string;
  amountNpr?: number;
}): {
  imageUrl: string;
  accountLabel: string;
  isCustomUpload: boolean;
} {
  const pm = params.prefs?.payment_methods;
  const accountLabel =
    params.provider === "eSewa"
      ? pm?.esewa_account_label || `${params.storeName || "MerchantHQ"} · eSewa`
      : pm?.khalti_account_label || `${params.storeName || "MerchantHQ"} · Khalti`;

  const customUrl =
    params.provider === "eSewa" ? pm?.esewa_qr_image_url : pm?.khalti_qr_image_url;

  if (customUrl && customUrl.trim()) {
    return {
      imageUrl: customUrl.trim(),
      accountLabel,
      isCustomUpload: true,
    };
  }

  const svg = buildMerchantQrSvg({
    provider: params.provider,
    accountLabel,
    storeName: params.storeName,
    amountNpr: params.amountNpr,
  });

  return {
    imageUrl: `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`,
    accountLabel,
    isCustomUpload: false,
  };
}

export async function resolvePaymentQrPngDataUrl(params: {
  prefs?: Pick<TenantPreferences, "payment_methods"> | null;
  provider: "eSewa" | "Khalti";
  storeName?: string;
  amountNpr?: number;
}): Promise<{
  imageUrl: string;
  accountLabel: string;
  isCustomUpload: boolean;
  pngBuffer: Buffer | null;
}> {
  const pm = params.prefs?.payment_methods;
  const accountLabel =
    params.provider === "eSewa"
      ? pm?.esewa_account_label || `${params.storeName || "MerchantHQ"} · eSewa`
      : pm?.khalti_account_label || `${params.storeName || "MerchantHQ"} · Khalti`;

  const customUrl =
    params.provider === "eSewa" ? pm?.esewa_qr_image_url : pm?.khalti_qr_image_url;

  if (customUrl && customUrl.trim()) {
    const trimmed = customUrl.trim();
    const rasterMatch = trimmed.match(
      /^data:image\/(?:png|jpe?g|webp);base64,(.+)$/i
    );
    if (rasterMatch) {
      return {
        imageUrl: trimmed,
        accountLabel,
        isCustomUpload: true,
        pngBuffer: Buffer.from(rasterMatch[1], "base64"),
      };
    }
    if (!/^data:image\/svg\+xml/i.test(trimmed)) {
      return {
        imageUrl: trimmed,
        accountLabel,
        isCustomUpload: true,
        pngBuffer: null,
      };
    }
  }

  const pngBuffer = await buildMerchantQrPngBuffer({
    provider: params.provider,
    accountLabel,
    storeName: params.storeName,
    amountNpr: params.amountNpr,
  });

  return {
    imageUrl: `data:image/png;base64,${pngBuffer.toString("base64")}`,
    accountLabel,
    isCustomUpload: false,
    pngBuffer,
  };
}
