import type {
  BusinessProfile,
  DeliveryCoverageScope,
  DemandEventRecord,
  OrderRecord,
  SavedCustomerRecord,
  ServiceLevelConfig,
  ServiceLevelTier,
  WhatsAppOrderThread,
} from "./types.ts";

export interface ServiceLevelPreset {
  tier: ServiceLevelTier;
  label: string;
  shortLabel: string;
  coverage_scope: DeliveryCoverageScope;
  delivery_eta_local: string;
  delivery_eta_outstation: string;
  default_free_delivery_min_npr: number | null;
  default_cities: string[];
  summary: string;
  delivery_policy_template: string;
}

export const SERVICE_LEVEL_PRESETS: Record<ServiceLevelTier, ServiceLevelPreset> = {
  standard: {
    tier: "standard",
    label: "Standard Local",
    shortLabel: "Local",
    coverage_scope: "local_only",
    delivery_eta_local: "60–90 minutes",
    delivery_eta_outstation: "Store pickup or local courier inquiry",
    default_free_delivery_min_npr: null,
    default_cities: ["Kathmandu"],
    summary: "Neighborhood delivery within your primary store city plus store pickup.",
    delivery_policy_template: "Local city delivery within 60–90 minutes or store pickup.",
  },
  express: {
    tier: "express",
    label: "Express Metro Valley",
    shortLabel: "Express",
    coverage_scope: "metro_valley",
    delivery_eta_local: "45–60 minutes",
    delivery_eta_outstation: "Same-day Valley rider dispatch",
    default_free_delivery_min_npr: 1000,
    default_cities: ["Kathmandu", "Lalitpur", "Patan", "Bhaktapur", "Kirtipur"],
    summary:
      "Fast 45–60 min delivery across Kathmandu Valley (Kathmandu, Lalitpur, Bhaktapur) with free shipping above threshold.",
    delivery_policy_template:
      "Express 45–60 min delivery across Kathmandu, Lalitpur & Bhaktapur (free on qualifying orders).",
  },
  priority_nationwide: {
    tier: "priority_nationwide",
    label: "Priority Nationwide",
    shortLabel: "Nationwide",
    coverage_scope: "nationwide",
    delivery_eta_local: "30–45 minutes",
    delivery_eta_outstation: "1–2 business days via nationwide courier",
    default_free_delivery_min_npr: 800,
    default_cities: [
      "Kathmandu",
      "Lalitpur",
      "Patan",
      "Bhaktapur",
      "Pokhara",
      "Biratnagar",
      "Chitwan",
      "Bharatpur",
      "Butwal",
      "Dharan",
      "Birgunj",
      "Hetauda",
      "Itahari",
      "Janakpur",
      "Nepalgunj",
    ],
    summary:
      "Priority 30–45 min metro delivery plus all-Nepal nationwide courier to Pokhara, Biratnagar, Chitwan, Dharan, Butwal & more.",
    delivery_policy_template:
      "Priority 30–45 min metro delivery & 1–2 day nationwide courier across Nepal (Biratnagar, Pokhara, Chitwan, Butwal, Dharan & more).",
  },
};

