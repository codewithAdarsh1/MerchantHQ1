import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createAuthTokens,
  hashPassword,
  verifyPassword,
  verifyToken,
} from "./auth.ts";
import { AppStore, store } from "./store.ts";
import { getActiveModelName, parseGroqSseLine } from "./gemini.ts";
import {
  buildCommercialAdPosterSvg,
  formatOrdersCsv,
} from "./poster-builder.ts";
import { createApp } from "../server.ts";

test("password hashing and verification roundtrip", () => {
  const hash = hashPassword("SecretPass123!");
  assert.equal(verifyPassword("SecretPass123!", hash), true);
  assert.equal(verifyPassword("WrongPass!", hash), false);
});

test("JWT access and refresh token creation and tampering check", () => {
  const tokens = createAuthTokens("tenant-1", "merchant@example.com");
  const accessPayload = verifyToken(tokens.access_token);
  const refreshPayload = verifyToken(tokens.refresh_token);

  assert.ok(accessPayload);
  assert.equal(accessPayload.sub, "tenant-1");
  assert.equal(accessPayload.type, "access");
  assert.ok(refreshPayload);
  assert.equal(refreshPayload.type, "refresh");

  const tampered = `${tokens.access_token.slice(0, -2)}xx`;
  assert.equal(verifyToken(tampered), null);
});

test("parseGroqSseLine extracts text deltas and ignores control events", () => {
  assert.equal(parseGroqSseLine(""), null);
  assert.equal(parseGroqSseLine("data: [DONE]"), null);
  assert.equal(parseGroqSseLine(": keep-alive"), null);
  assert.equal(
    parseGroqSseLine(
      'data: {"choices":[{"delta":{"content":"Hello merchant"}}]}'
    ),
    "Hello merchant"
  );
  assert.equal(
    parseGroqSseLine('data: {"choices":[{"delta":{}}]}'),
    null
  );
  assert.ok(getActiveModelName().length > 0);
});

test("buildCommercialAdPosterSvg generates XML-safe SVG with embedded product photo", () => {
  const sampleDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const svg = buildCommercialAdPosterSvg({
    productName: "Aloe & Mint Gel",
    price: "NPR 950",
    headline: "Cooling Skin Relief",
    subheadline: "100% Natural Hydration",
    badge: "BESTSELLER",
    bullets: ["Cooling Relief", "Intense Hydration", "Daily Care"],
    cta: "SHOP NOW",
    theme: "mint",
    productImageDataUrl: sampleDataUrl,
  });

  assert.ok(svg.includes("<svg"));
  assert.ok(svg.includes("Aloe &amp; Mint Gel") || svg.includes("Cooling Skin Relief"));
  assert.ok(svg.includes("NPR 950"));
  assert.ok(svg.includes(sampleDataUrl));
  assert.equal(/&(?!amp;|lt;|gt;|quot;|apos;)/.test(svg), false);
});

test("formatOrdersCsv escapes commas and quotes properly", () => {
  const csv = formatOrdersCsv([
    {
      id: "ORD-1",
      date: "2026-01-01",
      customer: 'Shrestha, "Sita"',
      amount: 1800,
      amount_display: "NPR 1,800",
      method: "eSewa",
      status: "Completed",
    },
  ]);

  const lines = csv.split("\n");
  assert.equal(lines.length, 2);
  assert.ok(lines[1].includes('"Shrestha, ""Sita"""'));
  assert.ok(lines[1].includes('"NPR 1,800"'));
});

