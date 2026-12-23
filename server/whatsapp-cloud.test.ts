import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import {
  parseWhatsAppCloudHealthStatus,
  parseWhatsAppCloudWebhookEvents,
} from "./social.ts";
import { createApp } from "../server.ts";
import { store } from "./store.ts";
import { extractBaileysInboundMessage } from "./whatsapp-baileys.ts";

test("parseWhatsAppCloudWebhookEvents parses text, captionless images, media fallbacks, and delivery statuses", () => {
  const payload = {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: {
                phone_number_id: "1532664189931021",
                display_phone_number: "+1 555-635-8296",
              },
              contacts: [
                {
                  wa_id: "9779847260325",
                  profile: { name: "Aarav Nepal" },
                },
              ],
              messages: [
                {
                  id: "wamid.text-1",
                  from: "9779847260325",
                  type: "text",
                  text: { body: "Hi, 2kg basmati rice" },
                },
                {
                  id: "wamid.img-1",
                  from: "9779847260325",
                  type: "image",
                  image: { id: "media-999", mime_type: "image/jpeg" },
                },
                {
                  id: "wamid.audio-1",
                  from: "9779847260325",
                  type: "audio",
                  audio: { id: "audio-123" },
                },
              ],
              statuses: [
                {
                  id: "wamid.out-1",
                  status: "delivered",
                  recipient_id: "9779847260325",
                },
                {
                  id: "wamid.out-2",
                  status: "failed",
                  recipient_id: "9779847260325",
                  errors: [
                    {
                      code: 131047,
                      title: "Re-engagement message",
                      message: "More than 24 hours have passed since the customer last replied to this number.",
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    ],
  };

  const parsed = parseWhatsAppCloudWebhookEvents(payload);
  assert.equal(parsed.phoneNumberId, "1532664189931021");
  assert.equal(parsed.messages.length, 3);
  assert.deepEqual(parsed.messages[0], {
    messageId: "wamid.text-1",
    phone: "+9779847260325",
    customerName: "Aarav Nepal",
    text: "Hi, 2kg basmati rice",
    phoneNumberId: "1532664189931021",
  });
  assert.deepEqual(parsed.messages[1], {
    messageId: "wamid.img-1",
    phone: "+9779847260325",
    customerName: "Aarav Nepal",
    text: "Sent image",
    phoneNumberId: "1532664189931021",
    imageId: "media-999",
    imageMimeType: "image/jpeg",
  });
  assert.equal(parsed.messages[2].text, "[Voice message received]");

  assert.equal(parsed.statuses.length, 2);
  assert.equal(parsed.statuses[0].status, "delivered");
  assert.equal(parsed.statuses[0].messageId, "wamid.out-1");
  assert.equal(parsed.statuses[1].status, "failed");
  assert.equal(parsed.statuses[1].errorCode, 131047);
  assert.match(parsed.statuses[1].errorMessage || "", /#131047/);
});

test("WhatsApp Cloud webhook verification, inbound fetch, deduplication, status updates, and owner posting work end-to-end", async () => {
  const app = createApp();
  const server = await new Promise<import("node:http").Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const email = `cloud-test-${Date.now()}@example.com`;

    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Cloud Test Store",
        email,
        password: "Password123!",
      }),
    });
    assert.equal(regRes.status, 201);
    const user = (await regRes.json()) as { id: string };
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Password123!" }),
    });
    assert.equal(loginRes.status, 200);
    const { access_token } = (await loginRes.json()) as {
      access_token: string;
    };
    const authHeader = {
      Authorization: `Bearer ${access_token}`,
      "Content-Type": "application/json",
    };

    const verifyToken = "test-verify-token-9847";
    store.whatsappByTenant.set(user.id, {
      instance_exists: true,
      is_connected: true,
      state: "open",
      mode: "cloud_api",
      business_phone: "+1 555-635-8296",
      cloud_phone_number_id: "1532664189931021",
      cloud_display_phone: "+1 555-635-8296",
      cloud_verified_name: "Test Number",
      cloud_verify_token: verifyToken,
    });

    // 1. Webhook challenge verification
    const verifyRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/cloud-webhook/${user.id}?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=challenge-ok-123`
    );
    assert.equal(verifyRes.status, 200);
    assert.equal(await verifyRes.text(), "challenge-ok-123");

    // 2. Pause auto-reply so webhook saves inbound without hitting external Graph API
    const autoList = store.listAutomations(user.id);
    const salesRule = autoList.find((a) => a.channel === "Sales Connector");
    if (salesRule) {
      store.toggleAutomation(user.id, salesRule.id, false);
    }

    const inboundPayload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "1532664189931021" },
                contacts: [
                  { wa_id: "9779847260325", profile: { name: "Test Buyer" } },
                ],
                messages: [
                  {
                    id: "wamid.inbound-001",
                    from: "9779847260325",
                    type: "text",
                    text: { body: "Namaste! Do you have rice?" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const hookRes1 = await fetch(
      `${baseUrl}/api/v1/whatsapp/cloud-webhook/${user.id}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(inboundPayload),
      }
    );
    assert.equal(hookRes1.status, 200);
    const hookJson1 = (await hookRes1.json()) as { processed: number };
    assert.equal(hookJson1.processed, 1);

    // Duplicate retry from Meta should be deduplicated
    const hookRes2 = await fetch(
      `${baseUrl}/api/v1/whatsapp/cloud-webhook/${user.id}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(inboundPayload),
      }
    );
    assert.equal(hookRes2.status, 200);
    const hookJson2 = (await hookRes2.json()) as { processed: number };
    assert.equal(hookJson2.processed, 0);

    // 3. Fetch workspace and verify inbound message appears once
    const wsRes = await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
      headers: authHeader,
    });
    assert.equal(wsRes.status, 200);
    const ws = (await wsRes.json()) as {
      threads: Array<{
        id: string;
        phone: string;
        customer_name: string;
        messages: Array<{
          id: string;
          sender: string;
          text: string;
          external_message_id?: string;
          delivery_status?: string;
        }>;
      }>;
    };
    const buyerThread = ws.threads.find((t) =>
      t.phone.includes("9847260325")
    );
    assert.ok(buyerThread);
    assert.equal(buyerThread.customer_name, "Test Buyer");
    const customerMsgs = buyerThread.messages.filter(
      (m) => m.sender === "customer"
    );
    assert.equal(customerMsgs.length, 1);
    assert.equal(customerMsgs[0].text, "Namaste! Do you have rice?");

    // 4. Simulate outbound message with an external wamid, then deliver a status webhook update
    const outMsg = store.appendWhatsAppMessage(user.id, buyerThread.id, {
      sender: "owner",
      text: "Yes, fresh basmati rice is in stock!",
      external_message_id: "wamid.out-999",
      delivery_status: "sent",
    });
    assert.ok(outMsg);

    const statusHook = await fetch(
      `${baseUrl}/api/v1/whatsapp/cloud-webhook/${user.id}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entry: [
            {
              changes: [
                {
                  value: {
                    metadata: { phone_number_id: "1532664189931021" },
                    statuses: [
                      {
                        id: "wamid.out-999",
                        status: "read",
                        recipient_id: "9779847260325",
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      }
    );
    assert.equal(statusHook.status, 200);
    const statusJson = (await statusHook.json()) as {
      statuses_updated: number;
    };
    assert.equal(statusJson.statuses_updated, 1);

    const wsAfter = await (
      await fetch(`${baseUrl}/api/v1/whatsapp/workspace`, {
        headers: authHeader,
      })
    ).json();
    const updatedBuyer = wsAfter.threads.find(
      (t: { id: string }) => t.id === buyerThread.id
    );
    const trackedOut = updatedBuyer.messages.find(
      (m: { id: string }) => m.id === outMsg.id
    );
    assert.equal(trackedOut.delivery_status, "read");

    // 5. Posting owner message when Cloud token is absent marks local_only cleanly
    const postRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/threads/${buyerThread.id}/message`,
      {
        method: "POST",
        headers: authHeader,
        body: JSON.stringify({
          sender: "owner",
          text: "Dispatching today!",
        }),
      }
    );
    assert.equal(postRes.status, 200);
    const postJson = (await postRes.json()) as {
      whatsapp_dispatch: { sent: boolean; detail?: string };
      thread: {
        messages: Array<{ delivery_status?: string; text: string }>;
      };
    };
    assert.equal(postJson.whatsapp_dispatch.sent, false);
    const lastMsg =
      postJson.thread.messages[postJson.thread.messages.length - 1];
    assert.equal(lastMsg.text, "Dispatching today!");
    assert.equal(lastMsg.delivery_status, "failed");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("parseWhatsAppCloudHealthStatus surfaces WABA/Business messaging blockers, webhook subscription status, and filters SIP-only errors", () => {
  const parsed = parseWhatsAppCloudHealthStatus(
    {
      status: "CONNECTED",
      account_mode: "LIVE",
      health_status: {
        can_send_message: "BLOCKED",
        entities: [
          {
            entity_type: "PHONE_NUMBER",
            id: "1532664189931021",
            can_send_message: "AVAILABLE",
            errors: [
              {
                error_code: 138024,
                error_description: "WhatsApp Business calling cannot use SIP",
              },
            ],
          },
          {
            entity_type: "WABA",
            id: "1167518499257164",
            can_send_message: "BLOCKED",
            errors: [
              {
                error_code: 141006,
                error_description: "There is an error with the payment method.",
              },
            ],
          },
          {
            entity_type: "BUSINESS",
            id: "29232785486392375",
            can_send_message: "BLOCKED",
            errors: [
              {
                error_code: 131000,
                error_description: "Your business profile is incomplete.",
              },
            ],
          },
          {
            entity_type: "APP",
            id: "2250241462576288",
            can_send_message: "AVAILABLE",
            additional_info: [
              "Your app is not subscribed to the message webhook.",
            ],
          },
        ],
      },
    },
    { subscribedAppIds: ["2202427980234937"] }
  );

  assert.equal(parsed.can_send_message, "BLOCKED");
  assert.equal(parsed.webhook_subscribed, false);
  assert.equal(parsed.waba_id, "1167518499257164");
  assert.equal(parsed.blockers.length, 2);
  assert.deepEqual(
    parsed.blockers.map((b) => b.error_code),
    [141006, 131000]
  );
  assert.match(parsed.summary || "", /#141006/);
  assert.match(parsed.summary || "", /#131000/);
});

test("extractBaileysInboundMessage supports self-chat testing without looping on bot replies and ignores manual owner chats to others", () => {
  const sentBotIds = new Set(["BOT-ID-1"]);
  const recentSent = new Map([["Yes, 2kg Rice is NPR 280.", Date.now()]]);

  // 1. User messaging themselves ("Message Yourself") -> accepted
  const selfPrompt = extractBaileysInboundMessage(
    {
      key: {
        id: "USER-SELF-1",
        fromMe: true,
        remoteJid: "9779847260325@s.whatsapp.net",
      },
      message: { conversation: "I need 2kg rice" },
      pushName: "Adarsh",
    },
    {
      ownPhoneDigits: "9779847260325",
      sentBotMessageIds: sentBotIds,
      recentSentTexts: recentSent,
    }
  );
  assert.ok(selfPrompt);
  assert.equal(selfPrompt.phone, "+9779847260325");
  assert.equal(selfPrompt.text, "I need 2kg rice");

  // 2. Bot's own reply ID in self-chat -> skipped (no infinite loop)
  const botEchoById = extractBaileysInboundMessage(
    {
      key: {
        id: "BOT-ID-1",
        fromMe: true,
        remoteJid: "9779847260325@s.whatsapp.net",
      },
      message: { conversation: "Namaste!" },
    },
    {
      ownPhoneDigits: "9779847260325",
      sentBotMessageIds: sentBotIds,
      recentSentTexts: recentSent,
    }
  );
  assert.equal(botEchoById, null);

  // 3. Bot's own reply text in self-chat before ID resolves -> skipped
  const botEchoByText = extractBaileysInboundMessage(
    {
      key: {
        id: "BOT-ID-RACE",
        fromMe: true,
        remoteJid: "9779847260325@s.whatsapp.net",
      },
      message: { conversation: "Yes, 2kg Rice is NPR 280." },
    },
    {
      ownPhoneDigits: "9779847260325",
      sentBotMessageIds: sentBotIds,
      recentSentTexts: recentSent,
    }
  );
  assert.equal(botEchoByText, null);

  // 4. Owner chatting manually with a different contact -> ignored
  const manualToOther = extractBaileysInboundMessage(
    {
      key: {
        id: "OTHER-1",
        fromMe: true,
        remoteJid: "9779800000000@s.whatsapp.net",
      },
      message: { conversation: "Hey friend" },
    },
    {
      ownPhoneDigits: "9779847260325",
      sentBotMessageIds: sentBotIds,
      recentSentTexts: recentSent,
    }
  );
  assert.equal(manualToOther, null);
});
