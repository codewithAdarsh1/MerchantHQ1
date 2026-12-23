import type {
  ComboBundleRecord,
  DemandEventRecord,
  InventoryItemRecord,
  PersonalizedOffer,
  RecipeBundleSuggestion,
  SmartProductRecommendation,
  StockDemandSuggestion,
  WhatsAppOrderLine,
  WhatsAppRejectedLine,
} from "./types.ts";
import { computeEnrichedSkuScorecards } from "./business-intelligence.ts";
import {
  computeCartPricing,
  detectDishOrGoalIntent,
  isBundleConfirmationIntent,
  isOfferAcceptanceIntent,
  isOfferInquiryIntent,
} from "./commerce-engine.ts";
import {
  isSavedLocationQueryIntent,
  normalizeLocationText,
  type DeliveryCoverageEvaluation,
} from "./service-level.ts";

export interface ParsedOrderIntentItem {
  name: string;
  qty: number;
  unit: string;
}

export interface ParsedRemovalItem {
  name: string;
  qty?: number;
}

export interface ParsedCustomerIntent {
  items: ParsedOrderIntentItem[];
  removeItems?: ParsedRemovalItem[];
  isDone: boolean;
  phone: string | null;
  location: string | null;
  dishOrGoal: string | null;
  confirmSuggestedBundle: boolean;
  declineSuggestion?: boolean;
  applyOffer: boolean;
  isOfferInquiry?: boolean;
  isQrRequest?: boolean;
  isPaymentQuestion?: boolean;
  preferredPaymentMethod?: string | null;
  isCatalogInquiry?: boolean;
  isGreeting?: boolean;
  orderIdLookup?: string | null;
  isOrderStatusQuery?: boolean;
  isOrderCancellation?: boolean;
  mediaRequestItemName?: string | null;
  isSavedLocationQuery?: boolean;
}

export function roundQty(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000) / 1000;
}

export function roundCurrency(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function normalizePositiveQty(value: unknown, fallback = 1): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  const rounded = roundQty(num);
  return rounded > 0 ? rounded : fallback;
}

export function formatQtyDisplay(qty: number): string {
  const clean = roundQty(qty);
  return Number.isInteger(clean) ? String(clean) : String(clean);
}

export function formatQtyUnit(qty: number, unit: string): string {
  const q = formatQtyDisplay(qty);
  const u = (unit || "").trim();
  if (!u) return q;
  if (/^(kg|g|l|ml)$/i.test(u)) return `${q}${u}`;
  return `${q} ${u}`;
}

const STOP_WORDS = new Set([
  "i",
  "we",
  "need",
  "want",
  "please",
  "pls",
  "give",
  "me",
  "send",
  "order",
  "buy",
  "get",
  "some",
  "more",
  "also",
  "and",
  "or",
  "for",
  "of",
  "to",
  "the",
  "a",
  "an",
  "in",
  "at",
  "my",
  "is",
  "phone",
  "number",
  "location",
  "address",
  "delivery",
  "whatsapp",
  "hi",
  "hello",
  "namaste",
  "bro",
  "sir",
  "madam",
  "ok",
  "okay",
  "thanks",
  "thank",
  "you",
  "done",
  "confirm",
  "confirmed",
  "cook",
  "make",
  "prepare",
  "add",
  "yes",
  "too",
  "with",
  "that",
  "this",
  "one",
  "two",
  "three",
  "four",
  "five",
  "half",
  "ek",
  "dui",
  "tin",
  "teen",
  "adha",
  "dedh",
  "pack",
  "packs",
  "packet",
  "packets",
  "pcs",
  "pc",
  "piece",
  "pieces",
  "fresh",
  "leaves",
]);

const GENERIC_CATEGORY_WORDS = new Set([
  "powder",
  "spice",
  "biscuit",
  "snack",
  "oil",
  "tea",
  "pack",
  "combo",
  "bundle",
  "kit",
  "item",
  "bottle",
  "jar",
  "box",
]);

const ALIAS_PHRASES: Array<[RegExp, string]> = [
  [/\bcook\s*oils?\b/g, "cooking oil"],
  [/\bkitchen\s*oil\b/g, "cooking oil"],
  [/\bmustard\s*oil\b/g, "cooking oil"],
  [/\bsunflower\s*oil\b/g, "cooking oil"],
  [/\btel\b/g, "cooking oil"],
  [/\bpann?e+r\b/g, "paneer"],
  [/\bcottage\s*cheese\b/g, "paneer"],
  [/\btamatar\b|\bgolbheda\b/g, "tomato"],
  [/\bchamal\b|\bbasmati\b/g, "rice"],
  [/\bchini\b/g, "sugar"],
  [/\bda+l\b|\blentil\b/g, "lentils"],
  [/\bdahi\b|\byogurt\b|\byoghurt\b|\bcurd\b/g, "curd"],
  [/\bgaram\s*masala\b|\btikka\s*masala\b|\bpaneer\s*masala\b/g, "tikka garam masala spice pack"],
  [/\bginger\s*garlic\b|\badrak\s*lasun\b/g, "ginger garlic paste"],
  [/\bmakkhan\b|\bamul\b/g, "butter"],
  [/\bpyaj\b|\bpyaz\b|\bonions?\b/g, "onion"],
  [/\bsimla\s*mirch\b|\bshimla\b|\bbell\s*pepper\b/g, "capsicum"],
  [/\bhaldi\b|\bturmeric\b|\bchili\s*powder\b|\bchilli\s*powder\b/g, "turmeric chili powder"],
  [/\bdudh\s*powder\b|\bmilk\s*powder\b/g, "milk powder"],
  [/\bchiya\b|\bmilk\s*tea\b|\bctc\b/g, "tea leaves ctc"],
  [/\bgoodday\b|\bgood\s*day\b/g, "good day"],
  [/\bparleg\b|\bparle\s+g\b/g, "parle g"],
];

function normalizeItemToken(value: string): string {
  let out = value
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  for (const [pattern, replacement] of ALIAS_PHRASES) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s+/g, " ").trim();
}

function singularizeWord(w: string): string {
  if (w.endsWith("ies") && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith("es") && w.length > 4) return w.slice(0, -2);
  if (w.endsWith("s") && w.length > 3) return w.slice(0, -1);
  return w;
}

function isComboSkuName(name: string): boolean {
  return /\b(combo|bundle|kit|hamper)\b/i.test(name);
}

function parseLeadingWordQuantity(text: string): number | null {
  const lower = text.toLowerCase().trim();
  if (/\b(?:one\s+and\s+(?:a\s+)?half|1\s+and\s+(?:a\s+)?half|dedh)\b/i.test(lower)) {
    return 1.5;
  }
  if (/\b(?:two\s+and\s+(?:a\s+)?half|2\s+and\s+(?:a\s+)?half|adhai)\b/i.test(lower)) {
    return 2.5;
  }
  if (/\b(?:half|1\/2|adha|aadha)\b/i.test(lower)) {
    return 0.5;
  }
  if (/\b(?:quarter|1\/4|pau)\b/i.test(lower)) {
    return 0.25;
  }
  const wordMap: Array<[RegExp, number]> = [
    [/\b(?:one|ek)\b/i, 1],
    [/\b(?:two|dui)\b/i, 2],
    [/\b(?:three|tin|teen)\b/i, 3],
    [/\b(?:four|char)\b/i, 4],
    [/\b(?:five|panch)\b/i, 5],
    [/\bsix\b/i, 6],
    [/\bseven\b/i, 7],
    [/\beight\b/i, 8],
    [/\bnine\b/i, 9],
    [/\bten\b/i, 10],
  ];
  for (const [re, val] of wordMap) {
    if (re.test(lower)) return val;
  }
  return null;
}

export function normalizeRequestedQtyAndUnit(params: {
  qty: number;
  requestedUnit?: string;
  skuUnit: string;
  allowKgToLiter?: boolean;
}): { qty: number; unit: string } {
  const cleanQty = normalizePositiveQty(params.qty, 1);
  const reqUnit = (params.requestedUnit || "").trim().toLowerCase();
  const skuUnitLower = params.skuUnit.trim().toLowerCase();

  const isReqGrams = reqUnit === "g" || reqUnit === "gm" || reqUnit === "gram" || reqUnit === "grams";
  const isReqKg = reqUnit === "kg" || reqUnit === "kgs" || reqUnit === "kilo" || reqUnit === "kilos";
  const isReqMl = reqUnit === "ml";
  const isReqLiter =
    reqUnit === "l" ||
    reqUnit === "lr" ||
    reqUnit === "lrs" ||
    reqUnit === "lt" ||
    reqUnit === "lts" ||
    reqUnit === "ltr" ||
    reqUnit === "liter" ||
    reqUnit === "liters" ||
    reqUnit === "litre" ||
    reqUnit === "litres";

  const isSkuKg = skuUnitLower === "kg" || skuUnitLower === "kgs";
  const isSkuGrams = skuUnitLower === "g" || skuUnitLower === "gm";
  const isSkuLiter = skuUnitLower === "l" || skuUnitLower === "ltr" || skuUnitLower === "liter";
  const isSkuMl = skuUnitLower === "ml";

  if (isReqGrams && isSkuKg) {
    return { qty: roundQty(cleanQty / 1000), unit: params.skuUnit };
  }
  if (isReqKg && isSkuGrams) {
    return { qty: roundQty(cleanQty * 1000), unit: params.skuUnit };
  }
  if (isReqMl && isSkuLiter) {
    return { qty: roundQty(cleanQty / 1000), unit: params.skuUnit };
  }
  if (isReqLiter && isSkuMl) {
    return { qty: roundQty(cleanQty * 1000), unit: params.skuUnit };
  }
  if (params.allowKgToLiter && isReqKg && isSkuLiter) {
    return { qty: cleanQty, unit: params.skuUnit };
  }
  if (params.allowKgToLiter && isReqGrams && isSkuLiter) {
    return { qty: roundQty(cleanQty / 1000), unit: params.skuUnit };
  }

  return { qty: cleanQty, unit: params.skuUnit };
}