test("AppStore registers unique tenants, seeds workspace, and manages orders/posters", () => {
  const testStore = new AppStore();
  const tenant = testStore.registerTenant({
    email: "NewShop@Example.COM",
    password: "Password123!",
    name: "New Shop",
  });

  assert.equal(tenant.email, "newshop@example.com");
  assert.equal(tenant.slug, "newshop");

  const orders = testStore.getOrdersResponse(tenant.id);
  assert.equal(orders.orders.length, 5);
  assert.equal(orders.stats.completed_count, 3);
  assert.equal(orders.stats.pending_count, 2);
  assert.equal(orders.stats.total_revenue, 35100);

  const added = testStore.addOrder(tenant.id, {
    customer: "Anjali Tamang",
    amount: 2500,
    method: "eSewa",
    status: "Completed",
  });
  assert.equal(added.amount_display, "NPR 2,500");
  assert.equal(testStore.getOrdersResponse(tenant.id).stats.total_revenue, 37600);

  const toggled = testStore.toggleOrderStatus(tenant.id, added.id);
  assert.equal(toggled?.status, "Pending");
  assert.equal(testStore.getOrdersResponse(tenant.id).stats.total_revenue, 35100);

  const poster = testStore.createSvgPoster(tenant.id, {
    productName: "Vitamin C Serum",
    price: "NPR 1,800",
    headline: "Vitamin C Serum",
    subheadline: "Brightening daily care",
    badge: "LIMITED STOCK",
    bullets: ["Brightening", "Glow", "Daily Care"],
    cta: "SHOP NOW",
    caption: "Glow every day with Vitamin C Serum!",
  });
  assert.ok(testStore.posters.has(poster.id));
  assert.equal(testStore.deletePoster(tenant.id, poster.id), true);
  assert.equal(testStore.posters.has(poster.id), false);

  assert.throws(() => {
    testStore.registerTenant({
      email: "newshop@example.com",
      password: "Password123!",
    });
  }, /EMAIL_EXISTS/);
});

test("AppStore waitlist submission calculates queue position accurately", () => {
  const testStore = new AppStore();
  const t1 = testStore.registerTenant({
    email: "wait1@example.com",
    password: "Password123!",
  });
  const submitRes = testStore.submitWaitlistForTenant(t1, {
    use_case: "WhatsApp automation",
    business_type: "Grocery",
    message: "Excited to join",
  });

  assert.equal(submitRes.success, true);
  assert.equal(submitRes.waitlist_status.is_on_waitlist, true);
  assert.equal(submitRes.waitlist_status.is_approved, false);
  assert.equal(submitRes.waitlist_status.position, 2);
});

