import test from "node:test";
import assert from "node:assert/strict";
import {
    buildActionableRecommendations,
    buildTimeframeChartData,
    computeDashboardMetrics,
    estimateStockCoverDays,
    filterRecommendations,
    selectTopRecommendations,
} from "./growth-recommendations.ts";
import type {
    BusinessIntelligenceSnapshot,
    InventoryItem,
    OrderItem,
} from "./api.ts";

const sampleInventory: InventoryItem[] = [
    {
        id: "sku-tomato",
        name: "Tomato",
        unit: "kg",
        price: 90,
        stock_qty: 0,
        low_stock_threshold: 10,
        chat_request_count: 5,
        chat_requested_qty: 11,
        missed_request_count: 4,
        missed_qty: 9,
        updated_at: "2026-12-04T00:00:00.000Z",
    },
    {
        id: "sku-rice",
        name: "Rice",
        unit: "kg",
        price: 140,
        stock_qty: 24,
        low_stock_threshold: 8,
        chat_request_count: 6,
        chat_requested_qty: 14,
        missed_request_count: 0,
        missed_qty: 0,
        updated_at: "2026-12-04T00:00:00.000Z",
    },
    {
        id: "sku-tea",
        name: "Green Tea Pack",
        unit: "pack",
        price: 340,
        stock_qty: 28,
        low_stock_threshold: 5,
        chat_request_count: 0,
        chat_requested_qty: 0,
        missed_request_count: 0,
        missed_qty: 0,
        updated_at: "2026-12-04T00:00:00.000Z",
    },
];

const sampleOrders: OrderItem[] = [
    {
        id: "ORD-1",
        date: "2026-12-03T00:00:00.000Z",
        customer: "Aarav Shrestha",
        amount: 12500,
        amount_display: "NPR 12,500",
        method: "eSewa",
        status: "Completed",
    },
    {
        id: "ORD-2",
        date: "2026-12-02T00:00:00.000Z",
        customer: "Ramesh Adhikari",
        amount: 6750,
        amount_display: "NPR 6,750",
        method: "COD",
        status: "Pending",
    },
];

const sampleSnapshot: BusinessIntelligenceSnapshot = {
    generated_at: "2026-12-04T00:00:00.000Z",
    period_summary: {
        this_week_revenue_npr: 19250,
        last_week_revenue_npr: 15000,
        revenue_growth_pct: 28,
        total_captured_npr: 46850,
        total_missed_npr: 810,
        conversion_rate_pct: 75,
        slow_capital_npr: 9520,
        active_customers_count: 2,
    },
    weekly_series: [
        { label: "3w ago", captured_npr: 8000, missed_npr: 0, inquiries: 3 },
        { label: "2w ago", captured_npr: 9600, missed_npr: 180, inquiries: 4 },
        { label: "Last week", captured_npr: 15000, missed_npr: 270, inquiries: 5 },
        { label: "This week", captured_npr: 19250, missed_npr: 360, inquiries: 6 },
    ],
    top_locations: [{ location: "Baneshwor", inquiries: 4, revenue_npr: 12500 }],
    co_ordered_pairs: [{ items: ["Cooking Oil", "Rice"], count: 3 }],
    payment_mix: [
        { method: "eSewa", count: 1, total_npr: 12500 },
        { method: "COD", count: 1, total_npr: 6750 },
    ],
    sku_scorecards: [],
    keep_list: [],
    drop_or_reduce_list: [],
    opportunities: [
        {
            id: "opp-restock-sku-tomato",
            priority: "high",
            category: "recover_lost_sales",
            title: "Buy more stock of Tomato (+30 kg)",
            impact_npr: 1800,
            impact_label: "+NPR 1,800 recoverable",
            evidence: "9 kg missed in WhatsApp rejections (0 kg left).",
            recommended_action: "Buy +30 kg stock immediately",
            action_type: "restock",
            target_item_id: "sku-tomato",
            target_item_name: "Tomato",
            suggested_qty: 30,
            unit: "kg",
        },
        {
            id: "opp-marketing-sku-rice",
            priority: "medium",
            category: "increase_marketing",
            title: "Increase marketing spend on Rice",
            impact_npr: 2200,
            impact_label: "+NPR 2,200 est. lift",
            evidence: "24 kg ready in stock · NPR 1,960 historical sales.",
            recommended_action: "Boost Instagram & WhatsApp ads for Rice",
            action_type: "create_campaign",
            target_item_id: "sku-rice",
            target_item_name: "Rice",
            unit: "kg",
        },
        {
            id: "opp-clear-sku-tea",
            priority: "high",
            category: "free_dead_capital",
            title: "Discount slow-moving Green Tea Pack & pause reorders",
            impact_npr: 9520,
            impact_label: "Unlock NPR 9,520",
            evidence: "28 pack sitting idle (0 WhatsApp requests).",
            recommended_action: "Launch 15% clearance promo for Green Tea Pack",
            action_type: "create_campaign",
            target_item_id: "sku-tea",
            target_item_name: "Green Tea Pack",
            unit: "pack",
        },
    ],
    memories: [],
};

