import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeDevanagariDigits,
  parseVoiceCommandRuleBased,
} from "./voice-commands.ts";
import type { InventoryItemRecord } from "./types.ts";

const SAMPLE_INVENTORY: InventoryItemRecord[] = [
  {
    id: "sku-rice",
    name: "Rice",
    unit: "kg",
    price: 140,
    stock_qty: 24,
    low_stock_threshold: 8,
    sell_mode: "loose",
    chat_request_count: 10,
    chat_requested_qty: 18,
    missed_request_count: 0,
    missed_qty: 0,
    stock_policy: "auto",
    updated_at: "2026-12-22T00:00:00.000Z",
  },
  {
    id: "sku-sugar",
    name: "Sugar",
    unit: "kg",
    price: 115,
    stock_qty: 12,
    low_stock_threshold: 5,
    sell_mode: "loose",
    chat_request_count: 4,
    chat_requested_qty: 5,
    missed_request_count: 0,
    missed_qty: 0,
    stock_policy: "auto",
    updated_at: "2026-12-22T00:00:00.000Z",
  },
  {
    id: "sku-oil",
    name: "Cooking Oil",
    unit: "L",
    price: 280,
    stock_qty: 6,
    low_stock_threshold: 5,
    sell_mode: "fixed_packs",
    chat_request_count: 6,
    chat_requested_qty: 7,
    missed_request_count: 1,
    missed_qty: 1,
    stock_policy: "auto",
    updated_at: "2026-12-22T00:00:00.000Z",
  },
];

test("normalizeDevanagariDigits converts Nepali numerals accurately", () => {
  assert.equal(normalizeDevanagariDigits("चिनी १० केजी र ५००"), "चिनी 10 केजी र 500");
});

test("understands Nepali Devanagari voice commands for stock, restock, price, sales, expense, and nav", () => {
  const stockQ = parseVoiceCommandRuleBased("चामल कति बाँकी छ?", SAMPLE_INVENTORY, "ne");
  assert.equal(stockQ.intent, "query_stock");
  assert.equal(stockQ.itemId, "sku-rice");
  assert.equal(stockQ.language, "ne");

  const restockQ = parseVoiceCommandRuleBased("चिनी १० केजी थप", SAMPLE_INVENTORY, "ne");
  assert.equal(restockQ.intent, "adjust_stock");
  assert.equal(restockQ.itemId, "sku-sugar");
  assert.equal(restockQ.qtyDelta, 10);

  const reduceQ = parseVoiceCommandRuleBased("चामल ३ केजी घटाउ", SAMPLE_INVENTORY, "ne");
  assert.equal(reduceQ.intent, "adjust_stock");
  assert.equal(reduceQ.itemId, "sku-rice");
  assert.equal(reduceQ.qtyDelta, -3);

  const priceQ = parseVoiceCommandRuleBased("तेलको भाउ कति हो?", SAMPLE_INVENTORY, "ne");
  assert.equal(priceQ.intent, "query_price");
  assert.equal(priceQ.itemId, "sku-oil");

  const salesQ = parseVoiceCommandRuleBased("आजको बिक्री कति भयो?", SAMPLE_INVENTORY, "ne");
  assert.equal(salesQ.intent, "query_sales");

  const expQ = parseVoiceCommandRuleBased("खर्च ५०० भाडा", SAMPLE_INVENTORY, "ne");
  assert.equal(expQ.intent, "record_expense");
  assert.equal(expQ.amount, 500);

  const navQ = parseVoiceCommandRuleBased("बिल खोल", SAMPLE_INVENTORY, "ne");
  assert.equal(navQ.intent, "navigate");
  assert.equal(navQ.targetPath, "/chat/payments");
});

