import type { OrderRecord } from "./types.ts";

export type PosterTheme = "mint" | "forest" | "stone" | "amber";

export interface CommercialPosterInput {
  productName: string;
  price?: string;
  headline: string;
  subheadline: string;
  badge: string;
  bullets: string[];
  cta: string;
  theme?: PosterTheme;
  productImageDataUrl?: string | null;
}

const THEME_PALETTES: Record<
  PosterTheme,
  {
    bgTop: string;
    bgBottom: string;
    cardBg: string;
    ink: string;
    mutedInk: string;
    accent: string;
    accentText: string;
    badgeBg: string;
    badgeText: string;
  }
> = {
  mint: {
    bgTop: "#d7f3ea",
    bgBottom: "#b6e6d6",
    cardBg: "#f2fbf8",
    ink: "#0b2e26",
    mutedInk: "#2d5a4e",
    accent: "#0d9488",
    accentText: "#ffffff",
    badgeBg: "#0f766e",
    badgeText: "#ffffff",
  },
  forest: {
    bgTop: "#173c2e",
    bgBottom: "#0a2118",
    cardBg: "#123025",
    ink: "#f8faf9",
    mutedInk: "#c4ddd2",
    accent: "#16a34a",
    accentText: "#ffffff",
    badgeBg: "#dc2626",
    badgeText: "#ffffff",
  },
  stone: {
    bgTop: "#ede9e2",
    bgBottom: "#d8d1c5",
    cardBg: "#f9f7f3",
    ink: "#1c1917",
    mutedInk: "#57534e",
    accent: "#d97706",
    accentText: "#ffffff",
    badgeBg: "#dc2626",
    badgeText: "#ffffff",
  },
  amber: {
    bgTop: "#fef3c7",
    bgBottom: "#fde68a",
    cardBg: "#fffbeb",
    ink: "#451a03",
    mutedInk: "#78350f",
    accent: "#b45309",
    accentText: "#ffffff",
    badgeBg: "#92400e",
    badgeText: "#ffffff",
  },
};

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateLabel(value: string, maxLen: number): string {
  const clean = value.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trim()}…`;
}

export function buildCommercialAdPosterSvg(
  input: CommercialPosterInput
): string {
  const theme = input.theme && THEME_PALETTES[input.theme] ? input.theme : "mint";
  const p = THEME_PALETTES[theme];

  const badge = escapeXml(truncateLabel(input.badge || "FEATURED OFFER", 24));
  const headline = escapeXml(truncateLabel(input.headline || input.productName, 26));
  const subheadline = escapeXml(truncateLabel(input.subheadline || "Limited stock available", 44));
  const priceText = escapeXml(truncateLabel(input.price || "ORDER TODAY", 18));
  const ctaText = escapeXml(truncateLabel(input.cta || "ORDER NOW", 22));
  const bullets = (input.bullets || [])
    .slice(0, 3)
    .map((b) => escapeXml(truncateLabel(b, 28)));

  const normalizedDataUrl = input.productImageDataUrl
    ? input.productImageDataUrl.replace(/\s+/g, "")
    : null;
  const safeDataUrl =
    normalizedDataUrl &&
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(
      normalizedDataUrl
    )
      ? normalizedDataUrl
      : null;

  const bulletMarkup = bullets
    .map((b, idx) => {
      const y = 576 + idx * 24;
      return `
  <circle cx="322" cy="${y - 4}" r="3" fill="${p.accent}"/>
  <text x="334" y="${y}" font-family="'Plus Jakarta Sans', Arial, sans-serif" font-size="13" font-weight="600" fill="${p.ink}">${b}</text>`;
    })
    .join("");

  const imageSection = safeDataUrl
    ? `
  <defs>
    <clipPath id="productFrame">
      <rect x="44" y="106" width="512" height="340" rx="20"/>
    </clipPath>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${p.bgTop}"/>
      <stop offset="100%" stop-color="${p.bgBottom}"/>
    </linearGradient>
  </defs>
  <rect width="600" height="750" fill="url(#bg)"/>
  <rect x="44" y="106" width="512" height="340" rx="20" fill="${p.cardBg}"/>
  <image href="${safeDataUrl}" x="44" y="106" width="512" height="340" preserveAspectRatio="xMidYMid slice" clip-path="url(#productFrame)"/>`
    : `
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${p.bgTop}"/>
      <stop offset="100%" stop-color="${p.bgBottom}"/>
    </linearGradient>
  </defs>
  <rect width="600" height="750" fill="url(#bg)"/>
  <circle cx="485" cy="140" r="130" fill="${p.accent}" fill-opacity="0.09"/>
  <rect x="44" y="106" width="512" height="340" rx="20" fill="${p.cardBg}" fill-opacity="0.94"/>
  <text x="300" y="262" font-family="'Plus Jakarta Sans', Arial, sans-serif" font-size="38" font-weight="800" fill="${p.ink}" text-anchor="middle">${escapeXml(truncateLabel(input.productName, 18))}</text>
  <text x="300" y="298" font-family="'Plus Jakarta Sans', Arial, sans-serif" font-size="14" font-weight="500" fill="${p.mutedInk}" text-anchor="middle">Add a product photo for best results</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="750" viewBox="0 0 600 750">
  ${imageSection}
  <rect x="44" y="38" width="210" height="34" rx="17" fill="${p.badgeBg}"/>
  <text x="149" y="60" font-family="'Plus Jakarta Sans', Arial, sans-serif" font-size="13" font-weight="700" fill="${p.badgeText}" text-anchor="middle" letter-spacing="0.8">${badge}</text>
  <rect x="44" y="468" width="512" height="236" rx="20" fill="${p.cardBg}" fill-opacity="0.96"/>
  <text x="72" y="510" font-family="'Plus Jakarta Sans', Arial, sans-serif" font-size="28" font-weight="700" fill="${p.ink}">${headline}</text>
  <text x="72" y="536" font-family="'Plus Jakarta Sans', Arial, sans-serif" font-size="14" font-weight="500" fill="${p.mutedInk}">${subheadline}</text>
  <text x="72" y="608" font-family="'Plus Jakarta Sans', Arial, sans-serif" font-size="30" font-weight="800" fill="${p.accent}">${priceText}</text>
  ${bulletMarkup}
  <rect x="72" y="640" width="230" height="44" rx="12" fill="${p.accent}"/>
  <text x="187" y="667" font-family="'Plus Jakarta Sans', Arial, sans-serif" font-size="14" font-weight="700" fill="${p.accentText}" text-anchor="middle" letter-spacing="0.4">${ctaText}</text>
  <text x="528" y="667" font-family="'Plus Jakarta Sans', Arial, sans-serif" font-size="12" font-weight="600" fill="${p.mutedInk}" text-anchor="end">Order on WhatsApp</text>
</svg>`;
}

export function formatOrdersCsv(orders: OrderRecord[]): string {
  const escapeCsvCell = (val: string | number) => {
    const str = String(val ?? "");
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const header = ["Order ID", "Date", "Customer", "Amount", "Method", "Status"];
  const rows = orders.map((o) => [
    o.id,
    o.date,
    o.customer,
    o.amount_display || `NPR ${o.amount}`,
    o.method,
    o.status,
  ]);

  return [header, ...rows]
    .map((row) => row.map(escapeCsvCell).join(","))
    .join("\n");
}
