import test from "node:test";
import assert from "node:assert/strict";
import {
  computeStockSuggestions,
  evaluateRequestedItemsAgainstStock,
  extractPaymentMethodPreference,
  formatWhatsAppDeterministicReply,
  isCatalogInquiryIntent,
  isPaymentQuestionIntent,
  isQrRequestIntent,
  parseCustomerIntentRuleBased,
  validatePackQuantityAgainstSku,
} from "./whatsapp-orders.ts";
import {
  DEFAULT_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
  isFallbackableGeminiError,
  markHydrogenCooldown,
  resetHydrogenCooldownForTest,
  sanitizeWhatsAppReplyText,
  selectGeminiModelForRequest,
} from "./gemini.ts";
import { AppStore, store } from "./store.ts";
import { createApp } from "../server.ts";

test("parseCustomerIntentRuleBased extracts items, phone, location, and done confirmation", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "parse-test@example.com",
    password: "Password123!",
    name: "Kathmandu Mart",
  });
  const inventory = s.getInventory(tenant.id);

  const orderIntent = parseCustomerIntentRuleBased(
    "I need rice 1kg and 2kg tomato",
    inventory
  );
  assert.equal(orderIntent.isDone, false);
  assert.equal(orderIntent.items.length, 2);
  assert.deepEqual(
    orderIntent.items.map((i) => ({ name: i.name, qty: i.qty })),
    [
      { name: "Rice", qty: 1 },
      { name: "Tomato", qty: 2 },
    ]
  );

  const confirmIntent = parseCustomerIntentRuleBased(
    "done, 9841223344, Koteshwor, Kathmandu",
    inventory
  );
  assert.equal(confirmIntent.isDone, true);
  assert.equal(confirmIntent.phone, "9841223344");
  assert.ok(confirmIntent.location?.toLowerCase().includes("koteshwor"));
});

test("evaluateRequestedItemsAgainstStock accepts available items, rejects out-of-stock items, and updates demand", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "stock-test@example.com",
    password: "Password123!",
    name: "Everest Grocery",
  });
  const inventory = s.getInventory(tenant.id);
  const tomatoBefore = inventory.find((i) => i.name === "Tomato")!;
  const initialTomatoMissed = tomatoBefore.missed_qty;

  const evalResult = evaluateRequestedItemsAgainstStock({
    requestedItems: [
      { name: "Rice", qty: 1, unit: "kg" },
      { name: "Tomato", qty: 2, unit: "kg" },
    ],
    inventory,
    existingDraftItems: [],
    mutateDemandMetrics: true,
  });

  assert.equal(evalResult.accepted.length, 1);
  assert.equal(evalResult.accepted[0].name, "Rice");
  assert.equal(evalResult.accepted[0].qty, 1);
  assert.equal(evalResult.accepted[0].line_total, 140);

  assert.equal(evalResult.rejected.length, 1);
  assert.equal(evalResult.rejected[0].requested_name, "Tomato");
  assert.equal(evalResult.rejected[0].requested_qty, 2);
  assert.equal(tomatoBefore.missed_qty, initialTomatoMissed + 2);
});

test("computeStockSuggestions advises keep_more for out-of-stock high demand and keep_less for slow overstock", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "demand-test@example.com",
    password: "Password123!",
    name: "Patan Store",
  });
  const suggestions = computeStockSuggestions(s.getInventory(tenant.id));

  const tomato = suggestions.find((x) => x.name === "Tomato");
  const greenTea = suggestions.find((x) => x.name === "Green Tea Pack");

  assert.equal(tomato?.recommendation, "keep_more");
  assert.equal(greenTea?.recommendation, "keep_less");
});

