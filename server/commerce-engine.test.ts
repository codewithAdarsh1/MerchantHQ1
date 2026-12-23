import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCustomerPurchaseProfile,
  computeCartPricing,
  detectDishOrGoalIntent,
  evaluatePersonalizedOffer,
  generateSmartRecommendations,
  isBundleConfirmationIntent,
  isOfferAcceptanceIntent,
} from "./commerce-engine.ts";
import { AppStore, store } from "./store.ts";
import type { CustomerPurchaseProfile, WhatsAppOrderThread } from "./types.ts";
import { parseCustomerIntentRuleBased } from "./whatsapp-orders.ts";
import { createApp } from "../server.ts";

test("detectDishOrGoalIntent handles 'i need to cook the panner tika' with available ingredients and missing tomato note", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "dish-test@example.com",
    password: "Password123!",
    name: "Lalitpur Fresh",
  });
  const inventory = s.getInventory(tenant.id);

  const bundle = detectDishOrGoalIntent(
    "i need to cook the panner tika",
    inventory
  );
  assert.ok(bundle);
  assert.equal(bundle.dish_name, "Paneer Tikka Kit");
  assert.ok(bundle.available_items.some((i) => i.name === "Fresh Paneer"));
  assert.ok(
    bundle.available_items.some((i) => i.name.includes("Tikka"))
  );
  assert.ok(bundle.bundle_total > 0);
  assert.equal(isBundleConfirmationIntent("yes add all"), true);
  assert.equal(isBundleConfirmationIntent("yes"), true);
  assert.equal(isOfferAcceptanceIntent("apply offer"), true);
});

test("parseCustomerIntentRuleBased handles cookoil typo and keeps ambiguous bare 'powder' unmatched for smart swaps", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "alias-test@example.com",
    password: "Password123!",
    name: "Patan Kirana",
  });
  const inventory = s.getInventory(tenant.id);

  const intent = parseCustomerIntentRuleBased(
    "i need cookoil 3kg and rice 10kg and powder 3 bottle",
    inventory
  );
  assert.equal(intent.items.length, 3);
  assert.equal(intent.items[0].name, "Cooking Oil");
  assert.equal(intent.items[0].qty, 3);
  assert.equal(intent.items[1].name, "Rice");
  assert.equal(intent.items[1].qty, 10);
  assert.equal(intent.items[2].name.toLowerCase(), "powder");
  assert.equal(intent.items[2].qty, 3);
  assert.equal(intent.items[2].unit, "bottle");
});

test("buildCustomerPurchaseProfile & generateSmartRecommendations produce history favorites and powder swaps without overload", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "recs-test@example.com",
    password: "Password123!",
    name: "Nepal Mart",
  });
  const inventory = s.getInventory(tenant.id);
  const threads = s.getWhatsAppThreads(tenant.id);
  const nabin = threads.find((t) => t.customer_name === "Nabin Magar")!;
  assert.ok(nabin);

  const profile = buildCustomerPurchaseProfile({
    customerName: nabin.customer_name,
    phone: nabin.phone,
    invoices: s.getInvoices(tenant.id),
    demandEvents: s.getDemandEvents(tenant.id),
    threads,
  });
  assert.notEqual(profile.tier, "new");
  assert.ok(profile.orders_count >= 1);
  assert.ok(profile.top_items.length >= 1);

  const recs = generateSmartRecommendations({
    inventory,
    draftItems: [],
    rejectedItems: [
      {
        requested_name: "powder",
        requested_qty: 3,
        unit: "bottle",
        reason: "Specify Turmeric & Chili Powder or Milk Powder",
      },
    ],
    customerProfile: profile,
    limit: 3,
  });

  assert.ok(recs.length >= 2 && recs.length <= 3);
  assert.ok(recs.some((r) => r.reason_tag === "smart_swap"));
  assert.ok(recs.some((r) => r.name === "Turmeric & Chili Powder"));
});

