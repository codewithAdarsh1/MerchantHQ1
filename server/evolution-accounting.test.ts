import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createApp } from "../server.ts";
import { store } from "./store.ts";
import {
  extractQrCodeFromEvolutionResponse,
  formatWhatsAppPhoneFromJid,
  getTenantInstanceName,
  normalizeEvolutionState,
  parseEvolutionWebhookPayload,
} from "./evolution.ts";
import {
  computeAccountingSummary,
  formatBookkeepingCsv,
} from "./accounting.ts";
import type { ExpenseRecord, OrderRecord } from "./types.ts";

test("evolution: extractQrCodeFromEvolutionResponse supports v1 and v2 shapes", () => {
  const v2 = extractQrCodeFromEvolutionResponse({
    qrcode: {
      base64: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk",
      pairingCode: "ABCD-1234",
    },
  });
  assert.equal(
    v2.qrcode,
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
  );
  assert.equal(v2.pairingCode, "ABCD-1234");

  const v1 = extractQrCodeFromEvolutionResponse({
    base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8",
  });
  assert.ok(v1.qrcode && v1.qrcode.startsWith("iVBORw0KGgo"));
});

test("evolution: normalizeEvolutionState parses open, connecting, close, and not_found", () => {
  assert.deepEqual(normalizeEvolutionState({ instance: { state: "open" } }), {
    instance_exists: true,
    is_connected: true,
    state: "open",
  });
  assert.deepEqual(normalizeEvolutionState({ state: "connecting" }), {
    instance_exists: true,
    is_connected: false,
    state: "connecting",
  });
  assert.deepEqual(normalizeEvolutionState({ instance: { state: "close" } }), {
    instance_exists: true,
    is_connected: false,
    state: "close",
  });
  assert.deepEqual(normalizeEvolutionState({}), {
    instance_exists: false,
    is_connected: false,
    state: "not_found",
  });
});

test("evolution: parseEvolutionWebhookPayload handles messages.upsert, ignores groups & fromMe", () => {
  const incoming = parseEvolutionWebhookPayload({
    event: "messages.upsert",
    instance: "merchanthq-111111111111",
    data: {
      key: {
        remoteJid: "9779841000111@s.whatsapp.net",
        fromMe: false,
      },
      pushName: "Kiran Tamang",
      message: {
        conversation: "I need 2kg rice and 1L cooking oil",
      },
    },
  });
  assert.equal(incoming.kind, "message");
  if (incoming.kind === "message") {
    assert.equal(incoming.phone, "+9779841000111");
    assert.equal(incoming.customerName, "Kiran Tamang");
    assert.equal(incoming.text, "I need 2kg rice and 1L cooking oil");
  }

  const groupMsg = parseEvolutionWebhookPayload({
    event: "MESSAGES_UPSERT",
    data: {
      key: { remoteJid: "120363000000@g.us", fromMe: false },
      message: { conversation: "hello group" },
    },
  });
  assert.equal(groupMsg.kind, "ignored");

  const ownMsg = parseEvolutionWebhookPayload({
    event: "messages.upsert",
    data: {
      key: { remoteJid: "9779841000111@s.whatsapp.net", fromMe: true },
      message: { conversation: "my own message" },
    },
  });
  assert.equal(ownMsg.kind, "outbound_sync");
  if (ownMsg.kind === "outbound_sync") {
    assert.equal(ownMsg.text, "my own message");
    assert.equal(ownMsg.phone, "+9779841000111");
  }

  const conn = parseEvolutionWebhookPayload({
    event: "connection.update",
    instance: "merchanthq-111111111111",
    data: { state: "open" },
  });
  assert.equal(conn.kind, "connection");
  assert.equal(formatWhatsAppPhoneFromJid("9779801122334@s.whatsapp.net"), "+9779801122334");
  assert.equal(getTenantInstanceName("11111111-1111-4111-8111-111111111111"), "merchanthq-111111111111");
});

