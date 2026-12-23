import type {
  BusinessIntelligenceSnapshot,
  ComboBundleRecord,
  CustomerPurchaseProfile,
  DemandEventRecord,
  InventoryItemRecord,
  InvoiceRecord,
  PersonalizedOffer,
  RecipeBundleSuggestion,
  SmartProductRecommendation,
  TenantPreferences,
  WhatsAppOrderLine,
  WhatsAppOrderThread,
  WhatsAppRejectedLine,
} from "./types.ts";

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function roundQuantity(n: number): number {
  return Math.round(n * 1000) / 1000;
}

interface RecipeDefinition {
  id: string;
  dish_name: string;
  triggers: RegExp[];
  ingredients: Array<{
    match: RegExp;
    fallbackLabel: string;
    qty: number;
  }>;
}

const RECIPE_CATALOG: RecipeDefinition[] = [
  {
    id: "paneer-tikka",
    dish_name: "Paneer Tikka Kit",
    triggers: [
      /\bpann?e+r\s*ti[ck]+a+\b/i,
      /\btikka\b/i,
      /\bpann?e+r\b.*\b(cook|make|grill|roast|bbq|starter)\b/i,
      /\b(cook|make|prepare)\b.*\bpann?e+r\b/i,
    ],
    ingredients: [
      { match: /paneer/i, fallbackLabel: "Fresh Paneer", qty: 1 },
      { match: /curd|yogurt|dahi/i, fallbackLabel: "Curd / Yogurt (Dahi)", qty: 1 },
      { match: /tikka|garam\s*masala/i, fallbackLabel: "Tikka & Garam Masala Spice Pack", qty: 1 },
      { match: /ginger\s*garlic/i, fallbackLabel: "Ginger Garlic Paste", qty: 1 },
      { match: /capsicum|bell\s*pepper/i, fallbackLabel: "Capsicum (Bell Pepper)", qty: 1 },
      { match: /onion/i, fallbackLabel: "Onion", qty: 1 },
      { match: /butter/i, fallbackLabel: "Butter (Amul)", qty: 1 },
      { match: /cooking\s*oil/i, fallbackLabel: "Cooking Oil", qty: 1 },
    ],
  },
  {
    id: "paneer-curry",
    dish_name: "Paneer Butter Masala Kit",
    triggers: [
      /\b(paneer|panner)\s*(butter\s*masala|curry|gravy|masala|makhani)\b/i,
      /\bmatar\s*pann?e+r\b/i,
    ],
    ingredients: [
      { match: /paneer/i, fallbackLabel: "Fresh Paneer", qty: 1 },
      { match: /butter/i, fallbackLabel: "Butter (Amul)", qty: 1 },
      { match: /tomato/i, fallbackLabel: "Tomato", qty: 1 },
      { match: /onion/i, fallbackLabel: "Onion", qty: 1 },
      { match: /ginger\s*garlic/i, fallbackLabel: "Ginger Garlic Paste", qty: 1 },
      { match: /tikka|garam\s*masala/i, fallbackLabel: "Tikka & Garam Masala Spice Pack", qty: 1 },
    ],
  },
  {
    id: "dal-bhat",
    dish_name: "Everyday Dal Bhat Essentials",
    triggers: [
      /\bdal\s*bha+t\b/i,
      /\b(cook|make|prepare)\b.*\b(dal|lunch|dinner|nepali\s*meal)\b/i,
    ],
    ingredients: [
      { match: /^rice$/i, fallbackLabel: "Rice", qty: 2 },
      { match: /lentils|dal/i, fallbackLabel: "Lentils (Dal)", qty: 1 },
      { match: /cooking\s*oil/i, fallbackLabel: "Cooking Oil", qty: 1 },
      { match: /turmeric|chili/i, fallbackLabel: "Turmeric & Chili Powder", qty: 1 },
      { match: /onion/i, fallbackLabel: "Onion", qty: 1 },
      { match: /tomato/i, fallbackLabel: "Tomato", qty: 1 },
    ],
  },
  {
    id: "masala-chai",
    dish_name: "Nepali Chiya & Snacks Break",
    triggers: [
      /\b(masala\s*)?(chai|chiya|milk\s*tea)\b/i,
      /\btea\s*(and|&|\+)?\s*snacks\b/i,
    ],
    ingredients: [
      { match: /tea\s*leaves|ctc/i, fallbackLabel: "Tea Leaves (CTC)", qty: 1 },
      { match: /milk\s*powder/i, fallbackLabel: "Milk Powder", qty: 1 },
      { match: /^sugar$/i, fallbackLabel: "Sugar", qty: 1 },
      { match: /good\s*day|parle|biscuit/i, fallbackLabel: "Good Day Biscuit", qty: 1 },
    ],
  },
  {
    id: "pulao",
    dish_name: "Veg Pulao & Fried Rice Kit",
    triggers: [
      /\bpulao|pulav|fried\s*rice|biryani\b/i,
    ],
    ingredients: [
      { match: /^rice$/i, fallbackLabel: "Rice", qty: 2 },
      { match: /butter/i, fallbackLabel: "Butter (Amul)", qty: 1 },
      { match: /onion/i, fallbackLabel: "Onion", qty: 1 },
      { match: /capsicum|bell\s*pepper/i, fallbackLabel: "Capsicum (Bell Pepper)", qty: 1 },
      { match: /tikka|garam\s*masala/i, fallbackLabel: "Tikka & Garam Masala Spice Pack", qty: 1 },
      { match: /curd|yogurt/i, fallbackLabel: "Curd / Yogurt (Dahi)", qty: 1 },
    ],
  },
];