export function normalizePackSizesInput(input: unknown): string[] {
  const rawList = Array.isArray(input)
    ? input.map((v) => String(v ?? "").trim())
    : typeof input === "string"
    ? input.split(/[,;|]+/).map((v) => v.trim())
    : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const label of rawList) {
    if (!label) continue;
    const key = label.toLowerCase().replace(/\s+/g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out;
}

export function parsePackSizeToSkuQty(packLabel: string, skuUnit: string): number | null {
  const m = packLabel
    .trim()
    .match(
      /^(\d+(?:\.\d+)?)\s*(kg|kgs|kilo|kilos|g|gm|gram|grams|ml|l|ltr|liter|liters|litre|litres|pack|packs|packet|packets|jar|jars|bottle|bottles|box|boxes|pc|pcs|piece|pieces)?$/i
    );
  if (!m) return null;
  const numeric = Number(m[1]);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const normalized = normalizeRequestedQtyAndUnit({
    qty: numeric,
    requestedUnit: m[2] || skuUnit,
    skuUnit,
    allowKgToLiter: true,
  });
  return normalized.qty > 0 ? normalized.qty : null;
}

export function formatPackOptionsWithPrices(
  item: InventoryItemRecord,
  currency: string = "NPR"
): string[] {
  const code = (currency || "NPR").trim().toUpperCase() || "NPR";
  const packs = normalizePackSizesInput(item.pack_sizes);
  if (packs.length > 0) {
    return packs.map((label) => {
      const q = parsePackSizeToSkuQty(label, item.unit);
      const displayLabel =
        item.unit.trim().toLowerCase() === "l" && label.trim().toLowerCase() === "1l"
          ? "1L / 1kg"
          : label;
      if (q && q > 0) {
        const packPrice = Math.round(q * item.price);
        return `${displayLabel} (${code} ${packPrice.toLocaleString()})`;
      }
      return displayLabel;
    });
  }
  if (item.sell_mode === "fixed_packs") {
    return [`1 ${item.unit} (${code} ${item.price.toLocaleString()})`];
  }
  return [];
}

export interface PackValidationResult {
  valid: boolean;
  rejectionType?: "pack_size";
  availablePacks?: string[];
  reason?: string;
}

export function validatePackQuantityAgainstSku(
  qtyInSkuUnit: number,
  item: InventoryItemRecord,
  rawDisplay?: string,
  currency: string = "NPR"
): PackValidationResult {
  if (item.sell_mode !== "fixed_packs") {
    return { valid: true };
  }

  const code = (currency || "NPR").trim().toUpperCase() || "NPR";
  const packSizes = normalizePackSizesInput(item.pack_sizes);
  const availablePacks = formatPackOptionsWithPrices(item, code);
  const spoken = rawDisplay || formatQtyUnit(qtyInSkuUnit, item.unit);

  if (packSizes.length > 0) {
    const packMs = packSizes
      .map((label) => parsePackSizeToSkuQty(label, item.unit))
      .filter((q): q is number => typeof q === "number" && q > 0)
      .map((q) => Math.round(q * 1000))
      .filter((m) => m > 0);

    const targetM = Math.round(qtyInSkuUnit * 1000);
    if (packMs.length > 0 && targetM > 0) {
      let reachable = false;
      if (targetM <= 100_000) {
        const dp = new Uint8Array(targetM + 1);
        dp[0] = 1;
        for (let i = 1; i <= targetM; i++) {
          for (const pm of packMs) {
            if (i >= pm && dp[i - pm]) {
              dp[i] = 1;
              break;
            }
          }
        }
        reachable = dp[targetM] === 1;
      } else {
        reachable = packMs.some((pm) => targetM % pm === 0);
      }

      if (!reachable) {
        const optionsLabel =
          availablePacks.length > 0 ? availablePacks.join(" or ") : packSizes.join(" or ");
        return {
          valid: false,
          rejectionType: "pack_size",
          availablePacks: availablePacks.length > 0 ? availablePacks : packSizes,
          reason: `Sold only in sealed packets of ${optionsLabel} — ${spoken} loose is not available.`,
        };
      }
    }
    return { valid: true };
  }

  // Fixed-pack unit SKU without explicit pack_sizes array (e.g., 1 pack): must be whole units >= 1
  const isWholePack =
    qtyInSkuUnit >= 1 && Math.abs(qtyInSkuUnit - Math.round(qtyInSkuUnit)) < 0.001;
  if (!isWholePack) {
    const optionsLabel =
      availablePacks.length > 0
        ? availablePacks[0]
        : `1 ${item.unit} (${code} ${item.price.toLocaleString()})`;
    return {
      valid: false,
      rejectionType: "pack_size",
      availablePacks: availablePacks.length > 0 ? availablePacks : [`1 ${item.unit}`],
      reason: `Sold only in whole sealed ${item.unit} units (${optionsLabel}) — ${spoken} is not available.`,
    };
  }

  return { valid: true };
}

export function extractPhoneFromText(text: string): string | null {
  const match = text.match(
    /(?:\+?977[\s-]?)?(?:9[678]\d[\s-]?\d{3}[\s-]?\d{4}|0?\d{1,2}[\s-]?\d{6,7})/
  );
  return match ? match[0].trim() : null;
}

export function extractLocationFromText(text: string): string | null {
  if (isSavedLocationQueryIntent(text)) {
    return null;
  }

  const explicitMatch = text.match(
    /(?:location|address|deliver(?:y)?\s+(?:at|to|in)|send\s+to|ship\s+to|my\s+(?:location|address)\s+(?:is|:)|place)(?:\s*[:\-]\s*|\s+)([^.\n;!?]+)/i
  );
  if (explicitMatch && explicitMatch[1].trim().length >= 3) {
    const candidate = explicitMatch[1]
      .replace(
        /\b(?:please|pls|thanks?|thank\s+you|now|today|done|ok|confirm(?:ed)?|saved|save|stored)\b/gi,
        " "
      )
      .replace(/^[\s,:-]+|[\s,:-]+$/g, "")
      .replace(/\s+/g, " ");
    if (candidate.length >= 3) {
      const normalized = normalizeLocationText(candidate);
      if (normalized) return normalized;
    }
  }

  const phone = extractPhoneFromText(text);
  let cleaned = text;
  if (phone) {
    cleaned = cleaned.replace(phone, " ");
  }
  cleaned = cleaned
    .replace(
      /\b(done|confirm|confirmed|please|pls|deliver(?:y)?|location|address|phone|number|to|at|in|my|saved|save)\b/gi,
      " "
    )
    .replace(/^[\s,:-]+|[\s,:-]+$/g, "")
    .replace(/\s+/g, " ");

  const nepalPlaceHint =
    /\b(kath?m?ndu|kathamndu|kathmndu|ktm|lalitpur|laliptur|patan|bhakt?pur|bhaktapur|pokh?ra|pokhara|birat\s*nag[ae]r|biratnager|birgunj|birganj|butwal|dharan|itahari|hetauda|janakpur|nepalgunj|nepalganj|dhangadhi|chitwan|bharatpur|baneshwor|baneshor|koteshwor|koteswor|kalanki|maharajgunj|lazimpat|thamel|bouddha|boudha|jawlakhel|jawalakhel|pulchowk|chabahil|balaju|gongabu|satdobato|imadol|balkot|new\s*road|bagbazar|putalisadak|tinkune|sinamangal|sanepa|kumaripati|ward|chowk|marg|tole|road)\b/i;

  if (cleaned.length >= 4 && nepalPlaceHint.test(cleaned)) {
    const normalized = normalizeLocationText(cleaned);
    return normalized || null;
  }

  return null;
}

export function extractPaymentMethodPreference(text: string): string | null {
  const lower = text.toLowerCase();
  if (/\be[\s-]?(?:sewa|sawa|seva)\b/i.test(lower)) return "eSewa";
  if (/\bkhal(?:ti|ty|tee)\b/i.test(lower)) return "Khalti";
  if (/\bfone[\s-]?pay\b/i.test(lower)) return "Fonepay";
  if (/\bbank(?:\s+transfer)?\b/i.test(lower)) return "Bank Transfer";
  if (/\b(cod|cash\s+on\s+delivery|pay\s+(?:with\s+)?cash)\b/i.test(lower)) {
    return "COD";
  }
  return null;
}

export function isQrRequestIntent(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    /\b(?:qr(?:\s*code)?|scan\s*(?:and\s*pay|to\s*pay)|send\s+(?:me\s+)?(?:the\s+)?qr)\b/i.test(
      lower
    ) &&
    !/\b(photo|picture|pic|image)\b/i.test(lower)
  );
}

