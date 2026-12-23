import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.ts";
import { store } from "./store.ts";
import {
  buildCategoryStarterCatalog,
  formatCurrencyAmount,
  scalePriceForCurrency,
} from "./business-templates.ts";
import {
  extractSanitizedPageDigest,
  isBlockedIpAddress,
  validateSafePublicUrl,
} from "./website-analyzer.ts";
import { computeAccountingSummary, formatBookkeepingCsv } from "./accounting.ts";
import { buildBusinessIntelligenceSnapshot } from "./business-intelligence.ts";
import { formatWhatsAppDeterministicReply } from "./whatsapp-orders.ts";

test("SSRF guards reject private IPs, metadata endpoints, local domains, and unsafe schemes", async () => {
  assert.equal(isBlockedIpAddress("127.0.0.1"), true);
  assert.equal(isBlockedIpAddress("10.0.0.5"), true);
  assert.equal(isBlockedIpAddress("172.16.4.2"), true);
  assert.equal(isBlockedIpAddress("192.168.1.10"), true);
  assert.equal(isBlockedIpAddress("169.254.169.254"), true);
  assert.equal(isBlockedIpAddress("::1"), true);
  assert.equal(isBlockedIpAddress("fe80::1"), true);
  assert.equal(isBlockedIpAddress("::ffff:127.0.0.1"), true);
  assert.equal(isBlockedIpAddress("93.184.216.34"), false);

  const blockedUrls = [
    "",
    "file:///etc/passwd",
    "ftp://example.com",
    "https://user:secret@example.com",
    "http://localhost:3000",
    "http://127.0.0.1:8080/admin",
    "http://169.254.169.254/latest/meta-data/",
    "http://192.168.1.1",
    "http://intranet.local/api",
    "http://db.internal",
  ];

  for (const url of blockedUrls) {
    await assert.rejects(() => validateSafePublicUrl(url));
  }
});

test("extractSanitizedPageDigest captures title, meta description, and strips scripts/styles", () => {
  const html = `
    <!doctype html>
    <html>
      <head>
        <title>Kora Roasters &amp; Bakery</title>
        <meta name="description" content="Small-batch specialty coffee and sourdough pastries in Pokhara." />
        <style>.hero { color: red; }</style>
        <script>window.__SECRET_TOKEN__ = "abc";</script>
      </head>
      <body>
        <main><h1>House Espresso</h1><p>Freshly baked croissants daily from 7 AM.</p></main>
      </body>
    </html>
  `;

  const digest = extractSanitizedPageDigest(html);
  assert.equal(digest.title, "Kora Roasters & Bakery");
  assert.equal(
    digest.metaDescription,
    "Small-batch specialty coffee and sourdough pastries in Pokhara."
  );
  assert.ok(digest.bodyText.includes("House Espresso"));
  assert.ok(!digest.bodyText.includes("__SECRET_TOKEN__"));
  assert.ok(!digest.bodyText.includes("color: red"));
});

test("Category starter templates and currency scaling support diverse non-grocery businesses", () => {
  const apparelUsd = buildCategoryStarterCatalog("apparel_fashion", "USD");
  assert.ok(apparelUsd.items.length >= 4);
  assert.ok(apparelUsd.items.some((item) => item.name.includes("T-Shirt")));
  assert.ok(apparelUsd.combo && apparelUsd.combo.combo_price > 0);
  assert.equal(scalePriceForCurrency(1300, "USD"), 10);
  assert.equal(formatCurrencyAmount(49.5, "USD"), "USD 49.50");

  const salonEur = buildCategoryStarterCatalog("beauty_salon", "EUR");
  assert.ok(salonEur.items.some((item) => item.unit === "session"));
});

