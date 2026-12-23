import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import {
  extractJsonObjectString,
  getAiProviderStatusSummary,
  getConfiguredAiProviders,
  isRealEnvSecret,
  markProviderCooldown,
  parseOpenAiSseLine,
  resetProviderCooldownsForTest,
  selectProvidersForTask,
} from "./ai-providers.ts";
import {
  generateCampaignCreative,
  generateWhatsAppOrderReply,
  parseWhatsAppCustomerMessage,
  streamBusinessAgentReply,
  verifyPaymentScreenshot,
} from "./gemini.ts";
import type { InventoryItemRecord } from "./types.ts";

function withEnvOverrides(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void> | void
): Promise<void> {
  const keys = Array.from(
    new Set([
      "AI_PROVIDER",
      "GEMINI_API_KEY",
      "OPENAI_API_KEY",
      "OPENAI_MODEL",
      "OPENAI_BASE_URL",
      "GROQ_API_KEY",
      "GROQ_MODEL",
      "GROQ_BASE_URL",
      "GROQ_VISION_MODEL",
      "OPENROUTER_API_KEY",
      "OPENROUTER_MODEL",
      "OPENROUTER_BASE_URL",
      ...Object.keys(overrides),
    ])
  );
  const previous = new Map<string, string | undefined>();
  for (const key of keys) {
    previous.set(key, process.env[key]);
    delete process.env[key];
  }
  for (const [key, val] of Object.entries(overrides)) {
    if (val !== undefined) {
      process.env[key] = val;
    }
  }
  resetProviderCooldownsForTest();

  return Promise.resolve()
    .then(() => fn())
    .finally(() => {
      resetProviderCooldownsForTest();
      for (const [key, val] of previous.entries()) {
        if (val === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = val;
        }
      }
    });
}