test("accounting: computeAccountingSummary and CSV export compute P&L accurately", () => {
  const orders: OrderRecord[] = [
    {
      id: "ORD-1",
      date: "2026-12-01T00:00:00.000Z",
      customer: "Aarav",
      amount: 10000,
      amount_display: "NPR 10,000",
      method: "eSewa",
      status: "Completed",
    },
    {
      id: "ORD-2",
      date: "2026-12-02T00:00:00.000Z",
      customer: "Ramesh",
      amount: 2500,
      amount_display: "NPR 2,500",
      method: "COD",
      status: "Pending",
    },
    {
      id: "ORD-3",
      date: "2026-12-02T00:00:00.000Z",
      customer: "Bikash",
      amount: 999,
      amount_display: "NPR 999",
      method: "COD",
      status: "Cancelled",
    },
  ];
  const expenses: ExpenseRecord[] = [
    {
      id: "EXP-1",
      tenant_id: "t1",
      date: "2026-12-01T00:00:00.000Z",
      category: "Inventory Restock",
      description: "Rice restock",
      amount: 4000,
      amount_display: "NPR 4,000",
      method: "Bank Transfer",
      created_at: "2026-12-01T00:00:00.000Z",
    },
    {
      id: "EXP-2",
      tenant_id: "t1",
      date: "2026-12-02T00:00:00.000Z",
      category: "Packaging",
      description: "Bags",
      amount: 500,
      amount_display: "NPR 500",
      method: "Cash",
      created_at: "2026-12-02T00:00:00.000Z",
    },
  ];

  const summary = computeAccountingSummary(orders, expenses);
  assert.equal(summary.gross_revenue_npr, 10000);
  assert.equal(summary.pending_revenue_npr, 2500);
  assert.equal(summary.total_expenses_npr, 4500);
  assert.equal(summary.net_profit_npr, 5500);
  assert.equal(summary.profit_margin_pct, 55);
  assert.equal(summary.expense_breakdown[0].category, "Inventory Restock");

  const csv = formatBookkeepingCsv(orders, expenses, summary);
  assert.ok(csv.includes("Settled Gross Revenue,10000"));
  assert.ok(csv.includes("Net Profit,5500"));
  assert.ok(csv.includes("Rice restock"));
});

test("API integration: built-in bookkeeping CRUD & live Evolution webhook order creation", async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 3000}`;

  try {
    // 1. Login with demo merchant
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "demo@merchanthq.app",
        password: "MerchantDemo123!",
      }),
    });
    assert.equal(loginRes.status, 200);
    const tokens = (await loginRes.json()) as { access_token: string };
    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokens.access_token}`,
    };

    // 2. Built-in accounting summary & expense create + delete
    const initAccRes = await fetch(`${baseUrl}/api/v1/accounting/summary`, {
      headers: authHeaders,
    });
    assert.equal(initAccRes.status, 200);
    const initAcc = (await initAccRes.json()) as {
      summary: { total_expenses_npr: number; net_profit_npr: number };
    };

    const addExpRes = await fetch(`${baseUrl}/api/v1/accounting/expenses`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        description: "Test Delivery Rider Fee",
        amount: 1000,
        category: "Delivery & Logistics",
        method: "eSewa",
      }),
    });
    assert.equal(addExpRes.status, 201);
    const afterAdd = (await addExpRes.json()) as {
      expense: { id: string };
      summary: { total_expenses_npr: number; net_profit_npr: number };
    };
    assert.equal(
      afterAdd.summary.total_expenses_npr,
      initAcc.summary.total_expenses_npr + 1000
    );
    assert.equal(
      afterAdd.summary.net_profit_npr,
      initAcc.summary.net_profit_npr - 1000
    );

    const delExpRes = await fetch(
      `${baseUrl}/api/v1/accounting/expenses/${afterAdd.expense.id}`,
      {
        method: "DELETE",
        headers: authHeaders,
      }
    );
    assert.equal(delExpRes.status, 200);

    // 3. Evolution webhook processes incoming WhatsApp order into live thread
    const adminTenantId = "11111111-1111-4111-8111-111111111111";
    const beforeThreads = store.getWhatsAppThreads(adminTenantId).length;
    const webhookRes = await fetch(
      `${baseUrl}/api/v1/whatsapp/evolution-webhook/${adminTenantId}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: "messages.upsert",
          instance: "merchanthq-111111111111",
          data: {
            key: {
              remoteJid: "9779851998877@s.whatsapp.net",
              fromMe: false,
            },
            pushName: "Pema Lama",
            message: {
              conversation: "I want 2kg rice please",
            },
          },
        }),
      }
    );
    assert.equal(webhookRes.status, 200);
    const webhookJson = (await webhookRes.json()) as {
      received: boolean;
      thread_id: string;
    };
    assert.equal(webhookJson.received, true);
    assert.equal(store.getWhatsAppThreads(adminTenantId).length, beforeThreads + 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
