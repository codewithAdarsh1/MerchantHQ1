import type {
    BusinessIntelligenceSnapshot,
    GrowthOpportunity,
    InventoryItem,
    OrderItem,
} from "./api";

export type TimeframeWindow = "4w" | "2w" | "1w";

export type RecommendationBucket =
    | "all"
    | "restock"
    | "marketing"
    | "clearance"
    | "payments";

export interface ActionableRecommendation {
    id: string;
    bucket: Exclude<RecommendationBucket, "all">;
    categoryLabel: string;
    priority: "high" | "medium";
    title: string;
    evidence: string;
    recommendedAction: string;
    impactNpr: number;
    impactLabel: string;
    actionType: GrowthOpportunity["action_type"];
    targetItemId?: string;
    targetItemName?: string;
    targetItemPrice?: number;
    suggestedQty?: number;
    unit?: string;
    stockCoverDays?: number | null;
}

export interface DashboardMetrics {
    totalRevenueNpr: number;
    completedRevenueNpr: number;
    pendingRevenueNpr: number;
    completedOrdersCount: number;
    pendingOrdersCount: number;
    averageOrderValueNpr: number;
    inventoryValuationNpr: number;
    totalSkuCount: number;
    healthySkuCount: number;
    lowOrOutSkuCount: number;
    inventoryHealthPct: number;
    recoverableMissedNpr: number;
    slowCapitalNpr: number;
    conversionRatePct: number;
    revenueGrowthPct: number;
}

export function mapOpportunityBucket(
    opp: GrowthOpportunity
): Exclude<RecommendationBucket, "all"> {
    switch (opp.category) {
        case "recover_lost_sales":
            return "restock";
        case "increase_marketing":
        case "bundle_upsell":
        case "geo_expansion":
            return "marketing";
        case "free_dead_capital":
            return "clearance";
        case "payment_collection":
            return "payments";
    }
}

export function getBucketLabel(
    bucket: Exclude<RecommendationBucket, "all">
): string {
    switch (bucket) {
        case "restock":
            return "Buy More Stock";
        case "marketing":
            return "Increase Marketing";
        case "clearance":
            return "Clear Slow Stock";
        case "payments":
            return "Collect Payments";
    }
}

export function estimateStockCoverDays(item: InventoryItem): number | null {
    if (item.stock_qty <= 0) return 0;
    const weeklyVelocity = Math.max(
        item.chat_requested_qty / 4,
        item.chat_request_count * 0.5
    );
    if (weeklyVelocity <= 0) return null;
    const dailyVelocity = weeklyVelocity / 7;
    if (dailyVelocity <= 0) return null;
    return Math.round(item.stock_qty / dailyVelocity);
}

export function computeDashboardMetrics(params: {
    snapshot: BusinessIntelligenceSnapshot | null;
    orders: OrderItem[];
    inventory: InventoryItem[];
    timeframe?: TimeframeWindow;
}): DashboardMetrics {
    const { snapshot, orders, inventory, timeframe = "4w" } = params;

    const completedOrders = orders.filter(
        (o) => o.status.toLowerCase() === "completed"
    );
    const pendingOrders = orders.filter(
        (o) => o.status.toLowerCase() === "pending"
    );

    const completedRevenueNpr = completedOrders.reduce(
        (sum, o) => sum + o.amount,
        0
    );
    const pendingRevenueNpr = pendingOrders.reduce(
        (sum, o) => sum + o.amount,
        0
    );

    const weeklySlice =
        snapshot?.weekly_series.slice(
            timeframe === "1w" ? -1 : timeframe === "2w" ? -2 : -4
        ) ?? [];

    const seriesCapturedSum = weeklySlice.reduce(
        (sum, w) => sum + w.captured_npr,
        0
    );
    const seriesMissedSum = weeklySlice.reduce(
        (sum, w) => sum + w.missed_npr,
        0
    );

    const totalRevenueNpr =
        timeframe === "4w"
            ? Math.max(
                  completedRevenueNpr + pendingRevenueNpr,
                  snapshot?.period_summary.total_captured_npr ?? 0
              )
            : seriesCapturedSum;

    const averageOrderValueNpr =
        orders.length > 0
            ? Math.round(
                  orders.reduce((sum, o) => sum + o.amount, 0) / orders.length
              )
            : 0;

    const activeSkus = inventory.filter(
        (item) => item.stock_policy !== "discontinue"
    );
    const totalSkuCount = inventory.length;
    const lowOrOutSkuCount = activeSkus.filter(
        (item) => item.stock_qty <= item.low_stock_threshold
    ).length;
    const healthySkuCount = Math.max(0, activeSkus.length - lowOrOutSkuCount);
    const inventoryHealthPct =
        activeSkus.length > 0
            ? Math.round((healthySkuCount / activeSkus.length) * 100)
            : 100;

    const inventoryValuationNpr = inventory.reduce(
        (sum, item) => sum + Math.max(0, item.stock_qty) * Math.max(0, item.price),
        0
    );

    const recoverableMissedNpr =
        timeframe === "4w"
            ? snapshot?.period_summary.total_missed_npr ?? seriesMissedSum
            : seriesMissedSum;

    return {
        totalRevenueNpr,
        completedRevenueNpr,
        pendingRevenueNpr,
        completedOrdersCount: completedOrders.length,
        pendingOrdersCount: pendingOrders.length,
        averageOrderValueNpr,
        inventoryValuationNpr,
        totalSkuCount,
        healthySkuCount,
        lowOrOutSkuCount,
        inventoryHealthPct,
        recoverableMissedNpr,
        slowCapitalNpr: snapshot?.period_summary.slow_capital_npr ?? 0,
        conversionRatePct: snapshot?.period_summary.conversion_rate_pct ?? 100,
        revenueGrowthPct: snapshot?.period_summary.revenue_growth_pct ?? 0,
    };
}

