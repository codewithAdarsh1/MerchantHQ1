import test from "node:test";
import assert from "node:assert/strict";
import { buildBusinessIntelligenceSnapshot } from "./business-intelligence.ts";
import { evaluateRequestedItemsAgainstStock } from "./whatsapp-orders.ts";
import { AppStore, store } from "./store.ts";
import { createApp } from "../server.ts";

test("buildBusinessIntelligenceSnapshot computes keep_more, reduce_or_drop, weekly series, and ranked opportunities", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "bi-unit@example.com",
    password: "Password123!",
    name: "Himalaya Kirana",
  });

  const snapshot = buildBusinessIntelligenceSnapshot({
    inventory: s.getInventory(tenant.id),
    demandEvents: s.getDemandEvents(tenant.id),
    orders: s.ordersByTenant.get(tenant.id) || [],
    threads: s.getWhatsAppThreads(tenant.id),
    memories: s.getBusinessMemories(tenant.id),
  });

  assert.equal(snapshot.weekly_series.length, 4);
  assert.ok(snapshot.period_summary.total_missed_npr > 0);
  assert.ok(snapshot.period_summary.slow_capital_npr > 0);
  assert.ok(snapshot.keep_list.some((k) => k.name === "Tomato" && k.decision_tag === "keep_more"));
  assert.ok(
    snapshot.drop_or_reduce_list.some(
      (d) => d.name === "Green Tea Pack" && d.decision_tag === "reduce_or_drop"
    )
  );
  assert.ok(snapshot.opportunities.length >= 2);
  assert.ok(
    snapshot.opportunities.some(
      (o) =>
        o.category === "recover_lost_sales" &&
        o.title.includes("Buy more stock of Tomato")
    )
  );
  assert.ok(
    snapshot.opportunities.some(
      (o) =>
        o.category === "increase_marketing" &&
        o.title.includes("Increase marketing spend on Rice")
    )
  );
  assert.ok(snapshot.top_locations.length >= 1);
  assert.ok(snapshot.memories.length >= 1);
});

test("discontinue policy rejects item in WhatsApp stock check and classifies SKU as discontinued", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "discontinue-unit@example.com",
    password: "Password123!",
    name: "Patan Traders",
  });
  const tea = s.getInventory(tenant.id).find((i) => i.name === "Green Tea Pack")!;
  s.adjustInventoryStock(tenant.id, tea.id, { stock_policy: "discontinue" });

  const evalRes = evaluateRequestedItemsAgainstStock({
    requestedItems: [{ name: "Green Tea Pack", qty: 2, unit: "pack" }],
    inventory: s.getInventory(tenant.id),
    existingDraftItems: [],
    mutateDemandMetrics: true,
  });

  assert.equal(evalRes.accepted.length, 0);
  assert.equal(evalRes.rejected.length, 1);
  assert.ok(evalRes.rejected[0].reason.toLowerCase().includes("discontinued"));

  const intel = s.getBusinessIntelligence(tenant.id);
  const teaCard = intel.sku_scorecards.find((x) => x.item_id === tea.id);
  assert.equal(teaCard?.decision_tag, "discontinued");
});

test("Business Intelligence and Memory API routes update longitudinal data over time", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const email = "bi-api-test@example.com";
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Password123!",
        name: "Everest Store",
      }),
    });
    assert.equal(regRes.status, 201);

    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Password123!" }),
    });
    const tokens = (await loginRes.json()) as { access_token: string };
    const authHeader = { Authorization: `Bearer ${tokens.access_token}` };

    const biRes = await fetch(`${baseUrl}/api/v1/business-intelligence`, {
      headers: authHeader,
    });
    assert.equal(biRes.status, 200);
    const biData = (await biRes.json()) as {
      period_summary: { total_missed_npr: number };
      memories: Array<{ id: string; fact: string }>;
    };
    const missedBefore = biData.period_summary.total_missed_npr;

    // Add persistent business memory rule
    const memRes = await fetch(`${baseUrl}/api/v1/business-memory`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        fact: "Keep extra rice before Dashain festival",
        category: "growth_goal",
      }),
    });
    assert.equal(memRes.status, 201);
    const memData = (await memRes.json()) as {
      memory: { id: string; fact: string };
      memories: Array<{ id: string; fact: string }>;
    };
    assert.ok(
      memData.memories.some((m) =>
        m.fact.includes("Keep extra rice before Dashain")
      )
    );

    // Send a WhatsApp webhook requesting out-of-stock tomato and check missed_npr increases
    const hookRes = await fetch(`${baseUrl}/api/v1/whatsapp/webhook`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_name: "Deepak Oli",
        phone: "9841009988",
        location: "New Road, Kathmandu",
        text: "I need 3kg tomato",
      }),
    });
    assert.equal(hookRes.status, 200);
    const hookData = (await hookRes.json()) as {
      intelligence: {
        period_summary: { total_missed_npr: number };
        memories: Array<{ fact: string }>;
      };
    };
    assert.ok(hookData.intelligence.period_summary.total_missed_npr > missedBefore);
    assert.ok(
      hookData.intelligence.memories.some((m) =>
        m.fact.includes("Keep extra rice before Dashain")
      )
    );

    // Cleanup test tenant
    for (const [id, t] of store.tenants.entries()) {
      if (t.email === email) {
        store.tenants.delete(id);
      }
    }
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
});