test("Express API routes handle registration, login, orders, posters, profile update, and admin checks", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Register a new merchant
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "integration-test@example.com",
        password: "Password123!",
        name: "Integration Merchant",
      }),
    });
    assert.equal(regRes.status, 201);

    // 2. Login with the merchant
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "integration-test@example.com",
        password: "Password123!",
      }),
    });
    assert.equal(loginRes.status, 200);
    const tokens = (await loginRes.json()) as {
      access_token: string;
      refresh_token: string;
    };
    assert.ok(tokens.access_token);

    // 3. Update profile via PATCH /auth/me
    const patchMeRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokens.access_token}`,
      },
      body: JSON.stringify({ name: "Updated Shop Owner" }),
    });
    assert.equal(patchMeRes.status, 200);
    const updatedMe = (await patchMeRes.json()) as { name: string };
    assert.equal(updatedMe.name, "Updated Shop Owner");

    // 4. Create & toggle an order
    const createOrderRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokens.access_token}`,
      },
      body: JSON.stringify({
        customer: "Nabin Karki",
        amount: 3200,
        method: "eSewa",
        status: "Completed",
      }),
    });
    assert.equal(createOrderRes.status, 201);
    const createdOrder = (await createOrderRes.json()) as { id: string; status: string };
    assert.equal(createdOrder.status, "Completed");

    const toggleRes = await fetch(`${baseUrl}/api/v1/orders/${createdOrder.id}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(toggleRes.status, 200);
    const toggledOrder = (await toggleRes.json()) as { status: string };
    assert.equal(toggledOrder.status, "Pending");

    // 5. Fetch /posters and /google-sheets/orders
    const postersRes = await fetch(`${baseUrl}/api/v1/posters`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(postersRes.status, 200);
    const postersData = (await postersRes.json()) as {
      total: number;
      items: Array<{ id: string }>;
    };
    assert.equal(postersData.total, 3);

    // Delete one poster
    const delPosterRes = await fetch(
      `${baseUrl}/api/v1/posters/${postersData.items[0].id}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      }
    );
    assert.equal(delPosterRes.status, 200);

    const ordersRes = await fetch(`${baseUrl}/api/v1/google-sheets/orders`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(ordersRes.status, 200);
    const ordersData = (await ordersRes.json()) as {
      orders: Array<{ id: string }>;
      stats: { total_revenue: number };
    };
    assert.equal(ordersData.orders.length, 6);
    assert.equal(ordersData.stats.total_revenue, 35100);

    // 5b. List, create, toggle, and delete automations
    const autoListRes = await fetch(`${baseUrl}/api/v1/automations`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(autoListRes.status, 200);
    const autoListData = (await autoListRes.json()) as {
      automations: Array<{ id: string; enabled: boolean }>;
    };
    assert.equal(autoListData.automations.length, 4);

    const createAutoRes = await fetch(`${baseUrl}/api/v1/automations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokens.access_token}`,
      },
      body: JSON.stringify({
        name: "Auto VIP Followup",
        trigger: "Order over NPR 10,000",
        action: "Send WhatsApp thank you note",
        channel: "Sales Connector",
      }),
    });
    assert.equal(createAutoRes.status, 201);
    const createdAuto = (await createAutoRes.json()) as {
      id: string;
      enabled: boolean;
    };
    assert.equal(createdAuto.enabled, true);

    const toggleAutoRes = await fetch(
      `${baseUrl}/api/v1/automations/${createdAuto.id}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokens.access_token}`,
        },
        body: JSON.stringify({ enabled: false }),
      }
    );
    assert.equal(toggleAutoRes.status, 200);
    const toggledAuto = (await toggleAutoRes.json()) as { enabled: boolean };
    assert.equal(toggledAuto.enabled, false);

    const delAutoRes = await fetch(
      `${baseUrl}/api/v1/automations/${createdAuto.id}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      }
    );
    assert.equal(delAutoRes.status, 200);

    // 6. Non-admin cannot access /admin/stats
    const forbiddenAdmin = await fetch(`${baseUrl}/api/v1/admin/stats`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(forbiddenAdmin.status, 403);

    // 7. Seeded demo admin can access /admin/stats
    const adminLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "demo@merchanthq.app",
        password: "MerchantDemo123!",
      }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminTokens = (await adminLoginRes.json()) as {
      access_token: string;
    };

    const adminStatsRes = await fetch(`${baseUrl}/api/v1/admin/stats`, {
      headers: { Authorization: `Bearer ${adminTokens.access_token}` },
    });
    assert.equal(adminStatsRes.status, 200);
    const stats = (await adminStatsRes.json()) as { total_users: number };
    assert.ok(stats.total_users >= 3);

    // 8. Independent /api/v1/orders works after Google Sheets disconnect + DELETE /api/v1/orders/:id
    const disconnectGsRes = await fetch(`${baseUrl}/api/v1/google-sheets/disconnect`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(disconnectGsRes.status, 200);

    const nativeOrdersRes = await fetch(`${baseUrl}/api/v1/orders`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(nativeOrdersRes.status, 200);
    const nativeOrdersData = (await nativeOrdersRes.json()) as {
      orders: Array<{ id: string }>;
      gs_connected: boolean;
    };
    assert.equal(nativeOrdersData.gs_connected, false);
    assert.equal(nativeOrdersData.orders.length, 6);

    const deleteOrderRes = await fetch(
      `${baseUrl}/api/v1/orders/${createdOrder.id}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      }
    );
    assert.equal(deleteOrderRes.status, 200);

    // 9. Preferences GET / PATCH roundtrip
    const prefsGet1 = await fetch(`${baseUrl}/api/v1/auth/preferences`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(prefsGet1.status, 200);
    const prefsData1 = (await prefsGet1.json()) as {
      email_alerts_enabled: boolean;
      concise_ai_replies: boolean;
    };
    assert.equal(prefsData1.email_alerts_enabled, true);
    assert.equal(prefsData1.concise_ai_replies, true);

    const prefsPatch = await fetch(`${baseUrl}/api/v1/auth/preferences`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokens.access_token}`,
      },
      body: JSON.stringify({
        email_alerts_enabled: false,
        concise_ai_replies: false,
      }),
    });
    assert.equal(prefsPatch.status, 200);
    const prefsData2 = (await prefsPatch.json()) as {
      email_alerts_enabled: boolean;
      concise_ai_replies: boolean;
    };
    assert.equal(prefsData2.email_alerts_enabled, false);
    assert.equal(prefsData2.concise_ai_replies, false);

    // 10. Inventory SKU rename by id (no duplicate) & DELETE, plus PATCH WhatsApp thread contact
    const waWorkspaceRes = await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(waWorkspaceRes.status, 200);
    const waWorkspace = (await waWorkspaceRes.json()) as {
      inventory: Array<{ id: string; name: string; unit: string; price: number; stock_qty: number }>;
      threads: Array<{ id: string }>;
    };
    const firstSku = waWorkspace.inventory[0];
    const initialCount = waWorkspace.inventory.length;

    const renameSkuRes = await fetch(`${baseUrl}/api/v1/whatsapp/inventory`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokens.access_token}`,
      },
      body: JSON.stringify({
        id: firstSku.id,
        name: "Renamed Super Basmati",
        unit: firstSku.unit,
        price: firstSku.price + 20,
        stock_qty: firstSku.stock_qty,
      }),
    });
    assert.equal(renameSkuRes.status, 201);
    const renamedSkuData = (await renameSkuRes.json()) as {
      item: { id: string; name: string };
      suggestions: Array<{ item_id: string }>;
    };
    assert.equal(renamedSkuData.item.id, firstSku.id);
    assert.equal(renamedSkuData.item.name, "Renamed Super Basmati");
    assert.equal(renamedSkuData.suggestions.length, initialCount);

    const delSkuRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/inventory/${firstSku.id}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      }
    );
    assert.equal(delSkuRes.status, 200);
    const delSkuData = (await delSkuRes.json()) as {
      success: boolean;
      suggestions: Array<{ item_id: string }>;
    };
    assert.equal(delSkuData.success, true);
    assert.equal(delSkuData.suggestions.length, initialCount - 1);

    const threadId = waWorkspace.threads[0].id;
    const patchThreadRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${threadId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokens.access_token}`,
        },
        body: JSON.stringify({
          phone: "+977 9800001122",
          location: "Jhamsikhel, Lalitpur",
        }),
      }
    );
    assert.equal(patchThreadRes.status, 200);
    const patchedThread = (await patchThreadRes.json()) as {
      phone: string;
      location: string;
    };
    assert.equal(patchedThread.phone, "+977 9800001122");
    assert.equal(patchedThread.location, "Jhamsikhel, Lalitpur");

    // Cleanup test tenant from shared store
    for (const [id, t] of store.tenants.entries()) {
      if (t.email === "integration-test@example.com") {
        store.tenants.delete(id);
      }
    }
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
});

test("AppStore atomic disk persistence survives reload across instances", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "merchanthq-store-"));
  const persistFile = path.join(tmpDir, "snapshot.json");
  try {
    const store1 = new AppStore({ persistPath: persistFile });
    const tenant = store1.registerTenant({
      email: "persist@example.com",
      password: "Password123!",
      name: "Persist Store",
    });

    const addedOrder = store1.addOrder(tenant.id, {
      customer: "Persistent Buyer",
      amount: 4200,
      method: "Khalti",
      status: "Completed",
    });
    store1.addExpense(tenant.id, {
      description: "Packaging boxes",
      amount: 600,
      category: "Packaging",
      method: "Cash",
    });
    store1.updatePreferences(tenant.id, {
      email_alerts_enabled: false,
      concise_ai_replies: false,
    });
    const skuRes = store1.upsertInventoryItem(tenant.id, {
      name: "Organic Honey",
      unit: "jar",
      price: 850,
      stock_qty: 12,
    });

    // Reload from disk in a brand-new AppStore instance
    const store2 = new AppStore({ persistPath: persistFile });
    const reloadedTenant = Array.from(store2.tenants.values()).find(
      (t) => t.email === "persist@example.com"
    );
    assert.ok(reloadedTenant);
    assert.equal(reloadedTenant.name, "Persist Store");

    const orders2 = store2.getOrdersResponse(reloadedTenant.id);
    assert.ok(orders2.orders.some((o) => o.id === addedOrder.id));

    const expenses2 = store2.getExpenses(reloadedTenant.id);
    assert.ok(expenses2.some((e) => e.description === "Packaging boxes"));

    const prefs2 = store2.getPreferences(reloadedTenant.id);
    assert.equal(prefs2.email_alerts_enabled, false);
    assert.equal(prefs2.concise_ai_replies, false);

    const inv2 = store2.getInventory(reloadedTenant.id);
    assert.ok(inv2.some((i) => i.id === skuRes.id && i.name === "Organic Honey"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