test("Universal business setup, clean signup, setup-later flow, and workspace modes", async () => {
  const app = createApp();
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const email = `universal-${Date.now()}@example.com`;
  const password = "Password123!";
  let createdTenantId: string | null = null;

  try {
    // 1. New UI signup passes clean_workspace: true -> pending onboarding & empty catalog
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        name: "Atelier Kora",
        clean_workspace: true,
      }),
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as {
      id: string;
      onboarding_status: string;
      business_profile: { business_name: string; onboarding_status: string };
    };
    createdTenantId = regJson.id;
    assert.equal(regJson.onboarding_status, "pending");
    assert.equal(regJson.business_profile.business_name, "Atelier Kora");

    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(loginRes.status, 200);
    const { access_token } = (await loginRes.json()) as { access_token: string };
    const authHeader = { Authorization: `Bearer ${access_token}` };

    const wsInitialRes = await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
      headers: authHeader,
    });
    assert.equal(wsInitialRes.status, 200);
    const wsInitial = (await wsInitialRes.json()) as {
      inventory: unknown[];
      combos: unknown[];
    };
    assert.equal(wsInitial.inventory.length, 0);
    assert.equal(wsInitial.combos.length, 0);

    // 2. Merchant clicks "Setup Later" -> persists onboarding_status: "skipped"
    const skipRes = await fetch(`${baseUrl}/api/v1/business-profile`, {
      method: "PATCH",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        onboarding_status: "skipped",
        onboarding_step: 2,
      }),
    });
    assert.equal(skipRes.status, 200);
    const skipJson = (await skipRes.json()) as {
      profile: { onboarding_status: string; onboarding_step: number };
    };
    assert.equal(skipJson.profile.onboarding_status, "skipped");
    assert.equal(skipJson.profile.onboarding_step, 2);

    // 3. Website analyzer endpoint blocks SSRF URLs with 400
    const ssrfRes = await fetch(
      `${baseUrl}/api/v1/business-profile/analyze-website`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({ url: "http://169.254.169.254/latest/meta-data" }),
      }
    );
    assert.equal(ssrfRes.status, 400);

    // 4. Update business profile to apparel boutique in USD and load category starter kit
    const patchRes = await fetch(`${baseUrl}/api/v1/business-profile`, {
      method: "PATCH",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        business_name: "Atelier Kora Studio",
        business_category: "apparel_fashion",
        currency: "USD",
        location: "SoHo, New York",
        ai_reply_tone: "editorial_boutique",
        working_hours: "11:00 AM - 7:00 PM",
        delivery_policy: "Free express shipping over $100",
        return_refund_policy: "14-day unworn exchange",
      }),
    });
    assert.equal(patchRes.status, 200);
    const patchJson = (await patchRes.json()) as {
      profile: { currency: string; business_category: string; location: string };
    };
    assert.equal(patchJson.profile.currency, "USD");
    assert.equal(patchJson.profile.business_category, "apparel_fashion");

    const kitRes = await fetch(
      `${baseUrl}/api/v1/business-profile/apply-workspace-mode`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "category_template",
          category: "apparel_fashion",
          complete_onboarding: true,
        }),
      }
    );
    assert.equal(kitRes.status, 200);
    const kitJson = (await kitRes.json()) as {
      profile: { onboarding_status: string; workspace_init_mode: string };
      inventory: Array<{ name: string; price: number }>;
      combos: Array<{ name: string }>;
    };
    assert.equal(kitJson.profile.onboarding_status, "completed");
    assert.equal(kitJson.profile.workspace_init_mode, "category_template");
    assert.ok(kitJson.inventory.some((i) => i.name.includes("T-Shirt")));
    assert.ok(kitJson.combos.length >= 1);

    // 5. Apply website_import offerings replaces starter items cleanly
    const importRes = await fetch(
      `${baseUrl}/api/v1/business-profile/apply-workspace-mode`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "website_import",
          offerings: [
            {
              name: "Tailored Linen Blazer",
              unit: "pc",
              price: 145,
              sell_mode: "fixed_packs",
            },
            {
              name: "Silk Neck Scarf",
              unit: "pc",
              price: 48,
              sell_mode: "fixed_packs",
            },
          ],
          complete_onboarding: true,
        }),
      }
    );
    assert.equal(importRes.status, 200);
    const importJson = (await importRes.json()) as {
      inventory: Array<{ name: string; price: number }>;
    };
    assert.equal(importJson.inventory.length, 2);
    assert.equal(importJson.inventory[0].name, "Tailored Linen Blazer");
    assert.equal(importJson.inventory[0].price, 145);

    // 6. Apply blank mode clears catalog cleanly
    const blankRes = await fetch(
      `${baseUrl}/api/v1/business-profile/apply-workspace-mode`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "blank",
          complete_onboarding: true,
        }),
      }
    );
    assert.equal(blankRes.status, 200);
    const blankJson = (await blankRes.json()) as {
      inventory: unknown[];
      combos: unknown[];
    };
    assert.equal(blankJson.inventory.length, 0);
    assert.equal(blankJson.combos.length, 0);
  } finally {
    if (createdTenantId) {
      store.tenants.delete(createdTenantId);
    }
    server.closeAllConnections?.();
    server.close();
  }
});