export function isPaymentQuestionIntent(text: string): boolean {
  const lower = text.toLowerCase();
  const asksHow =
    /\bhow\s+(?:can|do|should|to)\s+(?:i\s+)?pay\b/i.test(lower) ||
    /\b(?:payment\s+(?:method|option|options|details|link)|pay\s+you|where\s+to\s+pay)\b/i.test(
      lower
    );
  const genericQrOnly = isQrRequestIntent(lower) && !extractPaymentMethodPreference(lower);
  return asksHow || genericQrOnly;
}

export function isGreetingIntent(text: string): boolean {
  const cleaned = text.trim().toLowerCase().replace(/[!.,?]+$/g, "");
  return /^(?:hi+|he+y+|hello+|namaste|namaskar|good\s+(?:morning|afternoon|evening)|how\s+are\s+you|anyone\s+there)$/i.test(
    cleaned
  );
}

export function isDeclineIntent(text: string): boolean {
  const cleaned = text.trim().toLowerCase().replace(/[!.,?]+$/g, "");
  return /^(?:no+|na+h*|nope|no\s+thanks?|no\s+thank\s+you|skip|not\s+now|don'?t\s+want(?:\s+that|\s+it)?|na+h?\s+i\s+don'?t\s+want(?:\s+that|\s+it)?|i\s+don'?t\s+want(?:\s+that|\s+it)?|leave\s+it|never\s*mind)$/i.test(
    cleaned
  );
}

export function isCatalogInquiryIntent(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (isPaymentQuestionIntent(lower) || isQrRequestIntent(lower) || isOfferInquiryIntent(lower)) {
    return false;
  }
  const asksAvailabilityOrPrice =
    /\b(?:do\s+(?:you|u)\s+(?:have|sell|keep|stock)|have\s+(?:you|u)\s+got|got\s+any|is\s+.+\s+available|are\s+.+\s+available|in\s+stock|what\s+(?:do\s+(?:you|u)\s+(?:have|sell)|items|products|snacks)|how\s+much\s+(?:is|for|does)|price\s+of|available\s+items|show\s+(?:me\s+)?(?:the\s+)?(?:list|menu|catalog|catalogue|items)|menu|catalog|catalogue|list\s+of\s+items?)\b/i.test(
      lower
    );
  const explicitOrderAction =
    /\b(?:add|send\s+me|give\s+me|order|pack|i'?ll\s+take|take)\b/i.test(lower) ||
    /\b\d+(?:\.\d+)?\s*(?:kg|kgs|g|gm|ml|l|ltr|liter|liters|litre|litres|pack|packs|packet|packets|jar|jars|bottle|bottles)\b/i.test(
      lower
    );
  return asksAvailabilityOrPrice && !explicitOrderAction;
}

export function isConfirmationIntent(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (/confirm\s+(?:kit|bundle|all|these|ingredients)/i.test(lower)) {
    return false;
  }
  return /\b(done|confirm|confirmed|finalize|finalise|place\s+order|ok\s+confirm|that'?s\s+all|send\s+invoice|checkout)\b/i.test(
    lower
  );
}

export function findMatchingInventoryItem(
  queryName: string,
  inventory: InventoryItemRecord[]
): InventoryItemRecord | null {
  const q = normalizeItemToken(queryName);
  if (!q) return null;

  const qSingular = singularizeWord(q);
  const queryWantsCombo = /\b(combo|bundle|kit|hamper)\b/i.test(q);

  // Ambiguous standalone generic terms should NOT blindly match one SKU or combo
  if (GENERIC_CATEGORY_WORDS.has(qSingular) && !queryWantsCombo) {
    return null;
  }

  // Sort inventory so standalone SKUs are always evaluated before combo SKUs unless combo is explicitly requested
  const orderedInventory = [...inventory].sort((a, b) => {
    const aCombo = isComboSkuName(a.name) ? 1 : 0;
    const bCombo = isComboSkuName(b.name) ? 1 : 0;
    return queryWantsCombo ? bCombo - aCombo : aCombo - bCombo;
  });

  // 1. Exact normalized match
  for (const item of orderedInventory) {
    if (normalizeItemToken(item.name) === q) {
      return item;
    }
  }

  // 2. Strip stop words to isolate discriminating product tokens
  const qWords = q
    .split(" ")
    .map(singularizeWord)
    .filter((w) => w.length >= 1 && !STOP_WORDS.has(w));

  const distinctQueryWords = qWords.filter((w) => !GENERIC_CATEGORY_WORDS.has(w));
  if (distinctQueryWords.length === 0 && !queryWantsCombo) {
    return null;
  }

  const cleanPhrase = qWords.join(" ");

  // 3. Specific substring match (standalone SKUs prioritized over combos)
  for (const item of orderedInventory) {
    if (!queryWantsCombo && isComboSkuName(item.name)) continue;
    const itemNorm = normalizeItemToken(item.name);
    if (
      (cleanPhrase.length >= 2 && itemNorm.includes(cleanPhrase)) ||
      (itemNorm.length >= 2 && cleanPhrase.includes(itemNorm))
    ) {
      return item;
    }
  }

  if (queryWantsCombo) {
    for (const item of orderedInventory) {
      const itemNorm = normalizeItemToken(item.name);
      if (
        (cleanPhrase.length >= 2 && itemNorm.includes(cleanPhrase)) ||
        (itemNorm.length >= 2 && cleanPhrase.includes(itemNorm))
      ) {
        return item;
      }
    }
  }

  // 4. Word-level overlap with best-score selection (requiring non-generic word overlap unless combo wanted)
  const effectiveWords =
    distinctQueryWords.length > 0 ? distinctQueryWords : qWords;

  if (effectiveWords.length === 0) return null;

  let bestItem: InventoryItemRecord | null = null;
  let bestScore = 0;

  for (const item of orderedInventory) {
    const isCombo = isComboSkuName(item.name);
    if (isCombo && !queryWantsCombo) continue;

    const itemWords = normalizeItemToken(item.name)
      .split(" ")
      .map(singularizeWord);
    const hits = effectiveWords.filter((qw) => itemWords.includes(qw)).length;
    if (hits > bestScore) {
      bestScore = hits;
      bestItem = item;
    }
  }

  return bestScore > 0 ? bestItem : null;
}

export function findMatchingComboBundle(
  queryText: string,
  combos: ComboBundleRecord[]
): ComboBundleRecord | null {
  const q = normalizeItemToken(queryText);
  if (!q || combos.length === 0) return null;
  const activeCombos = combos.filter((c) => c.active);
  for (const combo of activeCombos) {
    const comboNorm = normalizeItemToken(combo.name);
    if (comboNorm && (q === comboNorm || q.includes(comboNorm))) {
      return combo;
    }
  }
  if (/\b(combo|bundle|kit|set)\b/i.test(q)) {
    const qWords = q
      .split(" ")
      .map(singularizeWord)
      .filter((w) => w.length >= 2 && !STOP_WORDS.has(w) && !GENERIC_CATEGORY_WORDS.has(w));
    if (qWords.length > 0) {
      let best: ComboBundleRecord | null = null;
      let bestScore = 0;
      for (const combo of activeCombos) {
        const words = normalizeItemToken(combo.name).split(" ").map(singularizeWord);
        const hits = qWords.filter((w) => words.includes(w)).length;
        if (hits > bestScore) {
          bestScore = hits;
          best = combo;
        }
      }
      if (bestScore > 0) return best;
    }
  }
  return null;
}

const UNIT_PATTERN =
  "kg|kgs|kilo|kilos|g|gm|gram|grams|l|lr|lrs|lt|lts|ltr|liter|liters|litre|litres|ml|packet|packets|pack|packs|pcs|pc|piece|pieces|bottle|bottles|jar|jars|box|boxes";

const PRODUCT_ALIAS_GROUPS: string[][] = [
  ["rice", "chamal", "basmati", "mansuli"],
  ["sugar", "chini"],
  ["oil", "tel", "sunflower", "mustard", "soyabean", "soybean"],
  ["milk", "dudh", "dairy"],
  ["lentil", "lentils", "dal", "daal", "musuro", "rahar"],
  ["onion", "pyaj", "pyaaj"],
  ["tomato", "golbheda", "tamatar"],
  ["potato", "aalu", "alu"],
  ["tea", "chiya"],
  ["salt", "nun"],
  ["flour", "aata", "atta", "pitho", "maida"],
  ["egg", "eggs", "anda"],
  ["biscuit", "biscuits", "cookie", "cookies"],
  ["noodle", "noodles", "chowchow", "wai", "maggie", "maggi"],
  ["soap", "sabun"],
  ["bread", "pauroti"],
  ["butter", "makkhan"],
  ["turmeric", "besar", "haldi"],
  ["chili", "chilli", "khursani", "mirch"],
  ["paneer", "cottage"],
  ["water", "pani"],
  ["juice", "ras"],
  ["coffee", "kafi"],
];

function isOneEditOrPrefixMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b.slice(0, 4)) || b.startsWith(a.slice(0, 4)))) {
    // Require close length to avoid unrelated prefixes like "cook"/"cookie"
    if (Math.abs(a.length - b.length) <= 3 && (a.includes(b) || b.includes(a))) {
      return true;
    }
  }
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (a.length > b.length) i += 1;
      else if (b.length > a.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  if (i < a.length || j < b.length) edits += 1;
  return edits <= 1;
}