const TYPO_CITY_CANONICAL: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\b(?:birat\s*nag[ae]r|biratnager|brt)\b/i, canonical: "Biratnagar" },
  { pattern: /\b(?:kath?m?ndu|kathamndu|kathmndu|ktm)\b/i, canonical: "Kathmandu" },
  { pattern: /\b(?:lalitpur|laliptur|patan)\b/i, canonical: "Lalitpur" },
  { pattern: /\b(?:bhakt?pur|bhaktapur|bkt)\b/i, canonical: "Bhaktapur" },
  { pattern: /\b(?:pokh?ra|pokhara|pkr)\b/i, canonical: "Pokhara" },
  { pattern: /\b(?:bharatpur|chitwan|narayangarh)\b/i, canonical: "Chitwan" },
  { pattern: /\b(?:butwal|bhairahawa)\b/i, canonical: "Butwal" },
  { pattern: /\b(?:dharan|itahari)\b/i, canonical: "Dharan" },
  { pattern: /\b(?:birgunj|birganj)\b/i, canonical: "Birgunj" },
  { pattern: /\b(?:hetauda)\b/i, canonical: "Hetauda" },
  { pattern: /\b(?:janakpur|dham)\b/i, canonical: "Janakpur" },
  { pattern: /\b(?:nepalgunj|nepalganj)\b/i, canonical: "Nepalgunj" },
  { pattern: /\b(?:dhangadhi)\b/i, canonical: "Dhangadhi" },
  { pattern: /\b(?:baneshwor|baneshor|new\s*baneshwor)\b/i, canonical: "Baneshwor, Kathmandu" },
  { pattern: /\b(?:koteshwor|koteswor)\b/i, canonical: "Koteshwor, Kathmandu" },
  { pattern: /\b(?:kalanki)\b/i, canonical: "Kalanki, Kathmandu" },
  { pattern: /\b(?:maharajgunj|maharajganj)\b/i, canonical: "Maharajgunj, Kathmandu" },
  { pattern: /\b(?:lazimpat)\b/i, canonical: "Lazimpat, Kathmandu" },
  { pattern: /\b(?:thamel)\b/i, canonical: "Thamel, Kathmandu" },
  { pattern: /\b(?:bouddha|boudha)\b/i, canonical: "Bouddha, Kathmandu" },
  { pattern: /\b(?:jawalakhel|jawlakhel)\b/i, canonical: "Jawalakhel, Lalitpur" },
  { pattern: /\b(?:pulchowk)\b/i, canonical: "Pulchowk, Lalitpur" },
  { pattern: /\b(?:satdobato)\b/i, canonical: "Satdobato, Lalitpur" },
  { pattern: /\b(?:sanepa)\b/i, canonical: "Sanepa, Lalitpur" },
  { pattern: /\b(?:chabahil)\b/i, canonical: "Chabahil, Kathmandu" },
  { pattern: /\b(?:balaju)\b/i, canonical: "Balaju, Kathmandu" },
  { pattern: /\b(?:gongabu)\b/i, canonical: "Gongabu, Kathmandu" },
  { pattern: /\b(?:imadol)\b/i, canonical: "Imadol, Lalitpur" },
];

const METRO_NEIGHBORHOOD_HINTS =
  /\b(kathmandu|ktm|lalitpur|patan|bhaktapur|kirtipur|baneshwor|koteshwor|kalanki|maharajgunj|lazimpat|thamel|bouddha|jawalakhel|jawlakhel|pulchowk|chabahil|balaju|gongabu|satdobato|imadol|balkot|new\s*road|bagbazar|putalisadak|tinkune|sinamangal|sanepa|kumaripati)\b/i;

export function normalizeCustomerPhoneKey(phone?: string | null, remoteJid?: string | null): string {
  const digits = (phone || "").replace(/\D/g, "");
  if (digits.length >= 7) {
    return digits.length > 10 ? digits.slice(-10) : digits;
  }
  const jidDigits = (remoteJid || "").split("@")[0]?.replace(/\D/g, "") || "";
  if (jidDigits.length >= 7) {
    return jidDigits.length > 10 ? jidDigits.slice(-10) : jidDigits;
  }
  const cleanJid = (remoteJid || "").trim().toLowerCase();
  return cleanJid || "";
}

const NON_LOCATION_STOPWORDS = new Set([
  "saved",
  "save",
  "yes",
  "no",
  "ok",
  "okay",
  "done",
  "same",
  "none",
  "missing",
  "unknown",
  "check",
  "please",
  "pls",
  "location",
  "address",
  "service",
  "stored",
  "here",
  "there",
  "yet",
]);

export function normalizeLocationText(raw: string): string {
  const trimmed = raw.trim().replace(/^[\s,:-]+|[\s,:-]+$/g, "").replace(/\s+/g, " ");
  if (!trimmed) return "";
  if (NON_LOCATION_STOPWORDS.has(trimmed.toLowerCase())) return "";

  // Fix standalone city/neighborhood typos cleanly while preserving detailed prefixes like "Jhamsikhel, Lalitpur"
  for (const entry of TYPO_CITY_CANONICAL) {
    if (entry.pattern.test(trimmed)) {
      const leftover = trimmed.replace(entry.pattern, "").replace(/[\s,]+/g, "");
      if (!leftover) {
        return entry.canonical;
      }
    }
  }

  let out = trimmed;
  for (const entry of TYPO_CITY_CANONICAL) {
    if (entry.pattern.test(out)) {
      out = out.replace(entry.pattern, entry.canonical.split(",")[0]);
    }
  }
  return out;
}