export function buildActionableRecommendations(params: {
    snapshot: BusinessIntelligenceSnapshot | null;
    inventory: InventoryItem[];
    orders: OrderItem[];
    currency?: string;
}): ActionableRecommendation[] {
    const { snapshot, inventory, orders } = params;
    const currencyCode = (params.currency || "NPR").trim().toUpperCase() || "NPR";
    const inventoryById = new Map(inventory.map((i) => [i.id, i]));
    const seenKeys = new Set<string>();
    const results: ActionableRecommendation[] = [];

    if (snapshot?.opportunities) {
        for (const opp of snapshot.opportunities) {
            const bucket = mapOpportunityBucket(opp);
            const matchedItem = opp.target_item_id
                ? inventoryById.get(opp.target_item_id)
                : inventory.find(
                      (i) =>
                          opp.target_item_name &&
                          i.name.toLowerCase() ===
                              opp.target_item_name.toLowerCase()
                  );

            const itemKey = `${bucket}:${opp.target_item_id || opp.id}`;
            seenKeys.add(itemKey);

            results.push({
                id: opp.id,
                bucket,
                categoryLabel: getBucketLabel(bucket),
                priority: opp.priority,
                title: opp.title,
                evidence: opp.evidence.replace(/\bNPR\s+/g, `${currencyCode} `),
                recommendedAction: opp.recommended_action,
                impactNpr: opp.impact_npr,
                impactLabel: opp.impact_label.replace(/\bNPR\s+/g, `${currencyCode} `),
                actionType: opp.action_type,
                targetItemId: opp.target_item_id ?? matchedItem?.id,
                targetItemName: opp.target_item_name ?? matchedItem?.name,
                targetItemPrice: matchedItem?.price,
                suggestedQty: opp.suggested_qty,
                unit: opp.unit ?? matchedItem?.unit,
                stockCoverDays: matchedItem
                    ? estimateStockCoverDays(matchedItem)
                    : null,
            });
        }
    }

    // Fallback synthesis if snapshot had no restock/marketing items despite raw inventory signals
    for (const item of inventory) {
        if (item.stock_policy === "discontinue") continue;
        const needsRestock =
            item.stock_qty <= item.low_stock_threshold &&
            (item.chat_request_count > 0 || item.missed_qty > 0);
        if (needsRestock && !seenKeys.has(`restock:${item.id}`)) {
            const reorderQty = Math.max(
                15,
                item.low_stock_threshold * 3 - item.stock_qty + item.missed_qty
            );
            const upside = Math.max(
                item.missed_qty * item.price,
                reorderQty * item.price
            );
            seenKeys.add(`restock:${item.id}`);
            results.push({
                id: `synth-restock-${item.id}`,
                bucket: "restock",
                categoryLabel: getBucketLabel("restock"),
                priority: item.stock_qty <= 0 ? "high" : "medium",
                title: `Buy more stock of ${item.name} (+${reorderQty} ${item.unit})`,
                evidence: `${item.stock_qty} ${item.unit} left vs threshold ${item.low_stock_threshold} ${item.unit} (${item.chat_request_count} inquiries).`,
                recommendedAction: `Buy +${reorderQty} ${item.unit} stock immediately`,
                impactNpr: upside,
                impactLabel: `+${currencyCode} ${upside.toLocaleString()} recoverable`,
                actionType: "restock",
                targetItemId: item.id,
                targetItemName: item.name,
                targetItemPrice: item.price,
                suggestedQty: reorderQty,
                unit: item.unit,
                stockCoverDays: estimateStockCoverDays(item),
            });
        }

        const strongDemandHealthyStock =
            item.stock_qty > item.low_stock_threshold &&
            item.chat_request_count >= 3 &&
            item.stock_policy !== "reduce_stock";
        if (strongDemandHealthyStock && !seenKeys.has(`marketing:${item.id}`)) {
            const lift = Math.max(
                1800,
                Math.round(item.chat_requested_qty * item.price * 0.4)
            );
            seenKeys.add(`marketing:${item.id}`);
            results.push({
                id: `synth-marketing-${item.id}`,
                bucket: "marketing",
                categoryLabel: getBucketLabel("marketing"),
                priority: "medium",
                title: `Increase marketing spend on ${item.name}`,
                evidence: `${item.stock_qty} ${item.unit} available · ${item.chat_request_count} inquiries ready to scale.`,
                recommendedAction: `Boost Instagram & WhatsApp ads for ${item.name}`,
                impactNpr: lift,
                impactLabel: `+${currencyCode} ${lift.toLocaleString()} est. lift`,
                actionType: "create_campaign",
                targetItemId: item.id,
                targetItemName: item.name,
                targetItemPrice: item.price,
                unit: item.unit,
                stockCoverDays: estimateStockCoverDays(item),
            });
        }
    }

    const pendingOrders = orders.filter(
        (o) => o.status.toLowerCase() === "pending"
    );
    if (
        pendingOrders.length > 0 &&
        !results.some((r) => r.bucket === "payments")
    ) {
        const pendingNpr = pendingOrders.reduce((s, o) => s + o.amount, 0);
        results.push({
            id: "synth-pending-payments",
            bucket: "payments",
            categoryLabel: getBucketLabel("payments"),
            priority: pendingNpr >= 8000 ? "high" : "medium",
            title: `Collect ${pendingOrders.length} pending payments`,
            evidence: `${pendingOrders
                .map((p) => p.customer)
                .slice(0, 3)
                .join(", ")} awaiting settlement.`,
            recommendedAction: "Send WhatsApp payment reminders",
            impactNpr: pendingNpr,
            impactLabel: `${currencyCode} ${pendingNpr.toLocaleString()} pending`,
            actionType: "create_automation",
            stockCoverDays: null,
        });
    }

    return results.sort((a, b) => {
        if (a.priority !== b.priority) return a.priority === "high" ? -1 : 1;
        return b.impactNpr - a.impactNpr;
    });
}