function shareAliasGroup(tokenA: string, tokenB: string): boolean {
  return PRODUCT_ALIAS_GROUPS.some(
    (group) => group.includes(tokenA) && group.includes(tokenB)
  );
}

/**
 * Guards against LLM hallucinations where an unrelated catalog item is substituted
 * just because units/categories match (e.g., mapping "1lr of milk" -> "Cooking Oil").
 */
export function doesItemMatchCustomerMessage(
  itemName: string,
  customerMessage: string
): boolean {
  const msgNorm = normalizeItemToken(customerMessage);
  const nameNorm = normalizeItemToken(itemName);
  if (!msgNorm || !nameNorm) return false;
  if (msgNorm.includes(nameNorm)) return true;

  const ignoreTokens = new Set([
    ...STOP_WORDS,
    ...GENERIC_CATEGORY_WORDS,
    "lr",
    "lrs",
    "lt",
    "lts",
    "ltr",
    "liter",
    "liters",
    "litre",
    "litres",
    "ml",
    "kg",
    "kgs",
    "kilo",
    "gram",
    "grams",
    "gm",
    "pack",
    "packs",
    "packet",
    "packets",
    "pcs",
    "pc",
    "piece",
    "pieces",
    "bottle",
    "bottles",
    "box",
    "boxes",
  ]);

  const msgTokens = msgNorm
    .split(" ")
    .map(singularizeWord)
    .filter((w) => w.length >= 2 && !ignoreTokens.has(w) && !/^\d/.test(w));

  const itemTokens = nameNorm
    .split(" ")
    .map(singularizeWord)
    .filter((w) => w.length >= 2 && !ignoreTokens.has(w) && !/^\d/.test(w));

  if (itemTokens.length === 0) return false;
  if (msgTokens.length === 0) return true; // Short context-only reply (e.g. "2 please")

  for (const it of itemTokens) {
    for (const mt of msgTokens) {
      if (it === mt || shareAliasGroup(it, mt) || isOneEditOrPrefixMatch(it, mt)) {
        return true;
      }
    }
  }
  return false;
}

export function sanitizeAiExtractedItems(params: {
  aiItems: ParsedOrderIntentItem[];
  customerMessage: string;
  inventory: InventoryItemRecord[];
  recentMessages?: Array<{ sender: string; text: string }>;
}): ParsedOrderIntentItem[] {
  if (params.aiItems.length === 0) return [];
  const lastAssistantText = [...(params.recentMessages || [])]
    .reverse()
    .find((m) => m.sender === "assistant")?.text || "";

  const isShortAffirmationOrQtyOnly =
    /^\s*(?:\d+(?:\.\d+)?\s*(?:kg|g|gm|l|lr|ltr|liter|ml|pack|packs|pcs|pc|bottle|box)?|yes|ok|okay|sure|yep|yeah|that\s+one|both|the\s+first|the\s+second)\s*[.!?]?\s*$/i.test(
      params.customerMessage.trim()
    );

  const kept: ParsedOrderIntentItem[] = [];
  for (const aiItem of params.aiItems) {
    if (doesItemMatchCustomerMessage(aiItem.name, params.customerMessage)) {
      kept.push(aiItem);
    } else if (
      isShortAffirmationOrQtyOnly &&
      lastAssistantText &&
      doesItemMatchCustomerMessage(aiItem.name, lastAssistantText)
    ) {
      kept.push(aiItem);
    }
  }

  // If every AI item was a hallucinated substitution (e.g., "1lr of milk" -> "Cooking Oil"),
  // fall back to deterministic extraction so the customer's real requested item is recorded cleanly.
  if (kept.length === 0) {
    const det = parseOrderItemsDeterministically(
      params.customerMessage,
      params.inventory
    );
    return det;
  }

  return kept;
}

export function parseOrderItemsDeterministically(
  text: string,
  inventory: InventoryItemRecord[]
): ParsedOrderIntentItem[] {
  const results: ParsedOrderIntentItem[] = [];
  const lower = text.toLowerCase();

  // Do not add items when customer is declining, greeting, asking order status, cancelling order, requesting a photo/QR, asking about offers, or purely asking if an item/category exists
  if (
    isGreetingIntent(lower) ||
    isDeclineIntent(lower) ||
    isCatalogInquiryIntent(lower) ||
    isOrderStatusIntent(lower) ||
    isCancelOrderIntent(lower) ||
    isQrRequestIntent(lower) ||
    isOfferInquiryIntent(lower) ||
    Boolean(detectProductMediaRequest(text, inventory))
  ) {
    return [];
  }

  // If the customer is explicitly asking to remove/cancel an item, let removal handler process that clause
  if (/^\s*(?:remove|cancel|drop|delete|take\s+out)\b/i.test(lower)) {
    return [];
  }

  // If the customer is clearly asking for a dish/recipe kit without quantities, skip item extraction
  const detectedDish = detectDishOrGoalIntent(lower, inventory);
  const hasExplicitQty = /\b\d+(?:\.\d+)?\b/.test(lower);
  if (detectedDish && !hasExplicitQty) {
    return [];
  }

  // Protect compound word numbers like "one and a half" before splitting on "and"
  const protectedLower = lower
    .replace(/\b(one|two|three|four|five|\d+)\s+and\s+(?:a\s+)?half\b/gi, "$1_half");

  const clauses = protectedLower
    .split(/(?:,|\band\b|\n|\+|&|;)+/i)
    .map((c) =>
      c
        .replace(/_half\b/gi, " and a half")
        .replace(/\b(?:one|1)\s+and\s+(?:a\s+)?half\b/gi, "1.5")
        .replace(/\b(?:two|2)\s+and\s+(?:a\s+)?half\b/gi, "2.5")
        .replace(/\b1\/2\b/g, "0.5")
        .replace(/\b1\/4\b/g, "0.25")
        .trim()
    )
    .filter(Boolean);

  const isLiquidReqUnit = (u?: string) =>
    /^(?:l|lr|lrs|lt|lts|ltr|liter|liters|litre|litres|ml)$/i.test((u || "").trim());

  const rejectPowderMismatch = (
    candidate: InventoryItemRecord | null,
    rawPhrase: string,
    reqUnit?: string
  ): InventoryItemRecord | null => {
    if (!candidate) return null;
    if (
      isLiquidReqUnit(reqUnit) &&
      /\bpowder\b/i.test(candidate.name) &&
      !/\bpowder\b/i.test(rawPhrase)
    ) {
      return null;
    }
    return candidate;
  };

  for (const clause of clauses) {
    let qty = 1;
    let unit = "";
    let matchedItem: InventoryItemRecord | null = null;

    const matchQtyFirst = clause.match(
      new RegExp(
        `(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})?\\s+(?:of\\s+)?([a-z0-9][a-z0-9\\s-]{1,40})`,
        "i"
      )
    );
    const matchItemFirst = clause.match(
      new RegExp(
        `([a-z0-9][a-z0-9\\s-]{1,40}?)\\s+(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})?\\b`,
        "i"
      )
    );

    if (matchItemFirst) {
      const candidateItem = rejectPowderMismatch(
        findMatchingInventoryItem(matchItemFirst[1], inventory),
        matchItemFirst[1],
        matchItemFirst[3]
      );
      if (candidateItem) {
        matchedItem = candidateItem;
        const normalized = normalizeRequestedQtyAndUnit({
          qty: Number(matchItemFirst[2]) || 1,
          requestedUnit: matchItemFirst[3],
          skuUnit: candidateItem.unit,
          allowKgToLiter: true,
        });
        qty = normalized.qty;
        unit = normalized.unit;
      }
    }

    if (!matchedItem && matchQtyFirst) {
      const candidateItem = rejectPowderMismatch(
        findMatchingInventoryItem(matchQtyFirst[3], inventory),
        matchQtyFirst[3],
        matchQtyFirst[2]
      );
      if (candidateItem) {
        matchedItem = candidateItem;
        const normalized = normalizeRequestedQtyAndUnit({
          qty: Number(matchQtyFirst[1]) || 1,
          requestedUnit: matchQtyFirst[2],
          skuUnit: candidateItem.unit,
          allowKgToLiter: true,
        });
        qty = normalized.qty;
        unit = normalized.unit;
      }
    }

    if (
      !matchedItem &&
      !/\b(esewa|khalti|fonepay|bank\s*transfer|cod|cash\s+on\s+delivery|pay|payment)\b/i.test(
        clause
      )
    ) {
      const unitMatch = clause.match(
        new RegExp(`\\d+(?:\\.\\d+)?\\s*(${UNIT_PATTERN})\\b`, "i")
      );
      const scored = rejectPowderMismatch(
        findMatchingInventoryItem(clause, inventory),
        clause,
        unitMatch?.[1]
      );
      if (scored) {
        const numMatch = clause.match(/(\d+(?:\.\d+)?)/);
        const wordQty = parseLeadingWordQuantity(clause);
        const rawQty = numMatch
          ? normalizePositiveQty(numMatch[1], 1)
          : wordQty ?? 1;
        const normalized = normalizeRequestedQtyAndUnit({
          qty: rawQty,
          requestedUnit: unitMatch?.[1],
          skuUnit: scored.unit,
          allowKgToLiter: true,
        });
        matchedItem = scored;
        qty = normalized.qty;
        unit = normalized.unit;
      }
    }

    if (matchedItem) {
      const existing = results.find(
        (r) => r.name.toLowerCase() === matchedItem!.name.toLowerCase()
      );
      if (existing) {
        existing.qty = roundQty(existing.qty + qty);
      } else {
        results.push({
          name: matchedItem.name,
          qty,
          unit: unit || matchedItem.unit,
        });
      }
    } else {
      const unknownQtyFirst = clause.match(
        new RegExp(
          `(?:^|\\b(?:need|want|give me|send|order|get)\\s+)?(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})\\s+(?:of\\s+)?([a-z0-9][a-z0-9\\s-]{1,30})`,
          "i"
        )
      );
      const unknownItemFirst = clause.match(
        new RegExp(
          `(?:^|\\b(?:need|want|give me|send|order|get)\\s+)?([a-z0-9][a-z0-9\\s-]{1,30}?)\\s+(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})\\b`,
          "i"
        )
      );
      let addedUnknown = false;
      if (unknownItemFirst) {
        const cleanedName = unknownItemFirst[1]
          .split(/\s+/)
          .filter((w) => !STOP_WORDS.has(w))
          .join(" ")
          .trim();
        if (cleanedName.length >= 2) {
          results.push({
            name: cleanedName,
            qty: normalizePositiveQty(unknownItemFirst[2], 1),
            unit: unknownItemFirst[3],
          });
          addedUnknown = true;
        }
      }
      if (!addedUnknown && unknownQtyFirst) {
        const cleanedName = unknownQtyFirst[3]
          .split(/\s+/)
          .filter((w) => !STOP_WORDS.has(w))
          .join(" ")
          .trim();
        if (cleanedName.length >= 2) {
          results.push({
            name: cleanedName,
            qty: normalizePositiveQty(unknownQtyFirst[1], 1),
            unit: unknownQtyFirst[2],
          });
          addedUnknown = true;
        }
      }
      if (
        !addedUnknown &&
        !/\b(esewa|khalti|fonepay|bank|cod|pay|payment|done|confirm|location|address|phone|deliver|hello|hi|namaste)\b/i.test(
          clause
        ) &&
        !extractPhoneFromText(clause) &&
        !extractLocationFromText(clause)
      ) {
        const wordQty = parseLeadingWordQuantity(clause);
        const cleanedWords = clause
          .replace(/[^a-z0-9\s-]/gi, " ")
          .split(/\s+/)
          .map((w) => w.trim())
          .filter((w) => w.length > 0 && !STOP_WORDS.has(w));
        const cleanedName = cleanedWords.join(" ").trim();
        if (cleanedName.length >= 2 && (wordQty !== null || /\b(?:need|want|add|order|give|send|get|take)\b/i.test(lower))) {
          results.push({
            name: cleanedName,
            qty: wordQty ?? 1,
            unit: "pack",
          });
        }
      }
    }
  }

  return results;
}

