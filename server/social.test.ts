import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../server.ts";
import { store } from "./store.ts";
import { buildCommercialAdPosterSvg } from "./poster-builder.ts";
import {
  createOAuthStateToken,
  decryptSecret,
  encryptSecret,
  formatMetaCloudSendError,
  isPublicHttpsImageUrl,
  normalizeTelegramChatId,
  parseWhatsAppCloudWebhookPayload,
  renderOAuthCallbackHtml,
  resolvePosterRasterBuffer,
  verifyMetaWebhookSignature,
  verifyOAuthStateToken,
} from "./social.ts";
import {
  extractBaileysInboundMessage,
  normalizePhoneFromWaJid,
} from "./whatsapp-baileys.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

async function startTestServer() {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

async function signupTenant(baseUrl: string, email: string) {
  const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password: "Password123!",
      name: "Social Test Store",
    }),
  });
  assert.equal(regRes.status, 201);

  const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password: "Password123!",
    }),
  });
  assert.equal(loginRes.status, 200);
  const tokens = (await loginRes.json()) as { access_token: string };

  const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  assert.equal(meRes.status, 200);
  const me = (await meRes.json()) as { id: string };
  return {
    access_token: tokens.access_token,
    tenant_id: me.id,
  };
}

test("encryptSecret and decryptSecret roundtrip and tamper protection", () => {
  const secret = "EAAG_super_secret_token_12345";
  const encrypted = encryptSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.equal(encrypted.split(".").length, 3);
  assert.equal(decryptSecret(encrypted), secret);

  const tampered = encrypted.slice(0, -4) + "AAAA";
  assert.throws(() => decryptSecret(tampered));
});

test("OAuth state tokens are single-use and provider-scoped", () => {
  const state = createOAuthStateToken({
    tenantId: "tenant-abc",
    provider: "meta",
    origin: "https://example.run.app",
  });

  // Wrong provider rejected without consuming
  assert.equal(verifyOAuthStateToken(state, "linkedin"), null);

  // Valid first verification
  const payload = verifyOAuthStateToken(state, "meta");
  assert.ok(payload);
  assert.equal(payload.tenantId, "tenant-abc");
  assert.equal(payload.origin, "https://example.run.app");

  // Replay rejected
  assert.equal(verifyOAuthStateToken(state, "meta"), null);

  // Tampered rejected
  assert.equal(verifyOAuthStateToken(state + "x", "meta"), null);
});

