import type { InventoryItemRecord } from "./types.ts";

export type VoiceLang = "en" | "ne";

export type VoiceIntentType =
  | "navigate"
  | "query_stock"
  | "query_price"
  | "query_low_stock"
  | "query_sales"
  | "query_pending"
  | "adjust_stock"
  | "add_item"
  | "fill_item_field"
  | "confirm_save_item"
  | "cancel_draft"
  | "record_expense"
  | "create_order"
  | "unknown";

export interface AddItemDraft {
  name?: string;
  price?: number;
  unit?: string;
  stock_qty?: number;
  low_stock_threshold?: number;
  sell_mode?: "loose" | "fixed_packs";
  pack_sizes?: string[];
  image_url?: string;
}

export type AddItemMissingField = "name" | "price" | "unit" | "stock_qty";

export interface ParsedVoiceCommand {
  intent: VoiceIntentType;
  language: VoiceLang;
  normalizedText: string;
  targetPath?: string;
  targetLabel?: string;
  itemName?: string;
  itemId?: string;
  qtyDelta?: number;
  unit?: string;
  amount?: number;
  description?: string;
  customerName?: string;
  draftPatch?: AddItemDraft;
  confidence: "high" | "medium" | "low";
}

export interface VoiceCommandExecutionResult {
  ok: boolean;
  intent: VoiceIntentType;
  language: VoiceLang;
  spokenText: string;
  title: string;
  detail: string;
  navigateTo?: string;
  draftAction?: "open" | "patch" | "confirm_save" | "cancel";
  addItemDraft?: AddItemDraft;
  missingFields?: AddItemMissingField[];
  undo?: {
    type: "adjust_stock";
    itemId: string;
    delta: number;
    itemName: string;
  };
  data?: Record<string, unknown>;
}

const DEVANAGARI_DIGITS = "०१२३४५६७८९";

export function normalizeDevanagariDigits(input: string): string {
  let out = "";
  for (const ch of input) {
    const idx = DEVANAGARI_DIGITS.indexOf(ch);
    out += idx >= 0 ? String(idx) : ch;
  }
  return out;
}

export function detectVoiceLanguage(text: string, preferred: VoiceLang = "en"): VoiceLang {
  if (/[\u0900-\u097F]/.test(text)) return "ne";
  if (
    /\b(chamal|chini|tel|dal|pyaj|golbheda|aaja|bikri|nafa|baki|kati|thap|ghatau|kharcha|khola|khol|hernu|her|bata|saman|bill\s+banau|bhada)\b/i.test(
      text
    )
  ) {
    return "ne";
  }
  return preferred;
}

// Common Nepali (Devanagari & Romanized) <-> English grocery/retail terms
const ITEM_ALIASES: Record<string, string[]> = {
  rice: ["rice", "chamal", "चामल", "bhat", "basmati", "मन्सुली", "बासमती"],
  sugar: ["sugar", "chini", "चिनी"],
  oil: ["oil", "tel", "तेल", "cooking oil", "mustard oil", "sunflower oil", "खाने तेल"],
  lentils: ["lentils", "dal", "daal", "दाल", "musuro", "रहर"],
  onion: ["onion", "pyaj", "pyaaj", "प्याज"],
  tomato: ["tomato", "golbheda", "tamatar", "गोलभेडा", "टमाटर"],
  tea: ["tea", "chiya", "चिया", "green tea", "ग्रिन टी"],
  salt: ["salt", "nun", "नुन"],
  flour: ["flour", "aata", "pitho", "पिठो", "आटा", "मैदा"],
  milk: ["milk", "dudh", "दुध", "दूध"],
  egg: ["egg", "eggs", "anda", "अण्डा", "अन्डा"],
  biscuit: ["biscuit", "biscuits", "बिस्कुट"],
  noodle: ["noodle", "noodles", "chowchow", "wai wai", "चाउचाउ", "नुडल्स"],
  soap: ["soap", "sabun", "साबुन"],
  coffee: ["coffee", "कफी"],
  bread: ["bread", "pauroti", "पाउरोटी"],
  butter: ["butter", "मक्खन", "बटर"],
  potato: ["potato", "aalu", "आलु", "आलू"],
};