export function parseItemRemovalsDeterministically(
  text: string,
  inventory: InventoryItemRecord[]
): ParsedRemovalItem[] {
  const removals: ParsedRemovalItem[] = [];
  const clauses = text
    .toLowerCase()
    .split(/(?:,|\band\b|\n)+/i)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    const remMatch = clause.match(
      /^(?:remove|cancel|drop|delete|take\s+out|skip|without)\s+(?:(\d+(?:\.\d+)?)\s*(?:kg|g|gm|l|ltr|pack|packs)?\s*)?(.+)$/i
    );
    if (!remMatch) continue;
    const qty = remMatch[1] ? normalizePositiveQty(remMatch[1], 1) : undefined;
    const rawTarget = remMatch[2]
      .replace(/\b(from\s+(?:cart|order)|please)\b/gi, "")
      .trim();
    const matched = findMatchingInventoryItem(rawTarget, inventory);
    if (matched) {
      removals.push({ name: matched.name, qty });
    } else if (rawTarget.length >= 2) {
      removals.push({ name: rawTarget, qty });
    }
  }
  return removals;
}

export function applyItemRemovalsFromCart(params: {
  removals: ParsedRemovalItem[];
  draftItems: WhatsAppOrderLine[];
  inventory: InventoryItemRecord[];
}): {
  removed: WhatsAppOrderLine[];
  updatedDraftItems: WhatsAppOrderLine[];
} {
  const removed: WhatsAppOrderLine[] = [];
  const nextDraft = params.draftItems.map((line) => ({ ...line }));

  for (const rem of params.removals) {
    const matchedInv = findMatchingInventoryItem(rem.name, params.inventory);
    const targetName = (matchedInv?.name || rem.name).toLowerCase();
    const idx = nextDraft.findIndex(
      (line) =>
        (matchedInv && line.item_id === matchedInv.id) ||
        line.name.toLowerCase() === targetName ||
        line.name.toLowerCase().includes(targetName)
    );
    if (idx === -1) continue;
    const line = nextDraft[idx];
    const removeQty =
      typeof rem.qty === "number" && rem.qty > 0
        ? Math.min(line.qty, roundQty(rem.qty))
        : line.qty;
    removed.push({
      ...line,
      qty: removeQty,
      line_total: roundCurrency(removeQty * line.unit_price),
    });
    const remaining = roundQty(line.qty - removeQty);
    if (remaining <= 0) {
      nextDraft.splice(idx, 1);
    } else {
      line.qty = remaining;
      line.line_total = roundCurrency(line.qty * line.unit_price);
    }
  }

  return { removed, updatedDraftItems: nextDraft };
}

export function extractOrderCodeFromText(text: string): string | null {
  const match = text.match(/\b((?:ORD|INV)-[A-Z0-9-]{3,15})\b/i);
  return match ? match[1].toUpperCase() : null;
}

export function isOrderStatusIntent(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (
    /\b(?:order\s*status|status\s+of\s+(?:my\s+)?order|where\s+is\s+my\s+order|track\s+(?:my\s+)?order|check\s+(?:my\s+)?order)\b/i.test(
      lower
    )
  ) {
    return true;
  }
  const hasCode = Boolean(extractOrderCodeFromText(text));
  if (hasCode && /\b(?:status|track|where|check|dispatched|delivered|ready)\b/i.test(lower)) {
    return true;
  }
  return false;
}

export function isCancelOrderIntent(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (
    /\bcancel\s+(?:my\s+|the\s+|this\s+)?order\b|\border\s+cancel\b|\bcancel\s+(?:ord|inv)-[a-z0-9-]+\b/i.test(
      lower
    )
  ) {
    return true;
  }
  return false;
}

export function detectProductMediaRequest(
  text: string,
  inventory: InventoryItemRecord[]
): string | null {
  const lower = text.trim().toLowerCase();
  if (
    !/(?:photo|picture|pic|image|tasweer|look\s+like|can\s+i\s+see|show\s+me|send\s+(?:me\s+)?(?:a\s+)?(?:photo|pic|image))/i.test(
      lower
    )
  ) {
    return null;
  }
  const matched = findMatchingInventoryItem(text, inventory);
  return matched ? matched.name : null;
}

export function parseCustomerIntentRuleBased(
  text: string,
  inventory: InventoryItemRecord[]
): ParsedCustomerIntent {
  const bundle = detectDishOrGoalIntent(text, inventory);
  const isOrderStatusQuery = isOrderStatusIntent(text);
  const isOrderCancellation = isCancelOrderIntent(text);
  const orderIdLookup = extractOrderCodeFromText(text);
  const mediaRequestItemName = detectProductMediaRequest(text, inventory);
  const removeItems = isOrderCancellation
    ? []
    : parseItemRemovalsDeterministically(text, inventory);
  const savedLocQuery = isSavedLocationQueryIntent(text);
  return {
    items:
      savedLocQuery || (removeItems.length > 0 && !/\b(add|need|want|give|send|order)\b/i.test(text))
        ? []
        : parseOrderItemsDeterministically(text, inventory),
    removeItems,
    isDone: isConfirmationIntent(text),
    phone: extractPhoneFromText(text),
    location: extractLocationFromText(text),
    dishOrGoal: bundle ? bundle.dish_name : null,
    confirmSuggestedBundle: isBundleConfirmationIntent(text),
    declineSuggestion: isDeclineIntent(text),
    applyOffer: isOfferAcceptanceIntent(text),
    isOfferInquiry: isOfferInquiryIntent(text),
    isQrRequest: isQrRequestIntent(text),
    isPaymentQuestion: isPaymentQuestionIntent(text),
    preferredPaymentMethod: extractPaymentMethodPreference(text),
    isCatalogInquiry: isCatalogInquiryIntent(text),
    isGreeting: isGreetingIntent(text),
    orderIdLookup,
    isOrderStatusQuery,
    isOrderCancellation,
    mediaRequestItemName,
    isSavedLocationQuery: isSavedLocationQueryIntent(text),
  };
}

export interface StockEvaluationOutcome {
  accepted: WhatsAppOrderLine[];
  rejected: WhatsAppRejectedLine[];
  updatedDraftItems: WhatsAppOrderLine[];
}

