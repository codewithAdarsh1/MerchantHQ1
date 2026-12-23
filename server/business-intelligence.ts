import type {
  BusinessIntelligenceSnapshot,
  BusinessMemoryRecord,
  DemandEventRecord,
  GrowthOpportunity,
  InventoryItemRecord,
  OrderRecord,
  StockDemandSuggestion,
  StockPolicy,
  WhatsAppOrderThread,
} from "./types.ts";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

function isSameItem(event: DemandEventRecord, item: InventoryItemRecord): boolean {
  if (event.item_id && event.item_id === item.id) return true;
  return event.item_name.trim().toLowerCase() === item.name.trim().toLowerCase();
}

export function computeEnrichedSkuScorecards(
  inventory: InventoryItemRecord[],
  demandEvents: DemandEventRecord[] = [],
  nowMs: number = Date.now(),
  currency: string = "NPR"
): StockDemandSuggestion[] {
  const code = (currency || "NPR").trim().toUpperCase() || "NPR";
  const thisWeekStart = nowMs - WEEK_MS;
  const prevWeekStart = nowMs - 2 * WEEK_MS;

  const suggestions = inventory.map((item): StockDemandSuggestion => {
    const policy: StockPolicy = item.stock_policy || "auto";
    const itemEvents = demandEvents.filter((e) => isSameItem(e, item));

    const thisWeekReqs = itemEvents.filter(
      (e) =>
        (e.outcome === "accepted" || e.outcome === "missed") &&
        new Date(e.created_at).getTime() >= thisWeekStart
    ).length;

    const prevWeekReqs = itemEvents.filter((e) => {
      const ts = new Date(e.created_at).getTime();
      return (
        (e.outcome === "accepted" || e.outcome === "missed") &&
        ts >= prevWeekStart &&
        ts < thisWeekStart
      );
    }).length;

    const weeklyRequests =
      itemEvents.length > 0 ? thisWeekReqs : item.chat_request_count;
    const prevWeeklyRequests = itemEvents.length > 0 ? prevWeekReqs : 0;

    let trendPct = 0;
    if (prevWeeklyRequests > 0) {
      trendPct = Math.round(
        ((weeklyRequests - prevWeeklyRequests) / prevWeeklyRequests) * 100
      );
    } else if (weeklyRequests > 0) {
      trendPct = 100;
    }

    const capturedRevenueNpr =
      itemEvents.length > 0
        ? itemEvents
            .filter((e) => e.outcome === "accepted" || e.outcome === "ordered")
            .reduce((sum, e) => sum + e.npr_value, 0)
        : Math.max(0, item.chat_requested_qty - item.missed_qty) * item.price;

    const missedRevenueNpr =
      itemEvents.length > 0
        ? itemEvents
            .filter((e) => e.outcome === "missed")
            .reduce((sum, e) => sum + e.npr_value, 0)
        : item.missed_qty * item.price;

    const capitalTiedNpr = Math.max(0, item.stock_qty * item.price);
    const demandScore = item.chat_request_count * 2 + item.missed_qty;

    // Respect explicit discontinued decision first
    if (policy === "discontinue") {
      return {
        item_id: item.id,
        name: item.name,
        unit: item.unit,
        current_stock: item.stock_qty,
        chat_request_count: item.chat_request_count,
        missed_qty: item.missed_qty,
        recommendation: "keep_less",
        decision_tag: "discontinued",
        stock_policy: policy,
        headline:
          item.stock_qty > 0
            ? `Discontinued — clear remaining ${item.stock_qty} ${item.unit}`
            : `Discontinued — do not reorder`,
        reason: `Marked as Do Not Keep. Frees ${code} ${capitalTiedNpr.toLocaleString()} in shelf capital and stops restocking.`,
        suggested_target_stock: 0,
        weekly_requests: weeklyRequests,
        prev_weekly_requests: prevWeeklyRequests,
        trend_pct: trendPct,
        captured_revenue_npr: capturedRevenueNpr,
        missed_revenue_npr: missedRevenueNpr,
        capital_tied_npr: capitalTiedNpr,
      };
    }

    if (
      policy === "keep_more" ||
      item.missed_qty > 0 ||
      (item.stock_qty <= item.low_stock_threshold &&
        item.chat_request_count > 0) ||
      item.chat_request_count >= 4 ||
      trendPct >= 25
    ) {
      const target = Math.max(
        item.low_stock_threshold * 3,
        item.stock_qty + item.missed_qty + Math.max(10, item.chat_requested_qty)
      );
      const reason =
        item.missed_qty > 0
          ? `Lost ${code} ${missedRevenueNpr.toLocaleString()} from ${item.missed_qty} ${item.unit} rejected out-of-stock requests (${weeklyRequests} weekly inquiries).`
          : `Strong velocity (${weeklyRequests} inquiries this week${
              trendPct > 0 ? `, +${trendPct}% WoW` : ""
            }) generating ${code} ${capturedRevenueNpr.toLocaleString()}.`;

      return {
        item_id: item.id,
        name: item.name,
        unit: item.unit,
        current_stock: item.stock_qty,
        chat_request_count: item.chat_request_count,
        missed_qty: item.missed_qty,
        recommendation: "keep_more",
        decision_tag: "keep_more",
        stock_policy: policy,
        headline:
          item.stock_qty <= 0
            ? `Restock immediately (+${target} ${item.unit})`
            : `Keep more stock (target ${target} ${item.unit})`,
        reason,
        suggested_target_stock: target,
        weekly_requests: weeklyRequests,
        prev_weekly_requests: prevWeeklyRequests,
        trend_pct: trendPct,
        captured_revenue_npr: capturedRevenueNpr,
        missed_revenue_npr: missedRevenueNpr,
        capital_tied_npr: capitalTiedNpr,
      };
    }

    if (
      policy === "reduce_stock" ||
      (item.stock_qty >= 15 && item.chat_request_count <= 1)
    ) {
      const target = Math.max(5, Math.round(item.stock_qty * 0.4));
      return {
        item_id: item.id,
        name: item.name,
        unit: item.unit,
        current_stock: item.stock_qty,
        chat_request_count: item.chat_request_count,
        missed_qty: item.missed_qty,
        recommendation: "keep_less",
        decision_tag: "reduce_or_drop",
        stock_policy: policy,
        headline: `Keep less stock (reduce to ~${target} ${item.unit})`,
        reason: `Slow-moving: ${code} ${capitalTiedNpr.toLocaleString()} tied in ${item.stock_qty} ${item.unit} with only ${item.chat_request_count} WhatsApp request(s). Run a clearance offer or stop reordering.`,
        suggested_target_stock: target,
        weekly_requests: weeklyRequests,
        prev_weekly_requests: prevWeeklyRequests,
        trend_pct: trendPct,
        captured_revenue_npr: capturedRevenueNpr,
        missed_revenue_npr: missedRevenueNpr,
        capital_tied_npr: capitalTiedNpr,
      };
    }

    return {
      item_id: item.id,
      name: item.name,
      unit: item.unit,
      current_stock: item.stock_qty,
      chat_request_count: item.chat_request_count,
      missed_qty: item.missed_qty,
      recommendation: "balanced",
      decision_tag: "keep_steady",
      stock_policy: policy,
      headline: `Keep steady (${demandScore > 0 ? "healthy turnover" : "normal"})`,
      reason: `${item.stock_qty} ${item.unit} on hand · ${code} ${capturedRevenueNpr.toLocaleString()} captured across ${item.chat_request_count} WhatsApp inquiries.`,
      suggested_target_stock: item.stock_qty,
      weekly_requests: weeklyRequests,
      prev_weekly_requests: prevWeeklyRequests,
      trend_pct: trendPct,
      captured_revenue_npr: capturedRevenueNpr,
      missed_revenue_npr: missedRevenueNpr,
      capital_tied_npr: capitalTiedNpr,
    };
  });

  const rank = { keep_more: 0, keep_less: 1, balanced: 2 };
  return suggestions.sort((a, b) => {
    if (rank[a.recommendation] !== rank[b.recommendation]) {
      return rank[a.recommendation] - rank[b.recommendation];
    }
    return (
      b.missed_revenue_npr +
      b.captured_revenue_npr -
      (a.missed_revenue_npr + a.captured_revenue_npr)
    );
  });
}