async function startMockOpenAiServer(
  handler: (
    body: {
      model?: string;
      stream?: boolean;
      messages?: Array<{ role: string; content: unknown; tool_call_id?: string }>;
      tools?: unknown[];
    },
    req: http.IncomingMessage,
    res: http.ServerResponse
  ) => void
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      handler(parsed as never, req, res);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Failed to bind mock HTTP server");
  }
  return {
    url: `http://127.0.0.1:${addr.port}/v1`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("isRealEnvSecret rejects template placeholders and blank values", () => {
  assert.equal(isRealEnvSecret(undefined), false);
  assert.equal(isRealEnvSecret("   "), false);
  assert.equal(isRealEnvSecret("MY_GEMINI_API_KEY", ["MY_GEMINI_API_KEY"]), false);
  assert.equal(isRealEnvSecret("MY_OPENAI_API_KEY", ["MY_OPENAI_API_KEY"]), false);
  assert.equal(isRealEnvSecret("YOUR_API_KEY_HERE"), false);
  assert.equal(isRealEnvSecret("REPLACE_ME"), false);
  assert.equal(isRealEnvSecret("sk-proj-abc123"), true);
});

test("auto-detects OpenAI-only configuration even with placeholder GEMINI_API_KEY", () => {
  resetProviderCooldownsForTest();
  const env = {
    GEMINI_API_KEY: "MY_GEMINI_API_KEY",
    OPENAI_API_KEY: "sk-test-openai-live-key",
  } as NodeJS.ProcessEnv;

  const providers = getConfiguredAiProviders(env);
  assert.equal(providers.length, 1);
  assert.equal(providers[0].id, "openai");
  assert.equal(providers[0].model, "gpt-4o-mini");
  assert.equal(providers[0].supportsVision, true);
  assert.equal(providers[0].supportsTools, true);

  const summary = getAiProviderStatusSummary(env);
  assert.equal(summary.configured, true);
  assert.equal(summary.mode, "auto");
  assert.equal(summary.active_provider, "openai");
  assert.equal(summary.active_model, "gpt-4o-mini");
});

test("respects AI_PROVIDER preference and vision filtering across mixed keys", () => {
  resetProviderCooldownsForTest();
  const env = {
    GEMINI_API_KEY: "AIza-real-gemini",
    OPENAI_API_KEY: "sk-real-openai",
    OPENAI_MODEL: "gpt-4.1-mini",
    GROQ_API_KEY: "gsk-real-groq",
    AI_PROVIDER: "openai",
  } as NodeJS.ProcessEnv;

  const all = getConfiguredAiProviders(env);
  assert.deepEqual(
    all.map((p) => p.id),
    ["openai", "gemini", "groq"]
  );
  assert.equal(all[0].model, "gpt-4.1-mini");

  const visionOnly = selectProvidersForTask({ requireVision: true }, env);
  assert.deepEqual(
    visionOnly.map((p) => p.id),
    ["openai", "gemini"]
  );

  // Cooldown pushes OpenAI behind healthy Gemini
  markProviderCooldown("openai", new Error("429 quota exceeded"), Date.now());
  const afterCooldown = getConfiguredAiProviders(env);
  assert.deepEqual(
    afterCooldown.map((p) => p.id),
    ["gemini", "groq", "openai"]
  );
  resetProviderCooldownsForTest();
});

test("parseOpenAiSseLine and extractJsonObjectString handle SSE and fenced JSON", () => {
  assert.equal(parseOpenAiSseLine('data: {"choices":[{"delta":{"content":"Hello "}}]}'), "Hello ");
  assert.equal(parseOpenAiSseLine("data: [DONE]"), null);
  assert.equal(parseOpenAiSseLine("event: ping"), null);

  assert.equal(
    extractJsonObjectString('Here is JSON:\n```json\n{"ok":true,"n":2}\n```'),
    '{"ok":true,"n":2}'
  );
  assert.equal(
    extractJsonObjectString('prefix {"a":1,"b":{"c":2}} trailing'),
    '{"a":1,"b":{"c":2}}'
  );
});

test("OpenAI-only env automatically powers chat streaming with tools, campaigns, WhatsApp, and vision", async () => {
  let toolExecutionCount = 0;
  const mock = await startMockOpenAiServer((body, _req, res) => {
    const msgs = body.messages || [];
    const lastMsg = msgs[msgs.length - 1];

    // 1) Chat with tool calling + SSE final response
    if (body.tools && body.tools.length > 0 && !body.stream) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_growth_1",
                    type: "function",
                    function: {
                      name: "get_stock_demand_insights",
                      arguments: "{}",
                    },
                  },
                ],
              },
            },
          ],
        })
      );
      return;
    }

    if (body.stream) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write('data: {"choices":[{"delta":{"content":"Restock Rice soon "}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"(NPR 140/kg)."}}]}\n\n');
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    // 2) Payment screenshot vision check
    if (Array.isArray(lastMsg?.content)) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  is_valid_receipt: true,
                  verified: true,
                  detected_method: "eSewa",
                  detected_amount_npr: 280,
                  reference_id: "ESW-998877",
                  confidence: "high",
                  reason: "Completed eSewa transfer matching NPR 280.",
                }),
              },
            },
          ],
        })
      );
      return;
    }

    const userText = typeof lastMsg?.content === "string" ? lastMsg.content : "";

    // 3) Campaign creative JSON
    if (userText.includes("social media campaign poster copy")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  headline: "FRESH RICE",
                  subheadline: "Delivered to your door fast",
                  badge: "BESTSELLER",
                  bullets: ["NPR 140/kg", "Fresh stock", "Same-day delivery"],
                  cta: "ORDER NOW",
                  caption: "Fresh Rice now available at NPR 140/kg! Message us on WhatsApp to order. #Fresh #Local #Grocery",
                  theme: "mint",
                }),
              },
            },
          ],
        })
      );
      return;
    }

    // 4) WhatsApp customer intent JSON
    if (userText.includes("Latest customer message:")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: [{ name: "Rice", qty: 2, unit: "kg" }],
                  removeItems: [],
                  location: "Jhamsikhel, Lalitpur",
                  isDone: false,
                  isGreeting: false,
                  isCatalogInquiry: false,
                  declineSuggestion: false,
                  applyOffer: false,
                }),
              },
            },
          ],
        })
      );
      return;
    }

    // 5) WhatsApp reply generation
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content:
                "Added 2 kg *Rice* — NPR 280.\n\n*Order Summary*\n• 2 kg *Rice* — NPR 280\n*Cart Total:* NPR 280\n\nReply *done* whenever you are ready to confirm.",
            },
          },
        ],
      })
    );
  });

  try {
    await withEnvOverrides(
      {
        GEMINI_API_KEY: "MY_GEMINI_API_KEY",
        OPENAI_API_KEY: "sk-mock-openai-key",
        OPENAI_BASE_URL: mock.url,
        OPENAI_MODEL: "gpt-4o-mini",
      },
      async () => {
        const chunks: string[] = [];
        const actions: string[] = [];
        for await (const ev of streamBusinessAgentReply({
          messages: [{ role: "user", content: "What should I restock?" }],
          businessContext: '{"store":"Patan Mart"}',
          toolExecutor: async (_toolName) => {
            toolExecutionCount += 1;
            return {
              response: { low_stock: ["Rice"] },
              actionCard: {
                id: "act-1",
                type: "inventory",
                title: "Low stock alert",
                subtitle: "Rice is running low",
              },
            };
          },
        })) {
          if (ev.text) chunks.push(ev.text);
          if (ev.actionCard) actions.push(ev.actionCard.type);
        }
        assert.equal(toolExecutionCount, 1);
        assert.deepEqual(actions, ["inventory"]);
        assert.equal(chunks.join(""), "Restock Rice soon (NPR 140/kg).");

        const creative = await generateCampaignCreative({
          productName: "Rice",
          price: "NPR 140",
        });
        assert.equal(creative.headline, "FRESH RICE");
        assert.equal(creative.theme, "mint");

        const inventory: InventoryItemRecord[] = [
          {
            id: "sku-rice",
            name: "Rice",
            unit: "kg",
            price: 140,
            stock_qty: 20,
            low_stock_threshold: 5,
            sell_mode: "loose",
            chat_request_count: 0,
            chat_requested_qty: 0,
            missed_request_count: 0,
            missed_qty: 0,
            stock_policy: "auto",
            updated_at: new Date().toISOString(),
          },
        ];

        const parsed = await parseWhatsAppCustomerMessage({
          message: "Send me 2 kg rice to Jhamsikhel, Lalitpur",
          inventory,
        });
        assert.equal(parsed.items.length, 1);
        assert.equal(parsed.items[0].name, "Rice");
        assert.equal(parsed.items[0].qty, 2);
        assert.equal(parsed.location, "Jhamsikhel, Lalitpur");

        const waReply = await generateWhatsAppOrderReply({
          customerName: "Sita",
          customerMessage: "2 kg rice to Jhamsikhel, Lalitpur",
          inventory,
          accepted: [
            { item_id: "sku-rice", name: "Rice", qty: 2, unit: "kg", unit_price: 140, line_total: 280 },
          ],
          rejected: [],
          draftItems: [
            { item_id: "sku-rice", name: "Rice", qty: 2, unit: "kg", unit_price: 140, line_total: 280 },
          ],
          phone: "+9779800000001",
          location: "Jhamsikhel, Lalitpur",
          isDone: false,
          fallbackText: "Fallback",
        });
        assert.match(waReply, /2 kg \*Rice\*/);

        const verified = await verifyPaymentScreenshot({
          image: { data: "AAAA", mimeType: "image/png" },
          expectedAmountNpr: 280,
          activeOnlineMethods: ["eSewa"],
        });
        assert.equal(verified.verified, true);
        assert.equal(verified.reference_id, "ESW-998877");
      }
    );
  } finally {
    await mock.close();
  }
});