test("WhatsApp Orders API flow rejects unavailable item, confirms on done with phone & location, deducts stock, and creates owner invoice", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const email = "wa-flow-test@example.com";
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Password123!",
        name: "Himalayan Kirana",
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

    // 1. Update owner email
    const emailRes = await fetch(`${baseUrl}/api/v1/whatsapp/owner-email`, {
      method: "PATCH",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "owner-invoices@kiranastore.np" }),
    });
    assert.equal(emailRes.status, 200);

    // 2. Create a customer thread without phone/location first
    const threadRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ customer_name: "Kiran Rai" }),
    });
    assert.equal(threadRes.status, 201);
    const thread = (await threadRes.json()) as { id: string };

    // 3. Customer asks for rice 1kg and 2kg tomato
    const msg1Res = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: "customer",
          text: "I need rice 1kg and 2kg tomato",
        }),
      }
    );
    assert.equal(msg1Res.status, 200);
    const msg1Data = (await msg1Res.json()) as {
      accepted: Array<{ name: string; qty: number }>;
      rejected: Array<{ requested_name: string; requested_qty: number }>;
      finalized_invoice: null | { id: string };
    };
    assert.equal(msg1Data.accepted.length, 1);
    assert.equal(msg1Data.accepted[0].name, "Rice");
    assert.equal(msg1Data.rejected.length, 1);
    assert.equal(msg1Data.rejected[0].requested_name, "Tomato");
    assert.equal(msg1Data.finalized_invoice, null);

    // 4. Customer says done without phone/location -> awaiting_details, not finalized yet
    const msg2Res = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({ sender: "customer", text: "done" }),
      }
    );
    assert.equal(msg2Res.status, 200);
    const msg2Data = (await msg2Res.json()) as {
      thread: { status: string };
      finalized_invoice: null | { id: string };
    };
    assert.equal(msg2Data.thread.status, "awaiting_details");
    assert.equal(msg2Data.finalized_invoice, null);

    // 5. Customer shares phone & location + done -> invoice generated & emailed to owner
    const msg3Res = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: "customer",
          text: "9841556677, Kalanki, Kathmandu, done",
        }),
      }
    );
    assert.equal(msg3Res.status, 200);
    const msg3Data = (await msg3Res.json()) as {
      thread: { status: string; invoice_id: string };
      finalized_invoice: {
        id: string;
        owner_email: string;
        customer_phone: string;
        delivery_location: string;
        total: number;
      };
      inventory: Array<{ name: string; stock_qty: number }>;
    };

    assert.equal(msg3Data.thread.status, "completed");
    assert.ok(msg3Data.finalized_invoice);
    assert.equal(
      msg3Data.finalized_invoice.owner_email,
      "owner-invoices@kiranastore.np"
    );
    assert.equal(msg3Data.finalized_invoice.customer_phone, "9841556677");
    assert.ok(
      msg3Data.finalized_invoice.delivery_location
        .toLowerCase()
        .includes("kalanki")
    );
    assert.equal(msg3Data.finalized_invoice.total, 140);

    // Verify Rice stock was deducted from 24 to 23
    const rice = msg3Data.inventory.find((i) => i.name === "Rice");
    assert.equal(rice?.stock_qty, 23);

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

test("WhatsApp cart edits, stock validation, suggest-reply, eSewa finalize, reopen, and thread delete work end-to-end", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const email = "wa-cart-test@example.com";
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Password123!",
        name: "Pokhara Grocer",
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

    const wsRes = await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
      headers: authHeader,
    });
    const ws = (await wsRes.json()) as {
      inventory: Array<{ id: string; name: string; stock_qty: number }>;
    };
    const rice = ws.inventory.find((i) => i.name === "Rice")!;
    assert.ok(rice);

    const threadRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_name: "Anil Gurung",
        phone: "+977 9801-112233",
        location: "Lakeside, Pokhara",
      }),
    });
    assert.equal(threadRes.status, 201);
    const thread = (await threadRes.json()) as { id: string };

    // Add 2 units of Rice to cart directly
    const addRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/cart`,
      {
        method: "PUT",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({ item_id: rice.id, delta: 2 }),
      }
    );
    assert.equal(addRes.status, 200);
    const addData = (await addRes.json()) as {
      thread: { draft_items: Array<{ item_id: string; qty: number }> };
    };
    assert.equal(addData.thread.draft_items[0].qty, 2);

    // Exceeding available stock should return 400
    const exceedRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/cart`,
      {
        method: "PUT",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({ item_id: rice.id, qty: 999 }),
      }
    );
    assert.equal(exceedRes.status, 400);

    // Suggest owner reply reflects cart items
    const suggestRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/suggest-reply`,
      {
        method: "POST",
        headers: authHeader,
      }
    );
    assert.equal(suggestRes.status, 200);
    const suggestData = (await suggestRes.json()) as { draft_reply: string };
    assert.ok(suggestData.draft_reply.includes("Rice"));

    // Finalize with eSewa
    const finRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/finalize`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({ payment_method: "eSewa" }),
      }
    );
    assert.equal(finRes.status, 200);
    const finData = (await finRes.json()) as {
      thread: { status: string };
      order: { method: string; amount: number };
      invoice: { payment_method: string; total: number };
      inventory: Array<{ name: string; stock_qty: number }>;
    };
    assert.equal(finData.thread.status, "completed");
    assert.equal(finData.order.method, "eSewa");
    assert.equal(finData.invoice.payment_method, "eSewa");
    assert.equal(finData.invoice.total, 280);
    assert.equal(
      finData.inventory.find((i) => i.name === "Rice")?.stock_qty,
      rice.stock_qty - 2
    );

    // Reopen thread for follow-up order
    const reopenRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/cart`,
      {
        method: "PUT",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({ reopen: true }),
      }
    );
    assert.equal(reopenRes.status, 200);
    const reopenData = (await reopenRes.json()) as {
      thread: { status: string; draft_items: unknown[] };
    };
    assert.equal(reopenData.thread.status, "active");
    assert.equal(reopenData.thread.draft_items.length, 0);

    // Delete thread
    const delRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}`,
      {
        method: "DELETE",
        headers: authHeader,
      }
    );
    assert.equal(delRes.status, 200);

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