// Phonetic & South Asian / Nepali-English accent slips seen in speech-to-text.
// unambiguous: auto-normalize silently; ambiguous: keep user text & ask AI to verify.
const PHONETIC_PRODUCT_RULES: Array<{
  pattern: RegExp;
  canonical: string;
  ambiguous?: boolean;
}> = [
  { pattern: /^(tooth\s*brash|tooth\s*baraf|tooth\s*barf|tut\s*brash|tutbrus|tootbrash)$/i, canonical: "Toothbrush" },
  { pattern: /^(brash|brosh|brus|barash)$/i, canonical: "Brush" },
  { pattern: /^(baraf|barf|bharaf|bhraf|braf)$/i, canonical: "Brush", ambiguous: true },
  { pattern: /^(toot\s*pest|tut\s*pest|tutpest|tooth\s*pest|tootpaste)$/i, canonical: "Toothpaste" },
  { pattern: /^(sampu|sempu|shampu|shampo|sampoo)$/i, canonical: "Shampoo" },
  { pattern: /^(biskut|biscit|biskit|biskoot|biskits?)$/i, canonical: "Biscuit" },
  { pattern: /^(sabun|saban|soab|soop)$/i, canonical: "Soap" },
  { pattern: /^(chau\s*chau|chauchau|chow\s*chow|nudal|nudals)$/i, canonical: "Noodles" },
  { pattern: /^(sarf|surf\s*powder)$/i, canonical: "Detergent" },
  { pattern: /^(botol|botal|battel)$/i, canonical: "Bottle" },
  { pattern: /^(pauroti|bread)$/i, canonical: "Bread" },
  { pattern: /^(chamal|chaamal)$/i, canonical: "Rice" },
  { pattern: /^(chini)$/i, canonical: "Sugar" },
  { pattern: /^(dudh|doodh)$/i, canonical: "Milk" },
  { pattern: /^(golbheda|tamatar|tamater)$/i, canonical: "Tomato" },
  { pattern: /^(pyaj|pyaaj)$/i, canonical: "Onion" },
  { pattern: /^(aalu|alu)$/i, canonical: "Potato" },
  { pattern: /^(chiya|chai)$/i, canonical: "Tea" },
  { pattern: /^(anda|andaa)$/i, canonical: "Eggs" },
];

export interface SpokenNameAnalysis {
  cleaned: string;
  possibleCorrection?: string;
  ambiguous: boolean;
}

export function analyzeSpokenProductName(raw: string): SpokenNameAnalysis {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return { cleaned: "", ambiguous: false };
  for (const rule of PHONETIC_PRODUCT_RULES) {
    if (rule.pattern.test(trimmed)) {
      if (rule.ambiguous) {
        return {
          cleaned: trimmed,
          possibleCorrection: rule.canonical,
          ambiguous: true,
        };
      }
      return {
        cleaned: rule.canonical,
        possibleCorrection:
          rule.canonical.toLowerCase() !== trimmed.toLowerCase()
            ? rule.canonical
            : undefined,
        ambiguous: false,
      };
    }
  }
  return { cleaned: trimmed, ambiguous: false };
}

