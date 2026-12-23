import assert from "node:assert/strict";
import test from "node:test";
import {
  getAvailableTtsProvider,
  getElevenLabsConfig,
  isElevenLabsConfigured,
} from "./elevenlabs.ts";

test("isElevenLabsConfigured ignores empty and placeholder API keys", () => {
  const prev = process.env.ELEVENLABS_API_KEY;
  const prevOai = process.env.OPENAI_API_KEY;
  try {
    process.env.ELEVENLABS_API_KEY = "";
    process.env.OPENAI_API_KEY = "";
    assert.equal(isElevenLabsConfigured(), false);
    assert.equal(getAvailableTtsProvider(), "browser");

    process.env.OPENAI_API_KEY = "sk-test-openai-123";
    assert.equal(getAvailableTtsProvider(), "openai");

    process.env.ELEVENLABS_API_KEY = "MY_ELEVENLABS_KEY";
    assert.equal(isElevenLabsConfigured(), false);
    assert.equal(getAvailableTtsProvider(), "openai");

    process.env.ELEVENLABS_API_KEY = "sk_test_live_sample_key";
    assert.equal(isElevenLabsConfigured(), true);
    assert.equal(getAvailableTtsProvider(), "elevenlabs");
    assert.equal(getElevenLabsConfig()?.modelId, "eleven_multilingual_v2");
  } finally {
    if (prev === undefined) delete process.env.ELEVENLABS_API_KEY;
    else process.env.ELEVENLABS_API_KEY = prev;
    if (prevOai === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOai;
  }
});
