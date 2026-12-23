import crypto from "crypto";

export type PaymentGatewayEnv = "sandbox" | "live";
export type PaymentGatewayProvider = "esewa" | "khalti";

const ESEWA_SANDBOX_CODE = "EPAYTEST";
const ESEWA_SANDBOX_SECRET = "8gBm/:&EnhH.1/q";

export function resolvePaymentEnv(): PaymentGatewayEnv {
  const raw = String(process.env.PAYMENT_ENV || "sandbox").trim().toLowerCase();
  return raw === "live" || raw === "production" ? "live" : "sandbox";
}

export function getEsewaConfig(env: PaymentGatewayEnv = resolvePaymentEnv()) {
  const envCode = process.env.ESEWA_MERCHANT_CODE?.trim() || "";
  const envSecret = process.env.ESEWA_SECRET_KEY?.trim() || "";
  const isSandbox = env === "sandbox";

  const productCode = envCode || (isSandbox ? ESEWA_SANDBOX_CODE : "");
  const secretKey = envSecret || (isSandbox ? ESEWA_SANDBOX_SECRET : "");

  return {
    env,
    configured: Boolean(productCode && secretKey),
    usingSandboxDefaults: isSandbox && (!envCode || !envSecret),
    productCode,
    secretKey,
    formUrl: isSandbox
      ? "https://rc-epay.esewa.com.np/api/epay/main/v2/form"
      : "https://epay.esewa.com.np/api/epay/main/v2/form",
    statusUrl: isSandbox
      ? "https://rc.esewa.com.np/api/epay/transaction/status/"
      : "https://epay.esewa.com.np/api/epay/transaction/status/",
  };
}

export function getKhaltiConfig(env: PaymentGatewayEnv = resolvePaymentEnv()) {
  const secretKey = process.env.KHALTI_SECRET_KEY?.trim() || "";
  const isSandbox = env === "sandbox";
  const baseUrl = isSandbox
    ? "https://dev.khalti.com/api/v2/epayment"
    : "https://khalti.com/api/v2/epayment";

  return {
    env,
    configured: Boolean(secretKey),
    secretKey,
    initiateUrl: `${baseUrl}/initiate/`,
    lookupUrl: `${baseUrl}/lookup/`,
  };
}

export function getGatewayPublicStatus() {
  const env = resolvePaymentEnv();
  const esewa = getEsewaConfig(env);
  const khalti = getKhaltiConfig(env);
  return {
    env,
    esewa_configured: esewa.configured,
    esewa_sandbox_default: esewa.usingSandboxDefaults,
    khalti_configured: khalti.configured,
  };
}

export function formatEsewaAmount(amountNpr: number): string {
  const clean = Math.round(Number(amountNpr) * 100) / 100;
  return Number.isInteger(clean) ? String(clean) : clean.toFixed(2);
}

export function buildEsewaSignature(params: {
  totalAmount: string;
  transactionUuid: string;
  productCode: string;
  secretKey: string;
}): string {
  const message = `total_amount=${params.totalAmount},transaction_uuid=${params.transactionUuid},product_code=${params.productCode}`;
  return crypto
    .createHmac("sha256", params.secretKey)
    .update(message)
    .digest("base64");
}

export function buildEsewaPaymentFormFields(params: {
  amountNpr: number;
  transactionUuid: string;
  successUrl: string;
  failureUrl: string;
  env?: PaymentGatewayEnv;
}) {
  const cfg = getEsewaConfig(params.env);
  if (!cfg.configured) {
    throw new Error("eSewa merchant credentials are not configured on the server.");
  }
  const totalAmount = formatEsewaAmount(params.amountNpr);
  const signature = buildEsewaSignature({
    totalAmount,
    transactionUuid: params.transactionUuid,
    productCode: cfg.productCode,
    secretKey: cfg.secretKey,
  });

  return {
    actionUrl: cfg.formUrl,
    fields: {
      amount: totalAmount,
      tax_amount: "0",
      product_service_charge: "0",
      product_delivery_charge: "0",
      total_amount: totalAmount,
      transaction_uuid: params.transactionUuid,
      product_code: cfg.productCode,
      success_url: params.successUrl,
      failure_url: params.failureUrl,
      signed_field_names: "total_amount,transaction_uuid,product_code",
      signature,
    },
  };
}

export function safeDecodeEsewaReturnData(rawBase64: string): {
  transaction_uuid?: string;
  total_amount?: string;
  status?: string;
  transaction_code?: string;
} | null {
  try {
    if (!rawBase64 || rawBase64.length > 8192) return null;
    const decoded = Buffer.from(rawBase64, "base64").toString("utf8");
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    return {
      transaction_uuid:
        typeof parsed.transaction_uuid === "string"
          ? parsed.transaction_uuid.trim()
          : undefined,
      total_amount:
        parsed.total_amount !== undefined
          ? String(parsed.total_amount).replace(/,/g, "").trim()
          : undefined,
      status: typeof parsed.status === "string" ? parsed.status.trim() : undefined,
      transaction_code:
        typeof parsed.transaction_code === "string"
          ? parsed.transaction_code.trim()
          : undefined,
    };
  } catch {
    return null;
  }
}