function normalizePhoneDigits(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function buildCustomerPurchaseProfile(params: {
  customerName: string;
  phone: string;
  invoices: InvoiceRecord[];
  demandEvents: DemandEventRecord[];
  threads: WhatsAppOrderThread[];
}): CustomerPurchaseProfile {
  const cleanName = params.customerName.trim().toLowerCase();
  const cleanPhone = normalizePhoneDigits(params.phone || "");

  const matchingInvoices = params.invoices.filter((inv) => {
    const invPhone = normalizePhoneDigits(inv.customer_phone || "");
    if (cleanPhone && invPhone && invPhone === cleanPhone) return true;
    return (
      cleanName.length >= 2 &&
      inv.customer_name.trim().toLowerCase() === cleanName
    );
  });

  const matchingEvents = params.demandEvents.filter((ev) => {
    if (ev.outcome === "missed") return false;
    return (
      cleanName.length >= 2 &&
      ev.customer_name.trim().toLowerCase() === cleanName
    );
  });

  const itemAgg = new Map<
    string,
    {
      item_id: string | null;
      name: string;
      unit: string;
      total_qty: number;
      order_count: number;
      last_ordered_at: string;
    }
  >();

  let totalSpent = 0;
  for (const inv of matchingInvoices) {
    totalSpent += inv.total;
    for (const line of inv.items) {
      const key = line.name.toLowerCase();
      const prev = itemAgg.get(key);
      if (prev) {
        prev.total_qty += line.qty;
        prev.order_count += 1;
        if (inv.created_at > prev.last_ordered_at) {
          prev.last_ordered_at = inv.created_at;
        }
      } else {
        itemAgg.set(key, {
          item_id: line.item_id,
          name: line.name,
          unit: line.unit,
          total_qty: line.qty,
          order_count: 1,
          last_ordered_at: inv.created_at,
        });
      }
    }
  }

  for (const ev of matchingEvents) {
    if (ev.outcome !== "ordered") continue;
    const key = ev.item_name.toLowerCase();
    const prev = itemAgg.get(key);
    if (!prev) {
      itemAgg.set(key, {
        item_id: ev.item_id,
        name: ev.item_name,
        unit: ev.unit,
        total_qty: ev.qty,
        order_count: 1,
        last_ordered_at: ev.created_at,
      });
    }
  }

  // Fallback: if demandEvents show ordered history without matching invoice, count those too
  let ordersCount = matchingInvoices.length;
  if (ordersCount === 0 && matchingEvents.length > 0) {
    const distinctDays = new Set(
      matchingEvents.map((e) => e.created_at.slice(0, 10))
    );
    ordersCount = distinctDays.size;
    totalSpent = matchingEvents.reduce((s, e) => s + e.npr_value, 0);
  }

  const avgOrder =
    ordersCount > 0 ? Math.round(totalSpent / ordersCount) : 0;

  const tier: CustomerPurchaseProfile["tier"] =
    ordersCount >= 3 || totalSpent >= 3000
      ? "vip"
      : ordersCount >= 1
        ? "repeat"
        : "new";

  const topItems = Array.from(itemAgg.values())
    .sort((a, b) => b.order_count - a.order_count || b.total_qty - a.total_qty)
    .slice(0, 4);

  return {
    tier,
    orders_count: ordersCount,
    total_spent_npr: totalSpent,
    avg_order_npr: avgOrder,
    top_items: topItems,
  };
}

export function detectDishOrGoalIntent(
  text: string,
  inventory: InventoryItemRecord[]
): RecipeBundleSuggestion | null {
  const lower = text.trim().toLowerCase();
  if (!lower) return null;

  for (const recipe of RECIPE_CATALOG) {
    if (!recipe.triggers.some((re) => re.test(lower))) {
      continue;
    }

    const availableItems: WhatsAppOrderLine[] = [];
    const missingIngredients: Array<{ name: string; reason: string }> = [];

    for (const ing of recipe.ingredients) {
      const match = inventory.find((item) => ing.match.test(item.name));
      if (!match) {
        missingIngredients.push({
          name: ing.fallbackLabel,
          reason: "Not stocked in store catalog",
        });
        continue;
      }
      if (match.stock_policy === "discontinue") {
        missingIngredients.push({
          name: match.name,
          reason: "Discontinued",
        });
        continue;
      }
      if (match.stock_qty <= 0) {
        missingIngredients.push({
          name: match.name,
          reason: "Currently out of stock",
        });
        continue;
      }

      const qty = roundQuantity(Math.min(ing.qty, match.stock_qty));
      availableItems.push({
        item_id: match.id,
        name: match.name,
        unit: match.unit,
        qty,
        unit_price: match.price,
        line_total: roundMoney(qty * match.price),
      });
    }

    if (availableItems.length === 0 && missingIngredients.length === 0) {
      return null;
    }

    const bundleTotal = roundMoney(
      availableItems.reduce((sum, item) => sum + item.line_total, 0)
    );

    return {
      dish_name: recipe.dish_name,
      available_items: availableItems,
      missing_ingredients: missingIngredients,
      bundle_total: bundleTotal,
    };
  }

  return null;
}

export function detectCustomComboIntent(
  text: string,
  combos: ComboBundleRecord[],
  inventory: InventoryItemRecord[]
): RecipeBundleSuggestion | null {
  const lower = text.trim().toLowerCase();
  if (!lower || combos.length === 0) return null;

  for (const combo of combos) {
    if (!combo.active) continue;
    const comboName = combo.name.trim().toLowerCase();
    if (!comboName) continue;
    const comboTokens = comboName
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !/^(combo|bundle|pack|with|and|the)$/.test(w));

    const explicitMatch =
      lower.includes(comboName) ||
      (/\b(combo|bundle|kit|set)\b/i.test(lower) &&
        comboTokens.some((tok) => lower.includes(tok)));

    if (!explicitMatch) continue;

    const availableItems: WhatsAppOrderLine[] = [];
    const missingIngredients: Array<{ name: string; reason: string }> = [];

    for (const comp of combo.components) {
      const inv =
        inventory.find((i) => i.id === comp.item_id) ||
        inventory.find((i) => i.name.toLowerCase() === comp.name.toLowerCase());
      if (!inv) {
        missingIngredients.push({ name: comp.name, reason: "Not in catalog" });
        continue;
      }
      if (inv.stock_policy === "discontinue" || inv.stock_qty <= 0) {
        missingIngredients.push({ name: inv.name, reason: "Currently out of stock" });
        continue;
      }
      const qty = roundQuantity(Math.min(comp.qty, inv.stock_qty));
      availableItems.push({
        item_id: inv.id,
        name: inv.name,
        unit: inv.unit,
        qty,
        unit_price: inv.price,
        line_total: roundMoney(qty * inv.price),
      });
    }

    if (availableItems.length === 0) return null;
    const rawTotal = roundMoney(availableItems.reduce((s, i) => s + i.line_total, 0));
    return {
      dish_name: combo.name,
      available_items: availableItems,
      missing_ingredients: missingIngredients,
      bundle_total:
        missingIngredients.length === 0 && combo.combo_price > 0
          ? Math.min(rawTotal, combo.combo_price)
          : rawTotal,
    };
  }
  return null;
}

