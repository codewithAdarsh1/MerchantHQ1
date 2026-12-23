import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import {
  buildEsewaPaymentFormFields,
  buildEsewaSignature,
  evaluateGatewayVerification,
  formatEsewaAmount,
  safeDecodeEsewaReturnData,
} from "./payment-gateway.ts";

test("buildEsewaSignature matches eSewa ePay v2 HMAC-SHA256 spec", () => {
  const sig = buildEsewaSignature({
    totalAmount: "100",
    transactionUuid: "ord-123",
    productCode: "EPAYTEST",
    secretKey: "8gBm/:&EnhH.1/q",
  });
  const expected = crypto
    .createHmac("sha256", "8gBm/:&EnhH.1/q")
    .update("total_amount=100,transaction_uuid=ord-123,product_code=EPAYTEST")
    .digest("base64");
  assert.equal(sig, expected);
  assert.equal(formatEsewaAmount(140), "140");
  assert.equal(formatEsewaAmount(140.5), "140.50");
});

test("buildEsewaPaymentFormFields builds signed sandbox form fields", () => {
  const form = buildEsewaPaymentFormFields({
    amountNpr: 500,
    transactionUuid: "tx-abc",
    successUrl: "https://example.com/api/payments/esewa/return",
    failureUrl: "https://example.com/api/payments/esewa/failed",
    env: "sandbox",
  });
  assert.equal(form.actionUrl, "https://rc-epay.esewa.com.np/api/epay/main/v2/form");
  assert.equal(form.fields.total_amount, "500");
  assert.equal(form.fields.transaction_uuid, "tx-abc");
  assert.equal(form.fields.signed_field_names, "total_amount,transaction_uuid,product_code");
  assert.ok(form.fields.signature.length > 10);
});

test("evaluateGatewayVerification prevents double confirmation and catches amount mismatch", () => {
  const dup = evaluateGatewayVerification({
    currentStatus: "paid",
    expectedAmountNpr: 1000,
    check: {
      provider: "khalti",
      gatewayStatus: "Completed",
      paidAmountNpr: 1000,
      refId: "pidx-1",
      rawOk: true,
    },
  });
  assert.equal(dup.outcome, "already_paid");

  const mismatch = evaluateGatewayVerification({
    currentStatus: "pending",
    expectedAmountNpr: 1000,
    check: {
      provider: "khalti",
      gatewayStatus: "Completed",
      paidAmountNpr: 500,
      refId: "pidx-2",
      rawOk: true,
    },
  });
  assert.equal(mismatch.outcome, "amount_mismatch");

  const ok = evaluateGatewayVerification({
    currentStatus: "pending",
    expectedAmountNpr: 1000,
    check: {
      provider: "esewa",
      gatewayStatus: "COMPLETE",
      paidAmountNpr: 1000,
      refId: "0001XYZ",
      rawOk: true,
    },
  });
  assert.equal(ok.outcome, "paid");
  assert.equal(ok.refId, "0001XYZ");

  const exp = evaluateGatewayVerification({
    currentStatus: "pending",
    expectedAmountNpr: 1000,
    expiresAtIso: new Date(Date.now() - 10_000).toISOString(),
    check: {
      provider: "esewa",
      gatewayStatus: "PENDING",
      paidAmountNpr: null,
      refId: null,
      rawOk: true,
    },
  });
  assert.equal(exp.outcome, "expired");
});

test("safeDecodeEsewaReturnData parses valid base64 payload and rejects garbage", () => {
  const payload = Buffer.from(
    JSON.stringify({
      transaction_uuid: "tx-999",
      total_amount: "1,250",
      status: "COMPLETE",
    })
  ).toString("base64");
  const decoded = safeDecodeEsewaReturnData(payload);
  assert.equal(decoded?.transaction_uuid, "tx-999");
  assert.equal(decoded?.total_amount, "1250");
  assert.equal(safeDecodeEsewaReturnData("not-json"), null);
});