test("parseCustomerIntentRuleBased preserves decimals, parses word quantities, converts g/ml units, and avoids forced combos", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "decimal-edge-test@example.com",
    password: "Password123!",
    name: "Patan Kirana",
  });
  const inventory = s.getInventory(tenant.id);

  // Exact user-reported case
  const userCase = parseCustomerIntentRuleBased(
    "ok i want one good day and parle-g and 1.5kg rice",
    inventory
  );
  assert.equal(userCase.items.length, 3);
  assert.deepEqual(
    userCase.items.map((i) => ({ name: i.name, qty: i.qty })),
    [
      { name: "Good Day Biscuit", qty: 1 },
      { name: "Parle-G Biscuit", qty: 1 },
      { name: "Rice", qty: 1.5 },
    ]
  );

  // Grams & ml conversion + word fractions
  const unitConv = parseCustomerIntentRuleBased(
    "500g tomato and 500ml cooking oil and half kg lentil",
    inventory
  );
  assert.deepEqual(
    unitConv.items.map((i) => ({ name: i.name, qty: i.qty, unit: i.unit })),
    [
      { name: "Tomato", qty: 0.5, unit: "kg" },
      { name: "Cooking Oil", qty: 0.5, unit: "L" },
      { name: "Lentils (Dal)", qty: 0.5, unit: "kg" },
    ]
  );

  // Generic category "2 pack biscuits" should stay unmapped/ambiguous rather than forcing a combo
  const genericBiscuits = parseCustomerIntentRuleBased(
    "2 pack biscuits",
    inventory
  );
  assert.equal(genericBiscuits.items.length, 1);
  assert.ok(!genericBiscuits.items[0].name.toLowerCase().includes("combo"));
});