export function isBundleConfirmationIntent(text: string): boolean {
  const cleaned = text.trim().toLowerCase();
  if (!cleaned) return false;
  return /^(?:yes(?:\s+(?:please|add|confirm|all|sure|do\s+it|add\s+all|send))?|ok(?:ay)?(?:\s+(?:add|confirm|all|sure))?|confirm(?:\s+(?:all|kit|bundle|items?))?|add\s+(?:all|kit|bundle|them|everything)|sounds\s+good|send\s+(?:all|kit)|take\s+all|go\s+ahead)[.!]*$/i.test(
    cleaned
  );
}

export function isOfferAcceptanceIntent(text: string): boolean {
  const cleaned = text.trim().toLowerCase();
  return /\b(apply\s+(?:offer|discount|code|promo|coupon)|use\s+(?:offer|discount|code)|claim\s+(?:offer|discount)|add\s+offer)\b/i.test(
    cleaned
  );
}

export function isOfferInquiryIntent(text: string): boolean {
  const cleaned = text.trim().toLowerCase();
  return /\b(?:any\s+(?:offer|offers|discount|discounts|deal|deals|promo)|offers?|discount|discounts|coupon|promo(?:\s*code)?|cheaper|special\s+(?:offer|deal)|offer\s+available)\b/i.test(
    cleaned
  );
}

