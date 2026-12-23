import type {
  AiReplyTone,
  BusinessCategory,
  BusinessProfile,
  InventorySellMode,
  OnboardingStatus,
} from "./types.ts";
import { buildDefaultServiceLevelConfig } from "./service-level.ts";

export interface BusinessCategoryMeta {
  id: BusinessCategory;
  label: string;
  shortLabel: string;
  description: string;
  defaultUnit: string;
  sampleDeliveryRule: string;
  defaultHours: string;
}

export const BUSINESS_CATEGORIES: BusinessCategoryMeta[] = [
  {
    id: "general_retail",
    label: "General Retail & Consumer Goods",
    shortLabel: "General Retail",
    description: "Everyday retail shops, gift stores, multi-brand outlets, and wholesalers",
    defaultUnit: "pc",
    sampleDeliveryRule: "Same-day local delivery available; nationwide shipping in 2–4 business days.",
    defaultHours: "9:30 AM – 8:00 PM (Mon–Sun)",
  },
  {
    id: "apparel_fashion",
    label: "Apparel, Footwear & Boutique",
    shortLabel: "Apparel & Boutique",
    description: "Clothing brands, boutiques, footwear, bags, and accessories",
    defaultUnit: "pc",
    sampleDeliveryRule: "Standard shipping 1–3 days; size exchanges accepted within 7 days unworn.",
    defaultHours: "10:00 AM – 8:00 PM (Daily)",
  },
  {
    id: "cafe_restaurant",
    label: "Cafe, Bakery & Food Service",
    shortLabel: "Cafe & Food",
    description: "Cafes, bakeries, cloud kitchens, restaurants, and specialty drinks",
    defaultUnit: "serving",
    sampleDeliveryRule: "Hot local delivery within 30–45 minutes or counter pickup.",
    defaultHours: "7:30 AM – 10:00 PM (Daily)",
  },
  {
    id: "electronics",
    label: "Electronics, Gadgets & Accessories",
    shortLabel: "Electronics & Tech",
    description: "Phones, laptops, audio gear, smart accessories, and repairs",
    defaultUnit: "pc",
    sampleDeliveryRule: "Insured courier delivery with warranty card; in-store pickup available.",
    defaultHours: "10:00 AM – 7:30 PM (Sun–Fri)",
  },
  {
    id: "beauty_salon",
    label: "Beauty, Skincare & Wellness Salon",
    shortLabel: "Beauty & Salon",
    description: "Skincare studios, cosmetics, salons, spas, and grooming services",
    defaultUnit: "session",
    sampleDeliveryRule: "In-studio appointments & home-care product delivery within 24 hours.",
    defaultHours: "9:00 AM – 7:30 PM (Tue–Sun)",
  },
  {
    id: "grocery_mart",
    label: "Grocery, Mart & Fresh Foods",
    shortLabel: "Grocery & Mart",
    description: "Mini-marts, kirana stores, organic produce, and pantry staples",
    defaultUnit: "kg",
    sampleDeliveryRule: "Express neighborhood delivery within 45–60 minutes.",
    defaultHours: "7:00 AM – 9:00 PM (Daily)",
  },
  {
    id: "services",
    label: "Home, Repair & Professional Services",
    shortLabel: "Local Services",
    description: "Cleaning, maintenance, consulting, fitness coaching, or agency work",
    defaultUnit: "service",
    sampleDeliveryRule: "On-site visits or remote consultations booked by time slot.",
    defaultHours: "9:00 AM – 6:00 PM (Mon–Sat)",
  },
  {
    id: "other",
    label: "Other Custom Business",
    shortLabel: "Other Business",
    description: "Any specialized storefront, B2B distributor, studio, or custom commerce",
    defaultUnit: "unit",
    sampleDeliveryRule: "Flexible pickup, courier, or scheduled fulfillment.",
    defaultHours: "9:00 AM – 7:00 PM (Mon–Sat)",
  },
];

export const SUPPORTED_CURRENCIES: Array<{
  code: string;
  label: string;
  symbol: string;
}> = [
  { code: "NPR", label: "NPR (Nepalese Rupee)", symbol: "NPR" },
  { code: "USD", label: "USD (US Dollar)", symbol: "$" },
  { code: "INR", label: "INR (Indian Rupee)", symbol: "INR" },
  { code: "EUR", label: "EUR (Euro)", symbol: "€" },
  { code: "GBP", label: "GBP (British Pound)", symbol: "£" },
  { code: "AED", label: "AED (UAE Dirham)", symbol: "AED" },
  { code: "AUD", label: "AUD (Australian Dollar)", symbol: "A$" },
  { code: "CAD", label: "CAD (Canadian Dollar)", symbol: "C$" },
  { code: "SGD", label: "SGD (Singapore Dollar)", symbol: "S$" },
];