test("API sells Good Day, Parle-G, and 1.5kg Rice independently even when combos exist and deducts decimal stock accurately", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const email = "independent-sku-test@example.com";
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Password123!",
        name: "Sita Grocery",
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

    const wsRes = await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
      headers: authHeader,
    });
    const ws = (await wsRes.json()) as {
      inventory: Array<{ id: string; name: string; stock_qty: number }>;
      combos: Array<{ id: string; name: string }>;
    };
    const goodDay = ws.inventory.find((i) => i.name === "Good Day Biscuit")!;
    const parleG = ws.inventory.find((i) => i.name === "Parle-G Biscuit")!;
    assert.ok(goodDay);
    assert.ok(parleG);

    // Owner creates an optional combo containing Good Day + Parle-G
    const comboRes = await fetch(`${baseUrl}/api/v1/whatsapp/combos`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Evening Biscuit Combo",
        components: [
          { item_id: goodDay.id, qty: 1 },
          { item_id: parleG.id, qty: 1 },
        ],
        combo_price: 50,
      }),
    });
    assert.equal(comboRes.status, 201);

    const threadRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_name: "Sita",
        phone: "9841000111",
        location: "Patan",
      }),
    });
    assert.equal(threadRes.status, 201);
    const thread = (await threadRes.json()) as { id: string };

    // Customer orders exact reported phrase
    const msgRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: "customer",
          text: "ok i want one good day and parle-g and 1.5kg rice",
        }),
      }
    );
    assert.equal(msgRes.status, 200);
    const msgData = (await msgRes.json()) as {
      accepted: Array<{ name: string; qty: number; line_total: number }>;
      rejected: Array<{ requested_name: string }>;
      ai_message: { text: string };
      thread: { draft_items: Array<{ name: string; qty: number; line_total: number }> };
    };

    assert.equal(msgData.rejected.length, 0);
    assert.equal(msgData.thread.draft_items.length, 3);
    const riceLine = msgData.thread.draft_items.find((i) => i.name === "Rice")!;
    const gdLine = msgData.thread.draft_items.find((i) => i.name === "Good Day Biscuit")!;
    const pgLine = msgData.thread.draft_items.find((i) => i.name === "Parle-G Biscuit")!;
    assert.equal(riceLine.qty, 1.5);
    assert.equal(riceLine.line_total, 210);
    assert.equal(gdLine.qty, 1);
    assert.equal(pgLine.qty, 1);
    assert.ok(!msgData.ai_message.text.toLowerCase().includes("don't carry separate"));

    // Finalize and confirm decimal stock deduction (24 - 1.5 = 22.5)
    const finRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/finalize`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({ payment_method: "COD" }),
      }
    );
    assert.equal(finRes.status, 200);
    const finData = (await finRes.json()) as {
      invoice: { total: number };
      inventory: Array<{ name: string; stock_qty: number }>;
    };
    assert.equal(finData.invoice.total, 265);
    assert.equal(finData.inventory.find((i) => i.name === "Rice")?.stock_qty, 22.5);
    assert.equal(
      finData.inventory.find((i) => i.name === "Good Day Biscuit")?.stock_qty,
      23
    );
    assert.equal(
      finData.inventory.find((i) => i.name === "Parle-G Biscuit")?.stock_qty,
      29
    );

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

test("validatePackQuantityAgainstSku enforces sealed packet combinations and rejects unsupported fractions", () => {
  const cookingOil = {
    id: "sku-oil",
    tenant_id: "t1",
    name: "Cooking Oil",
    unit: "L",
    price: 280,
    stock_qty: 12,
    low_stock_threshold: 5,
    sell_mode: "fixed_packs" as const,
    pack_sizes: ["500ml", "1L"],
    chat_request_count: 0,
    chat_requested_qty: 0,
    missed_request_count: 0,
    missed_qty: 0,
    updated_at: new Date().toISOString(),
  };

  assert.equal(validatePackQuantityAgainstSku(0.25, cookingOil).valid, false);
  assert.equal(validatePackQuantityAgainstSku(0.3, cookingOil).valid, false);
  assert.equal(validatePackQuantityAgainstSku(0.5, cookingOil).valid, true);
  assert.equal(validatePackQuantityAgainstSku(1, cookingOil).valid, true);
  assert.equal(validatePackQuantityAgainstSku(1.5, cookingOil).valid, true);
});

test("API rejects 250ml cooking oil with pack_size guidance without adding to cart or missed demand, while accepting 500ml and 1kg oil", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const email = "oil-pack-size-test@example.com";
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Password123!",
        name: "Baneshwor Mart",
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

    const threadRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_name: "Ramesh",
        phone: "9841000222",
        location: "Baneshwor, Kathmandu",
      }),
    });
    assert.equal(threadRes.status, 201);
    const thread = (await threadRes.json()) as { id: string };

    // Customer asks for unsupported 250ml cooking oil
    const rejectRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: "customer",
          text: "ohh can i get 250ml cooking oil",
        }),
      }
    );
    assert.equal(rejectRes.status, 200);
    const rejectData = (await rejectRes.json()) as {
      accepted: Array<{ name: string; qty: number }>;
      rejected: Array<{
        requested_name: string;
        rejection_type?: string;
        available_packs?: string[];
      }>;
      ai_message: { text: string };
      thread: { draft_items: Array<{ name: string; qty: number }> };
      inventory: Array<{ name: string; missed_qty: number }>;
    };

    assert.equal(rejectData.accepted.length, 0);
    assert.equal(rejectData.thread.draft_items.length, 0);
    assert.equal(rejectData.rejected.length, 1);
    assert.equal(rejectData.rejected[0].rejection_type, "pack_size");
    assert.ok(rejectData.ai_message.text.includes("500ml"));
    assert.ok(rejectData.ai_message.text.includes("1L"));
    const oilAfterReject = rejectData.inventory.find(
      (i) => i.name === "Cooking Oil"
    )!;
    assert.equal(oilAfterReject.missed_qty, 0);

    // Now customer orders valid 500ml cooking oil
    const accept500Res = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: "customer",
          text: "ok give me 500ml cooking oil",
        }),
      }
    );
    assert.equal(accept500Res.status, 200);
    const accept500Data = (await accept500Res.json()) as {
      rejected: Array<unknown>;
      thread: { draft_items: Array<{ name: string; qty: number; line_total: number }> };
    };
    assert.equal(accept500Data.rejected.length, 0);
    assert.equal(accept500Data.thread.draft_items[0].qty, 0.5);
    assert.equal(accept500Data.thread.draft_items[0].line_total, 140);

    // And customer also adds 1kg cooking oil (1L pouch alias -> total 1.5 L)
    const accept1kgRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: "customer",
          text: "1kg cooking oil too",
        }),
      }
    );
    assert.equal(accept1kgRes.status, 200);
    const accept1kgData = (await accept1kgRes.json()) as {
      rejected: Array<unknown>;
      thread: { draft_items: Array<{ name: string; qty: number; line_total: number }> };
    };
    assert.equal(accept1kgData.rejected.length, 0);
    assert.equal(accept1kgData.thread.draft_items[0].qty, 1.5);
    assert.equal(accept1kgData.thread.draft_items[0].line_total, 420);

    // Verify orders API supports phone, location, fulfillment_status, and PATCH update vs toggle
    const createOrderRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: "Ramesh",
        phone: "9841000222",
        location: "Baneshwor",
        amount: 420,
        method: "eSewa",
        status: "Pending",
        fulfillment_status: "packed",
        items_summary: "1.5L Cooking Oil",
      }),
    });
    assert.equal(createOrderRes.status, 201);
    const createdOrder = (await createOrderRes.json()) as {
      id: string;
      status: string;
      fulfillment_status?: string;
      phone?: string;
      location?: string;
    };
    assert.equal(createdOrder.fulfillment_status, "packed");
    assert.equal(createdOrder.phone, "9841000222");

    const patchStageRes = await fetch(
      `${baseUrl}/api/v1/orders/${createdOrder.id}`,
      {
        method: "PATCH",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({ fulfillment_status: "dispatched" }),
      }
    );
    assert.equal(patchStageRes.status, 200);
    const patchedOrder = (await patchStageRes.json()) as {
      status: string;
      fulfillment_status?: string;
    };
    assert.equal(patchedOrder.fulfillment_status, "dispatched");
    assert.equal(patchedOrder.status, "Pending");

    const toggleRes = await fetch(
      `${baseUrl}/api/v1/orders/${createdOrder.id}`,
      {
        method: "PATCH",
        headers: authHeader,
      }
    );
    assert.equal(toggleRes.status, 200);
    const toggledOrder = (await toggleRes.json()) as { status: string };
    assert.equal(toggledOrder.status, "Completed");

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

test("Gemini model selection routes WhatsApp/fast paths to flash-lite and cools down hydrogen on 429 quota errors", () => {
  resetHydrogenCooldownForTest();
  assert.equal(selectGeminiModelForRequest(false, 1000), DEFAULT_GEMINI_MODEL);
  assert.equal(selectGeminiModelForRequest(true, 1000), FALLBACK_GEMINI_MODEL);

  const err429 = new Error(
    "429 RESOURCE_EXHAUSTED: Quota exceeded for gemini-4-hydrogen"
  );
  assert.equal(isFallbackableGeminiError(err429), true);

  const cooldownUntil = markHydrogenCooldown(err429, 10_000);
  assert.ok(cooldownUntil >= 10_000 + 60 * 60_000);
  assert.equal(
    selectGeminiModelForRequest(false, 15_000),
    FALLBACK_GEMINI_MODEL
  );
  assert.equal(
    selectGeminiModelForRequest(false, cooldownUntil + 1),
    DEFAULT_GEMINI_MODEL
  );

  resetHydrogenCooldownForTest();
});

test("WhatsApp customer order status lookup, self-service cancellation with restock, product image query, and customer analytics", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const email = "agentic-features-test@example.com";
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Password123!",
        name: "Patan Fresh Mart",
      }),
    });
    assert.equal(regRes.status, 201);

    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Password123!" }),
    });
    const tokens = (await loginRes.json()) as { access_token: string };
    const authHeader = {
      Authorization: `Bearer ${tokens.access_token}`,
      "Content-Type": "application/json",
    };

    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: authHeader });
    const me = (await meRes.json()) as { id: string };

    // Create thread + place an order
    const threadRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({
        customer_name: "Anil Shrestha",
        phone: "9841555666",
        location: "Jhamsikhel",
      }),
    });
    assert.equal(threadRes.status, 201);
    const thread = (await threadRes.json()) as { id: string };

    const addMsgRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({
        sender: "customer",
        text: "2kg rice please",
      }),
    });
    assert.equal(addMsgRes.status, 200);

    const wsBefore = await (await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, { headers: authHeader })).json() as {
      inventory: Array<{ name: string; stock_qty: number }>;
    };
    const riceStockBefore = wsBefore.inventory.find((i) => i.name === "Rice")!.stock_qty;

    // Finalize COD order
    const finRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads/${thread.id}/finalize`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({ payment_method: "COD" }),
    });
    assert.equal(finRes.status, 200);
    const finData = (await finRes.json()) as {
      order: { id: string };
      invoice: { id: string };
      inventory: Array<{ name: string; stock_qty: number }>;
    };
    assert.equal(
      finData.inventory.find((i) => i.name === "Rice")!.stock_qty,
      riceStockBefore - 2
    );

    // 1. Order status lookup via WhatsApp
    const statusRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({
        sender: "customer",
        text: `What is the status of ${finData.order.id}?`,
      }),
    });
    assert.equal(statusRes.status, 200);
    const statusData = (await statusRes.json()) as { ai_message: { text: string } };
    assert.ok(statusData.ai_message.text.includes(finData.order.id));
    assert.ok(statusData.ai_message.text.includes("Confirmed & Preparing"));

    // 2. Customer analytics check before cancellation
    const analyticsBefore = store.getCustomerAndOrderAnalytics(me.id);
    assert.ok(analyticsBefore.pending_orders_count >= 1);
    assert.ok(analyticsBefore.top_customers.some((c) => c.customer.includes("Anil Shrestha")));

    // 3. Product photo request (honest without hallucinating image URLs)
    const photoRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({
        sender: "customer",
        text: "Can I see a photo of Rice?",
      }),
    });
    assert.equal(photoRes.status, 200);
    const photoData = (await photoRes.json()) as { ai_message: { text: string } };
    assert.ok(photoData.ai_message.text.includes("Rice"));

    // 4. Evolution webhook outbound sync (fromMe=true)
    const syncRes = await fetch(`${baseUrl}/api/v1/whatsapp/evolution-webhook/${me.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: "messages.upsert",
        instance: `merchanthq-${me.id.slice(0, 12)}`,
        data: {
          key: { remoteJid: "9779841555666@s.whatsapp.net", fromMe: true },
          message: { conversation: "Sent rider from store phone" },
        },
      }),
    });
    assert.equal(syncRes.status, 200);
    const syncJson = (await syncRes.json()) as { kind: string; deduplicated: boolean };
    assert.equal(syncJson.kind, "outbound_sync");
    assert.equal(syncJson.deduplicated, false);

    // 5. Self-service order cancellation restores inventory and excludes from P&L pending
    const cancelRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({
        sender: "customer",
        text: `Cancel ${finData.order.id}`,
      }),
    });
    assert.equal(cancelRes.status, 200);
    const cancelData = (await cancelRes.json()) as {
      ai_message: { text: string };
      inventory: Array<{ name: string; stock_qty: number }>;
    };
    assert.ok(cancelData.ai_message.text.toLowerCase().includes("cancelled"));
    assert.equal(
      cancelData.inventory.find((i) => i.name === "Rice")!.stock_qty,
      riceStockBefore
    );

    const updatedOrder = store
      .getOrdersResponse(me.id)
      .orders.find((o) => o.id === finData.order.id);
    assert.equal(updatedOrder?.status, "Cancelled");
    assert.equal(updatedOrder?.fulfillment_status, "cancelled");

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

test("sanitizeWhatsAppReplyText cleans Markdown clutter, backtick pills, blockquote bars, and italicized bullets into crisp WhatsApp layout", () => {
  const messy = `## Order Summary

We will include invoice \`INV-9002\` for **Kathmandu** delivery.

> Current Cart Total: NPR 140

- 1 kg *Rice* — NPR 140
* _We offer express neighborhood delivery right to your doorstep within 45–60 minutes!_


`;

  const cleaned = sanitizeWhatsAppReplyText(messy);
  assert.ok(!cleaned.includes("`"));
  assert.ok(!cleaned.includes("**"));
  assert.ok(!cleaned.includes("##"));
  assert.ok(!cleaned.includes("\n>"));
  assert.ok(!cleaned.includes("_We offer"));
  assert.ok(cleaned.includes("*Order Summary*"));
  assert.ok(cleaned.includes("INV-9002"));
  assert.ok(cleaned.includes("*Kathmandu*"));
  assert.ok(cleaned.includes("*Current Cart Total:* NPR 140"));
  assert.ok(cleaned.includes("• 1 kg *Rice* — NPR 140"));
  assert.ok(
    cleaned.includes(
      "• We offer express neighborhood delivery right to your doorstep within 45–60 minutes!"
    )
  );
});

