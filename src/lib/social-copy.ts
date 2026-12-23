export type MarketingPlatform =
    | "whatsapp"
    | "instagram"
    | "facebook"
    | "linkedin"
    | "twitter";

export interface PlatformPostDraft {
    platform: MarketingPlatform;
    label: string;
    copy: string;
    hashtags: string[];
    charCount: number;
    maxChars?: number;
    tip: string;
}

const CATEGORY_REACH_TAGS: Record<string, string[]> = {
    grocery_mart: [
        "#FreshGroceries",
        "#DailyEssentials",
        "#KitchenEssentials",
        "#OrganicFood",
        "#LocalMart",
        "#HomeDelivery",
        "#HealthyEating",
    ],
    apparel_fashion: [
        "#NewCollection",
        "#StyleDaily",
        "#BoutiqueFinds",
        "#FashionNepal",
        "#OOTD",
        "#ShopStyle",
        "#EthnicWear",
    ],
    cafe_restaurant: [
        "#FreshlyMade",
        "#FoodLovers",
        "#CafeLife",
        "#FoodieNepal",
        "#OrderFood",
        "#TastyTreats",
        "#DeliveryAvailable",
    ],
    electronics: [
        "#TechDeals",
        "#GadgetStore",
        "#SmartTech",
        "#TechNepal",
        "#Electronics",
        "#BestTech",
        "#LatestGadgets",
    ],
    beauty_salon: [
        "#GlowUp",
        "#SelfCare",
        "#SkincareRoutine",
        "#BeautyNepal",
        "#NaturalGlow",
        "#BeautyDeals",
        "#HealthySkin",
    ],
    general_retail: [
        "#ShopLocal",
        "#BestValue",
        "#QualityProducts",
        "#DailyDeals",
        "#LocalBusiness",
        "#FastDelivery",
        "#GreatDeals",
    ],
};

function toCamelHashtag(raw: string): string | null {
    const words = raw
        .replace(/[^A-Za-z0-9\s]+/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 3);
    if (words.length === 0) return null;
    const joined = words
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join("");
    return joined.length >= 2 ? `#${joined}` : null;
}

function dedupeTags(tags: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const tag of tags) {
        const clean = tag.startsWith("#") ? tag.trim() : `#${tag.trim()}`;
        const lower = clean.toLowerCase();
        if (clean.length < 3 || seen.has(lower)) continue;
        seen.add(lower);
        out.push(clean);
    }
    return out;
}