export function isSavedLocationQueryIntent(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  return (
    /\b(?:is\s+(?:my\s+)?(?:location|address|service)\s+saved|did\s+you\s+save\s+(?:my\s+)?(?:location|address)|check\s+(?:my\s+)?saved\s+(?:location|address)|what\s+is\s+my\s+saved\s+(?:location|address)|do\s+you\s+have\s+my\s+(?:location|address))\b/i.test(
      lower
    ) ||
    /\b(?:same\s+(?:location|address|place)|use\s+(?:my\s+)?saved\s+(?:location|address)|deliver\s+to\s+(?:my\s+)?saved\s+(?:location|address))\b/i.test(
      lower
    )
  );
}

export function buildDefaultServiceLevelConfig(
  profile?: Partial<BusinessProfile> | null
): ServiceLevelConfig {
  const policyText = (profile?.delivery_policy || "").toLowerCase();
  const inferredTier: ServiceLevelTier =
    /all\s*nepal|outside\s*valley|nationwide\s+courier|biratnagar|pokhara/i.test(policyText)
      ? "priority_nationwide"
      : "express";

  const preset = SERVICE_LEVEL_PRESETS[inferredTier];
  const primaryCity = profile?.location?.split(",")[0]?.trim();
  const baseCities = Array.from(
    new Set(
      [...(primaryCity ? [primaryCity] : []), ...preset.default_cities].filter(Boolean)
    )
  );

  return {
    tier: preset.tier,
    coverage_scope: preset.coverage_scope,
    service_cities: baseCities,
    delivery_eta_local: preset.delivery_eta_local,
    delivery_eta_outstation: preset.delivery_eta_outstation,
    free_delivery_min_npr: preset.default_free_delivery_min_npr,
    pickup_enabled: true,
    auto_save_customer_location: true,
  };
}

export function normalizeServiceLevelConfig(
  raw?: Partial<ServiceLevelConfig> | null,
  profile?: Partial<BusinessProfile> | null
): ServiceLevelConfig {
  const defaults = buildDefaultServiceLevelConfig(profile);
  const tier: ServiceLevelTier =
    raw?.tier === "standard" || raw?.tier === "express" || raw?.tier === "priority_nationwide"
      ? raw.tier
      : defaults.tier;
  const preset = SERVICE_LEVEL_PRESETS[tier];
  const coverage_scope: DeliveryCoverageScope =
    raw?.coverage_scope === "local_only" ||
    raw?.coverage_scope === "metro_valley" ||
    raw?.coverage_scope === "nationwide"
      ? raw.coverage_scope
      : raw?.tier
        ? preset.coverage_scope
        : defaults.coverage_scope;

  const cities = Array.isArray(raw?.service_cities)
    ? Array.from(
        new Set(
          raw.service_cities
            .map((c) => String(c || "").trim())
            .filter(Boolean)
        )
      )
    : raw?.tier
      ? preset.default_cities
      : defaults.service_cities;

  const minFree =
    raw?.free_delivery_min_npr === null
      ? null
      : typeof raw?.free_delivery_min_npr === "number" &&
          Number.isFinite(raw.free_delivery_min_npr) &&
          raw.free_delivery_min_npr > 0
        ? Math.round(raw.free_delivery_min_npr)
        : raw?.tier
          ? preset.default_free_delivery_min_npr
          : defaults.free_delivery_min_npr;

  return {
    tier,
    coverage_scope,
    service_cities: cities.length > 0 ? cities : preset.default_cities,
    delivery_eta_local: raw?.delivery_eta_local?.trim() || preset.delivery_eta_local,
    delivery_eta_outstation:
      raw?.delivery_eta_outstation?.trim() || preset.delivery_eta_outstation,
    free_delivery_min_npr: minFree,
    pickup_enabled: raw?.pickup_enabled !== undefined ? Boolean(raw.pickup_enabled) : true,
    auto_save_customer_location:
      raw?.auto_save_customer_location !== undefined
        ? Boolean(raw.auto_save_customer_location)
        : true,
  };
}

export interface DeliveryCoverageEvaluation {
  status: "covered_local" | "covered_extended" | "outside_scope" | "unknown";
  normalizedLocation: string;
  etaLabel: string;
  coverageScope: DeliveryCoverageScope;
  serviceTier: ServiceLevelTier;
  freeDeliveryMinNpr: number | null;
  pickupEnabled: boolean;
  reason: string;
}