test("formatWhatsAppDeterministicReply emits clean bulleted WhatsApp styling without backticks or blockquote bars", () => {
  const draftReply = formatWhatsAppDeterministicReply({
    accepted: [
      {
        item_id: "rice-1",
        name: "Rice",
        unit: "kg",
        qty: 1,
        unit_price: 140,
        line_total: 140,
      },
    ],
    rejected: [],
    draftItems: [
      {
        item_id: "rice-1",
        name: "Rice",
        unit: "kg",
        qty: 1,
        unit_price: 140,
        line_total: 140,
      },
    ],
    phone: "+977 9847260325",
    location: "",
    isDone: false,
    currency: "NPR",
  });
  assert.ok(!draftReply.includes("`"));
  assert.ok(!draftReply.includes(">"));
  assert.ok(draftReply.includes("*Added to Order*"));
  assert.ok(draftReply.includes("• 1kg *Rice* — NPR 140"));
  assert.ok(draftReply.includes("*Cart Total:* NPR 140"));

  const confirmedReply = formatWhatsAppDeterministicReply({
    accepted: [],
    rejected: [],
    draftItems: [
      {
        item_id: "rice-1",
        name: "Rice",
        unit: "kg",
        qty: 1,
        unit_price: 140,
        line_total: 140,
      },
    ],
    phone: "+977 9847260325",
    location: "Patan, Kathmandu",
    isDone: true,
    finalizedInvoiceId: "INV-1001",
    preferredPaymentMethod: "COD",
    currency: "NPR",
  });
  assert.ok(!confirmedReply.includes("`"));
  assert.ok(!confirmedReply.includes(">"));
  assert.ok(confirmedReply.includes("*Order Confirmed — INV-1001*"));
  assert.ok(confirmedReply.includes("• *Total:* NPR 140 (COD)"));
});