export function describeActiveStoreOffers(params: {
  prefs?: TenantPreferences | null;
  customerProfile: CustomerPurchaseProfile;
  combos?: ComboBundleRecord[];
  currency?: string;
}): {
  hasOffers: boolean;
  bullets: string[];
  summaryText: string;
} {
  const code = (params.currency || "NPR").trim().toUpperCase() || "NPR";
  const bullets: string[] = [];
  const discountsEnabled = params.prefs?.auto_discounts_enabled !== false;

  if (discountsEnabled) {
    if (params.prefs?.auto_discount_mode === "custom") {
      const scope =
        params.prefs.auto_discount_customer_scope === "repeat_or_vip"
          ? "repeat_or_vip"
          : "all";
      if (scope === "all" || params.customerProfile.tier !== "new") {
        const discountType =
          params.prefs.auto_discount_type === "fixed" ? "fixed" : "percent";
        const rawVal = Number(
          params.prefs.auto_discount_value ?? (discountType === "percent" ? 10 : 100)
        );
        const val =
          discountType === "percent"
            ? Math.min(90, Math.max(1, Math.round(rawVal)))
            : Math.max(1, Math.round(rawVal));
        const minSub = Math.max(
          0,
          Math.round(Number(params.prefs.auto_discount_min_subtotal_npr ?? 0))
        );
        const promoCode =
          (params.prefs.auto_discount_code || "")
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9_-]/g, "") ||
          (discountType === "percent" ? `SAVE${val}` : `OFF${val}`);
        const valueLabel =
          discountType === "percent"
            ? `${val}% off`
            : `${code} ${val.toLocaleString()} off`;
        const minClause =
          minSub > 0 ? ` on orders of *${code} ${minSub.toLocaleString()}+*` : "";
        bullets.push(`*${promoCode}* — ${valueLabel}${minClause}`);
      }
    } else {
      if (params.customerProfile.tier === "vip") {
        bullets.push(`*VIP8* — 8% off orders of *${code} 300+*`);
      } else if (params.customerProfile.tier === "repeat") {
        bullets.push(`*LOYAL5* — 5% off orders of *${code} 300+*`);
      } else {
        bullets.push(`*WELCOME50* — ${code} 50 off your first order of *${code} 400+*`);
      }
      bullets.push(`*CART120* — ${code} 120 off basket orders of *${code} 1,500+*`);
    }
  }

  const activeCombos = (params.combos || []).filter((c) => c.active);
  for (const combo of activeCombos.slice(0, 3)) {
    const itemsText = combo.components
      .map((c) => `${c.qty}${c.unit} ${c.name}`)
      .join(" + ");
    bullets.push(
      `*${combo.name}* — *${code} ${combo.combo_price.toLocaleString()}* (${itemsText})`
    );
  }

  return {
    hasOffers: bullets.length > 0,
    bullets,
    summaryText: bullets.join("; "),
  };
}