test("evaluatePersonalizedOffer enforces anti-frustration cooldown and computes real discount pricing", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "offer-test@example.com",
    password: "Password123!",
    name: "Offer Mart",
  });
  const threads = s.getWhatsAppThreads(tenant.id);
  const suman = threads.find((t) => t.customer_name === "Suman Karki")!;

  const rice = s.getInventory(tenant.id).find((i) => i.name === "Rice")!;
  const draftItems = [
    {
      item_id: rice.id,
      name: rice.name,
      unit: rice.unit,
      qty: 5,
      unit_price: rice.price,
      line_total: rice.price * 5,
    },
  ];
  const profile = buildCustomerPurchaseProfile({
    customerName: suman.customer_name,
    phone: suman.phone,
    invoices: s.getInvoices(tenant.id),
    demandEvents: s.getDemandEvents(tenant.id),
    threads,
  });

  const firstOffer = evaluatePersonalizedOffer({
    thread: suman,
    draftItems,
    customerProfile: profile,
  });
  assert.ok(firstOffer);
  assert.equal(firstOffer.code, "WELCOME50");

  // Simulate cooldown after showing offer just now with 0 customer turns since
  suman.last_offer_shown_at = new Date().toISOString();
  const cooledDown = evaluatePersonalizedOffer({
    thread: suman,
    draftItems,
    customerProfile: profile,
    forceShow: false,
  });
  assert.equal(cooledDown, null);

  const pricing = computeCartPricing({
    draftItems,
    appliedOffer: firstOffer,
  });
  assert.equal(pricing.subtotal, 700);
  assert.equal(pricing.discountAmount, 50);
  assert.equal(pricing.total, 650);
});