export function evaluateRequestedItemsAgainstStock(params: {
  requestedItems: ParsedOrderIntentItem[];
  inventory: InventoryItemRecord[];
  existingDraftItems: WhatsAppOrderLine[];
  mutateDemandMetrics?: boolean;
}): StockEvaluationOutcome {
  const accepted: WhatsAppOrderLine[] = [];
  const rejected: WhatsAppRejectedLine[] = [];
  const draftMap = new Map<string, WhatsAppOrderLine>();

  for (const existing of params.existingDraftItems) {
    draftMap.set(existing.item_id, { ...existing });
  }

  for (const reqItem of params.requestedItems) {
    const rawRequestedQty = normalizePositiveQty(reqItem.qty, 1);
    const matched = findMatchingInventoryItem(reqItem.name, params.inventory);

    const reqUnitLower = (reqItem.unit || "").trim().toLowerCase();
    const isLiquidRequest =
      reqUnitLower === "l" ||
      reqUnitLower === "lr" ||
      reqUnitLower === "lrs" ||
      reqUnitLower === "lt" ||
      reqUnitLower === "lts" ||
      reqUnitLower === "ltr" ||
      reqUnitLower === "liter" ||
      reqUnitLower === "liters" ||
      reqUnitLower === "litre" ||
      reqUnitLower === "litres" ||
      reqUnitLower === "ml";

    // Prevent dry powders (e.g. Milk Powder) from silently fulfilling a liquid request (e.g. 1L Milk)
    const isPowderMismatch =
      matched &&
      isLiquidRequest &&
      /\bpowder\b/i.test(matched.name) &&
      !/\bpowder\b/i.test(reqItem.name);

    if (!matched || isPowderMismatch) {
      const lowerReq = reqItem.name.toLowerCase();
      const isGenericPowder = /\bpowders?\b/i.test(lowerReq);
      const isGenericBiscuit = /\bbiscuits?\b|\bsnacks?\b/i.test(lowerReq);
      let reason = "Not in stock right now";
      if (isPowderMismatch && matched) {
        reason = `Fresh liquid ${reqItem.name.trim()} is not stocked (we carry ${matched.name} separately — ask customer before adding)`;
      } else if (isGenericPowder) {
        reason = "Specify Turmeric & Chili Powder or Milk Powder";
      } else if (isGenericBiscuit) {
        const biscuitChoices = params.inventory
          .filter(
            (i) =>
              i.stock_qty > 0 &&
              i.stock_policy !== "discontinue" &&
              !isComboSkuName(i.name) &&
              /biscuit|good day|parle/i.test(i.name)
          )
          .map((i) => i.name);
        if (biscuitChoices.length > 0) {
          reason = `Choose standalone biscuit: ${biscuitChoices.join(" or ")}`;
        }
      }
      rejected.push({
        requested_name: reqItem.name,
        requested_qty: rawRequestedQty,
        unit: reqItem.unit || "unit",
        reason,
        rejection_type: "uncataloged",
      });
      continue;
    }

    const normalizedReq = normalizeRequestedQtyAndUnit({
      qty: rawRequestedQty,
      requestedUnit: reqItem.unit,
      skuUnit: matched.unit,
      allowKgToLiter: true,
    });
    const qtyRequested = normalizedReq.qty;

    if (matched.stock_policy === "discontinue") {
      if (params.mutateDemandMetrics) {
        matched.chat_request_count += 1;
        matched.chat_requested_qty = roundQty(matched.chat_requested_qty + qtyRequested);
        matched.missed_request_count += 1;
        matched.missed_qty = roundQty(matched.missed_qty + qtyRequested);
        matched.updated_at = new Date().toISOString();
      }
      rejected.push({
        requested_name: matched.name,
        requested_qty: qtyRequested,
        unit: matched.unit,
        reason: "Discontinued (no longer kept in store)",
        rejection_type: "discontinued",
      });
      continue;
    }

    const rawUnitLower = (reqItem.unit || "").trim().toLowerCase();
    const matchedUnitLower = matched.unit.trim().toLowerCase();
    const displayQty =
      rawUnitLower === "ml" || rawUnitLower === "g" || rawUnitLower === "gm"
        ? rawRequestedQty
        : matchedUnitLower === "l" && qtyRequested > 0 && qtyRequested < 1
        ? Math.round(qtyRequested * 1000)
        : matchedUnitLower === "kg" && qtyRequested > 0 && qtyRequested < 1
        ? Math.round(qtyRequested * 1000)
        : qtyRequested;
    const displayUnit =
      rawUnitLower === "ml" || rawUnitLower === "g" || rawUnitLower === "gm"
        ? rawUnitLower === "gm"
          ? "g"
          : rawUnitLower
        : matchedUnitLower === "l" && qtyRequested > 0 && qtyRequested < 1
        ? "ml"
        : matchedUnitLower === "kg" && qtyRequested > 0 && qtyRequested < 1
        ? "g"
        : matched.unit;
    const rawDisplay = formatQtyUnit(displayQty, displayUnit);

    const packCheck = validatePackQuantityAgainstSku(
      qtyRequested,
      matched,
      rawDisplay
    );
    if (!packCheck.valid) {
      rejected.push({
        requested_name: matched.name,
        requested_qty: displayQty,
        unit: displayUnit,
        reason:
          packCheck.reason ||
          "Sold in sealed packets only — requested loose quantity is unavailable.",
        rejection_type: "pack_size",
        available_packs: packCheck.availablePacks,
      });
      continue;
    }

    if (params.mutateDemandMetrics) {
      matched.chat_request_count += 1;
      matched.chat_requested_qty = roundQty(matched.chat_requested_qty + qtyRequested);
      matched.updated_at = new Date().toISOString();
    }

    const alreadyInDraft = draftMap.get(matched.id)?.qty ?? 0;
    const remainingStock = Math.max(0, roundQty(matched.stock_qty - alreadyInDraft));

    if (remainingStock <= 0) {
      if (params.mutateDemandMetrics) {
        matched.missed_request_count += 1;
        matched.missed_qty = roundQty(matched.missed_qty + qtyRequested);
      }
      rejected.push({
        requested_name: matched.name,
        requested_qty: qtyRequested,
        unit: matched.unit,
        reason:
          matched.stock_qty <= 0
            ? "Currently out of stock (0 available)"
            : `All ${formatQtyDisplay(matched.stock_qty)} ${matched.unit} already reserved in your order`,
        rejection_type: "out_of_stock",
      });
      continue;
    }

    const acceptedQty = roundQty(Math.min(qtyRequested, remainingStock));
    const shortfall = roundQty(qtyRequested - acceptedQty);

    const lineTotal = roundCurrency(acceptedQty * matched.price);
    accepted.push({
      item_id: matched.id,
      name: matched.name,
      unit: matched.unit,
      qty: acceptedQty,
      unit_price: matched.price,
      line_total: lineTotal,
    });

    const prevLine = draftMap.get(matched.id);
    if (prevLine) {
      prevLine.qty = roundQty(prevLine.qty + acceptedQty);
      prevLine.line_total = roundCurrency(prevLine.qty * matched.price);
    } else {
      draftMap.set(matched.id, {
        item_id: matched.id,
        name: matched.name,
        unit: matched.unit,
        qty: acceptedQty,
        unit_price: matched.price,
        line_total: lineTotal,
      });
    }

    if (shortfall > 0) {
      if (params.mutateDemandMetrics) {
        matched.missed_request_count += 1;
        matched.missed_qty = roundQty(matched.missed_qty + shortfall);
      }
      rejected.push({
        requested_name: matched.name,
        requested_qty: shortfall,
        unit: matched.unit,
        reason: `Only ${formatQtyDisplay(acceptedQty)} ${matched.unit} in stock; ${formatQtyDisplay(shortfall)} ${matched.unit} unavailable`,
      });
    }
  }

  return {
    accepted,
    rejected,
    updatedDraftItems: Array.from(draftMap.values()),
  };
}

export function computeStockSuggestions(
  inventory: InventoryItemRecord[],
  demandEvents: DemandEventRecord[] = [],
  currency: string = "NPR"
): StockDemandSuggestion[] {
  return computeEnrichedSkuScorecards(inventory, demandEvents, Date.now(), currency);
}

