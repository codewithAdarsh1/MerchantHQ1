import test from "node:test";
import assert from "node:assert/strict";
import {
  buildServiceLevelInsight,
  evaluateDeliveryZoneCoverage,
  isSavedLocationQueryIntent,
  normalizeLocationText,
  resolveSavedLocationForCustomer,
} from "./service-level.ts";
import {
  extractLocationFromText,
  formatWhatsAppDeterministicReply,
  parseCustomerIntentRuleBased,
} from "./whatsapp-orders.ts";
import { AppStore, store } from "./store.ts";
import { createApp } from "../server.ts";

test("normalizeLocationText and extractLocationFromText fix Nepal city typos including biratnager", () => {
  assert.equal(normalizeLocationText("biratnager"), "Biratnagar");
  assert.equal(normalizeLocationText("kathamndu"), "Kathmandu");
  assert.equal(normalizeLocationText("pokhra"), "Pokhara");
  assert.equal(normalizeLocationText("baneshor"), "Baneshwor, Kathmandu");

  assert.equal(extractLocationFromText("biratnager"), "Biratnagar");
  assert.equal(
    extractLocationFromText("deliver to baneshwor please"),
    "Baneshwor, Kathmandu"
  );
  assert.equal(
    extractLocationFromText("location: New Road, Pokhara"),
    "New Road, Pokhara"
  );
});

test("isSavedLocationQueryIntent and deterministic reply handle saved address confirmation", () => {
  assert.equal(isSavedLocationQueryIntent("is my location saved?"), true);
  assert.equal(isSavedLocationQueryIntent("did you save my address"), true);
  assert.equal(isSavedLocationQueryIntent("2kg rice please"), false);

  const inventory = new AppStore().getInventory(
    new AppStore().registerTenant({
      email: "saved-loc-intent@example.com",
      password: "Password123!",
      name: "Valley Mart",
    }).id
  );
  const parsed = parseCustomerIntentRuleBased("is my location saved?", inventory);
  assert.equal(parsed.isSavedLocationQuery, true);
  assert.equal(parsed.items.length, 0);

  const replyWithSaved = formatWhatsAppDeterministicReply({
    accepted: [],
    rejected: [],
    draftItems: [],
    phone: "+977 9841223344",
    location: "Baneshwor, Kathmandu",
    isDone: false,
    isSavedLocationQuery: true,
    deliveryCoverage: {
      status: "covered_local",
      normalizedLocation: "Baneshwor, Kathmandu",
      etaLabel: "45–60 minutes",
      coverageScope: "metro_valley",
      serviceTier: "express",
      freeDeliveryMinNpr: 1000,
      pickupEnabled: true,
      reason: "Direct local delivery within 45–60 minutes.",
    },
    currency: "NPR",
  });
  assert.ok(replyWithSaved.includes("Baneshwor, Kathmandu"));
  assert.ok(replyWithSaved.includes("45–60 minutes"));
  assert.ok(replyWithSaved.toLowerCase().includes("saved"));

  const replyWithoutSaved = formatWhatsAppDeterministicReply({
    accepted: [],
    rejected: [],
    draftItems: [],
    phone: "+977 9841223344",
    location: "",
    isDone: false,
    isSavedLocationQuery: true,
    currency: "NPR",
  });
  assert.ok(replyWithoutSaved.toLowerCase().includes("don't have a saved"));
});

test("evaluateDeliveryZoneCoverage and buildServiceLevelInsight detect out-of-area demand and upgrade tiers", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "coverage-insight@example.com",
    password: "Password123!",
    name: "Sunrise Kirana",
  });

  // Default express tier covers Kathmandu/Baneshwor locally, flags Biratnagar as outside_scope
  const expressProfile = s.getBusinessProfile(tenant.id);
  const ktmEval = evaluateDeliveryZoneCoverage({
    customerLocation: "Baneshwor, Kathmandu",
    businessProfile: expressProfile,
  });
  assert.equal(ktmEval.status, "covered_local");

  const brtBeforeEval = evaluateDeliveryZoneCoverage({
    customerLocation: "Biratnagar",
    businessProfile: expressProfile,
  });
  assert.equal(brtBeforeEval.status, "outside_scope");

  // Save a customer with Biratnagar so insight spots demand
  s.upsertSavedCustomerLocation(tenant.id, {
    phone: "+9779847260325",
    customer_name: "Bikash",
    location: "biratnager",
  });

  const insightBefore = s.getServiceLevelInsight(tenant.id);
  assert.equal(insightBefore.current_tier, "express");
  assert.ok(insightBefore.out_of_area_cities_requested.includes("Biratnagar"));
  assert.equal(insightBefore.next_recommended_tier, "priority_nationwide");
  assert.equal(insightBefore.saved_customer_locations_count, 1);

  // Upgrade to priority_nationwide -> Biratnagar becomes covered_extended with courier SLA
  s.updateBusinessProfile(tenant.id, {
    service_level: {
      tier: "priority_nationwide",
      coverage_scope: "nationwide",
      service_cities: ["Kathmandu", "Lalitpur", "Bhaktapur", "Pokhara", "Biratnagar"],
      delivery_eta_local: "30–45 minutes",
      delivery_eta_outstation: "1–2 business days via nationwide courier",
      free_delivery_min_npr: 800,
      pickup_enabled: true,
      auto_save_customer_location: true,
    },
  });

  const updatedProfile = s.getBusinessProfile(tenant.id);
  const brtAfterEval = evaluateDeliveryZoneCoverage({
    customerLocation: "Biratnagar",
    businessProfile: updatedProfile,
  });
  assert.equal(brtAfterEval.status, "covered_extended");
  assert.ok(brtAfterEval.etaLabel.includes("1–2 business days"));

  const insightAfter = buildServiceLevelInsight({
    profile: updatedProfile,
    savedCustomers: s.getSavedCustomers(tenant.id),
    threads: s.getWhatsAppThreads(tenant.id),
  });
  assert.equal(insightAfter.current_tier, "priority_nationwide");
  assert.equal(insightAfter.out_of_area_cities_requested.length, 0);
  assert.equal(insightAfter.next_recommended_tier, null);
});