export function evaluateDeliveryZoneCoverage(params: {
  customerLocation: string;
  businessProfile?: Partial<BusinessProfile> | null;
}): DeliveryCoverageEvaluation {
  const cfg = normalizeServiceLevelConfig(
    params.businessProfile?.service_level,
    params.businessProfile
  );
  const normalizedLocation = normalizeLocationText(params.customerLocation || "");
  if (!normalizedLocation) {
    return {
      status: "unknown",
      normalizedLocation: "",
      etaLabel: cfg.delivery_eta_local,
      coverageScope: cfg.coverage_scope,
      serviceTier: cfg.tier,
      freeDeliveryMinNpr: cfg.free_delivery_min_npr,
      pickupEnabled: cfg.pickup_enabled,
      reason: "Customer delivery location not provided yet.",
    };
  }

  const lowerLoc = normalizedLocation.toLowerCase();
  const primaryHub =
    params.businessProfile?.location?.split(",")[0]?.trim().toLowerCase() || "kathmandu";

  const isPrimaryHub =
    lowerLoc.includes(primaryHub) ||
    (primaryHub === "kathmandu" &&
      /\b(kathmandu|ktm|baneshwor|koteshwor|kalanki|maharajgunj|lazimpat|thamel|bouddha|chabahil|balaju|gongabu|new\s*road|tinkune|sinamangal)\b/i.test(
        lowerLoc
      ));

  if (isPrimaryHub) {
    return {
      status: "covered_local",
      normalizedLocation,
      etaLabel: cfg.delivery_eta_local,
      coverageScope: cfg.coverage_scope,
      serviceTier: cfg.tier,
      freeDeliveryMinNpr: cfg.free_delivery_min_npr,
      pickupEnabled: cfg.pickup_enabled,
      reason: `Direct local delivery within ${cfg.delivery_eta_local}.`,
    };
  }

  const matchesMetro =
    cfg.coverage_scope !== "local_only" && METRO_NEIGHBORHOOD_HINTS.test(lowerLoc);
  const matchesConfiguredCity = cfg.service_cities.some((c) => {
    const cityLower = c.trim().toLowerCase();
    return cityLower.length >= 3 && lowerLoc.includes(cityLower);
  });

  if (matchesMetro) {
    return {
      status: "covered_local",
      normalizedLocation,
      etaLabel: cfg.delivery_eta_local,
      coverageScope: cfg.coverage_scope,
      serviceTier: cfg.tier,
      freeDeliveryMinNpr: cfg.free_delivery_min_npr,
      pickupEnabled: cfg.pickup_enabled,
      reason: `Covered under Express Metro delivery (${cfg.delivery_eta_local}).`,
    };
  }

  if (cfg.coverage_scope === "nationwide" || matchesConfiguredCity) {
    return {
      status: "covered_extended",
      normalizedLocation,
      etaLabel: cfg.delivery_eta_outstation,
      coverageScope: cfg.coverage_scope,
      serviceTier: cfg.tier,
      freeDeliveryMinNpr: cfg.free_delivery_min_npr,
      pickupEnabled: cfg.pickup_enabled,
      reason: `Covered under ${SERVICE_LEVEL_PRESETS[cfg.tier].label} (${cfg.delivery_eta_outstation}).`,
    };
  }

  return {
    status: "outside_scope",
    normalizedLocation,
    etaLabel: cfg.delivery_eta_outstation,
    coverageScope: cfg.coverage_scope,
    serviceTier: cfg.tier,
    freeDeliveryMinNpr: cfg.free_delivery_min_npr,
    pickupEnabled: cfg.pickup_enabled,
    reason: `Currently configured for ${cfg.service_cities.slice(0, 4).join(", ")}${
      cfg.pickup_enabled ? " (store pickup also available)" : ""
    }.`,
  };
}

export function resolveSavedLocationForCustomer(params: {
  phone?: string | null;
  remoteJid?: string | null;
  savedCustomers: SavedCustomerRecord[];
  threads: WhatsAppOrderThread[];
  orders: OrderRecord[];
}): { location: string; source: "customer_book" | "thread" | "order" } | null {
  const key = normalizeCustomerPhoneKey(params.phone, params.remoteJid);
  if (!key) return null;

  const fromBook = params.savedCustomers.find(
    (c) =>
      c.saved_location.trim() &&
      (c.phone_key === key ||
        (params.remoteJid && c.remote_jid && c.remote_jid === params.remoteJid))
  );
  if (fromBook) {
    return {
      location: normalizeLocationText(fromBook.saved_location),
      source: "customer_book",
    };
  }

  const fromThread = params.threads.find(
    (t) =>
      t.location.trim() &&
      (normalizeCustomerPhoneKey(t.phone, t.remote_jid) === key ||
        (params.remoteJid && t.remote_jid && t.remote_jid === params.remoteJid))
  );
  if (fromThread) {
    return {
      location: normalizeLocationText(fromThread.location),
      source: "thread",
    };
  }

  const fromOrder = params.orders.find(
    (o) => o.location?.trim() && normalizeCustomerPhoneKey(o.phone || o.customer) === key
  );
  if (fromOrder?.location) {
    return {
      location: normalizeLocationText(fromOrder.location),
      source: "order",
    };
  }

  return null;
}