test("Intent parsing recognizes esawa typo, QR requests, catalog list inquiries, and offer inquiries without spurious item extraction", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "intent-edge-test@example.com",
    password: "Password123!",
    name: "Naxal Kirana",
  });
  const inventory = s.getInventory(tenant.id);

  assert.equal(extractPaymentMethodPreference("Ok esawa"), "eSewa");
  assert.equal(extractPaymentMethodPreference("khalty"), "Khalti");

  assert.equal(isQrRequestIntent("Ok send me qr code to send money"), true);
  assert.equal(isPaymentQuestionIntent("send me esewa qr"), false);
  assert.equal(isPaymentQuestionIntent("Ok send me qr code to send money"), true);

  assert.equal(
    isCatalogInquiryIntent("Can you show me the list of item u have"),
    true
  );

  const catalogIntent = parseCustomerIntentRuleBased(
    "Can you show me the list of item u have",
    inventory
  );
  assert.equal(catalogIntent.items.length, 0);
  assert.equal(catalogIntent.isCatalogInquiry, true);

  const offerIntent = parseCustomerIntentRuleBased(
    "Do u have any offer",
    inventory
  );
  assert.equal(offerIntent.items.length, 0);
  assert.equal(offerIntent.isOfferInquiry, true);

  const qrIntent = parseCustomerIntentRuleBased(
    "Ok send me qr code to send money",
    inventory
  );
  assert.equal(qrIntent.items.length, 0);
  assert.equal(qrIntent.isQrRequest, true);
  assert.equal(qrIntent.isDone, false);

  const esewaQrIntent = parseCustomerIntentRuleBased(
    "send me esewa qr",
    inventory
  );
  assert.equal(esewaQrIntent.items.length, 0);
  assert.equal(esewaQrIntent.isQrRequest, true);
  assert.equal(esewaQrIntent.preferredPaymentMethod, "eSewa");

  const emptyOfferReply = formatWhatsAppDeterministicReply({
    accepted: [],
    rejected: [],
    draftItems: [],
    phone: "+977 9841000000",
    location: "",
    isDone: false,
    isOfferInquiry: true,
    activeOfferBullets: ["Welcome Offer — Code WELCOME50 (NPR 50 off)"],
    currency: "NPR",
  });
  assert.ok(emptyOfferReply.includes("WELCOME50"));
  assert.ok(!emptyOfferReply.toLowerCase().includes("no specific promotional discounts"));

  const emptyQrReply = formatWhatsAppDeterministicReply({
    accepted: [],
    rejected: [],
    draftItems: [],
    phone: "+977 9841000000",
    location: "",
    isDone: false,
    isQrRequest: true,
    preferredPaymentMethod: "eSewa",
    currency: "NPR",
  });
  assert.ok(emptyQrReply.includes("eSewa") && emptyQrReply.includes("QR"));
  assert.ok(!emptyQrReply.toLowerCase().includes("aren't able to send"));
});

