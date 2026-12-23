const CATEGORY_DEFAULT_TAGS: Record<string, string[]> = {
  grocery_mart: ["#FreshGroceries", "#DailyEssentials", "#LocalDelivery"],
  apparel_fashion: ["#NewCollection", "#ShopStyle", "#BoutiqueFinds"],
  cafe_restaurant: ["#FreshlyMade", "#FoodLovers", "#OrderDirect"],
  electronics: ["#TechDeals", "#GadgetStore", "#SmartTech"],
  beauty_salon: ["#GlowUp", "#SelfCare", "#BeautyDeals"],
  services: ["#LocalServices", "#BookNow", "#TrustedCare"],
  general_retail: ["#ShopLocal", "#StoreDeals", "#BestValue"],
  other: ["#ShopLocal", "#FeaturedOffer", "#DirectOrder"],
};

export function extractHashtags(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/#[A-Za-z0-9_]+/g) || [];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of matches) {
    const lower = raw.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      unique.push(raw);
    }
  }
  return unique;
}

function toCamelTag(words: string): string | null {
  const cleaned = words
    .replace(/[^A-Za-z0-9\s]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3);
  if (cleaned.length === 0) return null;
  const joined = cleaned
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join("");
  if (joined.length < 2) return null;
  return `#${joined}`;
}

export function buildAutoHashtags(params: {
  productName: string;
  businessCategory?: string | null;
  businessName?: string | null;
  existingText?: string | null;
}): string[] {
  const existing = extractHashtags(params.existingText || "");
  const seen = new Set(existing.map((t) => t.toLowerCase()));
  const result = [...existing];

  const pushTag = (tag: string | null) => {
    if (!tag) return;
    const normalized = tag.startsWith("#") ? tag : `#${tag}`;
    const lower = normalized.toLowerCase();
    if (seen.has(lower) || normalized.length < 3) return;
    seen.add(lower);
    result.push(normalized);
  };

  pushTag(toCamelTag(params.productName));

  const firstWord = params.productName
    .replace(/[^A-Za-z0-9\s]+/g, " ")
    .trim()
    .split(/\s+/)[0];
  if (firstWord && firstWord.length >= 3) {
    pushTag(toCamelTag(`${firstWord} Deals`));
  }

  if (params.businessName) {
    pushTag(toCamelTag(params.businessName));
  }

  const catTags =
    CATEGORY_DEFAULT_TAGS[params.businessCategory || ""] ||
    CATEGORY_DEFAULT_TAGS.general_retail;
  for (const tag of catTags) {
    pushTag(tag);
  }

  pushTag("#OrderOnWhatsApp");

  return result.slice(0, 5);
}

export function buildStorefrontUrl(origin: string, storeSlug: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const cleanSlug = encodeURIComponent(storeSlug.trim());
  return `${cleanOrigin}/store/${cleanSlug}`;
}

export function buildWhatsAppOrderLink(
  phone: string,
  productName?: string
): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return null;
  const message = productName?.trim()
    ? `Hi! I'd like to order ${productName.trim()}`
    : "Hi! I'd like to place an order from your campaign.";
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function formatCampaignCaptionWithTagsAndLinks(params: {
  baseCaption: string;
  productName: string;
  businessCategory?: string | null;
  businessName?: string | null;
  storeUrl?: string | null;
  waOrderUrl?: string | null;
}): string {
  const trimmed = params.baseCaption.trim();
  const hashtags = buildAutoHashtags({
    productName: params.productName,
    businessCategory: params.businessCategory,
    businessName: params.businessName,
    existingText: trimmed,
  });

  // Strip trailing hashtag line if we're going to re-append merged clean tags, or only append missing ones
  const existingLower = new Set(
    extractHashtags(trimmed).map((t) => t.toLowerCase())
  );
  const missingTags = hashtags.filter((t) => !existingLower.has(t.toLowerCase()));

  const parts: string[] = [trimmed];

  if (params.storeUrl && !trimmed.includes(params.storeUrl)) {
    parts.push(`Order instant AI checkout: ${params.storeUrl}`);
  }
  if (params.waOrderUrl && !trimmed.includes("wa.me/")) {
    parts.push(`WhatsApp order: ${params.waOrderUrl}`);
  }
  if (missingTags.length > 0) {
    parts.push(missingTags.join(" "));
  }

  return parts.filter(Boolean).join("\n\n");
}