test("AppStore saves customer location once and auto-prefills subsequent threads for same phone", () => {
  const s = new AppStore();
  const tenant = s.registerTenant({
    email: "repeat-buyer@example.com",
    password: "Password123!",
    name: "Ktm Daily",
  });

  const t1 = s.createWhatsAppThread(tenant.id, {
    customer_name: "Suman Thapa",
    phone: "+977 9801234567",
  });
  assert.equal(t1.location, "");

  // Save location once on first thread
  s.updateWhatsAppThread(tenant.id, t1.id, {
    location: "biratnager",
  });

  const saved = resolveSavedLocationForCustomer({
    phone: "9801234567",
    savedCustomers: s.getSavedCustomers(tenant.id),
    threads: s.getWhatsAppThreads(tenant.id),
    orders: s.getOrdersResponse(tenant.id).orders,
  });
  assert.equal(saved?.location, "Biratnagar");

  // New thread for the same customer automatically pre-fills Biratnagar
  const t2 = s.createWhatsAppThread(tenant.id, {
    customer_name: "Suman Thapa",
    phone: "9779801234567",
  });
  assert.equal(t2.location, "Biratnagar");
});

test("API persists customer location across threads, answers location check, and upgrades service level in 1 click", async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const email = "service-level-api@example.com";
  try {
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Password123!",
        name: "Himalaya Store",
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

    // 1. Thread 1: Customer shares 1kg rice + "biratnager"
    const t1Res = await fetch(`${baseUrl}/api/v1/whatsapp/threads`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({
        customer_name: "Binod",
        phone: "+977 9849001122",
      }),
    });
    assert.equal(t1Res.status, 201);
    const t1 = (await t1Res.json()) as { id: string; location: string };
    assert.equal(t1.location, "");

    const msgRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads/${t1.id}/message`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({
        sender: "customer",
        text: "1kg rice deliver to biratnager",
      }),
    });
    assert.equal(msgRes.status, 200);
    const msgData = (await msgRes.json()) as {
      thread: { location: string };
      ai_message: { text: string };
    };
    assert.equal(msgData.thread.location, "Biratnagar");

    // 2. Ask "is my location saved?" on the same thread
    const queryRes = await fetch(`${baseUrl}/api/v1/whatsapp/threads/${t1.id}/message`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({
        sender: "customer",
        text: "is my location saved?",
      }),
    });
    assert.equal(queryRes.status, 200);
    const queryData = (await queryRes.json()) as {
      ai_message: { text: string };
    };
    assert.match(queryData.ai_message.text, /Biratnagar/);
    assert.match(queryData.ai_message.text, /saved/i);

    // 3. Open workspace and check service_level_insight detects Biratnagar demand
    const wsRes = await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
      headers: authHeader,
    });
    assert.equal(wsRes.status, 200);
    const wsData = (await wsRes.json()) as {
      saved_customers: Array<{ saved_location: string }>;
      service_level_insight: {
        current_tier: string;
        out_of_area_cities_requested: string[];
        next_recommended_tier: string | null;
      };
    };
    assert.equal(wsData.saved_customers.length, 1);
    assert.equal(wsData.saved_customers[0].saved_location, "Biratnagar");
    assert.ok(wsData.service_level_insight.out_of_area_cities_requested.includes("Biratnagar"));
    assert.equal(wsData.service_level_insight.next_recommended_tier, "priority_nationwide");

    // 4. 1-click upgrade service level -> priority_nationwide
    const upgRes = await fetch(`${baseUrl}/api/v1/business-profile/upgrade-service-level`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({ tier: "priority_nationwide" }),
    });
    assert.equal(upgRes.status, 200);
    const upgData = (await upgRes.json()) as {
      profile: { service_level: { tier: string; coverage_scope: string } };
      service_level_insight: {
        current_tier: string;
        out_of_area_cities_requested: string[];
      };
    };
    assert.equal(upgData.profile.service_level.tier, "priority_nationwide");
    assert.equal(upgData.profile.service_level.coverage_scope, "nationwide");
    assert.equal(upgData.service_level_insight.out_of_area_cities_requested.length, 0);

    // 5. Creating a second thread for same phone auto-prefills Biratnagar without asking again
    const t2Res = await fetch(`${baseUrl}/api/v1/whatsapp/threads`, {
      method: "POST",
      headers: authHeader,
      body: JSON.stringify({
        customer_name: "Binod",
        phone: "9849001122",
      }),
    });
    assert.equal(t2Res.status, 201);
    const t2 = (await t2Res.json()) as { id: string; location: string };
    assert.equal(t2.location, "Biratnagar");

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