export interface StarterCatalogItem {
  name: string;
  unit: string;
  nprBasePrice: number;
  stock_qty: number;
  low_stock_threshold: number;
  sell_mode: InventorySellMode;
  pack_sizes?: string[];
}

export interface StarterCatalogBundle {
  items: StarterCatalogItem[];
  combo?: {
    name: string;
    description: string;
    componentNames: string[];
    discountRatio: number;
  };
}

export function normalizeCurrencyCode(raw?: string | null): string {
  const code = (raw || "").trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(code)) return code;
  return "NPR";
}

export function formatCurrencyAmount(
  amount: number,
  currencyCode?: string | null
): string {
  const code = normalizeCurrencyCode(currencyCode);
  const rounded = Math.round(Number(amount || 0) * 100) / 100;
  const formatted = Number.isInteger(rounded)
    ? rounded.toLocaleString()
    : rounded.toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
  return `${code} ${formatted}`;
}

export function scalePriceForCurrency(
  nprBasePrice: number,
  currencyCode?: string | null
): number {
  const code = normalizeCurrencyCode(currencyCode);
  if (code === "NPR") return Math.max(1, Math.round(nprBasePrice));
  if (code === "INR") return Math.max(1, Math.round(nprBasePrice * 0.625));
  if (code === "AED") return Math.max(1, Math.round((nprBasePrice / 36) * 10) / 10);
  if (code === "USD" || code === "EUR" || code === "GBP" || code === "CAD" || code === "AUD" || code === "SGD") {
    const val = nprBasePrice / 130;
    return Math.max(1, Math.round(val));
  }
  return Math.max(1, Math.round(nprBasePrice));
}

export function getCategoryMeta(category?: string | null): BusinessCategoryMeta {
  return (
    BUSINESS_CATEGORIES.find((c) => c.id === category) ||
    BUSINESS_CATEGORIES[0]
  );
}