test("Dynamic currency propagates across BI snapshots, CSV bookkeeping, WhatsApp replies, and live ledger routes", async () => {
  // 1. Accounting CSV header respects active currency
  const sampleOrders = [
    {
      id: "ORD-1",
      customer: "Alex",
      amount: 120,
      amount_display: "EUR 120",
      method: "COD",
      status: "Completed",
      date: "2026-03-01",
    },
  ];
  const sampleExpenses = [
    {
      id: "EXP-1",
      tenant_id: "tenant-test-1",
      description: "Packaging boxes",
      category: "Packaging" as const,
      amount: 30,
      amount_display: "EUR 30",
      method: "Cash",
      date: "2026-03-01",
      created_at: "2026-03-01T10:00:00.000Z",
    },
  ];
  const summary = computeAccountingSummary(sampleOrders, sampleExpenses);
  const csvEur = formatBookkeepingCsv(sampleOrders, sampleExpenses, summary, "EUR");
  assert.ok(csvEur.includes("Metric,Amount (EUR)"));
  assert.ok(csvEur.includes("Amount (EUR)"));
  assert.ok(!csvEur.includes("Amount (NPR)"));

  // 2. Business Intelligence snapshot uses supplied currency
  const biUsd = buildBusinessIntelligenceSnapshot({
    inventory: [
      {
        id: "sku-usd-1",
        name: "Linen Shirt",
        unit: "pc",
        price: 45,
        stock_qty: 0,
        low_stock_threshold: 5,
        sell_mode: "fixed_packs",
        stock_policy: "auto",
        chat_request_count: 6,
        chat_requested_qty: 8,
        missed_request_count: 3,
        missed_qty: 3,
        updated_at: "2026-03-01T10:00:00.000Z",
      },
    ],
    demandEvents: [],
    orders: [
      {
        id: "ORD-USD-1",
        customer: "Sam",
        amount: 90,
        amount_display: "USD 90",
        method: "COD",
        status: "Pending",
        date: new Date().toISOString().slice(0, 10),
      },
    ],
    threads: [],
    memories: [],
    currency: "USD",
  });
  assert.ok(
    biUsd.opportunities.some(
      (opp) =>
        opp.impact_label.includes("USD") || opp.evidence.includes("USD")
    )
  );
  assert.ok(
    biUsd.opportunities.every(
      (opp) =>
        !opp.impact_label.includes("NPR") && !opp.evidence.includes("NPR")
    )
  );
  assert.ok(
    biUsd.sku_scorecards.some((sku) => sku.reason.includes("USD"))
  );

  // 3. WhatsApp deterministic reply uses active currency
  const waReplyGbp = formatWhatsAppDeterministicReply({
    accepted: [
      {
        item_id: "sku-gbp-1",
        name: "Earl Grey Tin",
        unit: "tin",
        qty: 2,
        unit_price: 12,
        line_total: 24,
      },
    ],
    rejected: [],
    draftItems: [
      {
        item_id: "sku-gbp-1",
        name: "Earl Grey Tin",
        unit: "tin",
        qty: 2,
        unit_price: 12,
        line_total: 24,
      },
    ],
    phone: "",
    location: "",
    isDone: false,
    currency: "GBP",
  });
  assert.ok(waReplyGbp.includes("GBP 24"));
  assert.ok(!waReplyGbp.includes("NPR"));

  // 4. End-to-end API order, expense, and CSV export use tenant profile currency
  const app = createApp();
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const email = `currency-${Date.now()}@example.com`;
  const password = "Password123!";
  let tenantId: string | null = null;

  try {
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        name: "Studio Nord",
        clean_workspace: true,
      }),
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as { id: string };
    tenantId = regJson.id;

    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(loginRes.status, 200);
    const { access_token } = (await loginRes.json()) as { access_token: string };
    const authHeader = { Authorization: `Bearer ${access_token}` };

    const patchRes = await fetch(`${baseUrl}/api/v1/business-profile`, {
      method: "PATCH",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ currency: "USD" }),
    });
    assert.equal(patchRes.status, 200);

    const orderRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: "Maya Lin",
        amount: 250,
        method: "Bank Transfer",
        status: "Completed",
      }),
    });
    assert.equal(orderRes.status, 201);
    const orderJson = (await orderRes.json()) as { amount_display: string };
    assert.equal(orderJson.amount_display, "USD 250");

    const expRes = await fetch(`${baseUrl}/api/v1/accounting/expenses`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        description: "Courier bags",
        category: "Packaging",
        amount: 40,
        method: "Cash",
      }),
    });
    assert.equal(expRes.status, 201);
    const expJson = (await expRes.json()) as {
      expense: { amount_display: string };
    };
    assert.equal(expJson.expense.amount_display, "USD 40");

    const csvRes = await fetch(`${baseUrl}/api/v1/accounting/export.csv`, {
      headers: authHeader,
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes("Metric,Amount (USD)"));
  } finally {
    if (tenantId) {
      store.tenants.delete(tenantId);
    }
    server.closeAllConnections?.();
    server.close();
  }
});
