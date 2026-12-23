import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProductEnhancementPrompt,
  isCloudflareWorkersAiConfigured,
} from "./cloudflare-ai.ts";

test("isCloudflareWorkersAiConfigured ignores blank and placeholder tokens", () => {
  const prevAcc = process.env.CLOUDFLARE_ACCOUNT_ID;
  const prevTok = process.env.CLOUDFLARE_API_TOKEN;
  try {
    process.env.CLOUDFLARE_ACCOUNT_ID = "";
    process.env.CLOUDFLARE_API_TOKEN = "";
    assert.equal(isCloudflareWorkersAiConfigured(), false);

    process.env.CLOUDFLARE_ACCOUNT_ID = "abc123account";
    process.env.CLOUDFLARE_API_TOKEN = "MY_TOKEN_PLACEHOLDER";
    assert.equal(isCloudflareWorkersAiConfigured(), false);

    process.env.CLOUDFLARE_ACCOUNT_ID = "abc123account";
    process.env.CLOUDFLARE_API_TOKEN = "cf_live_token_sample_123456";
    assert.equal(isCloudflareWorkersAiConfigured(), true);
  } finally {
    if (prevAcc === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = prevAcc;
    if (prevTok === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = prevTok;
  }
});

test("buildProductEnhancementPrompt includes product name and commercial cues", () => {
  const prompt = buildProductEnhancementPrompt("Mustard Oil 1L", "golden glass bottle");
  assert.ok(prompt.includes("Mustard Oil 1L"));
  assert.ok(prompt.includes("golden glass bottle"));
  assert.ok(/minimalist|daylight|product photography/i.test(prompt));

  const mktPrompt = buildProductEnhancementPrompt("Aloe Vera Gel", "green jar", "marketing");
  assert.ok(mktPrompt.includes("no text"));
  assert.ok(mktPrompt.includes("no borders"));
  assert.ok(/editorial|studio|full-bleed/i.test(mktPrompt));
});