test("Never substitutes unrelated products like Cooking Oil for 'i want 1lr of milk' and gives a polite non-irritating reply", async () => {
  const { sanitizeAiExtractedItems } = await import("./whatsapp-orders.ts");

  const inventory = [
    {
      id: "sku-oil",
      name: "Cooking Oil",
      unit: "L",
      price: 280,
      stock_qty: 12,
      low_stock_threshold: 5,
      chat_request_count: 0,
      chat_requested_qty: 0,
      missed_request_count: 0,
      missed_qty: 0,
      stock_policy: "auto" as const,
      updated_at: "2026-12-23T00:00:00.000Z",
    },
    {
      id: "sku-milk-powder",
      name: "Milk Powder",
      unit: "pack",
      price: 450,
      stock_qty: 5,
      low_stock_threshold: 2,
      chat_request_count: 0,
      chat_requested_qty: 0,
      missed_request_count: 0,
      missed_qty: 0,
      stock_policy: "auto" as const,
      updated_at: "2026-12-23T00:00:00.000Z",
    },
  ];

  // Even if an AI model hallucinates "Cooking Oil" because of "1lr", server strips it deterministically
  const sanitized = sanitizeAiExtractedItems({
    aiItems: [{ name: "Cooking Oil", qty: 1, unit: "L" }],
    customerMessage: "i want 1lr of milk",
    inventory,
  });
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].name.toLowerCase(), "milk");
  assert.equal(sanitized[0].qty, 1);
  assert.equal(sanitized[0].unit.toLowerCase(), "lr");

  // Liquid 1L milk request must NOT silently add Milk Powder or Cooking Oil to the cart
  const evalOutcome = evaluateRequestedItemsAgainstStock({
    requestedItems: sanitized,
    inventory,
    existingDraftItems: [],
  });
  assert.equal(evalOutcome.accepted.length, 0);
  assert.equal(evalOutcome.updatedDraftItems.length, 0);
  assert.equal(evalOutcome.rejected.length, 1);
  assert.equal(evalOutcome.rejected[0].rejection_type, "uncataloged");

  // Polite, non-irritating reply — mentions Milk Powder only as a question, never Cooking Oil, never asks for delivery address
  const reply = formatWhatsAppDeterministicReply({
    inventory,
    accepted: evalOutcome.accepted,
    rejected: evalOutcome.rejected,
    draftItems: evalOutcome.updatedDraftItems,
    phone: "",
    location: "",
    isDone: false,
    currency: "NPR",
  });
  assert.match(reply, /don't have \*milk\*/i);
  assert.match(reply, /Milk Powder/i);
  assert.ok(!/cooking oil/i.test(reply));
  assert.ok(!/delivery address/i.test(reply));
});