test("computeDashboardMetrics calculates revenue, valuation, and inventory health accurately", () => {
    const metrics = computeDashboardMetrics({
        snapshot: sampleSnapshot,
        orders: sampleOrders,
        inventory: sampleInventory,
        timeframe: "4w",
    });

    assert.equal(metrics.completedRevenueNpr, 12500);
    assert.equal(metrics.pendingRevenueNpr, 6750);
    assert.equal(metrics.totalSkuCount, 3);
    assert.equal(metrics.lowOrOutSkuCount, 1);
    assert.equal(metrics.healthySkuCount, 2);
    assert.equal(metrics.inventoryHealthPct, 67);
    assert.equal(metrics.inventoryValuationNpr, 24 * 140 + 28 * 340);
    assert.equal(metrics.recoverableMissedNpr, 810);
});

test("buildActionableRecommendations normalizes restock, marketing, clearance, and pending payments", () => {
    const recs = buildActionableRecommendations({
        snapshot: sampleSnapshot,
        inventory: sampleInventory,
        orders: sampleOrders,
    });

    assert.ok(recs.some((r) => r.bucket === "restock" && r.title.includes("Buy more stock of Tomato")));
    assert.ok(recs.some((r) => r.bucket === "marketing" && r.title.includes("Increase marketing spend on Rice")));
    assert.ok(recs.some((r) => r.bucket === "clearance" && r.title.includes("Green Tea Pack")));
    assert.ok(recs.some((r) => r.bucket === "payments" && r.impactNpr === 6750));

    const riceRec = recs.find((r) => r.targetItemId === "sku-rice");
    assert.equal(riceRec?.targetItemPrice, 140);
    assert.ok((riceRec?.stockCoverDays ?? 0) > 0);
});

test("filterRecommendations filters by bucket and search query cleanly", () => {
    const recs = buildActionableRecommendations({
        snapshot: sampleSnapshot,
        inventory: sampleInventory,
        orders: sampleOrders,
    });

    const marketingOnly = filterRecommendations(recs, "marketing");
    assert.equal(marketingOnly.length, 1);
    assert.equal(marketingOnly[0].targetItemName, "Rice");

    const searched = filterRecommendations(recs, "all", "tomato");
    assert.equal(searched.length, 1);
    assert.equal(searched[0].bucket, "restock");
});

test("buildTimeframeChartData and estimateStockCoverDays handle windows and zero stock", () => {
    assert.equal(buildTimeframeChartData(sampleSnapshot, "4w").length, 4);
    assert.equal(buildTimeframeChartData(sampleSnapshot, "2w").length, 2);
    assert.equal(buildTimeframeChartData(sampleSnapshot, "1w").length, 1);
    assert.equal(estimateStockCoverDays(sampleInventory[0]), 0);
    assert.equal(estimateStockCoverDays(sampleInventory[2]), null);
});

test("selectTopRecommendations balances restock, marketing, and payments in top 3", () => {
    const recs = buildActionableRecommendations({
        snapshot: sampleSnapshot,
        inventory: sampleInventory,
        orders: sampleOrders,
    });

    const top3 = selectTopRecommendations(recs, 3);
    assert.equal(top3.length, 3);
    assert.ok(top3.some((r) => r.bucket === "restock"));
    assert.ok(top3.some((r) => r.bucket === "marketing"));
    assert.ok(top3.some((r) => r.bucket === "payments"));
});