test("automatically fails over from rate-limited primary provider to next healthy provider", async () => {
  let openaiHits = 0;
  let groqHits = 0;

  const failingOpenAi = await startMockOpenAiServer((_body, _req, res) => {
    openaiHits += 1;
    res.writeHead(429, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "Rate limit exceeded (429)" } }));
  });

  const healthyGroq = await startMockOpenAiServer((_body, _req, res) => {
    groqHits += 1;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                headline: "GROQ FAILOVER",
                subheadline: "Seamless multi-provider routing",
                badge: "AUTO",
                bullets: ["Fast", "Reliable", "Ready"],
                cta: "TRY NOW",
                caption: "Automatically switched to backup provider cleanly! #AI #Reliable #Shop",
                theme: "forest",
              }),
            },
          },
        ],
      })
    );
  });

  try {
    await withEnvOverrides(
      {
        OPENAI_API_KEY: "sk-failing-openai",
        OPENAI_BASE_URL: failingOpenAi.url,
        GROQ_API_KEY: "gsk-healthy-groq",
        GROQ_BASE_URL: healthyGroq.url,
      },
      async () => {
        const res = await generateCampaignCreative({
          productName: "Honey",
          price: "NPR 550",
        });
        assert.equal(openaiHits, 1);
        assert.equal(groqHits, 1);
        assert.equal(res.headline, "GROQ FAILOVER");
        assert.equal(res.theme, "forest");
      }
    );
  } finally {
    await failingOpenAi.close();
    await healthyGroq.close();
  }
});
