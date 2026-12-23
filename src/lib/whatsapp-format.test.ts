import test from "node:test";
import assert from "node:assert/strict";
import {
  applyWhatsAppInlineShortcut,
  applyWhatsAppLinePrefix,
  parseWhatsAppBlocks,
  parseWhatsAppInline,
  stripWhatsAppFormatting,
} from "./whatsapp-format.ts";

test("parseWhatsAppInline parses bold, italic, strikethrough, inline code, and monospace without breaking snake_case", () => {
  const tokens = parseWhatsAppInline(
    "Namaste *Sita*! Your _fresh_ item ~NPR 300~ `INV-9001` ```NPR 265``` and item_id_1 stays plain."
  );

  assert.ok(tokens.some((t) => t.type === "bold"));
  assert.ok(tokens.some((t) => t.type === "italic"));
  assert.ok(tokens.some((t) => t.type === "strike"));
  assert.ok(tokens.some((t) => t.type === "code" && t.value === "INV-9001"));
  assert.ok(tokens.some((t) => t.type === "mono" && t.value === "NPR 265"));

  const plainJoined = tokens
    .filter((t) => t.type === "text")
    .map((t) => t.value)
    .join("");
  assert.ok(plainJoined.includes("item_id_1"));
});

test("parseWhatsAppBlocks handles bulleted lists (* and -), numbered lists, quotes, and fenced monospace blocks", () => {
  const sample = [
    "> Customer order note",
    "> Deliver before 6 PM",
    "",
    "* 1 pack Good Day Biscuit",
    "- 1.5kg Rice",
    "• 1L Cooking Oil",
    "",
    "1. Pack rice",
    "2. Pack biscuits",
    "",
    "```",
    "Total: NPR 265",
    "```",
  ].join("\n");

  const blocks = parseWhatsAppBlocks(sample);
  assert.equal(blocks[0].type, "quote");
  assert.equal(blocks[0].lines.length, 2);
  assert.equal(blocks[1].type, "bullet_list");
  assert.equal(blocks[1].items.length, 3);
  assert.equal(blocks[2].type, "numbered_list");
  assert.equal(blocks[2].items.length, 2);
  assert.equal(blocks[3].type, "mono_block");
  assert.equal(blocks[3].value, "Total: NPR 265");

  const stripped = stripWhatsAppFormatting("*Hello* _world_ `code`\n> quote\n- item");
  assert.equal(stripped, "Hello world code quote • item");
});

test("applyWhatsAppInlineShortcut wraps double-clicked selection cleanly excluding trailing space and toggles back off", () => {
  const initial = "one good day biscuit";
  // Simulate browser double-click selecting "good " with trailing space
  const step1 = applyWhatsAppInlineShortcut(initial, 4, 9, "bold");
  assert.equal(step1.nextText, "one *good* day biscuit");
  assert.equal(step1.nextText.slice(step1.nextStart, step1.nextEnd), "good");

  // Toggle bold back off when selection is still on "good"
  const step2 = applyWhatsAppInlineShortcut(
    step1.nextText,
    step1.nextStart,
    step1.nextEnd,
    "bold"
  );
  assert.equal(step2.nextText, initial);

  const italicRes = applyWhatsAppInlineShortcut("rice", 0, 4, "italic");
  assert.equal(italicRes.nextText, "_rice_");

  const strikeRes = applyWhatsAppInlineShortcut("300", 0, 3, "strike");
  assert.equal(strikeRes.nextText, "~300~");

  const codeRes = applyWhatsAppInlineShortcut("INV-9001", 0, 8, "code");
  assert.equal(codeRes.nextText, "`INV-9001`");

  const collapsedAfterWord = applyWhatsAppInlineShortcut(
    "Fresh rice",
    10,
    10,
    "bold"
  );
  assert.equal(collapsedAfterWord.nextText, "Fresh rice *bold text*");
  assert.equal(
    collapsedAfterWord.nextText.slice(
      collapsedAfterWord.nextStart,
      collapsedAfterWord.nextEnd
    ),
    "bold text"
  );
});

test("applyWhatsAppLinePrefix toggles bullet, numbered, and quote prefixes across multi-line selections", () => {
  const text = "Rice 1.5kg\nGood Day 1 pack";
  const bulleted = applyWhatsAppLinePrefix(text, 0, text.length, "bullet");
  assert.equal(bulleted.nextText, "- Rice 1.5kg\n- Good Day 1 pack");

  const numbered = applyWhatsAppLinePrefix(
    bulleted.nextText,
    0,
    bulleted.nextText.length,
    "number"
  );
  assert.equal(numbered.nextText, "1. Rice 1.5kg\n2. Good Day 1 pack");

  const quoted = applyWhatsAppLinePrefix(
    numbered.nextText,
    0,
    numbered.nextText.length,
    "quote"
  );
  assert.equal(quoted.nextText, "> Rice 1.5kg\n> Good Day 1 pack");

  const unquoted = applyWhatsAppLinePrefix(
    quoted.nextText,
    0,
    quoted.nextText.length,
    "quote"
  );
  assert.equal(unquoted.nextText, text);
});