test("social helper validators and Meta webhook HMAC verification", () => {
  assert.equal(normalizeTelegramChatId("mystore_deals"), "@mystore_deals");
  assert.equal(normalizeTelegramChatId("https://t.me/mystore_deals"), "@mystore_deals");
  assert.equal(normalizeTelegramChatId("-1001234567890"), "-1001234567890");

  assert.equal(isPublicHttpsImageUrl("https://my-app.run.app/api/v1/posters/p1/image.png"), true);
  assert.equal(isPublicHttpsImageUrl("http://localhost:3000/api/v1/posters/p1/image.png"), false);
  assert.equal(isPublicHttpsImageUrl("https://127.0.0.1/img.png"), false);

  const appSecret = "meta_secret_key_test";
  const rawBody = JSON.stringify({ object: "whatsapp_business_account" });
  const sig =
    "sha256=" +
    crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  assert.equal(
    verifyMetaWebhookSignature({ rawBody, signatureHeader: sig, appSecret }),
    true
  );
  assert.equal(
    verifyMetaWebhookSignature({
      rawBody,
      signatureHeader: "sha256=" + "0".repeat(64),
      appSecret,
    }),
    false
  );

  const parsed = parseWhatsAppCloudWebhookPayload({
    entry: [
      {
        changes: [
          {
            value: {
              contacts: [{ wa_id: "9779841000001", profile: { name: "Sita Rai" } }],
              messages: [
                {
                  from: "9779841000001",
                  type: "text",
                  text: { body: "Hi, 2 kg Basmati Rice please" },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].phone, "+9779841000001");
  assert.equal(parsed[0].customerName, "Sita Rai");
  assert.equal(parsed[0].text, "Hi, 2 kg Basmati Rice please");

  const html = renderOAuthCallbackHtml({
    ok: true,
    provider: "meta",
    count: 2,
    message: 'Connected <script>alert("xss")</script>',
  });
  assert.equal(html.includes('<script>alert("xss")</script>'), false);
  assert.ok(html.includes("window.opener.postMessage"));

  const err131030 = formatMetaCloudSendError({
    code: 131030,
    message: "(#131030) Recipient phone number not in allowed list",
    recipientPhone: "9779847260325",
  });
  assert.ok(err131030.includes("+9779847260325"));
  assert.ok(err131030.includes("Manage phone number list"));

  const err190 = formatMetaCloudSendError({
    code: 190,
    message: "Session has expired",
  });
  assert.ok(err190.includes("Edit keys"));
});

test("resolvePosterRasterBuffer converts SVG poster to valid PNG buffer", async () => {
  const svg = buildCommercialAdPosterSvg({
    productName: "Organic Honey",
    price: "NPR 1,200",
    headline: "Pure Wild Honey",
    subheadline: "Harvested fresh",
    badge: "FRESH",
    bullets: ["Raw", "Unfiltered", "Local"],
    cta: "ORDER NOW",
    theme: "amber",
    productImageDataUrl: null,
  });

  const raster = await resolvePosterRasterBuffer(
    {
      id: "svg-test-1",
      tenant_id: "t1",
      image_url: "/api/v1/posters/svg-test-1/image",
      image_caption: "Pure honey",
      created_at: new Date().toISOString(),
      svg_markup: svg,
    },
    ROOT_DIR
  );
  assert.ok(raster);
  assert.equal(raster.mimeType, "image/png");
  assert.equal(raster.ext, "png");
  // PNG magic bytes: 0x89 0x50 0x4E 0x47
  assert.deepEqual(Array.from(raster.buffer.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  // Reject path traversal
  const badPath = await resolvePosterRasterBuffer(
    {
      id: "bad-1",
      tenant_id: "t1",
      image_url: "/src/assets/images/../../package.json",
      image_caption: "x",
      created_at: new Date().toISOString(),
    },
    ROOT_DIR
  );
  assert.equal(badPath, null);
});

test("Social API routes, poster PNG endpoint, campaign scheduling, and free WhatsApp modes", async () => {
  const srv = await startTestServer();
  try {
    const auth = await signupTenant(
      srv.baseUrl,
      `social-${Date.now()}@example.com`
    );
    const headers = {
      Authorization: `Bearer ${auth.access_token}`,
      "Content-Type": "application/json",
    };

    // 1. Seeded SVG poster renders as crisp PNG on /image.png
    const poster = store.createPoster(auth.tenant_id, {
      caption: "Weekend Sale on Silk Kurti",
      svgMarkup: buildCommercialAdPosterSvg({
        productName: "Silk Kurti",
        price: "NPR 2,400",
        headline: "Festive Drop",
        subheadline: "Limited stock",
        badge: "NEW",
        bullets: ["Breathable", "Handcrafted", "Free delivery"],
        cta: "BUY NOW",
        theme: "mint",
      }),
    });

    const pngRes = await fetch(
      `${srv.baseUrl}/api/v1/posters/${poster.id}/image.png`
    );
    assert.equal(pngRes.status, 200);
    assert.equal(pngRes.headers.get("content-type"), "image/png");
    const pngBytes = new Uint8Array(await pngRes.arrayBuffer());
    assert.deepEqual(Array.from(pngBytes.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

    const invalidIdRes = await fetch(
      `${srv.baseUrl}/api/v1/posters/bad!id/image.png`
    );
    assert.equal(invalidIdRes.status, 400);

    // 2. Social accounts & OAuth URL checks
    const accRes = await fetch(`${srv.baseUrl}/api/v1/social/accounts`, {
      headers,
    });
    assert.equal(accRes.status, 200);
    const accBody = (await accRes.json()) as {
      accounts: unknown[];
      availability: { telegram_ready: boolean };
      callback_urls: { meta: string; linkedin: string; whatsapp_cloud_webhook: string };
    };
    assert.equal(accBody.availability.telegram_ready, true);
    assert.ok(accBody.callback_urls.meta.endsWith("/api/v1/social/meta/callback"));
    assert.ok(accBody.callback_urls.linkedin.endsWith("/api/v1/social/linkedin/callback"));

    const metaUrlRes = await fetch(`${srv.baseUrl}/api/v1/social/meta/auth-url`, {
      headers,
    });
    assert.equal(metaUrlRes.status, 200);
    const metaUrlData = (await metaUrlRes.json()) as {
      configured: boolean;
      redirect_uri: string;
    };
    assert.ok(metaUrlData.redirect_uri.endsWith("/api/v1/social/meta/callback"));

    // 3. Free WhatsApp Store Link setup
    const badWa = await fetch(`${srv.baseUrl}/api/v1/whatsapp/free-link`, {
      method: "POST",
      headers,
      body: JSON.stringify({ business_phone: "123" }),
    });
    assert.equal(badWa.status, 400);

    const goodWa = await fetch(`${srv.baseUrl}/api/v1/whatsapp/free-link`, {
      method: "POST",
      headers,
      body: JSON.stringify({ business_phone: "+9779841009999" }),
    });
    assert.equal(goodWa.status, 200);
    const waBody = (await goodWa.json()) as Record<string, unknown>;
    assert.equal(waBody.is_connected, true);
    assert.equal(waBody.mode, "free_link");
    assert.equal(waBody.business_phone, "+9779841009999");
    assert.equal("cloud_encrypted_token" in waBody, false);

    // 4. WhatsApp Cloud API Webhook GET challenge verification
    const verifyOk = await fetch(
      `${srv.baseUrl}/api/v1/whatsapp/cloud-webhook/${auth.tenant_id}?hub.mode=subscribe&hub.verify_token=merchanthq-${auth.tenant_id.slice(0, 8)}&hub.challenge=CHALLENGE_99`
    );
    assert.equal(verifyOk.status, 200);
    assert.equal(await verifyOk.text(), "CHALLENGE_99");

    const verifyFail = await fetch(
      `${srv.baseUrl}/api/v1/whatsapp/cloud-webhook/${auth.tenant_id}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=X`
    );
    assert.equal(verifyFail.status, 403);

    // 5. WhatsApp Cloud API Webhook POST signature enforcement when META_APP_SECRET is set
    const prevMetaSecret = process.env.META_APP_SECRET;
    process.env.META_APP_SECRET = "test_meta_app_secret";
    try {
      const payload = JSON.stringify({
        entry: [
          {
            changes: [
              {
                value: {
                  contacts: [{ wa_id: "9779800001122", profile: { name: "Hari K" } }],
                  messages: [
                    {
                      from: "9779800001122",
                      type: "text",
                      text: { body: "Do you have Basmati Rice?" },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });

      const unauthWebhook = await fetch(
        `${srv.baseUrl}/api/v1/whatsapp/cloud-webhook/${auth.tenant_id}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
        }
      );
      assert.equal(unauthWebhook.status, 401);

      const validSig =
        "sha256=" +
        crypto
          .createHmac("sha256", "test_meta_app_secret")
          .update(payload)
          .digest("hex");
      const validWebhook = await fetch(
        `${srv.baseUrl}/api/v1/whatsapp/cloud-webhook/${auth.tenant_id}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-hub-signature-256": validSig,
          },
          body: payload,
        }
      );
      assert.equal(validWebhook.status, 200);
      const webhookResp = (await validWebhook.json()) as {
        received: boolean;
        processed: number;
      };
      assert.equal(webhookResp.received, true);
      assert.equal(webhookResp.processed, 1);
    } finally {
      if (prevMetaSecret === undefined) {
        delete process.env.META_APP_SECRET;
      } else {
        process.env.META_APP_SECRET = prevMetaSecret;
      }
    }

    // 6. Schedule a real Social Post Job for connected account & verify CTA link + no secrets leaked
    const savedAcc = store.upsertSocialAccount(auth.tenant_id, {
      platform: "telegram",
      external_account_id: "-100999888777",
      account_name: "Test Store Deals",
      handle: "@test_store_deals",
      encrypted_access_token: encryptSecret("fake-bot-token"),
      scopes: ["bot"],
    });

    const accAfter = await fetch(`${srv.baseUrl}/api/v1/social/accounts`, {
      headers,
    });
    const accAfterBody = (await accAfter.json()) as {
      accounts: Array<Record<string, unknown>>;
    };
    assert.equal(accAfterBody.accounts.length, 1);
    assert.equal("encrypted_access_token" in accAfterBody.accounts[0], false);

    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const pubRes = await fetch(`${srv.baseUrl}/api/v1/social/publish`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        poster_id: poster.id,
        account_ids: [savedAcc.id],
        caption: "Flash Festive Offer!",
        include_whatsapp_cta: true,
        scheduled_for: futureIso,
      }),
    });
    assert.equal(pubRes.status, 201);
    const pubBody = (await pubRes.json()) as {
      queued_count: number;
      published_count: number;
      jobs: Array<{ id: string; caption: string; status: string }>;
    };
    assert.equal(pubBody.queued_count, 1);
    assert.equal(pubBody.published_count, 0);
    assert.equal(pubBody.jobs[0].status, "queued");
    assert.ok(pubBody.jobs[0].caption.includes("https://wa.me/9779841009999"));

    // Delete job
    const delJobRes = await fetch(
      `${srv.baseUrl}/api/v1/social/jobs/${pubBody.jobs[0].id}`,
      { method: "DELETE", headers }
    );
    assert.equal(delJobRes.status, 200);
  } finally {
    await srv.close();
  }
});

test("Public Storefront AI auto-reply takes website orders, syncs to WhatsApp inbox, and respects auto-reply toggle", async () => {
  const srv = await startTestServer();
  try {
    const auth = await signupTenant(
      srv.baseUrl,
      `storefront-${Date.now()}@example.com`
    );
    const headers = {
      Authorization: `Bearer ${auth.access_token}`,
      "Content-Type": "application/json",
    };

    const meRes = await fetch(`${srv.baseUrl}/api/v1/auth/me`, { headers });
    const me = (await meRes.json()) as { slug: string };

    // Connect free WhatsApp link so wa_continue_url appears on storefront
    await fetch(`${srv.baseUrl}/api/v1/whatsapp/free-link`, {
      method: "POST",
      headers,
      body: JSON.stringify({ business_phone: "+9779841008888" }),
    });

    // Check workspace exposes auto_reply_enabled and store_slug
    const wsRes = await fetch(`${srv.baseUrl}/api/v1/whatsapp/workspace`, { headers });
    assert.equal(wsRes.status, 200);
    const ws = (await wsRes.json()) as {
      auto_reply_enabled: boolean;
      auto_reply_rule_id: string | null;
      store_slug: string;
      whatsapp_connected: boolean;
    };
    assert.equal(ws.auto_reply_enabled, true);
    assert.equal(ws.store_slug, me.slug);
    assert.equal(ws.whatsapp_connected, true);
    assert.ok(ws.auto_reply_rule_id);

    // Public GET storefront
    const storeRes = await fetch(`${srv.baseUrl}/api/v1/public/store/${me.slug}`);
    assert.equal(storeRes.status, 200);
    const storeData = (await storeRes.json()) as {
      slug: string;
      auto_reply_enabled: boolean;
      catalog: Array<{ name: string }>;
      wa_link: string | null;
    };
    assert.equal(storeData.slug, me.slug);
    assert.equal(storeData.auto_reply_enabled, true);
    assert.ok(storeData.catalog.length > 0);
    assert.ok(storeData.wa_link?.includes("https://wa.me/9779841008888"));

    // Customer chats on website storefront -> AI auto-replies and adds Rice to cart
    const chatRes = await fetch(`${srv.baseUrl}/api/v1/public/store/${me.slug}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_name: "Aarav Thapa",
        phone: "+9779841990000",
        location: "Patan, Lalitpur",
        text: "I need 2kg Rice please",
      }),
    });
    assert.equal(chatRes.status, 200);
    const chatBody = (await chatRes.json()) as {
      thread_id: string;
      auto_reply_enabled: boolean;
      ai_message: { text: string } | null;
      accepted: Array<{ name: string; qty: number }>;
      thread: { source?: string; draft_items: Array<{ name: string }> };
      wa_continue_url: string | null;
    };
    assert.equal(chatBody.auto_reply_enabled, true);
    assert.ok(chatBody.ai_message?.text);
    assert.equal(chatBody.accepted.length, 1);
    assert.equal(chatBody.thread.source, "website");
    assert.ok(chatBody.wa_continue_url?.includes("https://wa.me/9779841008888"));

    // Toggle auto-reply OFF via automations API
    const toggleRes = await fetch(
      `${srv.baseUrl}/api/v1/automations/${ws.auto_reply_rule_id}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ enabled: false }),
      }
    );
    assert.equal(toggleRes.status, 200);

    // Subsequent message saves to inbox without AI reply
    const pausedRes = await fetch(`${srv.baseUrl}/api/v1/public/store/${me.slug}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        thread_id: chatBody.thread_id,
        text: "Can you deliver before 5pm?",
      }),
    });
    assert.equal(pausedRes.status, 200);
    const pausedBody = (await pausedRes.json()) as {
      auto_reply_enabled: boolean;
      ai_message: null;
      paused_notice: string;
    };
    assert.equal(pausedBody.auto_reply_enabled, false);
    assert.equal(pausedBody.ai_message, null);
    assert.ok(pausedBody.paused_notice.includes("paused"));
  } finally {
    await srv.close();
  }
});

test("WhatsApp Cloud API universal webhook routing, diagnostics, interactive payloads, and test-reply error reporting", async () => {
  const srv = await startTestServer();
  try {
    const auth = await signupTenant(
      srv.baseUrl,
      `cloud-diag-${Date.now()}@example.com`
    );
    const headers = {
      Authorization: `Bearer ${auth.access_token}`,
      "Content-Type": "application/json",
    };

    const testPhoneId = `153266418993${Date.now().toString().slice(-4)}`;
    const verifyTok = `merchanthq-${auth.tenant_id.slice(0, 8)}`;

    // Seed cloud_api connection directly with an encrypted token to verify webhook + test-reply routing
    store.whatsappByTenant.set(auth.tenant_id, {
      instance_exists: true,
      is_connected: true,
      state: "open",
      mode: "cloud_api",
      business_phone: "+1 555-635-8296",
      cloud_phone_number_id: testPhoneId,
      cloud_display_phone: "+1 555-635-8296",
      cloud_verified_name: "Test Number",
      cloud_encrypted_token: encryptSecret("EAAG_fake_test_token_for_diag"),
      cloud_verify_token: verifyTok,
      cloud_webhook_verified_at: null,
      cloud_last_webhook_at: null,
      cloud_last_reply_at: null,
      cloud_last_error: null,
    });

    // 1. Universal GET /api/v1/whatsapp/cloud-webhook resolves tenant by verify_token & stamps cloud_webhook_verified_at
    const uniVerify = await fetch(
      `${srv.baseUrl}/api/v1/whatsapp/cloud-webhook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(verifyTok)}&hub.challenge=UNI_OK`
    );
    assert.equal(uniVerify.status, 200);
    assert.equal(await uniVerify.text(), "UNI_OK");

    const statusAfterVerify = await fetch(
      `${srv.baseUrl}/api/v1/instance_connect`,
      { headers }
    );
    const statusJson = (await statusAfterVerify.json()) as {
      has_cloud_token: boolean;
      cloud_webhook_verified_at: string | null;
      cloud_webhook_public_reachable: boolean;
    };
    assert.equal(statusJson.has_cloud_token, true);
    assert.ok(statusJson.cloud_webhook_verified_at);
    assert.equal(statusJson.cloud_webhook_public_reachable, false);

    // 2. Parse interactive + button + location messages alongside metadata.phone_number_id
    const interactivePayload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: testPhoneId },
                contacts: [{ wa_id: "9779841223344", profile: { name: "Kiran M" } }],
                messages: [
                  {
                    from: "9779841223344",
                    type: "interactive",
                    interactive: {
                      button_reply: { title: "Order 2 kg Basmati Rice" },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const parsedInteractive = parseWhatsAppCloudWebhookPayload(interactivePayload);
    assert.equal(parsedInteractive.length, 1);
    assert.equal(parsedInteractive[0].phoneNumberId, testPhoneId);
    assert.equal(parsedInteractive[0].text, "Order 2 kg Basmati Rice");

    // 3. Universal POST /api/v1/whatsapp/cloud-webhook matches tenant by phone_number_id (no META_APP_SECRET in test)
    const prevSecret = process.env.META_APP_SECRET;
    delete process.env.META_APP_SECRET;
    try {
      const uniInbound = await fetch(
        `${srv.baseUrl}/api/v1/whatsapp/cloud-webhook`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(interactivePayload),
        }
      );
      assert.equal(uniInbound.status, 200);
      const uniResp = (await uniInbound.json()) as {
        received: boolean;
        processed: number;
      };
      assert.equal(uniResp.received, true);
      assert.equal(uniResp.processed, 1);
    } finally {
      if (prevSecret !== undefined) process.env.META_APP_SECRET = prevSecret;
    }

    // Inbound message must appear in merchant's WhatsApp inbox even if outbound Graph API fails with fake token
    const threads = store.getWhatsAppThreads(auth.tenant_id);
    assert.ok(threads.some((t) => t.phone.includes("9779841223344")));

    // 4. Test Live Reply surfaces Meta Graph API rejection cleanly via 400 + cloud_last_error in state
    const testReplyRes = await fetch(
      `${srv.baseUrl}/api/v1/whatsapp/cloud/test-reply`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          to_phone: "+9779841223344",
          message: "Hi! What items do you have?",
        }),
      }
    );
    assert.equal(testReplyRes.status, 400);
    const testReplyBody = (await testReplyRes.json()) as {
      sent: boolean;
      detail: string;
      ai_reply: string;
      state: { cloud_last_error: string | null; cloud_last_webhook_at: string | null };
    };
    assert.equal(testReplyBody.sent, false);
    assert.ok(testReplyBody.detail.length > 0);
    assert.ok(testReplyBody.ai_reply.length > 0);
    assert.ok(testReplyBody.state.cloud_last_error);
    assert.ok(testReplyBody.state.cloud_last_webhook_at);

    // 5. Reject sending test reply to the Meta sender phone number itself
    const selfReplyRes = await fetch(
      `${srv.baseUrl}/api/v1/whatsapp/cloud/test-reply`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          to_phone: "+1 555-635-8296",
        }),
      }
    );
    assert.equal(selfReplyRes.status, 400);
    const selfReplyBody = (await selfReplyRes.json()) as { detail: string };
    assert.ok(selfReplyBody.detail.includes("own Meta sender number"));
  } finally {
    await srv.close();
  }
});

test("Built-in Baileys QR helpers normalize phone JIDs and extract inbound customer chats cleanly", () => {
  assert.equal(normalizePhoneFromWaJid("9779847260325:12@s.whatsapp.net"), "+9779847260325");
  assert.equal(normalizePhoneFromWaJid("9779841000001@s.whatsapp.net"), "+9779841000001");
  assert.equal(normalizePhoneFromWaJid("invalid"), "");

  // Direct text message with @lid + remoteJidAlt resolves actual customer phone cleanly
  const lidMsg = extractBaileysInboundMessage({
    key: {
      remoteJid: "123456789012345@lid",
      remoteJidAlt: "9779847260325@s.whatsapp.net",
      fromMe: false,
      id: "msg-1",
    } as never,
    pushName: "Adarsh",
    messageTimestamp: 1797172378,
    message: {
      ephemeralMessage: {
        message: {
          extendedTextMessage: { text: "2kg Basmati Rice please" },
        },
      },
    },
  });
  assert.ok(lidMsg);
  assert.equal(lidMsg.remoteJid, "123456789012345@lid");
  assert.equal(lidMsg.phone, "+9779847260325");
  assert.equal(lidMsg.customerName, "Adarsh");
  assert.equal(lidMsg.text, "2kg Basmati Rice please");
  assert.equal(lidMsg.hasImage, false);

  // Payment screenshot image with no text still triggers payment OCR pipeline
  const imgMsg = extractBaileysInboundMessage({
    key: {
      remoteJid: "9779801112233@s.whatsapp.net",
      fromMe: false,
      id: "msg-2",
    },
    message: {
      imageMessage: { mimetype: "image/png; codecs=..." },
    },
  });
  assert.ok(imgMsg);
  assert.equal(imgMsg.hasImage, true);
  assert.equal(imgMsg.imageMimeType, "image/png");
  assert.equal(imgMsg.text, "Payment screenshot");

  // Ignore fromMe, groups, and status broadcasts
  assert.equal(
    extractBaileysInboundMessage({
      key: { remoteJid: "9779801112233@s.whatsapp.net", fromMe: true, id: "m3" },
      message: { conversation: "hello" },
    }),
    null
  );
  assert.equal(
    extractBaileysInboundMessage({
      key: { remoteJid: "120363025@g.us", fromMe: false, id: "m4" },
      message: { conversation: "group hi" },
    }),
    null
  );
  assert.equal(
    extractBaileysInboundMessage({
      key: { remoteJid: "status@broadcast", fromMe: false, id: "m5" },
      message: { conversation: "status" },
    }),
    null
  );
});

test("WhatsApp instance_connect syncs closed Baileys state, validates pair-code phone, and persists thread remote_jid", async () => {
  const srv = await startTestServer();
  try {
    const auth = await signupTenant(
      srv.baseUrl,
      `baileys-sync-${Date.now()}@example.com`
    );
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${auth.access_token}`,
    };

    // Simulate stale cached evolution_qr connected state when no live Baileys socket exists
    store.whatsappByTenant.set(auth.tenant_id, {
      instance_exists: true,
      is_connected: true,
      state: "open",
      mode: "evolution_qr",
      qrcode: "stale-qr",
    });

    const statusRes = await fetch(`${srv.baseUrl}/api/v1/instance_connect`, {
      headers: { Authorization: `Bearer ${auth.access_token}` },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      is_connected: boolean;
      state: string;
      qrcode: string | null;
    };
    assert.equal(statusJson.is_connected, false);
    assert.equal(statusJson.state, "not_found");
    assert.equal(statusJson.qrcode, null);

    // Pair-code rejects short/invalid phone numbers cleanly
    const badPairRes = await fetch(`${srv.baseUrl}/api/v1/whatsapp/pair-code`, {
      method: "POST",
      headers,
      body: JSON.stringify({ phone_number: "123" }),
    });
    assert.equal(badPairRes.status, 400);

    // Thread stores and updates remote_jid cleanly
    const thread = store.createWhatsAppThread(auth.tenant_id, {
      customer_name: "Lid Customer",
      phone: "+9779847260325",
      remote_jid: "123456789012345@lid",
    });
    assert.equal(thread.remote_jid, "123456789012345@lid");
    const updated = store.updateWhatsAppThread(auth.tenant_id, thread.id, {
      remote_jid: "9779847260325@s.whatsapp.net",
    });
    assert.equal(updated?.remote_jid, "9779847260325@s.whatsapp.net");
  } finally {
    await srv.close();
  }
});