export function computeCartPricing(params: {
  draftItems: WhatsAppOrderLine[];
  appliedOffer?: PersonalizedOffer | null;
}): {
  subtotal: number;
  discountAmount: number;
  total: number;
  offerValid: boolean;
} {
  const subtotal = roundMoney(
    params.draftItems.reduce((sum, item) => sum + item.line_total, 0)
  );
  const offer = params.appliedOffer;

  if (!offer || subtotal <= 0) {
    return { subtotal, discountAmount: 0, total: subtotal, offerValid: false };
  }

  if (subtotal < offer.min_subtotal_npr) {
    return { subtotal, discountAmount: 0, total: subtotal, offerValid: false };
  }

  let discountAmount = 0;
  if (offer.discount_type === "percent") {
    discountAmount = Math.round((subtotal * offer.discount_value) / 100);
  } else if (offer.discount_type === "fixed") {
    discountAmount = Math.round(offer.discount_value);
  } else if (offer.discount_type === "free_delivery") {
    discountAmount = Math.round(offer.discount_value);
  }

  discountAmount = Math.max(0, Math.min(discountAmount, subtotal));
  const total = roundMoney(Math.max(0, subtotal - discountAmount));

  return { subtotal, discountAmount, total, offerValid: discountAmount > 0 };
}