test("understands Romanized Nepali and English voice commands", () => {
  const romanStock = parseVoiceCommandRuleBased("chamal kati baki cha", SAMPLE_INVENTORY, "en");
  assert.equal(romanStock.intent, "query_stock");
  assert.equal(romanStock.itemId, "sku-rice");
  assert.equal(romanStock.language, "ne");

  const romanRestock = parseVoiceCommandRuleBased("chini 5 kg thap", SAMPLE_INVENTORY, "en");
  assert.equal(romanRestock.intent, "adjust_stock");
  assert.equal(romanRestock.itemId, "sku-sugar");
  assert.equal(romanRestock.qtyDelta, 5);

  const enBill = parseVoiceCommandRuleBased("new bill for Ram 2 kg rice", SAMPLE_INVENTORY, "en");
  assert.equal(enBill.intent, "create_order");
  assert.equal(enBill.itemId, "sku-rice");
  assert.equal(enBill.qtyDelta, 2);
  assert.equal(enBill.customerName, "Ram");

  const enNav = parseVoiceCommandRuleBased("open WhatsApp orders", SAMPLE_INVENTORY, "en");
  assert.equal(enNav.intent, "navigate");
  assert.equal(enNav.targetPath, "/whatsapp-orders");

  const enLow = parseVoiceCommandRuleBased("which items are running low", SAMPLE_INVENTORY, "en");
  assert.equal(enLow.intent, "query_low_stock");

  const enPending = parseVoiceCommandRuleBased("how much pending payments due", SAMPLE_INVENTORY, "en");
  assert.equal(enPending.intent, "query_pending");

  const enLeft = parseVoiceCommandRuleBased("How much rice is left?", SAMPLE_INVENTORY, "en");
  assert.equal(enLeft.intent, "query_stock");
  assert.equal(enLeft.itemId, "sku-rice");

  const enPrice = parseVoiceCommandRuleBased("How much is rice?", SAMPLE_INVENTORY, "en");
  assert.equal(enPrice.intent, "query_price");
  assert.equal(enPrice.itemId, "sku-rice");
});

test("supports guided Add-Item flow with missing-field prompts and voice save confirmation", async () => {
  const {
    buildAddItemPrompt,
    getMissingAddItemFields,
    mergeAddItemDraft,
    parseAddItemDraftReply,
  } = await import("./voice-commands.ts");

  // English add new item NOT in catalog (Milk)
  const addEn = parseVoiceCommandRuleBased("add milk 120 per liter", SAMPLE_INVENTORY, "en");
  assert.equal(addEn.intent, "add_item");
  assert.equal(addEn.targetPath, "/inventory");
  assert.equal(addEn.draftPatch?.name, "Milk");
  assert.equal(addEn.draftPatch?.price, 120);
  assert.equal(addEn.draftPatch?.unit, "L");
  assert.equal(addEn.draftPatch?.stock_qty, undefined);

  const prompt1 = buildAddItemPrompt(addEn.draftPatch!, "en", "NPR");
  assert.deepEqual(prompt1.missingFields, ["stock_qty"]);
  assert.match(prompt1.detail, /stock quantity/i);

  // User fills missing stock quantity
  const fillQty = parseAddItemDraftReply("10", addEn.draftPatch!, "en");
  assert.equal(fillQty.intent, "fill_item_field");
  assert.equal(fillQty.draftPatch?.stock_qty, 10);

  const completeDraft = mergeAddItemDraft(addEn.draftPatch!, fillQty.draftPatch);
  assert.deepEqual(getMissingAddItemFields(completeDraft), []);
  const promptReady = buildAddItemPrompt(completeDraft, "en", "NPR");
  assert.match(promptReady.detail, /save it/i);

  // User confirms via voice
  const confirmEn = parseAddItemDraftReply("yes save it", completeDraft, "en");
  assert.equal(confirmEn.intent, "confirm_save_item");

  // Nepali add new item & save confirmation
  const addNe = parseVoiceCommandRuleBased("नयाँ सामान दूध थप", SAMPLE_INVENTORY, "ne");
  assert.equal(addNe.intent, "add_item");
  assert.equal(addNe.language, "ne");
  assert.ok(addNe.draftPatch?.name?.includes("दूध"));
  const confirmNe = parseAddItemDraftReply("सेभ गर", completeDraft, "ne");
  assert.equal(confirmNe.intent, "confirm_save_item");

  // Existing item still triggers adjust_stock (not add_item)
  const existingRestock = parseVoiceCommandRuleBased("add 5 kg rice", SAMPLE_INVENTORY, "en");
  assert.equal(existingRestock.intent, "adjust_stock");
  assert.equal(existingRestock.itemId, "sku-rice");

  // Cancel draft works cleanly
  const cancelCmd = parseAddItemDraftReply("cancel", completeDraft, "en");
  assert.equal(cancelCmd.intent, "cancel_draft");
});