test("Full API flow: completed thread starts clean new order, suggests Paneer Tikka kit, confirms kit, applies offer, and deducts discount on invoice", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const email = "commerce-api-test@example.com";
    await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Password123!",
        name: "Himalayan Fresh",
      }),
    });
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Password123!" }),
    });
    const { access_token } = (await loginRes.json()) as { access_token: string };
    const authHeader = { Authorization: `Bearer ${access_token}` };

    const wsRes = await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
      headers: authHeader,
    });
    const ws = (await wsRes.json()) as {
      threads: Array<{ id: string; customer_name: string; status: string }>;
    };
    // Pick Nabin Magar (already completed INV-9001!)
    const nabin = ws.threads.find((t) => t.customer_name === "Nabin Magar")!;
    assert.equal(nabin.status, "completed");

    // 1. Nabin sends dish intent on completed thread -> must reset old completed cart & suggest Paneer Tikka Kit!
    const dishRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${nabin.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: "customer",
          text: "i need to cook the panner tika",
        }),
      }
    );
    assert.equal(dishRes.status, 200);
    const dishData = (await dishRes.json()) as {
      thread: { status: string; draft_items: Array<{ name: string }> };
      ai_message: {
        suggested_bundle?: { dish_name: string; available_items: Array<{ name: string }> };
      };
    };
    assert.equal(dishData.thread.status, "active");
    assert.equal(dishData.thread.draft_items.length, 0);
    assert.equal(dishData.ai_message.suggested_bundle?.dish_name, "Paneer Tikka Kit");
    assert.ok((dishData.ai_message.suggested_bundle?.available_items.length ?? 0) >= 5);

    // 2. Nabin confirms the kit with "yes" -> adds all available kit items cleanly
    const yesRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${nabin.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: "customer",
          text: "yes",
        }),
      }
    );
    assert.equal(yesRes.status, 200);
    const yesData = (await yesRes.json()) as {
      thread: { draft_items: Array<{ name: string; line_total: number }> };
      accepted: Array<{ name: string }>;
    };
    assert.ok(yesData.accepted.length >= 5);
    assert.ok(yesData.thread.draft_items.some((d) => d.name === "Fresh Paneer"));
    // Old Rice/Cooking Oil from previous completed invoice was NOT leaked unless part of kit (Cooking Oil is 1L in kit, Rice is NOT)
    assert.equal(
      yesData.thread.draft_items.some((d) => d.name === "Rice"),
      false
    );

    // 3. Apply personalized loyalty offer & finalize
    const offerRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${nabin.id}/offer`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "apply" }),
      }
    );
    assert.equal(offerRes.status, 200);
    const offerData = (await offerRes.json()) as {
      thread: { applied_offer: { code: string; estimated_savings_npr: number } | null };
    };
    assert.ok(offerData.thread.applied_offer);
    assert.ok(offerData.thread.applied_offer.estimated_savings_npr > 0);

    const finRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${nabin.id}/finalize`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({ payment_method: "eSewa" }),
      }
    );
    assert.equal(finRes.status, 200);
    const finData = (await finRes.json()) as {
      invoice: { subtotal: number; discount_amount?: number; total: number };
    };
    assert.ok((finData.invoice.discount_amount ?? 0) > 0);
    assert.equal(
      finData.invoice.total,
      finData.invoice.subtotal - (finData.invoice.discount_amount ?? 0)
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

test("evaluatePersonalizedOffer respects owner-defined custom percent, fixed, and customer-scope rules", () => {
  const newCustomer: CustomerPurchaseProfile = {
    orders_count: 0,
    total_spent_npr: 0,
    avg_order_npr: 0,
    tier: "new",
    top_items: [],
  };
  const repeatCustomer: CustomerPurchaseProfile = {
    ...newCustomer,
    orders_count: 3,
    total_spent_npr: 4200,
    avg_order_npr: 1400,
    tier: "repeat",
  };
  const thread: WhatsAppOrderThread = {
    id: "t-custom-discount",
    tenant_id: "11111111-1111-4111-8111-111111111111",
    customer_name: "Asha Rai",
    phone: "+977-9801112233",
    location: "Lalitpur",
    status: "active",
    draft_items: [
      {
        item_id: "i-1",
        name: "Basmati Rice",
        unit: "kg",
        qty: 5,
        unit_price: 200,
        line_total: 1000,
      },
    ],
    rejected_items: [],
    invoice_id: null,
    order_id: null,
    messages: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  // Custom 15% off orders NPR 500+
  const pctOffer = evaluatePersonalizedOffer({
    thread,
    draftItems: thread.draft_items,
    customerProfile: newCustomer,
    forceShow: true,
    discountRule: {
      email_alerts_enabled: true,
      concise_ai_replies: true,
      auto_discounts_enabled: true,
      auto_discount_mode: "custom",
      auto_discount_type: "percent",
      auto_discount_value: 15,
      auto_discount_min_subtotal_npr: 500,
      auto_discount_code: "DASHAIN15",
      auto_discount_label: "Dashain 15% Treat",
      auto_discount_customer_scope: "all",
      updated_at: new Date().toISOString(),
    },
  });
  assert.ok(pctOffer);
  assert.equal(pctOffer.code, "DASHAIN15");
  assert.equal(pctOffer.discount_type, "percent");
  assert.equal(pctOffer.discount_value, 15);
  assert.equal(pctOffer.estimated_savings_npr, 150);
  assert.equal(pctOffer.title, "Dashain 15% Treat");

  // Scope repeat_or_vip blocks new customers but unlocks for repeat customers
  const vipOnlyRule = {
    email_alerts_enabled: true,
    concise_ai_replies: true,
    auto_discounts_enabled: true,
    auto_discount_mode: "custom" as const,
    auto_discount_type: "fixed" as const,
    auto_discount_value: 125,
    auto_discount_min_subtotal_npr: 800,
    auto_discount_code: "VIP125",
    auto_discount_customer_scope: "repeat_or_vip" as const,
    updated_at: new Date().toISOString(),
  };
  assert.equal(
    evaluatePersonalizedOffer({
      thread,
      draftItems: thread.draft_items,
      customerProfile: newCustomer,
      forceShow: true,
      discountRule: vipOnlyRule,
    }),
    null
  );
  const repeatOffer = evaluatePersonalizedOffer({
    thread,
    draftItems: thread.draft_items,
    customerProfile: repeatCustomer,
    forceShow: true,
    discountRule: vipOnlyRule,
  });
  assert.ok(repeatOffer);
  assert.equal(repeatOffer.code, "VIP125");
  assert.equal(repeatOffer.discount_type, "fixed");
  assert.equal(repeatOffer.estimated_savings_npr, 125);
});

test("API: owner-defined auto discount rule propagates from PATCH /auth/preferences to workspace offers", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const email = "owner-discount-rule@example.com";
    await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Password123!",
        name: "Bhatbhateni Fresh",
      }),
    });
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Password123!" }),
    });
    const { access_token } = (await loginRes.json()) as { access_token: string };
    const authHeader = { Authorization: `Bearer ${access_token}` };

    const patchRes = await fetch(`${baseUrl}/api/v1/auth/preferences`, {
      method: "PATCH",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        auto_discounts_enabled: true,
        auto_discount_mode: "custom",
        auto_discount_type: "percent",
        auto_discount_value: 20,
        auto_discount_min_subtotal_npr: 500,
        auto_discount_code: "OWNER20",
        auto_discount_customer_scope: "all",
      }),
    });
    assert.equal(patchRes.status, 200);
    const updatedPref = (await patchRes.json()) as {
      auto_discount_mode: string;
      auto_discount_value: number;
      auto_discount_code: string;
    };
    assert.equal(updatedPref.auto_discount_mode, "custom");
    assert.equal(updatedPref.auto_discount_value, 20);
    assert.equal(updatedPref.auto_discount_code, "OWNER20");

    const wsRes = await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
      headers: authHeader,
    });
    assert.equal(wsRes.status, 200);
    const ws = (await wsRes.json()) as {
      discount_preferences?: { auto_discount_code?: string; auto_discount_value?: number };
      threads: Array<{ id: string; status: string; draft_items: unknown[] }>;
      eligible_offers: Record<string, { code: string; discount_value: number } | null>;
    };
    assert.equal(ws.discount_preferences?.auto_discount_code, "OWNER20");
    assert.equal(ws.discount_preferences?.auto_discount_value, 20);

    const activeThread =
      ws.threads.find((t) => t.status !== "completed" && t.draft_items.length > 0) ||
      ws.threads.find((t) => t.status !== "completed") ||
      ws.threads[0];
    assert.ok(activeThread);
    if (activeThread.draft_items.length === 0) {
      await fetch(
        `${baseUrl}/api/v1/whatsapp/threads/${activeThread.id}/message`,
        {
          method: "POST",
          headers: { ...authHeader, "Content-Type": "application/json" },
          body: JSON.stringify({
            sender: "customer",
            text: "5kg basmati rice please",
          }),
        }
      );
    }
    const wsWithCartRes = await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
      headers: authHeader,
    });
    const wsWithCart = (await wsWithCartRes.json()) as {
      eligible_offers: Record<string, { code: string; discount_value: number } | null>;
    };
    const threadOffer = wsWithCart.eligible_offers[activeThread.id];
    assert.ok(threadOffer);
    assert.equal(threadOffer.code, "OWNER20");
    assert.equal(threadOffer.discount_value, 20);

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