function tokenizeNormalized(text: string): string[] {
  return normalizeDevanagariDigits(text)
    .toLowerCase()
    .replace(/[?,!.।;:()[\]{}"']/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

export function findInventoryItemByVoice(
  text: string,
  inventory: InventoryItemRecord[]
): InventoryItemRecord | null {
  const cleaned = normalizeDevanagariDigits(text).toLowerCase();
  if (!cleaned || inventory.length === 0) return null;

  // 1. Direct name match (longest first so "cooking oil" beats "oil")
  const sorted = [...inventory].sort((a, b) => b.name.length - a.name.length);
  for (const item of sorted) {
    const lowerName = item.name.toLowerCase();
    if (cleaned.includes(lowerName)) {
      return item;
    }
    const baseWord = lowerName.split(/[\s(]/)[0];
    if (baseWord && baseWord.length >= 3 && cleaned.includes(baseWord)) {
      return item;
    }
  }

  // 2. Bilingual Nepali/English alias dictionary match
  for (const [canonical, aliases] of Object.entries(ITEM_ALIASES)) {
    const matchedAlias = aliases.some((alias) => {
      if (/[\u0900-\u097F]/.test(alias)) return cleaned.includes(alias);
      return new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(cleaned);
    });
    if (!matchedAlias) continue;

    const itemMatch = sorted.find((inv) => {
      const invLower = inv.name.toLowerCase();
      return (
        invLower.includes(canonical) ||
        aliases.some((alias) => invLower.includes(alias.toLowerCase()))
      );
    });
    if (itemMatch) return itemMatch;
  }

  // 3. Token overlap fallback
  const tokens = tokenizeNormalized(cleaned).filter((t) => t.length >= 3);
  for (const item of sorted) {
    const invTokens = tokenizeNormalized(item.name);
    if (invTokens.some((it) => it.length >= 3 && tokens.includes(it))) {
      return item;
    }
  }

  return null;
}

function extractFirstNumber(text: string): number | null {
  const normalized = normalizeDevanagariDigits(text);
  const match = normalized.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

interface NavRule {
  path: string;
  labelEn: string;
  labelNe: string;
  patterns: RegExp[];
}

const NAV_RULES: NavRule[] = [
  {
    path: "/dashboard",
    labelEn: "Home",
    labelNe: "होम",
    patterns: [/\b(home|dashboard|overview|main)\b/i, /होम|ड्यासबोर्ड|मुख्य/],
  },
  {
    path: "/whatsapp-orders",
    labelEn: "WhatsApp Orders",
    labelNe: "ह्वाट्सएप अर्डर",
    patterns: [/\b(whatsapp|inbox|chats?|messages?)\b/i, /ह्वाट्सएप|म्यासेज|च्याट/],
  },
  {
    path: "/chat/payments",
    labelEn: "Bills & Payments",
    labelNe: "बिल र भुक्तानी",
    patterns: [
      /\b(bills?|billing|payments?|ledger|orders?|invoices?|accounting|accounts?)\b/i,
      /बिल|भुक्तानी|हिसाब|अर्डर|इनभ्वाइस/,
    ],
  },
  {
    path: "/inventory",
    labelEn: "Stock",
    labelNe: "सामान (स्टक)",
    patterns: [/\b(stock|inventory|catalog|products?|items?)\b/i, /स्टक|सामान|भण्डार/],
  },
  {
    path: "/campaigns",
    labelEn: "Marketing",
    labelNe: "प्रचार / मार्केटिङ",
    patterns: [/\b(marketing|campaigns?|posters?|ads?|promotions?)\b/i, /मार्केटिङ|प्रचार|पोस्टर|विज्ञापन/],
  },
  {
    path: "/automations",
    labelEn: "Automations",
    labelNe: "अटोमेसन",
    patterns: [/\b(automations?|rules?|workflows?)\b/i, /अटोमेसन|नियम/],
  },
  {
    path: "/chat/settings",
    labelEn: "Settings",
    labelNe: "सेटिङ",
    patterns: [/\b(settings?|preferences?|profile|setup|service\s+level)\b/i, /सेटिङ|प्रोफाइल/],
  },
  {
    path: "/chat",
    labelEn: "AI Chat",
    labelNe: "एआई सल्लाह",
    patterns: [/\b(ai\s+chat|advisor|assistant)\b/i, /एआई|सल्लाह/],
  },
];

const NAV_VERB_REGEX = /\b(open|go\s+to|show|take\s+me\s+to|navigate|khola|khol|jau|jaau|dekha|dekhau)\b|खोल|जाउ|देखाउ|हेर/i;

export function parseVoiceCommandRuleBased(
  rawText: string,
  inventory: InventoryItemRecord[],
  preferredLang: VoiceLang = "en"
): ParsedVoiceCommand {
  const normalizedText = normalizeDevanagariDigits(rawText || "").trim();
  const language = detectVoiceLanguage(normalizedText, preferredLang);
  const lower = normalizedText.toLowerCase();

  if (!normalizedText) {
    return {
      intent: "unknown",
      language,
      normalizedText,
      confidence: "low",
    };
  }

  // 1. Check sales / profit / pending payment questions
  if (
    /\b(pending|unpaid|due|baaki\s+paisa|baki\s+paisa|udharo|udhaaro|collect)\b|बाँकी\s+पैसा|उधारो|लिनु\s+बाँकी|पेन्डिङ/i.test(
      normalizedText
    )
  ) {
    return { intent: "query_pending", language, normalizedText, confidence: "high" };
  }

  if (
    /\b(sales?|revenue|profit|earning|income|today'?s?\s+sales?|aaja\s*ko\s*bikri|bikri|nafa|amdani)\b|बिक्री|नाफा|आम्दानी|कमाइ|आजको\s+हिसाब/i.test(
      normalizedText
    ) &&
    !/\b(open|go\s+to|khola|khol)\b|खोल|जाउ/i.test(normalizedText)
  ) {
    return { intent: "query_sales", language, normalizedText, confidence: "high" };
  }

  // 2. Low stock query
  if (
    /\b(low\s+stock|out\s+of\s+stock|running\s+low|restock|sakin|sakkina|sakina)\b|सकिन\s*लागेको|सकिएको|कम\s+भएका\s+सामान|स्टक\s+कम/i.test(
      normalizedText
    )
  ) {
    return { intent: "query_low_stock", language, normalizedText, confidence: "high" };
  }

  // 3. Expense recording (e.g. "record expense 500 delivery", "खर्च ५०० भाडा")
  if (
    /\b(expense|spent|spend|kharcha)\b|खर्च/i.test(normalizedText) &&
    extractFirstNumber(normalizedText) !== null
  ) {
    const amount = extractFirstNumber(normalizedText)!;
    const desc = normalizedText
      .replace(/(\d+(?:\.\d+)?)/, "")
      .replace(
        /\b(record|add|log|new|an|a|expense|spent|spend|on|for|rupees|npr|rs|kharcha|gare|gar)\b|खर्च|थप|राख|रुपैयाँ|रु/gi,
        " "
      )
      .replace(/\s+/g, " ")
      .trim();
    return {
      intent: "record_expense",
      language,
      normalizedText,
      amount,
      description: desc || (language === "ne" ? "दैनिक खर्च" : "Shop expense"),
      confidence: "high",
    };
  }

  // 4. Quick order / bill creation (e.g. "new bill for Ram 2 kg rice", "रामलाई २ केजी चामल बिल बनाउ")
  const matchedItem = findInventoryItemByVoice(normalizedText, inventory);
  const qty = extractFirstNumber(normalizedText);

  if (
    matchedItem &&
    qty !== null &&
    /\b(bill|order|invoice|sold|sell|bech)\b|बिल|अर्डर|बेच/i.test(normalizedText)
  ) {
    const enCustomer = normalizedText.match(/\b(?:for|to)\s+([A-Za-z][A-Za-z\s]{1,24}?)(?:\s+\d|$)/i);
    const neCustomer = normalizedText.match(/^([\u0900-\u097F]+?)(?:लाई|को)/);
    const customerName = (enCustomer?.[1] || neCustomer?.[1] || "").trim() || "Walk-in Customer";
    return {
      intent: "create_order",
      language,
      normalizedText,
      itemName: matchedItem.name,
      itemId: matchedItem.id,
      qtyDelta: qty,
      unit: matchedItem.unit,
      customerName,
      confidence: "medium",
    };
  }

  // 5. Stock adjustment (add / remove / restock) on existing item
  const isExplicitNewItem =
    /\b(new\s+(?:item|product|sku)|add\s+(?:a\s+)?new|create\s+(?:item|product|sku))\b|नयाँ\s+(?:सामान|आइटम|प्रोडक्ट)/i.test(
      normalizedText
    );
  const hasPriceSpec =
    /\b(per|rs\.?|npr|rupees?|rupee|price|rate|cost)\b|\d+\s*\/|प्रति|मूल्य|भाउ|रु\.?/i.test(
      normalizedText
    );
  const isLiquidVsPowderMismatch = Boolean(
    matchedItem &&
      /\bpowder\b/i.test(matchedItem.name) &&
      !/\bpowder\b/i.test(normalizedText) &&
      /\b(l|lr|ltr|liter|liters|litre|litres|ml)\b|लिटर/i.test(normalizedText)
  );
  const isAddStock =
    /\b(add|restock|plus|increase|received|got|create|thap|thapnu|thapa|badhau|hal|halnu|rakh|rakhnu)\b|थप|थप्नु|बढाउ|आयो|हाल|राख/i.test(
      normalizedText
    );
  const isReduceStock =
    /\b(remove|subtract|minus|reduce|deduct|ghatau|ghataunu|nikal)\b|घटाउ|घटाउनु|निकाल/i.test(
      normalizedText
    );

  // If user explicitly asks to add a new item, includes a unit price (e.g. "add milk 120 per liter"),
  // hits a liquid-vs-powder mismatch (Milk vs Milk Powder), or item is NOT in inventory -> start Add Item guided flow!
  if (
    isExplicitNewItem ||
    (isAddStock &&
      !isReduceStock &&
      (!matchedItem || hasPriceSpec || isLiquidVsPowderMismatch))
  ) {
    const draftPatch = extractAddItemFieldsFromText(normalizedText);
    if (draftPatch.name || isExplicitNewItem) {
      return {
        intent: "add_item",
        language,
        normalizedText,
        itemName: draftPatch.name,
        unit: draftPatch.unit,
        amount: draftPatch.price,
        qtyDelta: draftPatch.stock_qty,
        draftPatch,
        targetPath: "/inventory",
        targetLabel: language === "ne" ? "सामान थप्ने फारम" : "Add Item",
        confidence: draftPatch.name ? "high" : "medium",
      };
    }
  }

  if (matchedItem && qty !== null && (isAddStock || isReduceStock)) {
    return {
      intent: "adjust_stock",
      language,
      normalizedText,
      itemName: matchedItem.name,
      itemId: matchedItem.id,
      qtyDelta: isReduceStock ? -qty : qty,
      unit: matchedItem.unit,
      confidence: "high",
    };
  }

  // 6. Stock quantity inquiry (check before generic "how much" price check so "How much rice is left?" reports stock!)
  if (
    matchedItem &&
    /\b(how\s+many|left|available|remaining|stock|check|baki|baaki|cha|chha)\b|बाँकी|स्टक|कति\s+(?:बाँकी|छ|बोरा|केजी|वटा)|हेर/i.test(
      normalizedText
    )
  ) {
    return {
      intent: "query_stock",
      language,
      normalizedText,
      itemName: matchedItem.name,
      itemId: matchedItem.id,
      confidence: "high",
    };
  }

  // 7. Price inquiry
  if (
    matchedItem &&
    /\b(price|cost|rate|how\s+much|bhau|mulya|dam|daam)\b|भाउ|मूल्य|दाम|कति\s+पर्छ|कति\s+रुपैयाँ/i.test(
      normalizedText
    )
  ) {
    return {
      intent: "query_price",
      language,
      normalizedText,
      itemName: matchedItem.name,
      itemId: matchedItem.id,
      confidence: "high",
    };
  }

  // 8. Generic Nepali "कति" fallback -> stock check
  if (matchedItem && /\bkati\b|कति/i.test(normalizedText)) {
    return {
      intent: "query_stock",
      language,
      normalizedText,
      itemName: matchedItem.name,
      itemId: matchedItem.id,
      confidence: "high",
    };
  }

  // 8. Navigation commands
  if (NAV_VERB_REGEX.test(normalizedText) || lower.split(" ").length <= 2) {
    for (const rule of NAV_RULES) {
      if (rule.patterns.some((rx) => rx.test(normalizedText))) {
        return {
          intent: "navigate",
          language,
          normalizedText,
          targetPath: rule.path,
          targetLabel: language === "ne" ? rule.labelNe : rule.labelEn,
          confidence: NAV_VERB_REGEX.test(normalizedText) ? "high" : "medium",
        };
      }
    }
  }

  // 9. Single item spoken alone -> check its stock naturally
  if (matchedItem && lower.split(" ").length <= 3) {
    return {
      intent: "query_stock",
      language,
      normalizedText,
      itemName: matchedItem.name,
      itemId: matchedItem.id,
      confidence: "medium",
    };
  }

  return {
    intent: "unknown",
    language,
    normalizedText,
    confidence: "low",
  };
}

const VOICE_UNIT_MAP: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\b(liter|liters|litre|litres|ltr|lts|lt|lrs|lr)\b|लिटर/i, canonical: "L" },
  { pattern: /\b(kg|kgs|kilo|kilos)\b|केजी|किलो/i, canonical: "kg" },
  { pattern: /\b(gram|grams|gm)\b|ग्राम/i, canonical: "g" },
  { pattern: /\b(ml)\b|मिली/i, canonical: "ml" },
  { pattern: /\b(pack|packs|packet|packets|pkt)\b|प्याक|प्याकेट/i, canonical: "pack" },
  { pattern: /\b(bottle|bottles|btl)\b|बोतल/i, canonical: "bottle" },
  { pattern: /\b(box|boxes)\b|बक्स/i, canonical: "box" },
  { pattern: /\b(dozen|dz)\b|दर्जन/i, canonical: "dozen" },
  { pattern: /\b(pcs|pc|piece|pieces)\b|पिस|वटा/i, canonical: "pcs" },
];

export function extractVoiceUnit(text: string): string | undefined {
  for (const entry of VOICE_UNIT_MAP) {
    if (entry.pattern.test(text)) {
      return entry.canonical;
    }
  }
  return undefined;
}

export function extractAddItemFieldsFromText(rawText: string): AddItemDraft {
  const text = normalizeDevanagariDigits(rawText || "").trim();
  const patch: AddItemDraft = {};
  if (!text) return patch;

  const detectedUnit = extractVoiceUnit(text);
  if (detectedUnit) {
    patch.unit = detectedUnit;
  }

  // Price patterns: "120 per liter", "npr 120", "rs 120", "price 120", "120 rs", "रु 120", "मूल्य 120", "120/L"
  const priceMatch =
    text.match(/(?:price|rate|cost|npr|rs\.?|rupees|rupee|मूल्य|भाउ|दाम|रु\.?)\s*(?:is|of|:|=)?\s*(\d+(?:\.\d+)?)/i) ||
    text.match(/(\d+(?:\.\d+)?)\s*(?:npr|rs\.?|rupees|rupee|रुपैयाँ|रु\.?)\b/i) ||
    text.match(/(\d+(?:\.\d+)?)\s*(?:\/|\bper\b|\bप्रति\b)\s*(?:kg|kgs|kilo|g|gm|l|lr|ltr|liter|litre|ml|pack|packet|pcs|pc|piece|bottle|box|dozen|केजी|किलो|लिटर|पिस|प्याक)/i);
  if (priceMatch) {
    const p = Number(priceMatch[1]);
    if (Number.isFinite(p) && p > 0) {
      patch.price = Math.round(p * 100) / 100;
    }
  }

  // Stock quantity patterns: "10 qty", "stock 10", "quantity 10", "10 in stock", "10 kg", "स्टक 10", "10 वटा"
  const stockMatch =
    text.match(/(?:stock|qty|quantity|have|स्टक|परिमाण)\s*(?:is|of|:|=)?\s*(\d+(?:\.\d+)?)/i) ||
    text.match(/(\d+(?:\.\d+)?)\s*(?:qty|quantity|in\s+stock|pcs|pc|piece|pieces|pack|packs|packet|packets|bottles?|boxes?|dozen|kg|kgs|kilo|g|gm|l|lr|ltr|liter|liters|litre|ml|वटा|पिस|प्याक|केजी|किलो|लिटर|बोतल)\b(?!\s*(?:npr|rs|rupees))/i);
  if (stockMatch) {
    const s = Number(stockMatch[1]);
    if (Number.isFinite(s) && s >= 0 && s !== patch.price) {
      patch.stock_qty = Math.round(s * 1000) / 1000;
    }
  }

  // Alert threshold: "alert 5", "low stock alert 5"
  const alertMatch = text.match(/(?:alert|threshold|low\s+stock(?:\s+alert)?|चेतावनी)\s*(?:at|is|:|=)?\s*(\d+(?:\.\d+)?)/i);
  if (alertMatch) {
    const a = Number(alertMatch[1]);
    if (Number.isFinite(a) && a >= 0) {
      patch.low_stock_threshold = a;
    }
  }

  // Fixed pack mode hint
  if (/\b(fixed\s+packs?|packets?|sealed)\b|प्याकेट/i.test(text)) {
    patch.sell_mode = "fixed_packs";
  } else if (/\b(loose|weighable)\b|खुला/i.test(text)) {
    patch.sell_mode = "loose";
  }

  // Clean product name by removing command verbs, numbers, prices, units, filler words
  const cleanedName = text
    .replace(/\b(add|create|new|item|product|sku|called|named|to|stock|inventory|catalog|with|at|of|is|a|an|the|my|please|pls|for|per|price|rate|cost|npr|rs\.?|rupees|rupee|qty|quantity|in|alert|threshold|low|fixed|loose|packs?|packets?|pieces?|pcs|pc|bottles?|boxes?|kg|kgs|kilo|kilos|grams?|gm|g|liters?|litres?|ltr|lts|lt|lrs|lr|l|ml|dozen|thap|thapnu|rakh|rakhnu|hal|halnu|naya|saman)\b/gi, " ")
    .replace(/(?:नयाँ|सामान|आइटम|प्रोडक्ट|थप|थप्नु|राख|राख्नु|मूल्य|भाउ|दाम|स्टक|परिमाण|प्रति|रु\.?|रुपैयाँ|केजी|किलो|लिटर|ग्राम|प्याक|प्याकेट|बोतल|बक्स|पिस|वटा|चेतावनी|छ|हो|गर|गर्नुहोस्)/g, " ")
    .replace(/\d+(?:\.\d+)?/g, " ")
    .replace(/[/:=,.;!?()[\]{}"']/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleanedName.length >= 2) {
    patch.name = cleanedName
      .split(" ")
      .map((w) => (/^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w))
      .join(" ");
  }

  return patch;
}

export function getMissingAddItemFields(draft: AddItemDraft): AddItemMissingField[] {
  const missing: AddItemMissingField[] = [];
  if (!draft.name || draft.name.trim().length < 2) missing.push("name");
  if (!Number.isFinite(draft.price) || (draft.price ?? 0) <= 0) missing.push("price");
  if (!draft.unit || !draft.unit.trim()) missing.push("unit");
  if (!Number.isFinite(draft.stock_qty) || (draft.stock_qty ?? -1) < 0) {
    missing.push("stock_qty");
  }
  return missing;
}

export function mergeAddItemDraft(
  current: AddItemDraft | null | undefined,
  patch: AddItemDraft | null | undefined
): AddItemDraft {
  const next: AddItemDraft = { ...(current || {}) };
  if (!patch) return next;
  if (typeof patch.name === "string" && patch.name.trim().length >= 2) {
    next.name = patch.name.trim();
  }
  if (typeof patch.price === "number" && Number.isFinite(patch.price) && patch.price > 0) {
    next.price = Math.round(patch.price * 100) / 100;
  }
  if (typeof patch.unit === "string" && patch.unit.trim()) {
    next.unit = patch.unit.trim();
  }
  if (typeof patch.stock_qty === "number" && Number.isFinite(patch.stock_qty) && patch.stock_qty >= 0) {
    next.stock_qty = Math.round(patch.stock_qty * 1000) / 1000;
  }
  if (
    typeof patch.low_stock_threshold === "number" &&
    Number.isFinite(patch.low_stock_threshold) &&
    patch.low_stock_threshold >= 0
  ) {
    next.low_stock_threshold = patch.low_stock_threshold;
  }
  if (patch.sell_mode === "loose" || patch.sell_mode === "fixed_packs") {
    next.sell_mode = patch.sell_mode;
  }
  if (Array.isArray(patch.pack_sizes) && patch.pack_sizes.length > 0) {
    next.pack_sizes = patch.pack_sizes.map((s) => String(s).trim()).filter(Boolean);
  }
  if (typeof patch.image_url === "string" && patch.image_url.trim()) {
    next.image_url = patch.image_url.trim();
  }
  return next;
}

export function buildAddItemPrompt(
  draft: AddItemDraft,
  language: VoiceLang,
  currency = "NPR"
): {
  title: string;
  detail: string;
  spokenText: string;
  missingFields: AddItemMissingField[];
} {
  const missingFields = getMissingAddItemFields(draft);
  const isNe = language === "ne";

  if (missingFields.length === 0) {
    const unit = draft.unit || "pcs";
    const summary = `${draft.name} · ${currency} ${draft.price}/${unit} · ${draft.stock_qty} ${unit}`;
    return {
      title: isNe ? "सेभ गर्न तयार छ" : `Ready to save ${draft.name}`,
      detail: isNe
        ? `${summary} — जाँच गर्नुहोस् र "सेभ गर" भन्नुहोस् वा Save थिच्नुहोस्।`
        : `${summary} — verify the form, then say "save it" or tap Save.`,
      spokenText: isNe
        ? `${draft.name} को मूल्य ${draft.price} ${currency} प्रति ${unit} र स्टक ${draft.stock_qty} ${unit} भरियो। ठिक छ भने सेभ गर भन्नुहोस्।`
        : `${draft.name} is filled at ${currency} ${draft.price} per ${unit} with ${draft.stock_qty} ${unit} in stock. Verify and say save it to confirm.`,
      missingFields,
    };
  }

  const labelsEn: Record<AddItemMissingField, string> = {
    name: "product name",
    price: `price (${currency})`,
    unit: "unit (kg, L, pack, pcs)",
    stock_qty: "stock quantity",
  };
  const labelsNe: Record<AddItemMissingField, string> = {
    name: "सामानको नाम",
    price: `मूल्य (${currency})`,
    unit: "एकाइ (kg, L, pack, pcs)",
    stock_qty: "स्टक संख्या",
  };

  const askList = missingFields.map((f) => (isNe ? labelsNe[f] : labelsEn[f]));
  const askJoined = askList.length <= 2
    ? askList.join(isNe ? " र " : " and ")
    : `${askList.slice(0, -1).join(", ")}${isNe ? " र " : ", and "}${askList[askList.length - 1]}`;

  const filledParts: string[] = [];
  if (draft.name) filledParts.push(draft.name);
  if (draft.price) filledParts.push(`${currency} ${draft.price}`);
  if (draft.unit) filledParts.push(`/${draft.unit}`);
  if (draft.stock_qty !== undefined) filledParts.push(`Qty ${draft.stock_qty}`);

  return {
    title: isNe
      ? `${draft.name || "नयाँ सामान"} फारम खुल्यो`
      : draft.name
        ? `Adding ${draft.name}`
        : "Adding new item",
    detail: isNe
      ? `कृपया ${askJoined} भन्नुहोस्${filledParts.length ? ` (भरिएको: ${filledParts.join(" · ")})` : ""}।`
      : `Please tell me the ${askJoined}${filledParts.length ? ` (filled: ${filledParts.join(" · ")})` : ""}.`,
    spokenText: isNe
      ? `${draft.name ? `${draft.name} को फारम खोलियो। ` : "नयाँ सामानको फारम खोलियो। "}कृपया ${askJoined} भन्नुहोस्।`
      : `${draft.name ? `Opened Add Item for ${draft.name}. ` : "Opened Add Item. "}What is the ${askJoined}?`,
    missingFields,
  };
}

export function parseAddItemDraftReply(
  rawText: string,
  currentDraft: AddItemDraft,
  preferredLang: VoiceLang = "en"
): ParsedVoiceCommand {
  const normalizedText = normalizeDevanagariDigits(rawText || "").trim();
  const language = detectVoiceLanguage(normalizedText, preferredLang);
  const lower = normalizedText.toLowerCase();

  // Confirm & save triggers
  if (
    /^(yes\s+)?(save(\s+it|\s+now|\s+this|\s+product|\s+item)?|confirm(\s+and\s+save|\s+it)?|looks\s+good|all\s+good|done|ok\s+save|okay\s+save|go\s+ahead|submit|yes|ok|okay|sure|yep|yeah)\s*[.!?]*$/i.test(
      lower
    ) ||
    /\b(save\s+it|save\s+now|save\s+this|save\s+product|confirm\s+save|seva?\s+gar)\b|सेभ\s*गर|सेभ\s*गर्नुहोस्|राखिदेउ|राख|हुन्छ\s*सेभ|ठिक\s*छ\s*सेभ/i.test(
      normalizedText
    )
  ) {
    return {
      intent: "confirm_save_item",
      language,
      normalizedText,
      draftPatch: currentDraft,
      confidence: "high",
    };
  }

  // Cancel draft triggers
  if (
    /^(cancel|stop|discard|never\s*mind|close|exit|no|nope)\s*[.!?]*$/i.test(lower) ||
    /\b(cancel\s+it|don'?t\s+save|discard\s+it|chhoda?)\b|रद्द|छोड|बन्द\s*गर|सेभ\s*नगर/i.test(
      normalizedText
    )
  ) {
    return {
      intent: "cancel_draft",
      language,
      normalizedText,
      confidence: "high",
    };
  }

  const missing = getMissingAddItemFields(currentDraft);
  const patch: AddItemDraft = extractAddItemFieldsFromText(normalizedText);

  // If the user replies with a bare number (e.g. "120" or "10"), map it cleanly to the first missing numeric field!
  const bareNumMatch = normalizedText.match(/^\s*(\d+(?:\.\d+)?)\s*([a-zA-Z\u0900-\u097F]+)?\s*$/);
  if (bareNumMatch) {
    const num = Number(bareNumMatch[1]);
    if (Number.isFinite(num) && num >= 0) {
      if (missing.includes("price") && num > 0 && patch.price === undefined) {
        patch.price = Math.round(num * 100) / 100;
      } else if (missing.includes("stock_qty") && patch.stock_qty === undefined) {
        patch.stock_qty = Math.round(num * 1000) / 1000;
      }
    }
    const bareUnit = bareNumMatch[2] ? extractVoiceUnit(bareNumMatch[2]) : undefined;
    if (bareUnit) {
      patch.unit = bareUnit;
    }
  }

  // If name is missing and the text looks like a short product name with no numbers, use it
  if (missing.includes("name") && !patch.name && !/\d/.test(normalizedText)) {
    const clean = normalizedText.replace(/[.!?]+$/g, "").trim();
    if (clean.length >= 2 && clean.split(/\s+/).length <= 5) {
      patch.name = clean;
    }
  }

  // Avoid overwriting an already-set product name when answering just price/qty/unit
  if (currentDraft.name && !/\b(rename|change\s+name|name\s+is|call\s+it)\b|नाम/i.test(normalizedText)) {
    delete patch.name;
  }

  const hasAnyPatch =
    patch.name !== undefined ||
    patch.price !== undefined ||
    patch.unit !== undefined ||
    patch.stock_qty !== undefined ||
    patch.low_stock_threshold !== undefined ||
    patch.sell_mode !== undefined;

  if (hasAnyPatch) {
    return {
      intent: "fill_item_field",
      language,
      normalizedText,
      draftPatch: patch,
      confidence: "high",
    };
  }

  return {
    intent: "unknown",
    language,
    normalizedText,
    confidence: "low",
  };
}
