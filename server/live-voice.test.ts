import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLiveSystemInstruction,
  executeLiveToolCall,
  getNextAddItemQuestion,
  LIVE_TOOL_DECLARATIONS,
} from "./live-voice.ts";
import { analyzeSpokenProductName } from "./voice-commands.ts";
import { store } from "./store.ts";

test("analyzeSpokenProductName normalizes South Asian accents and flags ambiguous baraf/brush", () => {
  assert.equal(analyzeSpokenProductName("brash").cleaned, "Brush");
  assert.equal(analyzeSpokenProductName("brash").ambiguous, false);
  assert.equal(analyzeSpokenProductName("tooth brash").cleaned, "Toothbrush");
  assert.equal(analyzeSpokenProductName("sampu").cleaned, "Shampoo");
  assert.equal(analyzeSpokenProductName("biskut").cleaned, "Biscuit");

  const baraf = analyzeSpokenProductName("baraf");
  assert.equal(baraf.ambiguous, true);
  assert.equal(baraf.possibleCorrection, "Brush");
});

test("buildLiveSystemInstruction adapts language and enforces step-by-step live guidance", () => {
  const en = buildLiveSystemInstruction({
    businessName: "Sita Kirana",
    currency: "NPR",
    language: "en",
    inventorySummary: "Rice (24 kg, NPR 140)",
  });
  assert.ok(en.includes("Sita Kirana"));
  assert.ok(en.includes("openAddItemDraft"));
  assert.ok(en.includes("NEVER GO SILENT"));
  assert.ok(en.includes("Loose/Weighable"));
  assert.ok(en.includes("baraf"));

  const ne = buildLiveSystemInstruction({
    businessName: "सीता किराना",
    currency: "NPR",
    language: "ne",
    inventorySummary: "चामल",
  });
  assert.ok(ne.includes("Nepali"));
  assert.ok(ne.includes("सीता किराना"));
});

test("getNextAddItemQuestion walks strictly one field at a time including sell_mode", () => {
  assert.equal(getNextAddItemQuestion(null).nextField, "name");
  assert.equal(getNextAddItemQuestion({ name: "Brush" }).nextField, "price");
  assert.equal(getNextAddItemQuestion({ name: "Brush", price: 140 }).nextField, "stock_qty");
  assert.equal(
    getNextAddItemQuestion({ name: "Brush", price: 140, stock_qty: 20 }).nextField,
    "unit"
  );
  assert.equal(
    getNextAddItemQuestion({ name: "Brush", price: 140, stock_qty: 20, unit: "pcs" }).nextField,
    "sell_mode"
  );
  assert.equal(
    getNextAddItemQuestion({
      name: "Brush",
      price: 140,
      stock_qty: 20,
      unit: "pcs",
      sell_mode: "fixed_packs",
    }).nextField,
    "confirm_save"
  );
});

test("executeLiveToolCall handles empty open, spelling check, sell_mode step, tools, and safe save", () => {
  const email = `live-test-${Date.now()}@example.com`;
  const tenant = store.registerTenant({
    name: "Live Test Shop",
    email,
    password: "password123",
  });
  const tenantId = tenant.id;
  try {
    // 1. Opening with zero fields works immediately and asks for name first
    const blankOpen = executeLiveToolCall({
      tenantId,
      toolName: "openAddItemDraft",
      args: {},
      activeDraft: null,
    });
    assert.equal(blankOpen.response.ok, true);
    assert.equal(blankOpen.response.next_question, "name");
    assert.equal(blankOpen.uiEvent?.action, "open");

    // 2. Ambiguous spoken "baraf" triggers spelling check
    const barafPatch = executeLiveToolCall({
      tenantId,
      toolName: "patchAddItemDraft",
      args: { name: "baraf" },
      activeDraft: blankOpen.nextDraft || null,
    });
    assert.ok(String(barafPatch.response.spelling_check || "").includes("Brush"));

    // 3. Patching name -> price -> stock_qty -> unit -> sell_mode
    const namePatch = executeLiveToolCall({
      tenantId,
      toolName: "patchAddItemDraft",
      args: { name: "brash", price: 90, unit: "pcs" },
      activeDraft: barafPatch.nextDraft || null,
    });
    assert.equal(namePatch.nextDraft?.name, "Brush");
    assert.equal(namePatch.response.next_question, "stock_qty");

    const blockedSave = executeLiveToolCall({
      tenantId,
      toolName: "saveAddItemDraft",
      args: {},
      activeDraft: namePatch.nextDraft || null,
    });
    assert.equal(blockedSave.response.ok, false);

    const qtyPatch = executeLiveToolCall({
      tenantId,
      toolName: "patchAddItemDraft",
      args: { stock_qty: 12 },
      activeDraft: namePatch.nextDraft || null,
    });
    assert.equal(qtyPatch.response.next_question, "sell_mode");
    assert.equal(qtyPatch.response.ready_to_save, false);

    const modePatch = executeLiveToolCall({
      tenantId,
      toolName: "patchAddItemDraft",
      args: { sell_mode: "fixed_packs" },
      activeDraft: qtyPatch.nextDraft || null,
    });
    assert.equal(modePatch.response.next_question, "confirm_save");
    assert.equal(modePatch.response.ready_to_save, true);

    const saveRes = executeLiveToolCall({
      tenantId,
      toolName: "saveAddItemDraft",
      args: {},
      activeDraft: modePatch.nextDraft || null,
    });
    assert.equal(saveRes.response.ok, true);
    assert.equal(saveRes.uiEvent?.action, "confirm_save");

    // 4. Sales, bills, expense, and /dashboard navigation
    const salesRes = executeLiveToolCall({
      tenantId,
      toolName: "getTodaySales",
      args: {},
      activeDraft: null,
    });
    assert.equal(typeof salesRes.response.today_revenue, "number");

    const billsRes = executeLiveToolCall({
      tenantId,
      toolName: "getPendingBills",
      args: {},
      activeDraft: null,
    });
    assert.equal(typeof billsRes.response.total_due, "number");

    const expenseRes = executeLiveToolCall({
      tenantId,
      toolName: "recordExpense",
      args: { description: "Milk delivery van", amount: 350, category: "Delivery & Logistics" },
      activeDraft: null,
    });
    assert.equal(expenseRes.response.ok, true);

    const navRes = executeLiveToolCall({
      tenantId,
      toolName: "navigatePage",
      args: { path: "/dashboard" },
      activeDraft: null,
    });
    assert.equal(navRes.response.ok, true);
    assert.equal(navRes.uiEvent?.path, "/dashboard");

    assert.ok(LIVE_TOOL_DECLARATIONS.some((t) => t.name === "generateMarketingCampaign"));
    assert.ok(LIVE_TOOL_DECLARATIONS.some((t) => t.name === "adjustItemStock"));
    assert.ok(LIVE_TOOL_DECLARATIONS.some((t) => t.name === "getPendingBills"));
  } finally {
    store.tenants.delete(tenantId);
  }
});