export function generateSmartRecommendations(params: {
  inventory: InventoryItemRecord[];
  draftItems: WhatsAppOrderLine[];
  rejectedItems: WhatsAppRejectedLine[];
  customerProfile: CustomerPurchaseProfile;
  businessIntel?: BusinessIntelligenceSnapshot | null;
  suggestedBundle?: RecipeBundleSuggestion | null;
  limit?: number;
}): SmartProductRecommendation[] {
  const limit = Math.max(1, Math.min(params.limit ?? 3, 4));
  const inCartIds = new Set(params.draftItems.map((i) => i.item_id));
  const inBundleIds = new Set(
    (params.suggestedBundle?.available_items || []).map((i) => i.item_id)
  );
  const picks: SmartProductRecommendation[] = [];
  const addedIds = new Set<string>();

  const isEligible = (item: InventoryItemRecord | undefined): item is InventoryItemRecord => {
    if (!item) return false;
    if (item.stock_qty <= 0 || item.stock_policy === "discontinue") return false;
    if (inCartIds.has(item.id) || inBundleIds.has(item.id) || addedIds.has(item.id)) {
      return false;
    }
    return true;
  };

  const pushPick = (
    item: InventoryItemRecord,
    reasonTag: SmartProductRecommendation["reason_tag"],
    reasonText: string,
    suggestedQty = 1,
    discountedPrice?: number
  ) => {
    if (picks.length >= limit || !isEligible(item)) return;
    addedIds.add(item.id);
    picks.push({
      item_id: item.id,
      name: item.name,
      unit: item.unit,
      unit_price: item.price,
      discounted_price: discountedPrice,
      stock_qty: item.stock_qty,
      suggested_qty: Math.min(suggestedQty, item.stock_qty),
      reason_tag: reasonTag,
      reason_text: reasonText,
    });
  };

  // 1. Smart swaps for ambiguous or out-of-stock requests
  for (const rej of params.rejectedItems) {
    const reqLower = rej.requested_name.toLowerCase();
    if (/powder|masala|spice/.test(reqLower)) {
      const turmeric = params.inventory.find((i) => /turmeric|chili/i.test(i.name));
      const milkPowder = params.inventory.find((i) => /milk powder/i.test(i.name));
      const tikka = params.inventory.find((i) => /tikka|garam masala/i.test(i.name));
      if (turmeric) pushPick(turmeric, "smart_swap", 'Closest match for "powder"', 1);
      if (milkPowder) pushPick(milkPowder, "smart_swap", 'Dairy option for "powder"', 1);
      if (tikka) pushPick(tikka, "smart_swap", "Popular spice blend", 1);
    } else if (/tomato|tamatar/.test(reqLower)) {
      const capsicum = params.inventory.find((i) => /capsicum/i.test(i.name));
      const curd = params.inventory.find((i) => /curd|yogurt/i.test(i.name));
      if (capsicum) pushPick(capsicum, "smart_swap", "Fresh veggie swap while Tomato restocks", 1);
      if (curd) pushPick(curd, "smart_swap", "Great creamy curry base instead of Tomato", 1);
    }
  }

  // 2. Customer purchase history favorites
  for (const fav of params.customerProfile.top_items) {
    const inv =
      (fav.item_id
        ? params.inventory.find((i) => i.id === fav.item_id)
        : undefined) ||
      params.inventory.find(
        (i) => i.name.toLowerCase() === fav.name.toLowerCase()
      );
    if (inv) {
      pushPick(
        inv,
        "history_favorite",
        `Your usual favorite (${fav.order_count}x ordered)`,
        1
      );
    }
  }

  // 3. Recipe / Cart complementary pairings (non-pushy high-conversion cross-sells)
  const cartNames = params.draftItems.map((d) => d.name.toLowerCase()).join(" ");
  if (/paneer/.test(cartNames)) {
    const butter = params.inventory.find((i) => /butter/i.test(i.name));
    const tikka = params.inventory.find((i) => /tikka|garam masala/i.test(i.name));
    const curd = params.inventory.find((i) => /curd|yogurt/i.test(i.name));
    if (butter) pushPick(butter, "recipe_match", "Rich finish for Paneer dishes", 1);
    if (tikka) pushPick(tikka, "recipe_match", "Essential spice for Paneer", 1);
    if (curd) pushPick(curd, "recipe_match", "Best marinade base with Paneer", 1);
  }
  if (/rice|dal/.test(cartNames)) {
    const dal = params.inventory.find((i) => /lentils|dal/i.test(i.name));
    const oil = params.inventory.find((i) => /cooking oil/i.test(i.name));
    const turmeric = params.inventory.find((i) => /turmeric|chili/i.test(i.name));
    if (dal) pushPick(dal, "frequently_bought", "Often paired with Rice", 1);
    if (oil) pushPick(oil, "frequently_bought", "Kitchen staple with Rice & Dal", 1);
    if (turmeric) pushPick(turmeric, "frequently_bought", "Everyday tadka spice", 1);
  }
  if (/tea|sugar/.test(cartNames)) {
    const biscuits = params.inventory.find((i) => /good day|parle|biscuit/i.test(i.name));
    const milkPowder = params.inventory.find((i) => /milk powder/i.test(i.name));
    if (biscuits) pushPick(biscuits, "frequently_bought", "Popular individual tea-time snack", 1);
    if (milkPowder) pushPick(milkPowder, "frequently_bought", "For creamy milk tea", 1);
  }

  // 4. Co-ordered items from store-wide intelligence
  if (params.businessIntel) {
    for (const pair of params.businessIntel.co_ordered_pairs) {
      for (const itemName of pair.items) {
        const inv = params.inventory.find(
          (i) => i.name.toLowerCase() === itemName.toLowerCase()
        );
        if (inv) {
          pushPick(inv, "frequently_bought", "Popular store pairing", 1);
        }
      }
    }
  }

  // 5. Clearance / bundle deal on slow-moving Green Tea Pack or snacks
  const greenTea = params.inventory.find((i) => /green tea/i.test(i.name));
  if (greenTea && params.draftItems.length > 0) {
    pushPick(
      greenTea,
      "clearance_deal",
      "15% bundle saver on Tea Pack",
      1,
      Math.round(greenTea.price * 0.85)
    );
  }

  // 6. Gentle fallback from popular in-stock items if cart is empty and picks < 2
  if (picks.length < Math.min(2, limit)) {
    const snacks = params.inventory.find((i) => /biscuit|snack/i.test(i.name));
    if (snacks) pushPick(snacks, "frequently_bought", "Easy add-on snack pack", 1);
    const orderedByRequests = [...params.inventory].sort(
      (a, b) => b.chat_request_count - a.chat_request_count
    );
    for (const item of orderedByRequests) {
      if (picks.length >= Math.min(2, limit)) break;
      pushPick(item, "frequently_bought", "Customer favorite in stock", 1);
    }
  }

  return picks.slice(0, limit);
}