export interface ServiceLevelInsight {
  current_tier: ServiceLevelTier;
  current_label: string;
  score: number; // 0-100 service maturity score
  saved_customer_locations_count: number;
  out_of_area_cities_requested: string[];
  next_recommended_tier: ServiceLevelTier | null;
  next_tier_label: string | null;
  upgrade_reasons: string[];
}

export function buildServiceLevelInsight(params: {
  profile: BusinessProfile;
  savedCustomers: SavedCustomerRecord[];
  threads: WhatsAppOrderThread[];
  demandEvents?: DemandEventRecord[];
}): ServiceLevelInsight {
  const cfg = normalizeServiceLevelConfig(params.profile.service_level, params.profile);
  const preset = SERVICE_LEVEL_PRESETS[cfg.tier];

  const primaryHub =
    params.profile.location?.split(",")[0]?.trim().toLowerCase() || "kathmandu";

  const outOfAreaSet = new Set<string>();
  const allLocations = [
    ...params.threads.map((t) => t.location),
    ...params.savedCustomers.map((c) => c.saved_location),
    ...(params.demandEvents || []).map((e) => e.location),
  ];

  for (const loc of allLocations) {
    const norm = normalizeLocationText(loc || "");
    if (!norm) continue;
    const evalRes = evaluateDeliveryZoneCoverage({
      customerLocation: norm,
      businessProfile: params.profile,
    });
    if (evalRes.status === "outside_scope") {
      outOfAreaSet.add(norm);
    } else if (
      cfg.coverage_scope !== "nationwide" &&
      !norm.toLowerCase().includes(primaryHub) &&
      !METRO_NEIGHBORHOOD_HINTS.test(norm)
    ) {
      outOfAreaSet.add(norm);
    }
  }

  const outOfAreaCities = Array.from(outOfAreaSet).slice(0, 6);

  let score = cfg.tier === "priority_nationwide" ? 80 : cfg.tier === "express" ? 60 : 40;
  if (cfg.auto_save_customer_location) score += 10;
  if (cfg.free_delivery_min_npr && cfg.free_delivery_min_npr > 0) score += 5;
  if (cfg.pickup_enabled) score += 5;
  score = Math.min(100, score);

  const nextTier: ServiceLevelTier | null =
    cfg.tier === "standard"
      ? "express"
      : cfg.tier === "express"
        ? "priority_nationwide"
        : null;

  const upgradeReasons: string[] = [];
  if (!cfg.auto_save_customer_location) {
    upgradeReasons.push(
      "Enable one-time customer address memory so returning buyers never repeat their location."
    );
  }
  if (outOfAreaCities.length > 0 && cfg.coverage_scope !== "nationwide") {
    upgradeReasons.push(
      `Customers requested delivery to ${outOfAreaCities.join(", ")} — expand to Priority Nationwide to capture out-of-valley orders.`
    );
  }
  if (!cfg.free_delivery_min_npr) {
    upgradeReasons.push(
      "Set a free-delivery order threshold (e.g. NPR 1,000+) to lift average basket size."
    );
  }
  if (cfg.tier === "standard") {
    upgradeReasons.push(
      "Upgrade to Express Metro Valley to unlock 45–60 min delivery SLAs across Kathmandu, Lalitpur & Bhaktapur."
    );
  } else if (cfg.tier === "express" && upgradeReasons.length === 0) {
    upgradeReasons.push(
      "Upgrade to Priority Nationwide (30–45 min metro + 1–2 day Nepal courier) to serve customers nationwide."
    );
  }

  return {
    current_tier: cfg.tier,
    current_label: preset.label,
    score,
    saved_customer_locations_count: params.savedCustomers.filter((c) =>
      Boolean(c.saved_location.trim())
    ).length,
    out_of_area_cities_requested: outOfAreaCities,
    next_recommended_tier: nextTier,
    next_tier_label: nextTier ? SERVICE_LEVEL_PRESETS[nextTier].label : null,
    upgrade_reasons: upgradeReasons,
  };
}