export interface GatewayCheckResult {
  provider: PaymentGatewayProvider;
  gatewayStatus: string;
  paidAmountNpr: number | null;
  refId: string | null;
  rawOk: boolean;
  error?: string;
}

export interface ReconciliationDecision {
  outcome: "paid" | "amount_mismatch" | "pending" | "failed" | "expired" | "already_paid";
  paidAmountNpr: number | null;
  refId: string | null;
  reason: string;
}

export function evaluateGatewayVerification(params: {
  currentStatus: "pending" | "paid" | "amount_mismatch" | "failed" | "expired";
  expectedAmountNpr: number;
  expiresAtIso?: string | null;
  nowMs?: number;
  check: GatewayCheckResult;
}): ReconciliationDecision {
  if (params.currentStatus === "paid") {
    return {
      outcome: "already_paid",
      paidAmountNpr: params.check.paidAmountNpr,
      refId: params.check.refId,
      reason: "Payment was already confirmed earlier.",
    };
  }

  const normalized = params.check.gatewayStatus.trim().toUpperCase();
  const isGatewayComplete =
    params.check.provider === "esewa"
      ? normalized === "COMPLETE"
      : normalized === "COMPLETED";

  if (isGatewayComplete) {
    const expectedRounded = Math.round(params.expectedAmountNpr * 100);
    const paidRounded =
      params.check.paidAmountNpr !== null
        ? Math.round(params.check.paidAmountNpr * 100)
        : null;

    if (paidRounded === null || paidRounded !== expectedRounded) {
      return {
        outcome: "amount_mismatch",
        paidAmountNpr: params.check.paidAmountNpr,
        refId: params.check.refId,
        reason:
          paidRounded === null
            ? "Gateway reported complete without a verifiable amount."
            : `Expected NPR ${params.expectedAmountNpr} but gateway reported NPR ${params.check.paidAmountNpr}.`,
      };
    }

    return {
      outcome: "paid",
      paidAmountNpr: params.check.paidAmountNpr,
      refId: params.check.refId,
      reason: "Verified directly with payment gateway.",
    };
  }

  if (
    normalized === "CANCELED" ||
    normalized === "CANCELLED" ||
    normalized === "FAILED" ||
    normalized === "USER CANCELED" ||
    normalized === "FULL_REFUND" ||
    normalized === "PARTIAL_REFUND" ||
    normalized === "REVERTED"
  ) {
    return {
      outcome: "failed",
      paidAmountNpr: params.check.paidAmountNpr,
      refId: params.check.refId,
      reason: `Payment was ${params.check.gatewayStatus.toLowerCase()}.`,
    };
  }

  if (normalized === "EXPIRED") {
    return {
      outcome: "expired",
      paidAmountNpr: null,
      refId: params.check.refId,
      reason: "Payment link expired before completion.",
    };
  }

  const now = params.nowMs ?? Date.now();
  if (params.expiresAtIso) {
    const expiryMs = new Date(params.expiresAtIso).getTime();
    if (Number.isFinite(expiryMs) && now > expiryMs) {
      return {
        outcome: "expired",
        paidAmountNpr: null,
        refId: params.check.refId,
        reason: "Payment link expired.",
      };
    }
  }

  return {
    outcome: "pending",
    paidAmountNpr: params.check.paidAmountNpr,
    refId: params.check.refId,
    reason: params.check.error || "Waiting for payment confirmation.",
  };
}