export function stripUglyLinksAndTags(rawCaption: string): {
    body: string;
    existingTags: string[];
    storeUrl: string | null;
} {
    const existingTags = dedupeTags(rawCaption.match(/#[A-Za-z0-9_]+/g) || []);
    const storeMatch = rawCaption.match(/https?:\/\/[^\s]+\/store\/[^\s)]+/i);
    const storeUrl = storeMatch ? storeMatch[0].replace(/[.,]+$/, "") : null;

    let body = rawCaption
        .replace(
            /(?:order\s+directly\s+on\s+whatsapp|whatsapp\s+order|order\s+on\s+whatsapp)\s*:?\s*https?:\/\/wa\.me\/[^\s]+/gi,
            ""
        )
        .replace(/https?:\/\/wa\.me\/[^\s]+/gi, "")
        .replace(/https?:\/\/[^\s]+\/campaigns[^\s]*/gi, "")
        .replace(
            /(?:order\s+instant\s+ai\s+checkout|order\s+online)\s*:?\s*https?:\/\/[^\s]+/gi,
            ""
        )
        .replace(/https?:\/\/[^\s]+\/store\/[^\s]+/gi, "")
        .replace(/#[A-Za-z0-9_]+/g, "")
        .replace(/\s+\./g, ".")
        .replace(/[ \t]{2,}/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();

    body = body.replace(/(?:Order directly on WhatsApp|WhatsApp order|DM or):\s*$/i, "").trim();

    return { body, existingTags, storeUrl };
}

function inferProductName(body: string, fallback?: string): string {
    if (fallback?.trim()) return fallback.trim();
    const quoted = body.match(/fresh\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/);
    if (quoted) return quoted[1];
    const firstWords = body
        .replace(/[^A-Za-z0-9\s]+/g, " ")
        .trim()
        .split(/\s+/)
        .slice(0, 3)
        .join(" ");
    return firstWords || "Our Featured Product";
}

function buildPlatformHashtags(params: {
    existingTags: string[];
    productName: string;
    businessCategory?: string | null;
    businessName?: string | null;
    location?: string | null;
    platform: MarketingPlatform;
}): string[] {
    if (params.platform === "whatsapp") return [];

    const city = (params.location || "Kathmandu")
        .split(",")[0]
        .replace(/[^A-Za-z0-9\s]/g, "")
        .trim();
    const catPool =
        CATEGORY_REACH_TAGS[params.businessCategory || ""] ||
        CATEGORY_REACH_TAGS.general_retail;

    const productTag = toCamelHashtag(params.productName);
    const firstWord = params.productName.trim().split(/\s+/)[0] || "";
    const firstWordTag =
        firstWord.length >= 3 ? toCamelHashtag(firstWord) : null;
    const brandTag = params.businessName
        ? toCamelHashtag(params.businessName)
        : null;
    const cityTag = city ? toCamelHashtag(city) : "#Kathmandu";
    const cityShopTag = city ? toCamelHashtag(`${city} Shopping`) : "#KathmanduShopping";

    const ranked = dedupeTags([
        ...params.existingTags,
        ...(productTag ? [productTag] : []),
        ...(brandTag ? [brandTag] : []),
        ...catPool,
        ...(firstWordTag ? [firstWordTag] : []),
        ...(cityTag ? [cityTag] : []),
        ...(cityShopTag ? [cityShopTag] : []),
        "#Nepal",
        "#ShopNepal",
        "#SupportLocal",
        "#SmallBusinessNepal",
        "#OrderNow",
    ]);

    if (params.platform === "instagram") return ranked.slice(0, 15);
    if (params.platform === "facebook") return ranked.slice(0, 5);
    if (params.platform === "linkedin") {
        return dedupeTags([
            ...(brandTag ? [brandTag] : []),
            "#LocalRetail",
            "#NepalBusiness",
            "#CustomerExperience",
            "#SmallBusiness",
            ...(catPool[0] ? [catPool[0]] : []),
        ]).slice(0, 4);
    }
    return ranked.slice(0, 3);
}

export function buildPlatformPosts(params: {
    rawCaption: string;
    productName?: string | null;
    businessName?: string | null;
    businessCategory?: string | null;
    location?: string | null;
    storeUrl?: string | null;
}): Record<MarketingPlatform, PlatformPostDraft> {
    const { body, existingTags, storeUrl: detectedStoreUrl } = stripUglyLinksAndTags(
        params.rawCaption || ""
    );
    const cleanBody =
        body || "Fresh stock is now available! Message us to place your order.";
    const cleanStoreUrl = params.storeUrl || detectedStoreUrl || null;
    const product = inferProductName(cleanBody, params.productName || undefined);
    const storeLabel = params.businessName?.trim() || "our store";

    const waLines = [
        cleanBody
            .replace(/\s{2,}/g, " ")
            .trim(),
    ];
    const waCopy = waLines.filter(Boolean).join("\n\n");

    const igTags = buildPlatformHashtags({
        existingTags,
        productName: product,
        businessCategory: params.businessCategory,
        businessName: params.businessName,
        location: params.location,
        platform: "instagram",
    });
    const igCopy = [
        cleanBody,
        "DM us to order or tap the link in bio for fast delivery.",
        igTags.join(" "),
    ]
        .filter(Boolean)
        .join("\n\n");

    const fbTags = buildPlatformHashtags({
        existingTags,
        productName: product,
        businessCategory: params.businessCategory,
        businessName: params.businessName,
        location: params.location,
        platform: "facebook",
    });
    const fbParts = [cleanBody];
    fbParts.push(
        cleanStoreUrl
            ? `Order directly from our page or online here: ${cleanStoreUrl}`
            : "Send us a message on this post to reserve yours today."
    );
    fbParts.push(fbTags.join(" "));
    const fbCopy = fbParts.filter(Boolean).join("\n\n");

    const liTags = buildPlatformHashtags({
        existingTags,
        productName: product,
        businessCategory: params.businessCategory,
        businessName: params.businessName,
        location: params.location,
        platform: "linkedin",
    });
    const liCopy = [
        `At ${storeLabel}, we focus on consistent quality and fast local fulfillment for our customers.`,
        cleanBody,
        `Looking for regular household or bulk business orders? Connect with us directly${cleanStoreUrl ? ` or view our catalog: ${cleanStoreUrl}` : " via message"}.`,
        liTags.join(" "),
    ]
        .filter(Boolean)
        .join("\n\n");

    const xTags = buildPlatformHashtags({
        existingTags,
        productName: product,
        businessCategory: params.businessCategory,
        businessName: params.businessName,
        location: params.location,
        platform: "twitter",
    });
    const tagStr = xTags.join(" ");
    const maxBodyLen = Math.max(40, 276 - tagStr.length - 2);
    const shortSentence =
        cleanBody.length <= maxBodyLen
            ? cleanBody
            : `${cleanBody.slice(0, maxBodyLen - 1).replace(/\s+\S*$/, "")}…`;
    const xCopy = `${shortSentence}\n\n${tagStr}`.slice(0, 280);

    return {
        whatsapp: {
            platform: "whatsapp",
            label: "WhatsApp",
            copy: waCopy,
            hashtags: [],
            charCount: waCopy.length,
            tip: "Clean chat message — no hashtag clutter or broken preview links. Sends with photo on mobile.",
        },
        instagram: {
            platform: "instagram",
            label: "Instagram",
            copy: igCopy,
            hashtags: igTags,
            charCount: igCopy.length,
            tip: `${igTags.length} reach hashtags separated cleanly below for discovery.`,
        },
        facebook: {
            platform: "facebook",
            label: "Facebook",
            copy: fbCopy,
            hashtags: fbTags,
            charCount: fbCopy.length,
            tip: `${fbTags.length} focused hashtags — ideal for Facebook feed & local groups.`,
        },
        linkedin: {
            platform: "linkedin",
            label: "LinkedIn",
            copy: liCopy,
            hashtags: liTags,
            charCount: liCopy.length,
            tip: "Professional quality & bulk-order tone tailored for LinkedIn.",
        },
        twitter: {
            platform: "twitter",
            label: "X",
            copy: xCopy,
            hashtags: xTags,
            charCount: xCopy.length,
            maxChars: 280,
            tip: `${xCopy.length}/280 chars with ${xTags.length} concise tags.`,
        },
    };
}