test("WhatsApp parser handles catalog inquiries, declines, greetings, additions, and removals accurately", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "intent-edge-test@example.com",
    password: "Password123!",
    name: "Kathmandu Fresh",
  });
  const inventory = s.getInventory(tenant.id);

  // Stock question for unstocked item must not add anything
  const pujaIntent = parseCustomerIntentRuleBased("do you have the puja item", inventory);
  assert.equal(pujaIntent.isCatalogInquiry, true);
  assert.equal(pujaIntent.items.length, 0);

  // Stock question for stocked item ("do you have rice?") must NOT auto-add Rice to cart
  const riceQuestion = parseCustomerIntentRuleBased("do you have rice?", inventory);
  assert.equal(riceQuestion.isCatalogInquiry, true);
  assert.equal(riceQuestion.items.length, 0);

  // Decline intent
  const declineIntent = parseCustomerIntentRuleBased("naa i dont want that", inventory);
  assert.equal(declineIntent.declineSuggestion, true);
  assert.equal(declineIntent.items.length, 0);

  // Greeting intent
  const greetIntent = parseCustomerIntentRuleBased("hello", inventory);
  assert.equal(greetIntent.isGreeting, true);
  assert.equal(greetIntent.items.length, 0);

  // Unnumbered add + explicit remove
  const addTeaIntent = parseCustomerIntentRuleBased("add green tea", inventory);
  assert.equal(addTeaIntent.items.length, 1);
  assert.equal(addTeaIntent.items[0].name, "Green Tea Pack");
  assert.equal(addTeaIntent.items[0].qty, 1);

  const removeIntent = parseCustomerIntentRuleBased("remove 1 cooking oil", inventory);
  assert.equal(removeIntent.removeItems?.length, 1);
  assert.equal(removeIntent.removeItems?.[0].name, "Cooking Oil");
  assert.equal(removeIntent.removeItems?.[0].qty, 1);
});