export async function verifyEsewaStatus(params: {
  transactionUuid: string;
  expectedAmountNpr: number;
  env?: PaymentGatewayEnv;
  fetchImpl?: typeof fetch;
}): Promise<GatewayCheckResult> {
  const cfg = getEsewaConfig(params.env);
  if (!cfg.configured) {
    return {
      provider: "esewa",
      gatewayStatus: "UNCONFIGURED",
      paidAmountNpr: null,
      refId: null,
      rawOk: false,
      error: "eSewa credentials not configured.",
    };
  }

  const totalAmount = formatEsewaAmount(params.expectedAmountNpr);
  const url = new URL(cfg.statusUrl);
  url.searchParams.set("product_code", cfg.productCode);
  url.searchParams.set("total_amount", totalAmount);
  url.searchParams.set("transaction_uuid", params.transactionUuid);

  try {
    const resp = await (params.fetchImpl || fetch)(url.toString(), {
      method: "GET",
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) {
      return {
        provider: "esewa",
        gatewayStatus: "PENDING",
        paidAmountNpr: null,
        refId: null,
        rawOk: false,
        error: `eSewa status check returned HTTP ${resp.status}`,
      };
    }
    const json = (await resp.json()) as Record<string, unknown>;
    const rawAmount = json.total_amount;
    const paidAmountNpr =
      rawAmount !== undefined && rawAmount !== null
        ? Number(String(rawAmount).replace(/,/g, "").trim())
        : NaN;

    return {
      provider: "esewa",
      gatewayStatus: typeof json.status === "string" ? json.status : "PENDING",
      paidAmountNpr: Number.isFinite(paidAmountNpr) ? paidAmountNpr : null,
      refId:
        typeof json.ref_id === "string" && json.ref_id.trim()
          ? json.ref_id.trim()
          : null,
      rawOk: true,
    };
  } catch (err) {
    return {
      provider: "esewa",
      gatewayStatus: "PENDING",
      paidAmountNpr: null,
      refId: null,
      rawOk: false,
      error: err instanceof Error ? err.message : "Network error checking eSewa",
    };
  }
}

export async function initiateKhaltiPayment(params: {
  amountNpr: number;
  purchaseOrderId: string;
  purchaseOrderName: string;
  returnUrl: string;
  websiteUrl: string;
  customerName?: string;
  customerPhone?: string;
  env?: PaymentGatewayEnv;
  fetchImpl?: typeof fetch;
}): Promise<{ pidx: string; paymentUrl: string }> {
  const cfg = getKhaltiConfig(params.env);
  if (!cfg.configured) {
    throw new Error(
      "Khalti secret key is not configured on the server (set KHALTI_SECRET_KEY in .env)."
    );
  }

  const amountPaisa = Math.round(Number(params.amountNpr) * 100);
  if (!Number.isFinite(amountPaisa) || amountPaisa < 1000) {
    throw new Error("Khalti payments must be at least NPR 10.");
  }

  const body: Record<string, unknown> = {
    return_url: params.returnUrl,
    website_url: params.websiteUrl,
    amount: amountPaisa,
    purchase_order_id: params.purchaseOrderId,
    purchase_order_name: params.purchaseOrderName.slice(0, 80),
  };

  if (params.customerName || params.customerPhone) {
    body.customer_info = {
      ...(params.customerName ? { name: params.customerName.slice(0, 60) } : {}),
      ...(params.customerPhone
        ? { phone: params.customerPhone.replace(/[^\d+]/g, "").slice(0, 20) }
        : {}),
    };
  }

  const resp = await (params.fetchImpl || fetch)(cfg.initiateUrl, {
    method: "POST",
    headers: {
      Authorization: `Key ${cfg.secretKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });

  const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok || typeof json.pidx !== "string" || typeof json.payment_url !== "string") {
    const detail =
      typeof json.detail === "string"
        ? json.detail
        : `Khalti initiate failed (HTTP ${resp.status})`;
    throw new Error(detail);
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(json.payment_url);
  } catch {
    throw new Error("Khalti returned an invalid payment URL.");
  }
  if (parsedUrl.protocol !== "https:" || !/\.khalti\.com$/i.test(parsedUrl.hostname)) {
    throw new Error("Khalti returned an unexpected payment host.");
  }

  return { pidx: json.pidx.trim(), paymentUrl: parsedUrl.toString() };
}

export async function verifyKhaltiPayment(params: {
  pidx: string;
  env?: PaymentGatewayEnv;
  fetchImpl?: typeof fetch;
}): Promise<GatewayCheckResult> {
  const cfg = getKhaltiConfig(params.env);
  if (!cfg.configured) {
    return {
      provider: "khalti",
      gatewayStatus: "UNCONFIGURED",
      paidAmountNpr: null,
      refId: null,
      rawOk: false,
      error: "Khalti secret key not configured.",
    };
  }

  try {
    const resp = await (params.fetchImpl || fetch)(cfg.lookupUrl, {
      method: "POST",
      headers: {
        Authorization: `Key ${cfg.secretKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ pidx: params.pidx }),
      signal: AbortSignal.timeout(10000),
    });

    if (!resp.ok) {
      return {
        provider: "khalti",
        gatewayStatus: "PENDING",
        paidAmountNpr: null,
        refId: null,
        rawOk: false,
        error: `Khalti lookup returned HTTP ${resp.status}`,
      };
    }

    const json = (await resp.json()) as Record<string, unknown>;
    const rawPaisa = Number(json.total_amount);
    const paidAmountNpr = Number.isFinite(rawPaisa)
      ? Math.round(rawPaisa) / 100
      : null;

    return {
      provider: "khalti",
      gatewayStatus: typeof json.status === "string" ? json.status : "Pending",
      paidAmountNpr,
      refId:
        typeof json.transaction_id === "string" && json.transaction_id.trim()
          ? json.transaction_id.trim()
          : typeof json.pidx === "string"
            ? json.pidx.trim()
            : params.pidx,
      rawOk: true,
    };
  } catch (err) {
    return {
      provider: "khalti",
      gatewayStatus: "PENDING",
      paidAmountNpr: null,
      refId: null,
      rawOk: false,
      error: err instanceof Error ? err.message : "Network error checking Khalti",
    };
  }
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