export function buildCategoryStarterCatalog(
  category: BusinessCategory,
  currencyCode = "NPR"
): {
  items: Array<Omit<StarterCatalogItem, "nprBasePrice"> & { price: number }>;
  combo?: {
    name: string;
    description: string;
    componentNames: string[];
    combo_price: number;
  };
} {
  const presets: Record<BusinessCategory, StarterCatalogBundle> = {
    apparel_fashion: {
      items: [
        { name: "Classic Cotton Crew T-Shirt", unit: "pc", nprBasePrice: 1250, stock_qty: 28, low_stock_threshold: 8, sell_mode: "fixed_packs" },
        { name: "Relaxed Linen Overshirt", unit: "pc", nprBasePrice: 2800, stock_qty: 14, low_stock_threshold: 5, sell_mode: "fixed_packs" },
        { name: "Everyday Canvas Tote Bag", unit: "pc", nprBasePrice: 950, stock_qty: 22, low_stock_threshold: 6, sell_mode: "fixed_packs" },
        { name: "Slim Stretch Chino Trousers", unit: "pc", nprBasePrice: 3200, stock_qty: 11, low_stock_threshold: 4, sell_mode: "fixed_packs" },
        { name: "Organic Wool Scarf", unit: "pc", nprBasePrice: 1650, stock_qty: 9, low_stock_threshold: 4, sell_mode: "fixed_packs" },
      ],
      combo: {
        name: "Weekend Capsule Set",
        description: "Cotton Crew T-Shirt paired with our Everyday Canvas Tote Bag.",
        componentNames: ["Classic Cotton Crew T-Shirt", "Everyday Canvas Tote Bag"],
        discountRatio: 0.9,
      },
    },
    cafe_restaurant: {
      items: [
        { name: "Single-Origin Iced Latte", unit: "cup", nprBasePrice: 320, stock_qty: 60, low_stock_threshold: 15, sell_mode: "fixed_packs" },
        { name: "Butter Almond Croissant", unit: "pc", nprBasePrice: 280, stock_qty: 24, low_stock_threshold: 8, sell_mode: "fixed_packs" },
        { name: "Artisan Sourdough Sandwich", unit: "serving", nprBasePrice: 540, stock_qty: 18, low_stock_threshold: 6, sell_mode: "fixed_packs" },
        { name: "Matcha Oat Cooler", unit: "cup", nprBasePrice: 380, stock_qty: 30, low_stock_threshold: 10, sell_mode: "fixed_packs" },
        { name: "House Roasted Coffee Beans", unit: "pack", nprBasePrice: 1150, stock_qty: 16, low_stock_threshold: 5, sell_mode: "fixed_packs", pack_sizes: ["250g", "500g"] },
      ],
      combo: {
        name: "Morning Coffee & Croissant Combo",
        description: "Single-Origin Iced Latte with a fresh Butter Almond Croissant.",
        componentNames: ["Single-Origin Iced Latte", "Butter Almond Croissant"],
        discountRatio: 0.88,
      },
    },
    electronics: {
      items: [
        { name: "65W GaN Fast USB-C Charger", unit: "pc", nprBasePrice: 3400, stock_qty: 18, low_stock_threshold: 5, sell_mode: "fixed_packs" },
        { name: "Braided USB-C to C Cable (2m)", unit: "pc", nprBasePrice: 850, stock_qty: 40, low_stock_threshold: 10, sell_mode: "fixed_packs" },
        { name: "Active Noise-Cancelling Earbuds", unit: "pc", nprBasePrice: 5800, stock_qty: 10, low_stock_threshold: 4, sell_mode: "fixed_packs" },
        { name: "Aluminum Laptop Stand", unit: "pc", nprBasePrice: 2400, stock_qty: 14, low_stock_threshold: 4, sell_mode: "fixed_packs" },
        { name: "20,000mAh PD Power Bank", unit: "pc", nprBasePrice: 4200, stock_qty: 12, low_stock_threshold: 4, sell_mode: "fixed_packs" },
      ],
      combo: {
        name: "Work-From-Anywhere Power Bundle",
        description: "65W GaN Charger paired with the 2m Braided USB-C Cable.",
        componentNames: ["65W GaN Fast USB-C Charger", "Braided USB-C to C Cable (2m)"],
        discountRatio: 0.9,
      },
    },
    beauty_salon: {
      items: [
        { name: "Signature Haircut & Blowout", unit: "session", nprBasePrice: 1800, stock_qty: 30, low_stock_threshold: 5, sell_mode: "fixed_packs" },
        { name: "Hydrating Botanical Facial", unit: "session", nprBasePrice: 3200, stock_qty: 20, low_stock_threshold: 5, sell_mode: "fixed_packs" },
        { name: "Vitamin C Glow Serum (30ml)", unit: "bottle", nprBasePrice: 1950, stock_qty: 16, low_stock_threshold: 5, sell_mode: "fixed_packs" },
        { name: "Argan Deep Repair Hair Mask", unit: "jar", nprBasePrice: 1450, stock_qty: 15, low_stock_threshold: 4, sell_mode: "fixed_packs" },
        { name: "Soothing Aloe Recovery Gel", unit: "jar", nprBasePrice: 950, stock_qty: 24, low_stock_threshold: 6, sell_mode: "fixed_packs" },
      ],
      combo: {
        name: "Weekend Glow Ritual",
        description: "Hydrating Botanical Facial plus Vitamin C Glow Serum for home care.",
        componentNames: ["Hydrating Botanical Facial", "Vitamin C Glow Serum (30ml)"],
        discountRatio: 0.9,
      },
    },
    grocery_mart: {
      items: [
        { name: "Basmati Rice", unit: "kg", nprBasePrice: 160, stock_qty: 40, low_stock_threshold: 10, sell_mode: "loose" },
        { name: "Cold-Pressed Cooking Oil", unit: "L", nprBasePrice: 310, stock_qty: 18, low_stock_threshold: 6, sell_mode: "fixed_packs", pack_sizes: ["500ml", "1L"] },
        { name: "Organic Red Lentils (Dal)", unit: "kg", nprBasePrice: 210, stock_qty: 22, low_stock_threshold: 6, sell_mode: "loose" },
        { name: "Artisan Green Tea", unit: "pack", nprBasePrice: 360, stock_qty: 20, low_stock_threshold: 5, sell_mode: "fixed_packs" },
        { name: "Farm Fresh Paneer", unit: "pack", nprBasePrice: 280, stock_qty: 14, low_stock_threshold: 4, sell_mode: "fixed_packs" },
      ],
      combo: {
        name: "Everyday Pantry Essentials",
        description: "Basmati Rice (2kg) and Cooking Oil (1L) staple combo.",
        componentNames: ["Basmati Rice", "Cold-Pressed Cooking Oil"],
        discountRatio: 0.92,
      },
    },
    services: {
      items: [
        { name: "Initial Discovery Consultation", unit: "session", nprBasePrice: 1500, stock_qty: 25, low_stock_threshold: 5, sell_mode: "fixed_packs" },
        { name: "Standard On-Site Service Visit", unit: "visit", nprBasePrice: 2500, stock_qty: 20, low_stock_threshold: 4, sell_mode: "fixed_packs" },
        { name: "Deep Maintenance Package", unit: "package", nprBasePrice: 5500, stock_qty: 12, low_stock_threshold: 3, sell_mode: "fixed_packs" },
        { name: "Priority Express Turnaround", unit: "service", nprBasePrice: 3500, stock_qty: 15, low_stock_threshold: 4, sell_mode: "fixed_packs" },
      ],
    },
    general_retail: {
      items: [
        { name: "Insulated Stainless Tumbler", unit: "pc", nprBasePrice: 1450, stock_qty: 25, low_stock_threshold: 6, sell_mode: "fixed_packs" },
        { name: "Hardcover Minimalist Notebook", unit: "pc", nprBasePrice: 650, stock_qty: 35, low_stock_threshold: 8, sell_mode: "fixed_packs" },
        { name: "Cedar & Bergamot Scented Candle", unit: "jar", nprBasePrice: 1200, stock_qty: 18, low_stock_threshold: 5, sell_mode: "fixed_packs" },
        { name: "Gift Box Packaging Add-on", unit: "box", nprBasePrice: 250, stock_qty: 40, low_stock_threshold: 10, sell_mode: "fixed_packs" },
      ],
      combo: {
        name: "Curated Desk & Home Gift Set",
        description: "Insulated Tumbler + Hardcover Notebook ready for gifting.",
        componentNames: ["Insulated Stainless Tumbler", "Hardcover Minimalist Notebook"],
        discountRatio: 0.9,
      },
    },
    other: {
      items: [
        { name: "Signature Product / Offering", unit: "unit", nprBasePrice: 1500, stock_qty: 20, low_stock_threshold: 5, sell_mode: "fixed_packs" },
        { name: "Starter Bundle Package", unit: "set", nprBasePrice: 3200, stock_qty: 12, low_stock_threshold: 4, sell_mode: "fixed_packs" },
        { name: "Express Priority Service", unit: "unit", nprBasePrice: 900, stock_qty: 25, low_stock_threshold: 5, sell_mode: "fixed_packs" },
      ],
    },
  };

  const selected = presets[category] || presets.general_retail;
  const scaledItems = selected.items.map((item) => ({
    name: item.name,
    unit: item.unit,
    price: scalePriceForCurrency(item.nprBasePrice, currencyCode),
    stock_qty: item.stock_qty,
    low_stock_threshold: item.low_stock_threshold,
    sell_mode: item.sell_mode,
    ...(item.pack_sizes ? { pack_sizes: item.pack_sizes } : {}),
  }));

  let combo:
    | {
        name: string;
        description: string;
        componentNames: string[];
        combo_price: number;
      }
    | undefined;

  if (selected.combo) {
    const sum = selected.combo.componentNames.reduce((acc, cName) => {
      const match = scaledItems.find((i) => i.name === cName);
      return acc + (match?.price || 0);
    }, 0);
    combo = {
      name: selected.combo.name,
      description: selected.combo.description,
      componentNames: selected.combo.componentNames,
      combo_price: Math.max(1, Math.round(sum * selected.combo.discountRatio)),
    };
  }

  return { items: scaledItems, combo };
}