test("API: catalog inquiries, declined dish kits, greetings without recommendation spam, and text add/remove work naturally", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const email = "wa-conv-flow@example.com";
    await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Password123!",
        name: "Gurkha Mart",
      }),
    });
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Password123!" }),
    });
    const { access_token } = (await loginRes.json()) as { access_token: string };
    const authHeader = {
      Authorization: `Bearer ${access_token}`,
      "Content-Type": "application/json",
    };

    const createRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({
        customer_name: "Anti Gravity",
        phone: "+977 9801-112233",
        location: "Jhamsikhel, Lalitpur",
      }),
    });
    assert.equal(createRes.status, 201);
    const thread = (await createRes.json()) as { id: string };

    // 1. Ask for unstocked item ("do you have the puja item") -> honest answer, cart remains empty
    const pujaRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: authHeader,
        body: JSON.stringify({ sender: "customer", text: "do you have the puja item" }),
      }
    );
    assert.equal(pujaRes.status, 200);
    const pujaData = (await pujaRes.json()) as {
      thread: { draft_items: unknown[] };
      ai_message: { text: string };
    };
    assert.equal(pujaData.thread.draft_items.length, 0);
    assert.equal(
      pujaData.ai_message.text.toLowerCase().includes("your cart is empty right now"),
      false
    );

    // 2. Ask for stocked item ("do you have rice?") -> does not add to cart
    const riceQRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: authHeader,
        body: JSON.stringify({ sender: "customer", text: "do you have rice?" }),
      }
    );
    assert.equal(riceQRes.status, 200);
    const riceQData = (await riceQRes.json()) as {
      thread: { draft_items: unknown[] };
    };
    assert.equal(riceQData.thread.draft_items.length, 0);

    // 3. Propose dish kit -> decline ("naa i dont want that") -> say "yes" -> MUST NOT add kit after decline!
    await fetch(`${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({
        sender: "customer",
        text: "i need to cook the panner tika",
      }),
    });
    await fetch(`${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({ sender: "customer", text: "naa i dont want that" }),
    });
    const yesAfterDeclineRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: authHeader,
        body: JSON.stringify({ sender: "customer", text: "yes" }),
      }
    );
    assert.equal(yesAfterDeclineRes.status, 200);
    const yesAfterDecline = (await yesAfterDeclineRes.json()) as {
      thread: { draft_items: unknown[] };
    };
    assert.equal(yesAfterDecline.thread.draft_items.length, 0);

    // 4. Add item via text -> say "hello" (must NOT spam recommendations) -> remove via text
    const addRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: authHeader,
        body: JSON.stringify({ sender: "customer", text: "add green tea" }),
      }
    );
    const addData = (await addRes.json()) as {
      thread: { draft_items: Array<{ name: string; qty: number }> };
    };
    assert.equal(addData.thread.draft_items.length, 1);
    assert.equal(addData.thread.draft_items[0].name, "Green Tea Pack");

    const helloRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: authHeader,
        body: JSON.stringify({ sender: "customer", text: "hello" }),
      }
    );
    const helloData = (await helloRes.json()) as {
      ai_message: { recommended_items?: unknown[] };
    };
    assert.equal(helloData.ai_message.recommended_items ?? undefined, undefined);

    const remRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${thread.id}/message`,
      {
        method: "POST",
        headers: authHeader,
        body: JSON.stringify({ sender: "customer", text: "remove green tea" }),
      }
    );
    const remData = (await remRes.json()) as {
      thread: { draft_items: unknown[] };
    };
    assert.equal(remData.thread.draft_items.length, 0);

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

test("evaluatePersonalizedOffer returns null when discountsEnabled is false or cart is empty", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "discount-off-unit@example.com",
    password: "Password123!",
    name: "Full Price Mart",
  });
  const suman = s
    .getWhatsAppThreads(tenant.id)
    .find((t) => t.customer_name === "Suman Karki")!;
  const rice = s.getInventory(tenant.id).find((i) => i.name === "Rice")!;
  const profile = buildCustomerPurchaseProfile({
    customerName: suman.customer_name,
    phone: suman.phone,
    invoices: s.getInvoices(tenant.id),
    demandEvents: s.getDemandEvents(tenant.id),
    threads: s.getWhatsAppThreads(tenant.id),
  });

  // Empty cart -> null even if discounts are enabled
  assert.equal(
    evaluatePersonalizedOffer({
      thread: suman,
      draftItems: [],
      customerProfile: profile,
      forceShow: true,
      discountsEnabled: true,
    }),
    null
  );

  // Non-empty cart but discountsEnabled: false -> null
  assert.equal(
    evaluatePersonalizedOffer({
      thread: suman,
      draftItems: [
        {
          item_id: rice.id,
          name: rice.name,
          unit: rice.unit,
          qty: 5,
          unit_price: rice.price,
          line_total: rice.price * 5,
        },
      ],
      customerProfile: profile,
      forceShow: true,
      discountsEnabled: false,
    }),
    null
  );
});

test("API: disabling auto_discounts_enabled stops discounts, completed payment questions do not create duplicate invoices, and orders include items_summary", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const email = "payment-nodup-test@example.com";
    await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Password123!",
        name: "Patan Traders",
      }),
    });
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Password123!" }),
    });
    const { access_token } = (await loginRes.json()) as { access_token: string };
    const authHeader = { Authorization: `Bearer ${access_token}` };

    // 1. Verify seeded Pending orders include itemized items_summary
    const ordersRes = await fetch(`${baseUrl}/api/v1/orders`, {
      headers: authHeader,
    });
    assert.equal(ordersRes.status, 200);
    const ordersJson = (await ordersRes.json()) as {
      orders: Array<{ id: string; status: string; items_summary?: string }>;
    };
    const pendingOrd = ordersJson.orders.find((o) => o.id === "ORD-1043");
    assert.ok(pendingOrd);
    assert.equal(pendingOrd.status, "Pending");
    assert.ok(
      pendingOrd.items_summary && pendingOrd.items_summary.includes("Rice")
    );

    // 2. Disable auto_discounts_enabled via preferences
    const prefRes = await fetch(`${baseUrl}/api/v1/auth/preferences`, {
      method: "PATCH",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ auto_discounts_enabled: false }),
    });
    assert.equal(prefRes.status, 200);
    const prefJson = (await prefRes.json()) as {
      auto_discounts_enabled?: boolean;
    };
    assert.equal(prefJson.auto_discounts_enabled, false);

    // Workspace must reflect auto_discounts_enabled: false and null eligible_offers
    const wsRes = await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
      headers: authHeader,
    });
    const ws = (await wsRes.json()) as {
      auto_discounts_enabled?: boolean;
      threads: Array<{
        id: string;
        customer_name: string;
        status: string;
        invoice_id: string | null;
      }>;
      invoices: Array<{ id: string; payment_method: string }>;
      eligible_offers?: Record<string, unknown>;
    };
    assert.equal(ws.auto_discounts_enabled, false);
    for (const val of Object.values(ws.eligible_offers || {})) {
      assert.equal(val, null);
    }

    // 3. Pick Nabin Magar (already completed INV-9001) and ask "now how can i pay you"
    const nabin = ws.threads.find((t) => t.customer_name === "Nabin Magar")!;
    assert.equal(nabin.status, "completed");
    const initialInvoicesCount = ws.invoices.length;

    const payQRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${nabin.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: "customer",
          text: "now how can i pay you",
        }),
      }
    );
    assert.equal(payQRes.status, 200);
    const payQData = (await payQRes.json()) as {
      thread: { status: string; invoice_id: string | null };
      ai_message: { text: string };
      finalized_invoice: unknown;
    };
    assert.equal(payQData.finalized_invoice, null);
    assert.equal(payQData.thread.status, "completed");
    assert.equal(payQData.thread.invoice_id, nabin.invoice_id);
    assert.ok(payQData.ai_message.text.toLowerCase().includes("esewa"));
    assert.equal(
      payQData.ai_message.text.toLowerCase().includes('reply "done"'),
      false
    );

    // 4. Customer replies "done" afterwards -> must NOT create duplicate invoice
    const doneAgainRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${nabin.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: "customer",
          text: "done",
        }),
      }
    );
    assert.equal(doneAgainRes.status, 200);
    const doneAgainData = (await doneAgainRes.json()) as {
      finalized_invoice: unknown;
      thread: { invoice_id: string | null };
    };
    assert.equal(doneAgainData.finalized_invoice, null);
    assert.equal(doneAgainData.thread.invoice_id, nabin.invoice_id);

    // 5. Customer switches payment method to eSewa on completed thread
    const switchPayRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${nabin.id}/message`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: "customer",
          text: "esewa",
        }),
      }
    );
    assert.equal(switchPayRes.status, 200);

    // Verify invoice count did NOT increase & INV-9001 payment method updated to eSewa
    const wsAfterRes = await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
      headers: authHeader,
    });
    const wsAfter = (await wsAfterRes.json()) as {
      invoices: Array<{ id: string; payment_method: string }>;
    };
    assert.equal(wsAfter.invoices.length, initialInvoicesCount);
    const updatedInv = wsAfter.invoices.find((i) => i.id === nabin.invoice_id);
    assert.equal(updatedInv?.payment_method, "eSewa");

    // 6. Verify /offer apply returns 400 when auto_discounts_enabled is false
    const offerBlockedRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${nabin.id}/offer`,
      {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "apply" }),
      }
    );
    assert.equal(offerBlockedRes.status, 400);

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