export function formatWhatsAppDeterministicReply(params: {
  customerName?: string;
  customerMessage?: string;
  inventory?: InventoryItemRecord[];
  combos?: ComboBundleRecord[];
  accepted: WhatsAppOrderLine[];
  rejected: WhatsAppRejectedLine[];
  removedItems?: WhatsAppOrderLine[];
  draftItems: WhatsAppOrderLine[];
  phone: string;
  location: string;
  isDone: boolean;
  finalizedInvoiceId?: string;
  alreadyCompletedInvoiceId?: string | null;
  completedPaymentMethod?: string | null;
  isPaymentQuestion?: boolean;
  isQrRequest?: boolean;
  isOfferInquiry?: boolean;
  activeOfferBullets?: string[];
  preferredPaymentMethod?: string | null;
  activePaymentMethods?: string[];
  awaitingQrPaymentMethod?: "eSewa" | "Khalti" | null;
  paymentQrAccountLabel?: string | null;
  disabledPaymentMethodRequested?: string | null;
  isCatalogInquiry?: boolean;
  isGreeting?: boolean;
  declineSuggestion?: boolean;
  ownerEmail?: string;
  suggestedBundle?: RecipeBundleSuggestion | null;
  recommendedItems?: SmartProductRecommendation[];
  personalizedOffer?: PersonalizedOffer | null;
  appliedOffer?: PersonalizedOffer | null;
  offerJustApplied?: boolean;
  currency?: string;
  isSavedLocationQuery?: boolean;
  locationNewlySaved?: boolean;
  loadedSavedLocation?: string | null;
  autoSaveCustomerLocation?: boolean;
  deliveryCoverage?: DeliveryCoverageEvaluation | null;
}): string {
  const code = (params.currency || "NPR").trim().toUpperCase() || "NPR";
  const parts: string[] = [];
  const pricing = computeCartPricing({
    draftItems: params.draftItems,
    appliedOffer: params.appliedOffer,
  });
  const activeMethods =
    params.activePaymentMethods && params.activePaymentMethods.length > 0
      ? params.activePaymentMethods
      : ["COD", "eSewa", "Khalti"];
  const activeMethodsHuman = activeMethods
    .map((m) => (m === "COD" ? "Cash on Delivery (COD)" : m))
    .join(", ");

  if (params.finalizedInvoiceId) {
    const discountNote =
      pricing.discountAmount > 0
        ? ` (after ${code} ${pricing.discountAmount.toLocaleString()} savings)`
        : "";
    const methodLabel =
      params.preferredPaymentMethod || params.completedPaymentMethod || "COD";
    parts.push(
      `*Order Confirmed — ${params.finalizedInvoiceId}*\n• *Total:* ${code} ${pricing.total.toLocaleString()}${discountNote} (${methodLabel})\n• *Delivery:* ${params.phone} · ${params.location}\n\nInvoice issued for ${params.ownerEmail || "the store owner"}.`
    );
    return parts.join("\n\n");
  }

  if (params.alreadyCompletedInvoiceId) {
    const methodLabel =
      params.preferredPaymentMethod || params.completedPaymentMethod || "COD";
    if (params.isPaymentQuestion || params.preferredPaymentMethod) {
      parts.push(
        `Your order *${params.alreadyCompletedInvoiceId}* (*${code} ${pricing.total.toLocaleString()}*) is already confirmed.\n• *Payment:* ${methodLabel}\n• *Accepted Options:* ${activeMethodsHuman}\n\nMessage any new items anytime to start a fresh order.`
      );
      return parts.join("\n\n");
    }
    if (params.isGreeting) {
      parts.push(
        `Hello${params.customerName ? ` *${params.customerName}*` : ""}! Your order *${params.alreadyCompletedInvoiceId}* (*${code} ${pricing.total.toLocaleString()}*) is confirmed. Let me know anytime if you need anything else.`
      );
      return parts.join("\n\n");
    }
    parts.push(
      `Your order *${params.alreadyCompletedInvoiceId}* (*${code} ${pricing.total.toLocaleString()}*) is already confirmed and sent to ${params.ownerEmail || "the store owner"}. Message any new items anytime to start a fresh order.`
    );
    return parts.join("\n\n");
  }

  if (params.isSavedLocationQuery && params.accepted.length === 0 && !params.finalizedInvoiceId) {
    if (params.location) {
      const coverageNote = params.deliveryCoverage
        ? params.deliveryCoverage.status === "outside_scope"
          ? `\n• *Service Note:* ${params.deliveryCoverage.reason}`
          : `\n• *Delivery ETA:* ${params.deliveryCoverage.etaLabel}`
        : "";
      parts.push(
        `*Saved Delivery Address*\nYes! Your location is saved at our service level:\n• *Address:* *${params.location}*${coverageNote}\n\n${
          params.draftItems.length > 0
            ? `*Next Step:* Reply with your payment method (${activeMethods.join(" / ")}) or send a new address anytime to update it.`
            : `*Next Step:* Message any items you'd like to order — your address will apply automatically, or send a new location anytime to update it.`
        }`
      );
      return parts.join("\n\n");
    }
    parts.push(
      `We don't have a saved delivery location for you yet. Share your area or full address once (for example, "Baneshwor, Kathmandu" or "Biratnagar") and we'll save it for this and future orders!`
    );
    return parts.join("\n\n");
  }

  if (params.awaitingQrPaymentMethod && params.draftItems.length > 0) {
    const accountLine = params.paymentQrAccountLabel
      ? `\n• *Account:* ${params.paymentQrAccountLabel}`
      : "";
    parts.push(
      `Please scan the *${params.awaitingQrPaymentMethod}* QR below to complete your payment.\n• *Amount:* ${code} ${pricing.total.toLocaleString()}${accountLine}\n• *Delivery:* ${params.phone} · ${params.location}\n\n*Next Step:* Reply with a screenshot of your payment confirmation so I can verify it and send your invoice.`
    );
    return parts.join("\n\n");
  }

  if (params.disabledPaymentMethodRequested) {
    parts.push(
      `*${params.disabledPaymentMethodRequested}* is not enabled right now.\n• *Active Payment Options:* ${activeMethodsHuman}\n\n*Next Step:* Reply with one of the active payment methods above to continue.`
    );
    return parts.join("\n\n");
  }

  if (params.suggestedBundle) {
    const availLines = params.suggestedBundle.available_items
      .map((i) => `• ${formatQtyUnit(i.qty, i.unit)} *${i.name}* — ${code} ${i.line_total.toLocaleString()}`)
      .join("\n");
    const missingNames = params.suggestedBundle.missing_ingredients
      .map((m) => m.name)
      .join(", ");
    const bundleIntro =
      params.suggestedBundle.available_items.length > 0
        ? `For *${params.suggestedBundle.dish_name}*, we have these ready:\n${availLines}\n*Bundle Total:* ${code} ${params.suggestedBundle.bundle_total.toLocaleString()}`
        : `We checked our shelf for *${params.suggestedBundle.dish_name}*, though key items are currently out of stock.`;
    const missingClause = missingNames
      ? `\nOut of stock: ${missingNames}.`
      : "";
    const cta =
      params.suggestedBundle.available_items.length > 0
        ? `\n\n*Next Step:* Reply "yes" to add all of these, or ask for any item individually.`
        : "";
    parts.push(`${bundleIntro}${missingClause}${cta}`);
    return parts.join("\n\n");
  }

  if (params.removedItems && params.removedItems.length > 0) {
    const remText = params.removedItems
      .map((i) => `• ${formatQtyUnit(i.qty, i.unit)} ~${i.name}~`)
      .join("\n");
    parts.push(`*Removed from Order*\n${remText}`);
  }

  if (params.accepted.length > 0) {
    const added = params.accepted
      .map(
        (i) =>
          `• ${formatQtyUnit(i.qty, i.unit)} *${i.name}* — ${code} ${i.line_total.toLocaleString()}`
      )
      .join("\n");
    parts.push(`*Added to Order*\n${added}`);
  }

  if (params.rejected.length > 0) {
    const packRejects = params.rejected.filter(
      (r) => r.rejection_type === "pack_size"
    );
    const otherRejects = params.rejected.filter(
      (r) => r.rejection_type !== "pack_size"
    );
    if (packRejects.length > 0) {
      const packText = packRejects
        .map(
          (r) =>
            `• *${r.requested_name}* (${formatQtyUnit(r.requested_qty, r.unit)}): ${r.reason}`
        )
        .join("\n");
      const firstExample =
        packRejects[0].available_packs?.[0]?.split(" (")[0]?.split(" /")[0] ||
        "standard pack";
      parts.push(
        `*Available Packet Sizes*\n${packText}\n\n*Next Step:* Reply with a stocked size (e.g. "${firstExample} ${packRejects[0].requested_name.toLowerCase()}") to add it.`
      );
    }
    if (otherRejects.length > 0) {
      const allUncataloged =
        params.accepted.length === 0 &&
        params.draftItems.length === 0 &&
        otherRejects.every((r) => r.rejection_type === "uncataloged");
      if (allUncataloged) {
        const itemLabel = otherRejects.map((r) => `*${r.requested_name}*`).join(", ");
        // Check for a genuine same-keyword option (e.g. Milk -> Milk Powder) without adding it to cart
        const relatedInv = (params.inventory || []).find(
          (i) =>
            i.stock_qty > 0 &&
            i.stock_policy !== "discontinue" &&
            !isComboSkuName(i.name) &&
            otherRejects.some((r) => {
              const reqNorm = normalizeItemToken(r.requested_name);
              const invNorm = normalizeItemToken(i.name);
              return reqNorm.length >= 3 && invNorm.includes(reqNorm);
            })
        );
        if (relatedInv) {
          parts.push(
            `Sorry, we don't have ${itemLabel} in stock right now. Would you like *${relatedInv.name}* (${code} ${relatedInv.price}/${relatedInv.unit}) instead?`
          );
        } else {
          parts.push(
            `Sorry, we don't have ${itemLabel} in stock right now. Let me know if you need anything else!`
          );
        }
      } else {
        const rejText = otherRejects
          .map(
            (r) =>
              `• *${r.requested_name}* (${formatQtyDisplay(r.requested_qty)} ${r.unit}): ${r.reason}`
          )
          .join("\n");
        parts.push(`*Stock Update*\n${rejText}`);
      }
    }
  }

  if (params.isCatalogInquiry && params.accepted.length === 0) {
    const inv = (params.inventory || []).filter(
      (i) => i.stock_qty > 0 && i.stock_policy !== "discontinue"
    );
    const msgLower = (params.customerMessage || "").toLowerCase();
    const matched = inv.filter((i) =>
      i.name
        .toLowerCase()
        .split(/\s+/)
        .some((w) => w.length >= 3 && msgLower.includes(w))
    );
    if (matched.length > 0) {
      const list = matched
        .slice(0, 5)
        .map(
          (m) =>
            `• *${m.name}* — ${code} ${m.price}/${m.unit} (${formatQtyDisplay(m.stock_qty)} ${m.unit} in stock)`
        )
        .join("\n");
      parts.push(`*Available Now*\n${list}\n\n*Next Step:* Reply with the items and quantities you'd like to add.`);
    } else {
      const sample = inv
        .filter((i) => !isComboSkuName(i.name))
        .slice(0, 6)
        .map((i) => `• *${i.name}* — ${code} ${i.price}/${i.unit}`)
        .join("\n");
      const scrubbed = msgLower
        .replace(
          /\b(can|you|show|me|the|list|of|all|items?|products?|catalog|catalogue|menu|available|what|do|u|have|sell|carry|please|pls|right|now|today)\b/g,
          " "
        )
        .replace(/[^a-z0-9]/g, "")
        .trim();
      const isGeneralListRequest = scrubbed.length < 2;
      parts.push(
        sample
          ? isGeneralListRequest
            ? `*Store Catalog*\n${sample}\n\n*Next Step:* Reply with the items and quantities you'd like to order.`
            : `We don't carry that item yet, though here is what's available right now:\n${sample}`
          : `We don't have any items listed in the catalog right now. Please check back shortly.`
      );
    }
    if (params.draftItems.length > 0) {
      parts.push(`*Current Cart Total:* ${code} ${pricing.total.toLocaleString()}`);
    }
    return parts.join("\n\n");
  }

  if (params.declineSuggestion && params.accepted.length === 0) {
    if (params.draftItems.length > 0) {
      parts.push(
        `No problem at all! Your cart total is *${code} ${pricing.total.toLocaleString()}* — let me know if you need anything else or reply *"done"* to confirm.`
      );
    } else {
      parts.push(
        `No problem at all! Just tell me what items you're looking for whenever you're ready.`
      );
    }
    return parts.join("\n\n");
  }

  if (params.isGreeting && params.accepted.length === 0) {
    if (params.draftItems.length > 0) {
      parts.push(
        `Hello${params.customerName ? ` *${params.customerName}*` : ""}! Your current cart total is *${code} ${pricing.total.toLocaleString()}*. Would you like to add anything else, or reply *"done"* when ready to confirm?`
      );
    } else {
      parts.push(
        `Hello${params.customerName ? ` *${params.customerName}*` : ""}! How can I help you today? Tell me what you're looking for or ask to see our catalog.`
      );
    }
    return parts.join("\n\n");
  }

  if (params.offerJustApplied && params.appliedOffer && pricing.discountAmount > 0) {
    parts.push(
      `*Offer Applied:* ${params.appliedOffer.code} — you saved *${code} ${pricing.discountAmount.toLocaleString()}*!`
    );
  } else if (
    params.personalizedOffer &&
    !params.appliedOffer &&
    params.personalizedOffer.estimated_savings_npr > 0 &&
    params.draftItems.length > 0
  ) {
    parts.push(
      `*Special Deal:* ${params.personalizedOffer.title} (code *${params.personalizedOffer.code}*). Reply *"apply offer"* to use it.`
    );
  }

  if (
    params.recommendedItems &&
    params.recommendedItems.length > 0 &&
    params.accepted.length > 0
  ) {
    const recList = params.recommendedItems
      .slice(0, 2)
      .map(
        (r) =>
          `*${r.name}* (${code} ${(r.discounted_price || r.unit_price).toLocaleString()}/${r.unit})`
      )
      .join(" or ");
    parts.push(`*Optional Add-On:* Would you also like ${recList}? Just reply with the item name.`);
  }

  if (params.isOfferInquiry && params.accepted.length === 0) {
    const offerBullets =
      params.activeOfferBullets && params.activeOfferBullets.length > 0
        ? params.activeOfferBullets
        : params.personalizedOffer
          ? [`*${params.personalizedOffer.code}* — ${params.personalizedOffer.title}`]
          : [];
    if (offerBullets.length > 0) {
      const list = offerBullets.map((b) => `• ${b}`).join("\n");
      const nextHint =
        params.draftItems.length > 0
          ? `*Next Step:* Reply *"apply offer"* to apply a promo to your cart (*${code} ${pricing.total.toLocaleString()}*).`
          : `*Next Step:* Tell me what items you'd like to add, and reply *"apply offer"* when your cart meets the minimum!`;
      parts.push(`*Current Offers & Deals*\n${list}\n\n${nextHint}`);
      return parts.join("\n\n");
    }
  }

  if (params.draftItems.length === 0 && !params.suggestedBundle) {
    if (params.isQrRequest || params.preferredPaymentMethod === "eSewa" || params.preferredPaymentMethod === "Khalti") {
      const onlineMethods = activeMethods.filter((m) => m !== "COD");
      const qrHint =
        onlineMethods.length > 0
          ? `We send *${onlineMethods.join("* & *")}* QR codes right here in WhatsApp once you add items and share your delivery address.`
          : `We currently accept *${activeMethodsHuman}*.`;
      parts.push(
        `${qrHint}\n\n*Next Step:* Tell me what items you'd like to order (e.g. "2kg rice") and your delivery area, then reply *eSewa* or *Khalti* to get the payment QR.`
      );
      return parts.join("\n\n");
    }
    if (params.isPaymentQuestion) {
      parts.push(
        `*Accepted Payments:* ${activeMethodsHuman}.\nTell me what you'd like to order first and choose your preferred payment method when ready.`
      );
      return parts.join("\n\n");
    }
    if (parts.length > 0) {
      return parts.join("\n\n");
    }
    parts.push(
      `Tell me which products or services you need, or ask for our catalog and I'll check availability right away.`
    );
    return parts.join("\n\n");
  }

  if (params.draftItems.length > 0) {
    const missing: string[] = [];
    if (!params.phone) missing.push("phone number");
    if (!params.location) missing.push("delivery location");

    const totalLine =
      pricing.discountAmount > 0
        ? `*Cart Total:* ${code} ${pricing.total.toLocaleString()} (saved ${code} ${pricing.discountAmount.toLocaleString()})`
        : `*Cart Total:* ${code} ${pricing.total.toLocaleString()}`;

    if ((params.isQrRequest || params.isPaymentQuestion) && !params.awaitingQrPaymentMethod) {
      const onlineMethods = activeMethods.filter((m) => m !== "COD");
      if (missing.length > 0 && (params.preferredPaymentMethod === "eSewa" || params.preferredPaymentMethod === "Khalti" || params.isQrRequest)) {
        const chosen =
          params.preferredPaymentMethod && params.preferredPaymentMethod !== "COD"
            ? params.preferredPaymentMethod
            : onlineMethods.join(" or ");
        parts.push(
          `${totalLine}\nWe send *${chosen || activeMethodsHuman}* QR codes right here in WhatsApp as soon as your delivery details are ready.\n\n*Next Step:* Share your ${missing.join(" and ")} so I can send your payment QR immediately.`
        );
        return parts.join("\n\n");
      }
      parts.push(
        `${totalLine}\n• *Payment Options:* ${activeMethodsHuman}\n\n*Next Step:* Reply with your chosen payment method (${activeMethods.join(" / ")}) for ${params.location || "your delivery address"}.`
      );
      return parts.join("\n\n");
    }

    if (params.isDone && missing.length > 0) {
      parts.push(
        `${totalLine}\n\n*Next Step:* Share your ${missing.join(" and ")} so I can confirm checkout.`
      );
    } else if (missing.length > 0) {
      parts.push(
        `${totalLine}\n\n*Next Step:* Add more items anytime, or share your ${missing.join(" & ")} + payment method (${activeMethods.join(" / ")}) to check out.`
      );
    } else {
      const onlineMethods = activeMethods.filter((m) => m !== "COD");
      const savedTag = params.locationNewlySaved
        ? " (saved for future orders)"
        : params.loadedSavedLocation
          ? " (saved address)"
          : "";
      const coverageDetail =
        params.deliveryCoverage?.status === "covered_extended"
          ? `\n• *Service Coverage:* ${params.deliveryCoverage.etaLabel}`
          : params.deliveryCoverage?.status === "outside_scope"
            ? `\n• *Service Coverage:* ${params.deliveryCoverage.reason}`
            : params.deliveryCoverage?.status === "covered_local"
              ? `\n• *Service ETA:* ${params.deliveryCoverage.etaLabel}`
              : "";
      const hint =
        onlineMethods.length > 0
          ? `Reply with *${onlineMethods.join("* or *")}* for a payment QR, or reply *"done"*${activeMethods.includes("COD") ? " for Cash on Delivery" : ""}.`
          : `Reply *"done"* whenever you're ready to confirm.`;
      parts.push(
        `${totalLine}\n• *Delivery:* ${params.location}${savedTag}${coverageDetail}\n\n*Next Step:* ${hint}`
      );
    }
  }

  return parts.join("\n\n");
}