export function buildBusinessIntelligenceSnapshot(params: {
  inventory: InventoryItemRecord[];
  demandEvents: DemandEventRecord[];
  orders: OrderRecord[];
  threads: WhatsAppOrderThread[];
  memories: BusinessMemoryRecord[];
  nowMs?: number;
  currency?: string;
}): BusinessIntelligenceSnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const code = (params.currency || "NPR").trim().toUpperCase() || "NPR";
  const skuScorecards = computeEnrichedSkuScorecards(
    params.inventory,
    params.demandEvents,
    nowMs,
    code
  );

  // 4 weekly rolling buckets (3w ago -> This week)
  const weeklySeries = [3, 2, 1, 0].map((weeksBack) => {
    const bucketEnd = nowMs - weeksBack * WEEK_MS;
    const bucketStart = bucketEnd - WEEK_MS;
    const label =
      weeksBack === 0
        ? "This week"
        : weeksBack === 1
          ? "Last week"
          : `${weeksBack}w ago`;

    const eventsInWeek = params.demandEvents.filter((e) => {
      const ts = new Date(e.created_at).getTime();
      return ts >= bucketStart && ts <= bucketEnd;
    });

    const ordersInWeek = params.orders.filter((o) => {
      const ts = new Date(o.date).getTime();
      return ts >= bucketStart && ts <= bucketEnd;
    });

    const eventCaptured = eventsInWeek
      .filter((e) => e.outcome === "ordered" || e.outcome === "accepted")
      .reduce((s, e) => s + e.npr_value, 0);
    const ordersCaptured = ordersInWeek.reduce((s, o) => s + o.amount, 0);

    const capturedNpr = Math.max(eventCaptured, ordersCaptured);
    const missedNpr = eventsInWeek
      .filter((e) => e.outcome === "missed")
      .reduce((s, e) => s + e.npr_value, 0);
    const inquiries = eventsInWeek.filter(
      (e) => e.outcome === "accepted" || e.outcome === "missed"
    ).length;

    return {
      label,
      captured_npr: capturedNpr,
      missed_npr: missedNpr,
      inquiries,
    };
  });

  const thisWeekRev = weeklySeries[3]?.captured_npr ?? 0;
  const lastWeekRev = weeklySeries[2]?.captured_npr ?? 0;
  const revenueGrowthPct =
    lastWeekRev > 0
      ? Math.round(((thisWeekRev - lastWeekRev) / lastWeekRev) * 100)
      : thisWeekRev > 0
        ? 100
        : 0;

  const totalCapturedNpr = params.orders.reduce((s, o) => s + o.amount, 0);
  const totalMissedNpr = skuScorecards.reduce(
    (s, x) => s + x.missed_revenue_npr,
    0
  );
  const totalRequests = params.inventory.reduce(
    (s, i) => s + i.chat_request_count,
    0
  );
  const totalMissedReqs = params.inventory.reduce(
    (s, i) => s + i.missed_request_count,
    0
  );
  const conversionRatePct =
    totalRequests > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(((totalRequests - totalMissedReqs) / totalRequests) * 100)
          )
        )
      : 100;

  const dropOrReduceList = skuScorecards.filter(
    (s) => s.decision_tag === "reduce_or_drop" || s.decision_tag === "discontinued"
  );
  const keepList = skuScorecards.filter(
    (s) => s.decision_tag === "keep_more" || s.decision_tag === "keep_steady"
  );
  const slowCapitalNpr = dropOrReduceList.reduce(
    (s, x) => s + x.capital_tied_npr,
    0
  );

  // Delivery location hotspots
  const locationMap = new Map<
    string,
    { location: string; inquiries: number; revenue_npr: number }
  >();
  for (const ev of params.demandEvents) {
    const loc = ev.location.trim();
    if (!loc) continue;
    const prev = locationMap.get(loc) ?? {
      location: loc,
      inquiries: 0,
      revenue_npr: 0,
    };
    prev.inquiries += 1;
    if (ev.outcome !== "missed") {
      prev.revenue_npr += ev.npr_value;
    }
    locationMap.set(loc, prev);
  }
  const topLocations = Array.from(locationMap.values())
    .sort((a, b) => b.inquiries - a.inquiries || b.revenue_npr - a.revenue_npr)
    .slice(0, 4);

  // Co-ordered item pairs from WhatsApp threads
  const pairCounts = new Map<string, { items: string[]; count: number }>();
  for (const thread of params.threads) {
    const itemNames = Array.from(
      new Set([
        ...thread.draft_items.map((i) => i.name),
        ...thread.rejected_items.map((r) => r.requested_name),
      ])
    ).sort();
    for (let i = 0; i < itemNames.length; i++) {
      for (let j = i + 1; j < itemNames.length; j++) {
        const key = `${itemNames[i]}||${itemNames[j]}`;
        const prev = pairCounts.get(key) ?? {
          items: [itemNames[i], itemNames[j]],
          count: 0,
        };
        prev.count += 1;
        pairCounts.set(key, prev);
      }
    }
  }
  const coOrderedPairs = Array.from(pairCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);

  // Payment method mix
  const payMap = new Map<string, { method: string; count: number; total_npr: number }>();
  for (const ord of params.orders) {
    const method = ord.method || "COD";
    const prev = payMap.get(method) ?? { method, count: 0, total_npr: 0 };
    prev.count += 1;
    prev.total_npr += ord.amount;
    payMap.set(method, prev);
  }
  const paymentMix = Array.from(payMap.values()).sort(
    (a, b) => b.total_npr - a.total_npr
  );

  // Actionable growth opportunities ranked by NPR impact
  const opportunities: GrowthOpportunity[] = [];
  const inventoryById = new Map(params.inventory.map((i) => [i.id, i]));

  for (const sku of skuScorecards) {
    const invItem = inventoryById.get(sku.item_id);
    const threshold = invItem?.low_stock_threshold ?? 6;

    // 1. Buy more stock of X when out-of-stock, missed sales, or below reorder threshold
    if (
      sku.decision_tag === "keep_more" &&
      (sku.missed_revenue_npr > 0 || sku.current_stock <= threshold)
    ) {
      const reorderQty = Math.max(
        15,
        sku.suggested_target_stock - sku.current_stock
      );
      const projectedWeeklyNpr = Math.max(
        sku.missed_revenue_npr,
        Math.round(
          (sku.missed_revenue_npr + sku.captured_revenue_npr) * 0.6
        )
      );
      opportunities.push({
        id: `opp-restock-${sku.item_id}`,
        priority: "high",
        category: "recover_lost_sales",
        title: `Buy more stock of ${sku.name} (+${reorderQty} ${sku.unit})`,
        impact_npr: projectedWeeklyNpr,
        impact_label: `+${code} ${projectedWeeklyNpr.toLocaleString()} recoverable`,
        evidence:
          sku.missed_qty > 0
            ? `${sku.missed_qty} ${sku.unit} missed in WhatsApp rejections (${sku.current_stock} ${sku.unit} left).`
            : `Stock down to ${sku.current_stock} ${sku.unit} (reorder point ${threshold} ${sku.unit}) with ${sku.weekly_requests} weekly inquiries.`,
        recommended_action: `Buy +${reorderQty} ${sku.unit} stock immediately`,
        action_type: "restock",
        target_item_id: sku.item_id,
        target_item_name: sku.name,
        suggested_qty: reorderQty,
        unit: sku.unit,
      });
    }

    // 2. Increase marketing spend on Y when demand is strong AND inventory has healthy headroom to scale
    if (
      sku.decision_tag !== "discontinued" &&
      sku.decision_tag !== "reduce_or_drop" &&
      sku.current_stock > threshold &&
      (sku.captured_revenue_npr >= 1500 ||
        sku.weekly_requests >= 2 ||
        sku.trend_pct >= 20)
    ) {
      const projectedUpsideNpr = Math.max(
        1800,
        Math.round(sku.captured_revenue_npr * 0.45)
      );
      const inquiryCopy =
        sku.weekly_requests > 0
          ? `${sku.weekly_requests} weekly inquiries`
          : `${sku.chat_request_count} recent inquiries`;
      opportunities.push({
        id: `opp-marketing-${sku.item_id}`,
        priority: sku.captured_revenue_npr >= 3000 ? "high" : "medium",
        category: "increase_marketing",
        title: `Increase marketing spend on ${sku.name}`,
        impact_npr: projectedUpsideNpr,
        impact_label: `+${code} ${projectedUpsideNpr.toLocaleString()} est. lift`,
        evidence: `${sku.current_stock} ${sku.unit} ready in stock · ${code} ${sku.captured_revenue_npr.toLocaleString()} historical sales (${inquiryCopy}${
          sku.trend_pct > 0 ? `, +${sku.trend_pct}% WoW` : ""
        }).`,
        recommended_action: `Boost Instagram & WhatsApp ads for ${sku.name}`,
        action_type: "create_campaign",
        target_item_id: sku.item_id,
        target_item_name: sku.name,
        unit: sku.unit,
      });
    }
  }

  for (const slow of dropOrReduceList) {
    if (slow.capital_tied_npr > 0 && slow.decision_tag === "reduce_or_drop") {
      opportunities.push({
        id: `opp-clear-${slow.item_id}`,
        priority: slow.capital_tied_npr >= 5000 ? "high" : "medium",
        category: "free_dead_capital",
        title: `Discount slow-moving ${slow.name} & pause reorders`,
        impact_npr: slow.capital_tied_npr,
        impact_label: `Unlock ${code} ${slow.capital_tied_npr.toLocaleString()}`,
        evidence: `${slow.current_stock} ${slow.unit} sitting idle (${slow.chat_request_count} WhatsApp requests).`,
        recommended_action: `Launch 15% clearance promo for ${slow.name}`,
        action_type: "create_campaign",
        target_item_id: slow.item_id,
        target_item_name: slow.name,
        unit: slow.unit,
      });
    }
  }

  if (coOrderedPairs.length > 0) {
    const topPair = coOrderedPairs[0];
    opportunities.push({
      id: `opp-bundle-${topPair.items.join("-").toLowerCase()}`,
      priority: "medium",
      category: "bundle_upsell",
      title: `Promote ${topPair.items.join(" + ")} combo bundle`,
      impact_npr: 4500,
      impact_label: "+15% avg order value",
      evidence: `Requested together across ${topPair.count} customer WhatsApp chats.`,
      recommended_action: `Create combo poster for ${topPair.items.join(" + ")}`,
      action_type: "create_campaign",
      target_item_name: `${topPair.items.join(" + ")} Combo`,
    });
  }

  const pendingOrders = params.orders.filter(
    (o) => o.status.toLowerCase() === "pending"
  );
  if (pendingOrders.length > 0) {
    const pendingNpr = pendingOrders.reduce((s, o) => s + o.amount, 0);
    opportunities.push({
      id: "opp-pending-payments",
      priority: pendingNpr >= 8000 ? "high" : "medium",
      category: "payment_collection",
      title: `Collect ${pendingOrders.length} pending payments`,
      impact_npr: pendingNpr,
      impact_label: `${code} ${pendingNpr.toLocaleString()} pending`,
      evidence: `${pendingOrders.map((p) => p.customer).slice(0, 3).join(", ")} awaiting settlement.`,
      recommended_action: "Enable automated WhatsApp payment reminders",
      action_type: "create_automation",
    });
  }

  const priorityRank: Record<GrowthOpportunity["priority"], number> = {
    high: 2,
    medium: 1,
  };
  opportunities.sort(
    (a, b) =>
      priorityRank[b.priority] - priorityRank[a.priority] ||
      b.impact_npr - a.impact_npr
  );

  return {
    generated_at: new Date(nowMs).toISOString(),
    period_summary: {
      this_week_revenue_npr: thisWeekRev,
      last_week_revenue_npr: lastWeekRev,
      revenue_growth_pct: revenueGrowthPct,
      total_captured_npr: totalCapturedNpr,
      total_missed_npr: totalMissedNpr,
      conversion_rate_pct: conversionRatePct,
      slow_capital_npr: slowCapitalNpr,
      active_customers_count: new Set(
        params.threads.map((t) => t.phone || t.customer_name)
      ).size,
    },
    weekly_series: weeklySeries,
    top_locations: topLocations,
    co_ordered_pairs: coOrderedPairs,
    payment_mix: paymentMix,
    sku_scorecards: skuScorecards,
    keep_list: keepList,
    drop_or_reduce_list: dropOrReduceList,
    opportunities: opportunities.slice(0, 8),
    memories: params.memories,
  };
}