export function evaluatePersonalizedOffer(params: {
  thread: WhatsAppOrderThread;
  draftItems: WhatsAppOrderLine[];
  customerProfile: CustomerPurchaseProfile;
  forceShow?: boolean;
  discountsEnabled?: boolean;
  discountRule?: TenantPreferences;
}): PersonalizedOffer | null {
  if (
    params.discountsEnabled === false ||
    params.discountRule?.auto_discounts_enabled === false
  ) {
    return null;
  }

  const subtotal = params.draftItems.reduce((s, i) => s + i.line_total, 0);
  const dismissed = new Set(params.thread.dismissed_offer_codes || []);

  if (subtotal <= 0 && !params.thread.applied_offer) {
    return null;
  }

  // Anti-frustration cooldown: don't re-pitch an offer every single message unless explicitly asked
  if (!params.forceShow && params.thread.last_offer_shown_at) {
    const shownIdx = params.thread.messages.findIndex(
      (m) => m.created_at >= params.thread.last_offer_shown_at!
    );
    const turnsSinceShown =
      shownIdx >= 0
        ? params.thread.messages
            .slice(shownIdx + 1)
            .filter((m) => m.sender === "customer").length
        : 0;
    if (turnsSinceShown < 2 && !params.thread.applied_offer) {
      return null;
    }
  }

  if (params.thread.applied_offer) {
    const pricing = computeCartPricing({
      draftItems: params.draftItems,
      appliedOffer: params.thread.applied_offer,
    });
    return {
      ...params.thread.applied_offer,
      estimated_savings_npr: pricing.discountAmount,
      applied: pricing.offerValid,
    };
  }

  if (params.discountRule?.auto_discount_mode === "custom") {
    const scope =
      params.discountRule.auto_discount_customer_scope === "repeat_or_vip"
        ? "repeat_or_vip"
        : "all";
    if (scope === "repeat_or_vip" && params.customerProfile.tier === "new") {
      return null;
    }
    const discountType =
      params.discountRule.auto_discount_type === "fixed" ? "fixed" : "percent";
    const rawValue = Number(
      params.discountRule.auto_discount_value ??
        (discountType === "percent" ? 10 : 100)
    );
    const discountValue =
      discountType === "percent"
        ? Math.min(90, Math.max(1, Math.round(rawValue)))
        : Math.max(1, Math.round(rawValue));
    const minSub = Math.max(
      0,
      Math.round(Number(params.discountRule.auto_discount_min_subtotal_npr ?? 0))
    );
    const code =
      (params.discountRule.auto_discount_code || "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, "") ||
      (discountType === "percent"
        ? `SAVE${discountValue}`
        : `OFF${discountValue}`);
    if (dismissed.has(code)) {
      return null;
    }
    const effectiveBase =
      subtotal >= minSub ? subtotal : Math.max(subtotal, minSub);
    const estimatedSavings =
      discountType === "percent"
        ? Math.round((effectiveBase * discountValue) / 100)
        : Math.min(discountValue, effectiveBase || discountValue);
    const customLabel = (params.discountRule.auto_discount_label || "").trim();
    const valueLabel =
      discountType === "percent"
        ? `${discountValue}% Off`
        : `NPR ${discountValue.toLocaleString()} Off`;
    const remaining = Math.max(0, minSub - subtotal);
    const title =
      remaining > 0
        ? `Spend NPR ${remaining.toLocaleString()} More -> ${valueLabel}`
        : customLabel || `${valueLabel} (${code})`;
    const description =
      remaining > 0
        ? `Add NPR ${remaining.toLocaleString()} more to unlock ${valueLabel} on orders NPR ${minSub.toLocaleString()}+.`
        : scope === "repeat_or_vip"
          ? `Owner reward for repeat & VIP buyers — ${valueLabel} with code ${code}.`
          : minSub > 0
            ? `Store offer on orders NPR ${minSub.toLocaleString()}+ — save NPR ${estimatedSavings.toLocaleString()} with code ${code}.`
            : `Store offer — save NPR ${estimatedSavings.toLocaleString()} with code ${code}.`;

    return {
      id: `offer-custom-${code.toLowerCase()}`,
      code,
      title,
      description,
      discount_type: discountType,
      discount_value: discountValue,
      min_subtotal_npr: minSub,
      estimated_savings_npr: estimatedSavings,
      applied: false,
    };
  }

  // Build candidate offers tailored to customer history & current cart
  const candidates: PersonalizedOffer[] = [];

  if (params.customerProfile.tier === "vip" && !dismissed.has("VIP8")) {
    const minSub = 300;
    const est = subtotal >= minSub ? Math.round(subtotal * 0.08) : Math.round(minSub * 0.08);
    candidates.push({
      id: "offer-vip8",
      code: "VIP8",
      title: "VIP Loyalty 8% Off",
      description: `Thank you for ${params.customerProfile.orders_count} orders with us — enjoy 8% off today's order.`,
      discount_type: "percent",
      discount_value: 8,
      min_subtotal_npr: minSub,
      estimated_savings_npr: est,
      applied: false,
    });
  } else if (params.customerProfile.tier === "repeat" && !dismissed.has("LOYAL5")) {
    const minSub = 300;
    const est = subtotal >= minSub ? Math.round(subtotal * 0.05) : Math.round(minSub * 0.05);
    candidates.push({
      id: "offer-loyal5",
      code: "LOYAL5",
      title: "Welcome Back 5% Off",
      description: `Repeat customer reward for ${params.thread.customer_name} — instant 5% off orders NPR 300+.`,
      discount_type: "percent",
      discount_value: 5,
      min_subtotal_npr: minSub,
      estimated_savings_npr: est,
      applied: false,
    });
  }

  if (!dismissed.has("CART120") && subtotal >= 600) {
    const remaining = Math.max(0, 1500 - subtotal);
    candidates.push({
      id: "offer-cart120",
      code: "CART120",
      title: remaining === 0 ? "NPR 120 Basket Bonus Unlocked" : `Spend NPR ${remaining.toLocaleString()} More -> Save NPR 120`,
      description:
        remaining === 0
          ? "Your cart crossed NPR 1,500 — apply NPR 120 instant savings at checkout."
          : `Add NPR ${remaining.toLocaleString()} more to unlock NPR 120 off your entire order.`,
      discount_type: "fixed",
      discount_value: 120,
      min_subtotal_npr: 1500,
      estimated_savings_npr: 120,
      applied: false,
    });
  }

  if (params.customerProfile.tier === "new" && !dismissed.has("WELCOME50")) {
    candidates.push({
      id: "offer-welcome50",
      code: "WELCOME50",
      title: "First Order NPR 50 Off",
      description: "Special welcome treat on orders NPR 400+ with fast Kathmandu delivery.",
      discount_type: "fixed",
      discount_value: 50,
      min_subtotal_npr: 400,
      estimated_savings_npr: 50,
      applied: false,
    });
  }

  if (candidates.length === 0) return null;

  // Prefer unlocked offers first, or top loyalty reward when forced/active
  const unlocked = candidates.find((c) => subtotal >= c.min_subtotal_npr);
  if (unlocked) return unlocked;

  return params.forceShow || subtotal >= 250 ? candidates[0] : null;
}