export function filterRecommendations(
    recommendations: ActionableRecommendation[],
    bucket: RecommendationBucket,
    searchQuery: string = ""
): ActionableRecommendation[] {
    const q = searchQuery.trim().toLowerCase();
    return recommendations.filter((rec) => {
        if (bucket !== "all" && rec.bucket !== bucket) return false;
        if (!q) return true;
        return (
            rec.title.toLowerCase().includes(q) ||
            rec.evidence.toLowerCase().includes(q) ||
            rec.recommendedAction.toLowerCase().includes(q) ||
            (rec.targetItemName?.toLowerCase().includes(q) ?? false)
        );
    });
}

export function selectTopRecommendations(
    recommendations: ActionableRecommendation[],
    limit: number = 3
): ActionableRecommendation[] {
    if (recommendations.length <= limit) return recommendations;

    const picked: ActionableRecommendation[] = [];
    const seenIds = new Set<string>();
    const preferredOrder: Array<ActionableRecommendation["bucket"]> = [
        "restock",
        "marketing",
        "payments",
        "clearance",
    ];

    for (const bucket of preferredOrder) {
        if (picked.length >= limit) break;
        const match = recommendations.find(
            (r) => r.bucket === bucket && !seenIds.has(r.id)
        );
        if (match) {
            picked.push(match);
            seenIds.add(match.id);
        }
    }

    for (const rec of recommendations) {
        if (picked.length >= limit) break;
        if (!seenIds.has(rec.id)) {
            picked.push(rec);
            seenIds.add(rec.id);
        }
    }

    return picked;
}

export function buildTimeframeChartData(
    snapshot: BusinessIntelligenceSnapshot | null,
    timeframe: TimeframeWindow
) {
    if (!snapshot) return [];
    const series = snapshot.weekly_series;
    if (timeframe === "1w") return series.slice(-1);
    if (timeframe === "2w") return series.slice(-2);
    return series;
}