export function buildDefaultBusinessProfile(params: {
  businessName?: string | null;
  category?: BusinessCategory;
  currency?: string;
  location?: string;
  onboardingStatus?: OnboardingStatus;
}): BusinessProfile {
  const category = params.category || "general_retail";
  const meta = getCategoryMeta(category);
  const aiTone: AiReplyTone =
    category === "apparel_fashion" || category === "beauty_salon"
      ? "editorial_boutique"
      : category === "services" || category === "electronics"
        ? "professional_concise"
        : "warm_friendly";

  const baseProfile: BusinessProfile = {
    business_name: params.businessName?.trim() || "My Business",
    business_category: category,
    custom_category_label: null,
    location: params.location?.trim() || "",
    currency: normalizeCurrencyCode(params.currency || "NPR"),
    website_url: null,
    website_summary: null,
    brand_tone: null,
    ai_reply_tone: aiTone,
    working_hours: meta.defaultHours,
    delivery_policy: meta.sampleDeliveryRule,
    return_refund_policy: null,
    extracted_offerings: [],
    last_website_analyzed_at: null,
    onboarding_status: params.onboardingStatus || "pending",
    onboarding_step: 1,
    workspace_init_mode: null,
    updated_at: new Date().toISOString(),
  };

  return {
    ...baseProfile,
    service_level: buildDefaultServiceLevelConfig(baseProfile),
  };
}
