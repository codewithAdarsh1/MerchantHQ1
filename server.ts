import "dotenv/config";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { attachLiveVoiceWebSocket } from "./server/live-voice.ts";
import {
  createAuthTokens,
  hashPassword,
  verifyPassword,
  verifyToken,
} from "./server/auth.ts";
import {
  formatBookkeepingCsv,
} from "./server/accounting.ts";
import {
  createOrConnectEvolutionInstance,
  fetchEvolutionConnectionState,
  getEvolutionConfig,
  getTenantInstanceName,
  logoutAndDeleteEvolutionInstance,
  parseEvolutionWebhookPayload,
  sendEvolutionMediaMessage,
  sendEvolutionTextMessage,
} from "./server/evolution.ts";
import { getAiProviderStatusSummary } from "./server/ai-providers.ts";
import {
  enhanceProductPhotoWithCloudflare,
  isCloudflareWorkersAiConfigured,
} from "./server/cloudflare-ai.ts";
import {
  getAvailableTtsProvider,
  isElevenLabsConfigured,
  synthesizeNaturalSpeech,
} from "./server/elevenlabs.ts";
import {
  buildAddItemPrompt,
  extractAddItemFieldsFromText,
  findInventoryItemByVoice,
  getMissingAddItemFields,
  mergeAddItemDraft,
  parseAddItemDraftReply,
  parseVoiceCommandRuleBased,
  type AddItemDraft,
  type VoiceCommandExecutionResult,
  type VoiceLang,
} from "./server/voice-commands.ts";
import {
  analyzeVoiceCameraImage,
  draftOwnerWhatsAppReply,
  generateCampaignCreative,
  generateWhatsAppOrderReply,
  getActiveModelName,
  interpretVoiceCommandWithAi,
  isAiConfigured,
  parseWhatsAppCustomerMessage,
  sanitizeWhatsAppReplyText,
  streamBusinessAgentReply,
  verifyPaymentScreenshot,
  type ChatToolExecutor,
  type ImageAttachmentInput,
} from "./server/gemini.ts";
import {
  buildMerchantQrPngBuffer,
  getActivePaymentMethodsList,
  isPaymentMethodEnabled,
  resolvePaymentQrDataUrl,
  resolvePaymentQrPngDataUrl,
} from "./server/payment-qr.ts";
import { buildCommercialAdPosterSvg } from "./server/poster-builder.ts";
import {
  buildStorefrontUrl,
  buildWhatsAppOrderLink,
  formatCampaignCaptionWithTagsAndLinks,
} from "./server/campaign-helpers.ts";
import { store } from "./server/store.ts";
import {
  buildCustomerPurchaseProfile,
  computeCartPricing,
  describeActiveStoreOffers,
  detectCustomComboIntent,
  detectDishOrGoalIntent,
  evaluatePersonalizedOffer,
  generateSmartRecommendations,
  isOfferInquiryIntent,
} from "./server/commerce-engine.ts";
import {
  applyItemRemovalsFromCart,
  evaluateRequestedItemsAgainstStock,
  findMatchingInventoryItem,
  formatQtyDisplay,
  formatWhatsAppDeterministicReply,
} from "./server/whatsapp-orders.ts";
import {
  buildLinkedInOAuthUrl,
  buildMetaOAuthUrl,
  createOAuthStateToken,
  decryptSecret,
  downloadWhatsAppCloudMedia,
  encryptSecret,
  exchangeLinkedInCodeAndFetchProfile,
  exchangeMetaCodeAndFetchAccounts,
  fetchWhatsAppCloudBusinessProfile,
  fetchWhatsAppCloudHealthStatus,
  getSocialProviderAvailability,
  parseWhatsAppCloudWebhookEvents,
  renderOAuthCallbackHtml,
  resolvePosterRasterBuffer,
  serializeSocialAccount,
  verifyMetaWebhookSignature,
  verifyOAuthStateToken,
  verifyTelegramBotChannel,
  verifyWhatsAppCloudCredentials,
} from "./server/social.ts";
import {
  dispatchTenantWhatsAppMessage,
  executeSocialPostJob,
  runDueSocialJobs,
} from "./server/social-runner.ts";
import {
  createOrConnectBaileysQR,
  disconnectBaileysSession,
  getBaileysConnectionStatus,
  resumePersistedBaileysSessions,
  sendBaileysMessage,
  setBaileysInboundHandler,
} from "./server/whatsapp-baileys.ts";
import {
  BUSINESS_CATEGORIES,
  SUPPORTED_CURRENCIES,
} from "./server/business-templates.ts";
import { analyzeBusinessWebsite } from "./server/website-analyzer.ts";
import {
  evaluateDeliveryZoneCoverage,
  normalizeLocationText,
  normalizeServiceLevelConfig,
  SERVICE_LEVEL_PRESETS,
} from "./server/service-level.ts";
import {
  buildEsewaPaymentFormFields,
  escapeHtmlAttr,
  evaluateGatewayVerification,
  getEsewaConfig,
  getGatewayPublicStatus,
  getKhaltiConfig,
  initiateKhaltiPayment,
  safeDecodeEsewaReturnData,
  verifyEsewaStatus,
  verifyKhaltiPayment,
} from "./server/payment-gateway.ts";
import type {
  AiReplyTone,
  AutomationRuleRecord,
  BusinessCategory,
  BusinessMemoryCategory,
  ChatActionResult,
  ChatMessageRecord,
  ConversationRecord,
  CustomerPurchaseProfile,
  ExtractedOffering,
  InventorySellMode,
  OnboardingStatus,
  OrderFulfillmentStatus,
  PaymentMethodSettings,
  PaymentVerificationResult,
  PersonalizedOffer,
  RecipeBundleSuggestion,
  ServiceLevelConfig,
  ServiceLevelTier,
  SocialPostJobRecord,
  StockPolicy,
  Tenant,
  WhatsAppOrderLine,
  WhatsAppOrderThread,
  WhatsAppState,
  WorkspaceInitMode,
} from "./server/types.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface AuthedRequest extends Request {
  tenant?: Tenant;
}

function serializeTenant(t: Tenant) {
  const businessProfile = store.getBusinessProfile(t.id);
  return {
    id: t.id,
    email: t.email,
    name: t.name,
    is_email_verified: t.is_email_verified,
    avatar_url: t.avatar_url,
    slug: t.slug,
    role: t.role,
    is_active: t.is_active,
    subscription_plan: t.subscription_plan,
    oauth_provider: t.oauth_provider,
    is_oauth_user: t.is_oauth_user,
    created_at: t.created_at,
    onboarding_status: businessProfile.onboarding_status,
    business_profile: businessProfile,
  };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ detail: "Not authenticated" });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload || payload.type !== "access") {
    res.status(401).json({ detail: "Invalid or expired token" });
    return;
  }
  const tenant = store.tenants.get(payload.sub);
  if (!tenant || !tenant.is_active) {
    res.status(401).json({ detail: "User not found or inactive" });
    return;
  }
  req.tenant = tenant;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.tenant?.is_admin) {
    res.status(403).json({ detail: "Admin access required" });
    return;
  }
  next();
}

async function dispatchInvoiceEmailToOwner(params: {
  ownerEmail: string;
  storeName: string;
  customerName: string;
  customerPhone: string;
  deliveryLocation: string;
  items: Array<{ name: string; unit: string; qty: number; unit_price: number; line_total: number }>;
  subtotal?: number;
  discountAmount?: number;
  discountCode?: string | null;
  totalDisplay: string;
  orderSummaryText: string;
}): Promise<{ sent: boolean; detail: string }> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail =
    process.env.RESEND_FROM_EMAIL?.trim() || "MerchantHQ <onboarding@resend.dev>";

  if (!resendKey) {
    return {
      sent: false,
      detail: `Saved to Owner Invoice Inbox (${params.ownerEmail}). Add RESEND_API_KEY in Secrets to also send external emails.`,
    };
  }

  const linesHtml = params.items
    .map(
      (i) =>
        `<tr><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">${i.name}</td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">${i.qty} ${i.unit}</td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">NPR ${i.unit_price}</td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right;">NPR ${i.line_total.toLocaleString()}</td></tr>`
    )
    .join("");

  const discountHtml =
    params.discountAmount && params.discountAmount > 0
      ? `<p style="font-size:13px;color:#047857;">Discount${params.discountCode ? ` (${params.discountCode})` : ""}: -NPR ${params.discountAmount.toLocaleString()}</p>`
      : "";

  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resendKey}`,
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [params.ownerEmail],
        subject: `New WhatsApp Order Invoice — ${params.customerName} (${params.totalDisplay})`,
        html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
          <h2>${params.storeName} — Confirmed WhatsApp Invoice</h2>
          <p><strong>Customer:</strong> ${params.customerName}<br/>
          <strong>Phone:</strong> ${params.customerPhone}<br/>
          <strong>Delivery Location:</strong> ${params.deliveryLocation}</p>
          <table style="width:100%;border-collapse:collapse;margin:16px 0;">
            <thead><tr style="background:#f8fafc;text-align:left;"><th style="padding:8px;">Item</th><th style="padding:8px;">Qty</th><th style="padding:8px;">Rate</th><th style="padding:8px;text-align:right;">Total</th></tr></thead>
            <tbody>${linesHtml}</tbody>
          </table>
          ${discountHtml}
          <p style="font-size:18px;font-weight:bold;">Total: ${params.totalDisplay}</p>
          <p style="color:#64748b;font-size:12px;">${params.orderSummaryText}</p>
        </div>`,
      }),
    });

    if (resp.ok) {
      return {
        sent: true,
        detail: `Invoice email sent to ${params.ownerEmail}`,
      };
    }
    return {
      sent: false,
      detail: `Saved to Owner Invoice Inbox (${params.ownerEmail}); external email provider returned ${resp.status}.`,
    };
  } catch {
    return {
      sent: false,
      detail: `Saved to Owner Invoice Inbox (${params.ownerEmail}); external email delivery could not connect.`,
    };
  }
}

function getCustomerProfileForThread(
  tenantId: string,
  thread: WhatsAppOrderThread
): CustomerPurchaseProfile {
  return buildCustomerPurchaseProfile({
    customerName: thread.customer_name,
    phone: thread.phone,
    invoices: store.getInvoices(tenantId),
    demandEvents: store.getDemandEvents(tenantId),
    threads: store.getWhatsAppThreads(tenantId),
  });
}

export async function processWhatsAppIncomingTurn(params: {
  tenantId: string;
  threadId: string;
  text: string;
  phoneOverride?: string;
  locationOverride?: string;
  image?: ImageAttachmentInput | null;
  screenshotVerifier?: typeof verifyPaymentScreenshot;
}) {
  const threads = store.getWhatsAppThreads(params.tenantId);
  const thread = threads.find((t) => t.id === params.threadId);
  if (!thread) return null;

  const inventory = store.getInventory(params.tenantId);
  const combos = store.getCombos(params.tenantId);
  const pendingBundle = thread.pending_bundle ?? null;
  const hasPendingBundle = Boolean(
    pendingBundle && pendingBundle.available_items.length > 0
  );
  const recentMessagesBeforeTurn = thread.messages.slice(-8);

  const prefs = store.getPreferences(params.tenantId);
  const discountsEnabled = prefs.auto_discounts_enabled !== false;
  const activePaymentMethods = getActivePaymentMethodsList(prefs);
  const hasImage = Boolean(params.image?.data && params.image?.mimeType);
  const imageDataUrl = hasImage
    ? `data:${params.image!.mimeType};base64,${params.image!.data}`
    : undefined;

  const customerProfile = getCustomerProfileForThread(params.tenantId, thread);
  const tenantProfile = store.getBusinessProfile(params.tenantId);
  const serviceLevel = normalizeServiceLevelConfig(
    tenantProfile.service_level,
    tenantProfile
  );
  let loadedSavedLocation: string | null = null;
  let locationNewlySaved = false;

  if (!thread.location.trim() && serviceLevel.auto_save_customer_location) {
    const resolvedSaved = store.resolveSavedLocationForContact(params.tenantId, {
      phone: params.phoneOverride || thread.phone,
      remoteJid: thread.remote_jid,
    });
    if (resolvedSaved?.location) {
      thread.location = resolvedSaved.location;
      loadedSavedLocation = resolvedSaved.location;
    }
  }

  const ownerEmail = store.getOwnerInvoiceEmail(params.tenantId);
  const tenant = store.tenants.get(params.tenantId);
  const storeName = tenant?.name || "MerchantHQ Store";

  // ---------------------------------------------------------------------------
  // Screenshot Payment Verification Turn (when customer uploads payment proof)
  // ---------------------------------------------------------------------------
  if (hasImage) {
    if (params.phoneOverride?.trim()) {
      thread.phone = params.phoneOverride.trim();
    }
    if (params.locationOverride?.trim()) {
      const normalizedOverride = normalizeLocationText(params.locationOverride);
      if (normalizedOverride) {
        thread.location = normalizedOverride;
        if (serviceLevel.auto_save_customer_location) {
          store.upsertSavedCustomerLocation(params.tenantId, {
            phone: thread.phone,
            remote_jid: thread.remote_jid,
            customer_name: thread.customer_name,
            location: normalizedOverride,
          });
        }
      }
    }

    store.appendWhatsAppMessage(params.tenantId, thread.id, {
      sender: "customer",
      text: params.text.trim() || "Payment screenshot",
      attachment_kind: "payment_screenshot",
      image_url: imageDataUrl,
    });

    if (thread.draft_items.length === 0) {
      const replyText = `Thanks for sending an image! Please tell me which groceries or items you'd like to order first so I can prepare your total and invoice.`;
      const aiMsg = store.appendWhatsAppMessage(params.tenantId, thread.id, {
        sender: "ai",
        text: replyText,
      });
      return {
        thread,
        ai_message: aiMsg,
        accepted: [],
        rejected: [],
        customer_profile: customerProfile,
        active_offer: null,
        finalized_invoice: null,
        payment_verification: null as PaymentVerificationResult | null,
        suggestions: store.getStockSuggestions(params.tenantId),
        inventory: store.getInventory(params.tenantId),
        intelligence: store.getBusinessIntelligence(params.tenantId),
      };
    }

    if (thread.status === "completed" && thread.invoice_id) {
      const existingInv =
        store.getInvoices(params.tenantId).find((i) => i.id === thread.invoice_id) ||
        null;
      const replyText = `Your order *${thread.invoice_id}* is already confirmed! Message any new items anytime to start a new order.`;
      const aiMsg = store.appendWhatsAppMessage(params.tenantId, thread.id, {
        sender: "ai",
        text: replyText,
        invoice_id: thread.invoice_id,
      });
      return {
        thread,
        ai_message: aiMsg,
        accepted: [],
        rejected: [],
        customer_profile: customerProfile,
        active_offer: null,
        finalized_invoice: existingInv,
        payment_verification: null as PaymentVerificationResult | null,
        suggestions: store.getStockSuggestions(params.tenantId),
        inventory: store.getInventory(params.tenantId),
        intelligence: store.getBusinessIntelligence(params.tenantId),
      };
    }

    const pricing = computeCartPricing({
      draftItems: thread.draft_items,
      appliedOffer: thread.applied_offer,
    });
    const expectedMethod =
      thread.selected_payment_method &&
      thread.selected_payment_method !== "COD"
        ? thread.selected_payment_method
        : null;
    const accountHint =
      expectedMethod === "Khalti"
        ? prefs.payment_methods?.khalti_account_label
        : prefs.payment_methods?.esewa_account_label;

    const verifier = params.screenshotVerifier || verifyPaymentScreenshot;
    const verification: PaymentVerificationResult = await verifier({
      image: params.image!,
      expectedAmountNpr: pricing.total,
      expectedMethod,
      merchantAccountLabel: accountHint,
      activeOnlineMethods: activePaymentMethods.filter((m) => m !== "COD"),
    });

    if (verification.verified) {
      const resolvedMethod =
        /khalti/i.test(verification.method)
          ? "Khalti"
          : /esewa/i.test(verification.method)
            ? "eSewa"
            : expectedMethod || "eSewa";

      if (thread.phone.trim() && thread.location.trim()) {
        const emailOutcome = await dispatchInvoiceEmailToOwner({
          ownerEmail,
          storeName,
          customerName: thread.customer_name,
          customerPhone: thread.phone,
          deliveryLocation: thread.location,
          items: thread.draft_items,
          subtotal: pricing.subtotal,
          discountAmount: pricing.discountAmount,
          discountCode: thread.applied_offer?.code || null,
          totalDisplay: `NPR ${pricing.total.toLocaleString()}`,
          orderSummaryText: `Paid & Verified via ${resolvedMethod}${verification.reference_id ? ` (Ref: ${verification.reference_id})` : ""}`,
        });

        const finalized = store.finalizeWhatsAppOrderThread(
          params.tenantId,
          thread.id,
          emailOutcome,
          resolvedMethod,
          {
            paymentVerified: true,
            paymentReference: verification.reference_id,
          }
        );

        const refNote = verification.reference_id
          ? ` (Ref: ${verification.reference_id})`
          : "";
        const aiText = finalized
          ? `*Payment Verified & Order Confirmed — ${finalized.invoice.id}*\n• *Paid:* NPR ${pricing.total.toLocaleString()} via ${resolvedMethod}${refNote}\n• *Delivery:* ${thread.phone} · ${thread.location}\n\nYour purchase invoice is attached below.`
          : `Payment verified!`;

        const aiMsg = store.appendWhatsAppMessage(params.tenantId, thread.id, {
          sender: "ai",
          text: aiText,
          order_total_npr: pricing.total,
          invoice_id: finalized?.invoice.id,
          attachment_kind: finalized ? "invoice" : undefined,
          payment_method: resolvedMethod,
          payment_verification: verification,
        });

        return {
          thread,
          ai_message: aiMsg,
          accepted: [],
          rejected: [],
          customer_profile: customerProfile,
          active_offer: null,
          finalized_invoice: finalized?.invoice || null,
          payment_verification: verification,
          suggestions: store.getStockSuggestions(params.tenantId),
          inventory: store.getInventory(params.tenantId),
          intelligence: store.getBusinessIntelligence(params.tenantId),
        };
      }

      store.setThreadPaymentState(params.tenantId, thread.id, {
        selected_payment_method: resolvedMethod,
        payment_status: "verified",
        verified_payment_ref: verification.reference_id,
        status: "awaiting_details",
      });

      const missing = [
        !thread.phone.trim() ? "phone number" : "",
        !thread.location.trim() ? "delivery location" : "",
      ]
        .filter(Boolean)
        .join(" and ");

      const aiMsg = store.appendWhatsAppMessage(params.tenantId, thread.id, {
        sender: "ai",
        text: `*Payment Verified!* (*NPR ${pricing.total.toLocaleString()}* via ${resolvedMethod})\nPlease share your ${missing} so I can generate and send your purchase invoice right away.`,
        order_total_npr: pricing.total,
        payment_method: resolvedMethod,
        payment_verification: verification,
      });

      return {
        thread,
        ai_message: aiMsg,
        accepted: [],
        rejected: [],
        customer_profile: customerProfile,
        active_offer: null,
        finalized_invoice: null,
        payment_verification: verification,
        suggestions: store.getStockSuggestions(params.tenantId),
        inventory: store.getInventory(params.tenantId),
        intelligence: store.getBusinessIntelligence(params.tenantId),
      };
    }

    // Verification failed or wrong amount
    store.setThreadPaymentState(params.tenantId, thread.id, {
      payment_status: "awaiting_screenshot",
      status: "awaiting_details",
    });

    const aiMsg = store.appendWhatsAppMessage(params.tenantId, thread.id, {
      sender: "ai",
      text: `I couldn't confirm this payment screenshot yet: ${verification.reason}\n• *Expected:* NPR ${pricing.total.toLocaleString()}${expectedMethod ? ` via ${expectedMethod}` : ""}\n\n*Next Step:* Reply with a clear payment confirmation screenshot showing the completed amount.`,
      order_total_npr: pricing.total,
      payment_method: expectedMethod || undefined,
      payment_verification: verification,
    });

    return {
      thread,
      ai_message: aiMsg,
      accepted: [],
      rejected: [],
      customer_profile: customerProfile,
      active_offer: null,
      finalized_invoice: null,
      payment_verification: verification,
      suggestions: store.getStockSuggestions(params.tenantId),
      inventory: store.getInventory(params.tenantId),
      intelligence: store.getBusinessIntelligence(params.tenantId),
    };
  }

  const intent = await parseWhatsAppCustomerMessage({
    message: params.text,
    inventory,
    combos,
    businessProfile: tenantProfile,
    hasPendingBundle,
    pendingBundleDish: pendingBundle?.dish_name || null,
    draftItems: thread.draft_items,
    recentMessages: recentMessagesBeforeTurn,
  });

  const wasAlreadyCompleted =
    thread.status === "completed" && Boolean(thread.invoice_id);

  // Prevent old completed/invoiced cart items from leaking into a brand new order!
  const startingNewOrder =
    wasAlreadyCompleted &&
    (intent.items.length > 0 ||
      Boolean(intent.dishOrGoal) ||
      (intent.confirmSuggestedBundle && hasPendingBundle));
  if (startingNewOrder) {
    store.resetThreadDraftForNewOrder(params.tenantId, thread.id);
  }

  if (params.phoneOverride?.trim()) {
    thread.phone = params.phoneOverride.trim();
  } else if (intent.phone) {
    thread.phone = intent.phone;
  }

  const incomingLocationRaw = params.locationOverride?.trim()
    ? params.locationOverride.trim()
    : intent.location || "";
  if (incomingLocationRaw) {
    const normalizedLoc = normalizeLocationText(incomingLocationRaw);
    if (normalizedLoc) {
      if (normalizedLoc.toLowerCase() !== thread.location.trim().toLowerCase()) {
        locationNewlySaved = true;
      }
      thread.location = normalizedLoc;
      if (serviceLevel.auto_save_customer_location) {
        store.upsertSavedCustomerLocation(params.tenantId, {
          phone: thread.phone,
          remote_jid: thread.remote_jid,
          customer_name: thread.customer_name,
          location: normalizedLoc,
        });
      }
    }
  } else if (!thread.location.trim() && serviceLevel.auto_save_customer_location) {
    const resolvedSaved = store.resolveSavedLocationForContact(params.tenantId, {
      phone: thread.phone,
      remoteJid: thread.remote_jid,
    });
    if (resolvedSaved?.location) {
      thread.location = resolvedSaved.location;
      loadedSavedLocation = resolvedSaved.location;
    }
  }

  const deliveryCoverage = thread.location.trim()
    ? evaluateDeliveryZoneCoverage({
        customerLocation: thread.location,
        businessProfile: tenantProfile,
      })
    : null;

  store.appendWhatsAppMessage(params.tenantId, thread.id, {
    sender: "customer",
    text: params.text,
  });

  // Self-service order cancellation (inspired by agentic-backend Inventory/Payment agents)
  if (intent.isOrderCancellation) {
    const cancelOutcome = store.cancelOrderFromWhatsApp(params.tenantId, {
      orderIdOrInvoiceId: intent.orderIdLookup,
      phone: thread.phone,
      threadId: thread.id,
      threadOrderId: thread.order_id,
      threadInvoiceId: thread.invoice_id,
    });

    let cancelReply: string;
    if (cancelOutcome.ok && cancelOutcome.order) {
      const restoredSummary =
        cancelOutcome.restored_items && cancelOutcome.restored_items.length > 0
          ? cancelOutcome.restored_items
              .map((r) => `${formatQtyDisplay(r.qty)}${r.unit} ${r.name}`)
              .join(", ")
          : "ordered items";
      cancelReply = `Your order *${cancelOutcome.order.id}* (${cancelOutcome.order.amount_display}) has been *cancelled* and ${restoredSummary} returned to store stock.\n\nReply with new items anytime if you'd like to place a fresh order.`;
    } else if (cancelOutcome.reason === "already_delivered" && cancelOutcome.order) {
      cancelReply = `Order *${cancelOutcome.order.id}* has already been *delivered*, so it cannot be cancelled automatically. Reply here and our store team will assist you directly.`;
    } else if (cancelOutcome.reason === "already_cancelled" && cancelOutcome.order) {
      cancelReply = `Order *${cancelOutcome.order.id}* is already marked as *Cancelled*. Message any items you'd like to reorder anytime.`;
    } else if (thread.draft_items.length > 0 && !intent.orderIdLookup) {
      thread.draft_items = [];
      thread.pending_bundle = null;
      thread.applied_offer = null;
      thread.selected_payment_method = null;
      thread.payment_status = "unselected";
      thread.status = "active";
      store.saveToDisk();
      cancelReply = `I've cleared your current draft cart. Let me know anytime if you'd like to start a fresh order.`;
    } else {
      cancelReply = `I couldn't find an active order${intent.orderIdLookup ? ` matching *${intent.orderIdLookup}*` : ""}. Please share your Order ID (e.g. ORD-1041) and I'll check or cancel it right away.`;
    }

    const aiMsg = store.appendWhatsAppMessage(params.tenantId, thread.id, {
      sender: "ai",
      text: cancelReply,
    });
    return {
      thread,
      ai_message: aiMsg,
      accepted: [],
      rejected: [],
      customer_profile: customerProfile,
      active_offer: null,
      finalized_invoice: null,
      suggestions: store.getStockSuggestions(params.tenantId),
      inventory: store.getInventory(params.tenantId),
      intelligence: store.getBusinessIntelligence(params.tenantId),
    };
  }

  // Real-time order status tracking lookup
  if (intent.isOrderStatusQuery) {
    const found = store.findOrderForWhatsAppCustomer(params.tenantId, {
      orderIdOrInvoiceId: intent.orderIdLookup,
      phone: thread.phone,
      threadOrderId: thread.order_id,
      threadInvoiceId: thread.invoice_id,
    });

    let statusReply: string;
    if (found) {
      const stageRaw =
        found.order.fulfillment_status ||
        (found.order.status === "Completed" ? "delivered" : "new");
      const stageLabel =
        stageRaw === "new"
          ? "Confirmed & Preparing"
          : stageRaw === "packed"
            ? "Packed & Ready"
            : stageRaw === "dispatched"
              ? "Out for Delivery"
              : stageRaw === "delivered"
                ? "Delivered"
                : "Cancelled";
      const itemsLine = found.order.items_summary
        ? `\n• *Items:* ${found.order.items_summary}`
        : "";
      const invoicePart = found.invoice ? ` · Invoice ${found.invoice.id}` : "";
      statusReply = `*Order Status — ${found.order.id}*\n• *Fulfillment:* ${stageLabel}\n• *Payment:* ${found.order.status} via ${found.order.method} (${found.order.amount_display})${invoicePart}${itemsLine}`;
    } else {
      statusReply = `I couldn't locate an order${intent.orderIdLookup ? ` for *${intent.orderIdLookup}*` : ""} yet. Please reply with your Order ID (like ORD-1041) so I can check it for you.`;
    }

    const aiMsg = store.appendWhatsAppMessage(params.tenantId, thread.id, {
      sender: "ai",
      text: statusReply,
    });
    return {
      thread,
      ai_message: aiMsg,
      accepted: [],
      rejected: [],
      customer_profile: customerProfile,
      active_offer: null,
      finalized_invoice: found?.invoice || null,
      suggestions: store.getStockSuggestions(params.tenantId),
      inventory: store.getInventory(params.tenantId),
      intelligence: store.getBusinessIntelligence(params.tenantId),
    };
  }

  // Product photo lookup without hallucinating URLs
  if (intent.mediaRequestItemName && intent.items.length === 0) {
    const invItem = findMatchingInventoryItem(intent.mediaRequestItemName, inventory);
    const matchingPoster = invItem
      ? Array.from(store.posters.values()).find(
          (p) =>
            p.tenant_id === params.tenantId &&
            (p.image_caption || "").toLowerCase().includes(invItem.name.toLowerCase())
        )
      : undefined;
    const realImageUrl = invItem?.image_url || matchingPoster?.image_url || undefined;

    const replyText = invItem
      ? realImageUrl
        ? `Here is *${invItem.name}* (*NPR ${invItem.price.toLocaleString()}* / ${invItem.unit}, ${invItem.stock_qty > 0 ? `${invItem.stock_qty} ${invItem.unit} in stock` : "currently out of stock"}). Let me know how much you'd like to order!`
        : `*${invItem.name}* is *NPR ${invItem.price.toLocaleString()}* per ${invItem.unit} (${invItem.stock_qty > 0 ? `${invItem.stock_qty} ${invItem.unit} in stock` : "currently out of stock"}). We haven't uploaded a photo for this item yet, but let me know if you'd like to add it to your order!`
      : `I couldn't find that item in our catalog right now. Tell me which grocery item you're looking for and I'll check price & availability.`;

    const aiMsg = store.appendWhatsAppMessage(params.tenantId, thread.id, {
      sender: "ai",
      text: replyText,
      ...(realImageUrl
        ? {
            attachment_kind: "product_image" as const,
            image_url: realImageUrl,
          }
        : {}),
    });
    return {
      thread,
      ai_message: aiMsg,
      accepted: [],
      rejected: [],
      customer_profile: customerProfile,
      active_offer: null,
      finalized_invoice: null,
      suggestions: store.getStockSuggestions(params.tenantId),
      inventory: store.getInventory(params.tenantId),
      intelligence: store.getBusinessIntelligence(params.tenantId),
    };
  }

  // If payment was already verified and customer just supplied phone/location, finalize immediately
  if (
    !wasAlreadyCompleted &&
    thread.payment_status === "verified" &&
    thread.draft_items.length > 0 &&
    thread.phone.trim() &&
    thread.location.trim()
  ) {
    const pricing = computeCartPricing({
      draftItems: thread.draft_items,
      appliedOffer: thread.applied_offer,
    });
    const verifiedMethod = thread.selected_payment_method || "eSewa";
    const emailOutcome = await dispatchInvoiceEmailToOwner({
      ownerEmail,
      storeName,
      customerName: thread.customer_name,
      customerPhone: thread.phone,
      deliveryLocation: thread.location,
      items: thread.draft_items,
      subtotal: pricing.subtotal,
      discountAmount: pricing.discountAmount,
      discountCode: thread.applied_offer?.code || null,
      totalDisplay: `NPR ${pricing.total.toLocaleString()}`,
      orderSummaryText: `Paid & Verified via ${verifiedMethod}${thread.verified_payment_ref ? ` (Ref: ${thread.verified_payment_ref})` : ""}`,
    });
    const finalized = store.finalizeWhatsAppOrderThread(
      params.tenantId,
      thread.id,
      emailOutcome,
      verifiedMethod,
      {
        paymentVerified: true,
        paymentReference: thread.verified_payment_ref,
      }
    );
    const aiMsg = store.appendWhatsAppMessage(params.tenantId, thread.id, {
      sender: "ai",
      text: finalized
        ? `*Order Confirmed — ${finalized.invoice.id}*\n• *Paid:* NPR ${pricing.total.toLocaleString()} via ${verifiedMethod}\n• *Delivery:* ${thread.phone} · ${thread.location}\n\nYour purchase invoice is attached below.`
        : "Order confirmed!",
      order_total_npr: pricing.total,
      invoice_id: finalized?.invoice.id,
      attachment_kind: finalized ? "invoice" : undefined,
      payment_method: verifiedMethod,
    });
    return {
      thread,
      ai_message: aiMsg,
      accepted: [],
      rejected: [],
      customer_profile: customerProfile,
      active_offer: null,
      finalized_invoice: finalized?.invoice || null,
      suggestions: store.getStockSuggestions(params.tenantId),
      inventory: store.getInventory(params.tenantId),
      intelligence: store.getBusinessIntelligence(params.tenantId),
    };
  }

  let acceptedLines: WhatsAppOrderLine[] = [];
  let removedLines: WhatsAppOrderLine[] = [];
  let rejectedLines = [] as ReturnType<
    typeof evaluateRequestedItemsAgainstStock
  >["rejected"];
  let suggestedBundle: RecipeBundleSuggestion | null = null;
  let offerJustApplied = false;

  if (intent.declineSuggestion && pendingBundle) {
    thread.pending_bundle = null;
  }

  if (intent.confirmSuggestedBundle && pendingBundle) {
    const bundleOutcome = store.confirmBundleInThread(
      params.tenantId,
      thread.id,
      pendingBundle.available_items
    );
    if (bundleOutcome) {
      acceptedLines = bundleOutcome.added;
      for (const acc of acceptedLines) {
        store.recordDemandEvent(params.tenantId, {
          item_id: acc.item_id,
          item_name: acc.name,
          unit: acc.unit,
          qty: acc.qty,
          unit_price: acc.unit_price,
          npr_value: acc.line_total,
          outcome: "accepted",
          customer_name: thread.customer_name,
          location: thread.location,
          channel: "whatsapp",
        });
      }
    }
  } else {
    if (
      intent.removeItems &&
      intent.removeItems.length > 0 &&
      thread.draft_items.length > 0
    ) {
      const remOutcome = applyItemRemovalsFromCart({
        removals: intent.removeItems,
        draftItems: thread.draft_items,
        inventory,
      });
      thread.draft_items = remOutcome.updatedDraftItems;
      removedLines = remOutcome.removed;
    }

    if (intent.items.length > 0) {
      thread.pending_bundle = null;
      const evaluation = evaluateRequestedItemsAgainstStock({
        requestedItems: intent.items,
        inventory,
        existingDraftItems: thread.draft_items,
        mutateDemandMetrics: true,
      });

      thread.draft_items = evaluation.updatedDraftItems;
      acceptedLines = evaluation.accepted;
      rejectedLines = evaluation.rejected;

      // Clear previously rejected requests that were now fulfilled, and deduplicate rejected items
      if (evaluation.accepted.length > 0 && thread.rejected_items.length > 0) {
        const acceptedNames = new Set(
          evaluation.accepted.map((a) => a.name.toLowerCase())
        );
        thread.rejected_items = thread.rejected_items.filter(
          (r) => !acceptedNames.has(r.requested_name.toLowerCase())
        );
      }
      if (evaluation.rejected.length > 0) {
        const mergedRejected = [...thread.rejected_items];
        for (const rej of evaluation.rejected) {
          const idx = mergedRejected.findIndex(
            (r) =>
              r.requested_name.toLowerCase() ===
              rej.requested_name.toLowerCase()
          );
          if (idx >= 0) {
            mergedRejected[idx] = rej;
          } else {
            mergedRejected.push(rej);
          }
        }
        thread.rejected_items = mergedRejected;
      }

      for (const acc of evaluation.accepted) {
        store.recordDemandEvent(params.tenantId, {
          item_id: acc.item_id,
          item_name: acc.name,
          unit: acc.unit,
          qty: acc.qty,
          unit_price: acc.unit_price,
          npr_value: acc.line_total,
          outcome: "accepted",
          customer_name: thread.customer_name,
          location: thread.location,
          channel: "whatsapp",
        });
      }
      for (const rej of evaluation.rejected) {
        if (rej.rejection_type === "pack_size") {
          continue;
        }
        const invItem = findMatchingInventoryItem(rej.requested_name, inventory);
        const unitPrice = invItem?.price || 100;
        store.recordDemandEvent(params.tenantId, {
          item_id: invItem?.id || null,
          item_name: invItem?.name || rej.requested_name,
          unit: invItem?.unit || rej.unit,
          qty: rej.requested_qty,
          unit_price: unitPrice,
          npr_value: Math.round(rej.requested_qty * unitPrice * 100) / 100,
          outcome: "missed",
          customer_name: thread.customer_name,
          location: thread.location,
          channel: "whatsapp",
        });
      }
    } else if (
      !intent.declineSuggestion &&
      (intent.dishOrGoal || combos.some((c) => c.active))
    ) {
      suggestedBundle =
        (intent.dishOrGoal
          ? detectDishOrGoalIntent(params.text, inventory) ||
            detectDishOrGoalIntent(intent.dishOrGoal, inventory)
          : null) ||
        detectCustomComboIntent(params.text, combos, inventory) ||
        (intent.dishOrGoal
          ? detectCustomComboIntent(intent.dishOrGoal, combos, inventory)
          : null);
      if (suggestedBundle) {
        thread.pending_bundle = suggestedBundle;
        for (const missing of suggestedBundle.missing_ingredients) {
          const invItem = findMatchingInventoryItem(missing.name, inventory);
          if (invItem) {
            invItem.missed_request_count += 1;
            invItem.missed_qty += 1;
            store.recordDemandEvent(params.tenantId, {
              item_id: invItem.id,
              item_name: invItem.name,
              unit: invItem.unit,
              qty: 1,
              unit_price: invItem.price,
              npr_value: invItem.price,
              outcome: "missed",
              customer_name: thread.customer_name,
              location: thread.location,
              channel: "whatsapp",
            });
          }
        }
      }
    }
  }

  // If the thread is already confirmed and customer did NOT start a new order,
  // answer payment/status/catalog/greeting questions without re-finalizing a duplicate invoice!
  if (wasAlreadyCompleted && !startingNewOrder && thread.invoice_id) {
    let confirmedInv = store
      .getInvoices(params.tenantId)
      .find((i) => i.id === thread.invoice_id);
    if (
      intent.preferredPaymentMethod &&
      isPaymentMethodEnabled(prefs, intent.preferredPaymentMethod)
    ) {
      confirmedInv =
        store.updateConfirmedInvoicePaymentMethod(
          params.tenantId,
          thread.id,
          intent.preferredPaymentMethod
        ) || confirmedInv;
    }
    const pricing = computeCartPricing({
      draftItems: thread.draft_items,
      appliedOffer: thread.applied_offer,
    });
    const fallbackReply = formatWhatsAppDeterministicReply({
      customerName: thread.customer_name,
      customerMessage: params.text,
      inventory,
      combos,
      accepted: [],
      rejected: [],
      draftItems: thread.draft_items,
      phone: thread.phone,
      location: thread.location,
      isDone: false,
      alreadyCompletedInvoiceId: thread.invoice_id,
      completedPaymentMethod: confirmedInv?.payment_method || "COD",
      isPaymentQuestion: intent.isPaymentQuestion,
      preferredPaymentMethod: intent.preferredPaymentMethod,
      activePaymentMethods,
      isCatalogInquiry: intent.isCatalogInquiry,
      isGreeting: intent.isGreeting,
      ownerEmail,
      appliedOffer: thread.applied_offer,
      currency: tenantProfile.currency,
    });
    const aiReplyText = await generateWhatsAppOrderReply({
      storeName: tenantProfile.business_name || storeName,
      businessProfile: tenantProfile,
      customerName: thread.customer_name,
      customerMessage: params.text,
      inventory,
      combos,
      recentMessages: recentMessagesBeforeTurn,
      accepted: [],
      rejected: [],
      draftItems: thread.draft_items,
      phone: thread.phone,
      location: thread.location,
      isDone: false,
      alreadyCompletedInvoiceId: thread.invoice_id,
      completedPaymentMethod: confirmedInv?.payment_method || "COD",
      isPaymentQuestion: intent.isPaymentQuestion,
      preferredPaymentMethod: intent.preferredPaymentMethod,
      activePaymentMethods,
      isCatalogInquiry: intent.isCatalogInquiry,
      isGreeting: intent.isGreeting,
      ownerEmail,
      customerProfile,
      appliedOffer: thread.applied_offer,
      discountAmount: pricing.discountAmount,
      fallbackText: fallbackReply,
    });
    const aiMsg = store.appendWhatsAppMessage(params.tenantId, thread.id, {
      sender: "ai",
      text: aiReplyText,
      invoice_id: thread.invoice_id,
    });
    return {
      thread,
      ai_message: aiMsg,
      accepted: [],
      rejected: [],
      customer_profile: customerProfile,
      active_offer: null,
      finalized_invoice: null,
      payment_verification: null as PaymentVerificationResult | null,
      suggestions: store.getStockSuggestions(params.tenantId),
      inventory: store.getInventory(params.tenantId),
      intelligence: store.getBusinessIntelligence(params.tenantId),
    };
  }

  if (
    discountsEnabled &&
    intent.applyOffer &&
    !thread.applied_offer &&
    thread.draft_items.length > 0
  ) {
    const candidateOffer = evaluatePersonalizedOffer({
      thread,
      draftItems: thread.draft_items,
      customerProfile,
      forceShow: true,
      discountsEnabled,
      discountRule: prefs,
    });
    if (candidateOffer) {
      store.applyOfferToThread(params.tenantId, thread.id, candidateOffer);
      offerJustApplied = true;
    }
  } else if (thread.applied_offer) {
    if (!discountsEnabled) {
      store.applyOfferToThread(params.tenantId, thread.id, null);
    } else {
      store.applyOfferToThread(params.tenantId, thread.id, thread.applied_offer);
    }
  }

  let finalizedInvoiceId: string | undefined;
  let awaitingQrPaymentMethod: "eSewa" | "Khalti" | null = null;
  let qrImageUrl: string | undefined;
  let qrAccountLabel: string | null = null;
  let disabledPaymentMethodRequested: string | null = null;

  const pricing = computeCartPricing({
    draftItems: thread.draft_items,
    appliedOffer: thread.applied_offer,
  });

  // Evaluate payment selection / checkout triggers
  const namedMethod = intent.preferredPaymentMethod;
  const onlineWalletMethods = activePaymentMethods.filter(
    (m): m is "eSewa" | "Khalti" => m === "eSewa" || m === "Khalti"
  );
  const inferredQrMethod: "eSewa" | "Khalti" | null =
    !namedMethod && intent.isQrRequest && thread.draft_items.length > 0
      ? thread.selected_payment_method === "eSewa" ||
        thread.selected_payment_method === "Khalti"
        ? isPaymentMethodEnabled(prefs, thread.selected_payment_method)
          ? thread.selected_payment_method
          : null
        : onlineWalletMethods.length === 1
          ? onlineWalletMethods[0]
          : null
      : null;

  const effectivePaymentMethod = namedMethod || inferredQrMethod;
  const isSelectingPaymentMethod =
    Boolean(effectivePaymentMethod) &&
    (Boolean(intent.isQrRequest) || !intent.isPaymentQuestion) &&
    thread.draft_items.length > 0;

  if (
    isSelectingPaymentMethod &&
    effectivePaymentMethod &&
    !isPaymentMethodEnabled(prefs, effectivePaymentMethod)
  ) {
    disabledPaymentMethodRequested = effectivePaymentMethod;
  } else if (
    (intent.isDone || isSelectingPaymentMethod) &&
    thread.draft_items.length > 0 &&
    !intent.confirmSuggestedBundle
  ) {
    let targetMethod: string | null = null;
    if (effectivePaymentMethod && isPaymentMethodEnabled(prefs, effectivePaymentMethod)) {
      targetMethod = effectivePaymentMethod;
    } else if (
      thread.selected_payment_method &&
      isPaymentMethodEnabled(prefs, thread.selected_payment_method)
    ) {
      targetMethod = thread.selected_payment_method;
    } else if (activePaymentMethods.includes("COD")) {
      targetMethod = "COD";
    } else if (activePaymentMethods.length === 1) {
      targetMethod = activePaymentMethods[0];
    }

    if (targetMethod === "eSewa" || targetMethod === "Khalti") {
      if (thread.phone.trim() && thread.location.trim()) {
        awaitingQrPaymentMethod = targetMethod;
        store.setThreadPaymentState(params.tenantId, thread.id, {
          selected_payment_method: targetMethod,
          payment_status: "awaiting_screenshot",
          status: "awaiting_details",
        });
        const qr = await resolvePaymentQrPngDataUrl({
          prefs,
          provider: targetMethod,
          storeName,
          amountNpr: pricing.total,
        });
        qrImageUrl = qr.imageUrl;
        qrAccountLabel = qr.accountLabel;
      } else {
        store.setThreadPaymentState(params.tenantId, thread.id, {
          selected_payment_method: targetMethod,
          status: "awaiting_details",
        });
      }
    } else if (targetMethod === "COD" && (intent.isDone || isSelectingPaymentMethod)) {
      if (thread.phone.trim() && thread.location.trim()) {
        const emailOutcome = await dispatchInvoiceEmailToOwner({
          ownerEmail,
          storeName,
          customerName: thread.customer_name,
          customerPhone: thread.phone,
          deliveryLocation: thread.location,
          items: thread.draft_items,
          subtotal: pricing.subtotal,
          discountAmount: pricing.discountAmount,
          discountCode: thread.applied_offer?.code || null,
          totalDisplay: `NPR ${pricing.total.toLocaleString()}`,
          orderSummaryText: `Confirmed via WhatsApp Order Desk (COD)`,
        });
        const finalized = store.finalizeWhatsAppOrderThread(
          params.tenantId,
          thread.id,
          emailOutcome,
          "COD"
        );
        if (finalized) {
          finalizedInvoiceId = finalized.invoice.id;
        }
      } else {
        thread.status = "awaiting_details";
      }
    } else if (!targetMethod) {
      // COD disabled and multiple online methods enabled without specific choice
      thread.status = "awaiting_details";
    }
  } else if (
    thread.status === "completed" &&
    (acceptedLines.length > 0 || suggestedBundle)
  ) {
    thread.status = "active";
  }

  const businessIntel = store.getBusinessIntelligence(params.tenantId);
  const onlyPackSizeReject =
    acceptedLines.length === 0 &&
    rejectedLines.length > 0 &&
    rejectedLines.every((r) => r.rejection_type === "pack_size");
  const shouldSuggestAddons =
    !finalizedInvoiceId &&
    !awaitingQrPaymentMethod &&
    !disabledPaymentMethodRequested &&
    !intent.isGreeting &&
    !intent.declineSuggestion &&
    !intent.isOfferInquiry &&
    !intent.isQrRequest &&
    !onlyPackSizeReject &&
    (acceptedLines.length > 0 ||
      rejectedLines.length > 0 ||
      Boolean(
        intent.isCatalogInquiry && !suggestedBundle && acceptedLines.length === 0
      ));

  const recommendedItems = shouldSuggestAddons
    ? generateSmartRecommendations({
        inventory,
        draftItems: thread.draft_items,
        rejectedItems: rejectedLines,
        customerProfile,
        businessIntel,
        suggestedBundle,
        limit: rejectedLines.length > 0 ? 3 : 2,
      })
    : [];

  const isOfferQuestion =
    Boolean(intent.isOfferInquiry) || isOfferInquiryIntent(params.text);
  const storeOfferSummary = describeActiveStoreOffers({
    prefs,
    customerProfile,
    combos,
    currency: tenantProfile.currency,
  });

  const personalizedOffer =
    finalizedInvoiceId ||
    awaitingQrPaymentMethod ||
    !discountsEnabled ||
    thread.draft_items.length === 0 ||
    intent.isGreeting ||
    intent.declineSuggestion
      ? null
      : evaluatePersonalizedOffer({
          thread,
          draftItems: thread.draft_items,
          customerProfile,
          forceShow: isOfferQuestion,
          discountsEnabled,
          discountRule: prefs,
        });

  if (personalizedOffer && !thread.applied_offer) {
    thread.last_offer_shown_at = new Date().toISOString();
  }

  const fallbackReply = formatWhatsAppDeterministicReply({
    customerName: thread.customer_name,
    customerMessage: params.text,
    inventory,
    combos,
    accepted: acceptedLines,
    rejected: rejectedLines,
    removedItems: removedLines,
    draftItems: thread.draft_items,
    phone: thread.phone,
    location: thread.location,
    isDone: intent.isDone,
    finalizedInvoiceId,
    isPaymentQuestion: intent.isPaymentQuestion,
    isQrRequest: intent.isQrRequest,
    isOfferInquiry: isOfferQuestion,
    activeOfferBullets: storeOfferSummary.bullets,
    preferredPaymentMethod: effectivePaymentMethod || intent.preferredPaymentMethod,
    activePaymentMethods,
    awaitingQrPaymentMethod,
    paymentQrAccountLabel: qrAccountLabel,
    disabledPaymentMethodRequested,
    isCatalogInquiry: intent.isCatalogInquiry,
    isGreeting: intent.isGreeting,
    declineSuggestion: intent.declineSuggestion,
    ownerEmail,
    suggestedBundle,
    recommendedItems,
    personalizedOffer,
    appliedOffer: thread.applied_offer,
    offerJustApplied,
    currency: tenantProfile.currency,
    isSavedLocationQuery: intent.isSavedLocationQuery,
    locationNewlySaved,
    loadedSavedLocation,
    autoSaveCustomerLocation: serviceLevel.auto_save_customer_location,
    deliveryCoverage,
  });

  const activeCurrency = tenantProfile.currency || "NPR";
  const availableAlternatives = recommendedItems.map(
    (r) => `${r.name} (${activeCurrency} ${r.discounted_price || r.unit_price}/${r.unit})`
  );

  const isPureSavedLocationCheck =
    Boolean(intent.isSavedLocationQuery) &&
    acceptedLines.length === 0 &&
    rejectedLines.length === 0 &&
    !finalizedInvoiceId &&
    !intent.isDone;

  const aiReplyText = isPureSavedLocationCheck
    ? sanitizeWhatsAppReplyText(fallbackReply)
    : await generateWhatsAppOrderReply({
        storeName: tenantProfile.business_name || storeName,
        businessProfile: tenantProfile,
        customerName: thread.customer_name,
        customerMessage: params.text,
        inventory,
        combos,
        recentMessages: recentMessagesBeforeTurn,
        accepted: acceptedLines,
        rejected: rejectedLines,
        removedItems: removedLines,
        draftItems: thread.draft_items,
        phone: thread.phone,
        location: thread.location,
        isDone: intent.isDone,
        finalizedInvoiceId,
        isPaymentQuestion: intent.isPaymentQuestion,
        isQrRequest: intent.isQrRequest,
        isOfferInquiry: isOfferQuestion,
        activeStoreOfferSummary: storeOfferSummary.summaryText || null,
        preferredPaymentMethod: effectivePaymentMethod || intent.preferredPaymentMethod,
        activePaymentMethods,
        awaitingQrPaymentMethod,
        disabledPaymentMethodRequested,
        isCatalogInquiry: intent.isCatalogInquiry,
        isGreeting: intent.isGreeting,
        declineSuggestion: intent.declineSuggestion,
        ownerEmail,
        availableAlternatives,
        customerProfile,
        suggestedBundle,
        recommendedItems,
        personalizedOffer,
        appliedOffer: thread.applied_offer,
        discountAmount: pricing.discountAmount,
        isSavedLocationQuery: intent.isSavedLocationQuery,
        locationNewlySaved,
        loadedSavedLocation,
        deliveryCoverage,
        fallbackText: fallbackReply,
      });

  const aiMsg = store.appendWhatsAppMessage(params.tenantId, thread.id, {
    sender: "ai",
    text: aiReplyText,
    accepted_items: acceptedLines.length > 0 ? acceptedLines : undefined,
    rejected_items: rejectedLines.length > 0 ? rejectedLines : undefined,
    suggested_bundle: suggestedBundle || undefined,
    recommended_items:
      recommendedItems.length > 0 ? recommendedItems : undefined,
    personalized_offer: personalizedOffer || undefined,
    order_total_npr: thread.draft_items.length > 0 ? pricing.total : undefined,
    invoice_id: finalizedInvoiceId,
    attachment_kind: awaitingQrPaymentMethod
      ? "payment_qr"
      : finalizedInvoiceId
        ? "invoice"
        : undefined,
    image_url: qrImageUrl,
    payment_method: awaitingQrPaymentMethod || undefined,
  });

  return {
    thread,
    ai_message: aiMsg,
    accepted: acceptedLines,
    rejected: rejectedLines,
    customer_profile: customerProfile,
    active_offer: personalizedOffer,
    finalized_invoice: finalizedInvoiceId
      ? store.getInvoices(params.tenantId).find((i) => i.id === finalizedInvoiceId) ||
        null
      : null,
    payment_verification: null as PaymentVerificationResult | null,
    suggestions: store.getStockSuggestions(params.tenantId),
    inventory: store.getInventory(params.tenantId),
    intelligence: store.getBusinessIntelligence(params.tenantId),
  };
}

function isPublicWebhookUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.endsWith(".local") ||
      host.startsWith("ais-dev-")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function serializeWhatsAppState(
  state: WhatsAppState,
  extras?: {
    instance_name?: string;
    webhook_url?: string;
    cloud_webhook_url?: string;
    configured?: boolean;
  }
) {
  const { cloud_encrypted_token: _secret, ...safe } = state;
  const effectiveCloudWebhookUrl =
    extras?.cloud_webhook_url || state.webhook_url || undefined;
  return {
    ...safe,
    pairingCode: state.pairing_code ?? null,
    has_cloud_token: Boolean(state.cloud_encrypted_token),
    ...(extras?.instance_name ? { instance_name: extras.instance_name } : {}),
    ...(extras?.webhook_url ? { webhook_url: extras.webhook_url } : {}),
    ...(extras?.cloud_webhook_url
      ? { cloud_webhook_url: extras.cloud_webhook_url }
      : {}),
    cloud_webhook_public_reachable: isPublicWebhookUrl(effectiveCloudWebhookUrl),
    ...(extras?.configured !== undefined
      ? { configured: extras.configured }
      : {}),
  };
}

export function createApp() {
  const app = express();
  app.set("trust proxy", true);
  app.use(
    express.json({
      limit: "15mb",
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  const baileysCallbacksForTenant = (tenantId: string) => ({
    onConnected: (businessPhone: string | null) => {
      const prev = store.whatsappByTenant.get(tenantId);
      store.whatsappByTenant.set(tenantId, {
        ...(prev || {}),
        instance_exists: true,
        is_connected: true,
        state: "open",
        mode: "evolution_qr",
        business_phone: businessPhone || prev?.business_phone,
        instance_name: getTenantInstanceName(tenantId),
        qrcode: null,
        cloud_last_error: null,
        configured: true,
      });
      store.saveToDisk();
    },
    onDisconnected: (loggedOut: boolean) => {
      const prev = store.whatsappByTenant.get(tenantId);
      if (prev?.mode === "evolution_qr") {
        store.whatsappByTenant.set(tenantId, {
          ...prev,
          instance_exists: !loggedOut,
          is_connected: false,
          state: loggedOut ? "not_found" : "close",
          qrcode: null,
          cloud_last_error: loggedOut
            ? "WhatsApp Web session logged out on phone. Scan QR code again."
            : prev.cloud_last_error,
        });
        store.saveToDisk();
      }
    },
  });

  setBaileysInboundHandler(async (payload) => {
    const tenant = store.tenants.get(payload.tenantId);
    if (!tenant || !tenant.is_active) return;

    const autos = store.listAutomations(payload.tenantId);
    const waRule = autos.find((a) => a.channel === "Sales Connector");
    const autoReplyEnabled = waRule ? waRule.enabled : true;

    const cleanDigits = payload.phone.replace(/\D/g, "");
    let thread = store
      .getWhatsAppThreads(payload.tenantId)
      .find(
        (t) =>
          (cleanDigits && t.phone.replace(/\D/g, "") === cleanDigits) ||
          t.phone === payload.phone
      );
    if (!thread) {
      thread = store.createWhatsAppThread(payload.tenantId, {
        customer_name: payload.customerName,
        phone: payload.phone,
        location: "",
        remote_jid: payload.remoteJid,
      });
    } else if (payload.remoteJid && thread.remote_jid !== payload.remoteJid) {
      store.updateWhatsAppThread(payload.tenantId, thread.id, {
        remote_jid: payload.remoteJid,
      });
    }

    if (!autoReplyEnabled) {
      const imageDataUrl =
        payload.imageBase64 && payload.imageMimeType
          ? `data:${payload.imageMimeType};base64,${payload.imageBase64}`
          : undefined;
      store.appendWhatsAppMessage(payload.tenantId, thread.id, {
        sender: "customer",
        text: payload.text,
        ...(imageDataUrl
          ? {
              attachment_kind: "payment_screenshot" as const,
              image_url: imageDataUrl,
            }
          : {}),
      });
      return;
    }

    const result = await processWhatsAppIncomingTurn({
      tenantId: payload.tenantId,
      threadId: thread.id,
      text: payload.text,
      phoneOverride: payload.phone,
      image:
        payload.imageBase64 && payload.imageMimeType
          ? { data: payload.imageBase64, mimeType: payload.imageMimeType }
          : undefined,
    });

    if (result?.ai_message?.text) {
      const outcome = await sendBaileysMessage({
        tenantId: payload.tenantId,
        phone: payload.phone,
        remoteJid: payload.remoteJid,
        text: result.ai_message.text,
        mediaUrl: result.ai_message.image_url,
      });
      store.updateWhatsAppMessageDelivery(payload.tenantId, {
        localMessageId: result.ai_message.id,
        externalMessageId: outcome.messageId,
        status: outcome.sent ? "sent" : "failed",
        error: outcome.sent ? undefined : outcome.detail,
      });
      const waState = store.whatsappByTenant.get(payload.tenantId);
      if (waState) {
        if (outcome.sent) {
          waState.cloud_last_reply_at = new Date().toISOString();
          waState.cloud_last_error = null;
        } else if (outcome.detail) {
          waState.cloud_last_error = outcome.detail;
        }
        store.whatsappByTenant.set(payload.tenantId, waState);
        store.saveToDisk();
      }
    }
  });

  if (!getEvolutionConfig()) {
    const qrTenantIds = Array.from(store.whatsappByTenant.entries())
      .filter(([, s]) => s.mode === "evolution_qr" && s.is_connected)
      .map(([tid]) => tid);
    if (qrTenantIds.length > 0) {
      resumePersistedBaileysSessions(qrTenantIds, baileysCallbacksForTenant);
    }
  }

  app.get("/health", (_req, res) => {
    res.json({
      status: "healthy",
      ai: getAiProviderStatusSummary(),
    });
  });

  const api = express.Router();

  api.get("/ai/status", (_req, res) => {
    res.json(getAiProviderStatusSummary());
  });

  api.get("/voice/status", requireAuth, (_req, res) => {
    res.json({
      provider: getAvailableTtsProvider(),
      elevenlabs: isElevenLabsConfigured(),
    });
  });

  api.post("/voice/speak", requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { text, language } = req.body ?? {};
      const cleanText = typeof text === "string" ? text.trim() : "";
      if (!cleanText) {
        res.status(400).json({ detail: "Text is required" });
        return;
      }
      if (getAvailableTtsProvider() === "browser") {
        res.status(503).json({
          configured: false,
          provider: "browser",
          detail: "No neural voice provider configured. Add ELEVENLABS_API_KEY or OPENAI_API_KEY in .env.",
        });
        return;
      }
      const { audio, provider } = await synthesizeNaturalSpeech({
        text: cleanText,
        language: language === "ne" ? "ne" : "en",
      });
      res.setHeader("Content-Type", "audio/mpeg");
      res.setHeader("X-Voice-Provider", provider);
      res.setHeader("Cache-Control", "no-store");
      res.send(audio);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Voice synthesis failed";
      res.status(502).json({ detail: msg });
    }
  });

  api.post("/voice/vision", requireAuth, async (req: AuthedRequest, res) => {
    try {
      const tenantId = req.tenant!.id;
      const rawImage = typeof req.body?.imageBase64 === "string" ? req.body.imageBase64.trim() : "";
      const rawText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      const preferredLang: VoiceLang = req.body?.lang === "ne" || req.body?.language === "ne" ? "ne" : "en";

      const match = rawImage.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (!match) {
        res.status(400).json({
          detail: preferredLang === "ne" ? "फोटो सही छैन। फेरि खिच्नुहोस्।" : "Please capture a valid photo first.",
        });
        return;
      }

      if (!isAiConfigured()) {
        res.json({
          ok: false,
          intent: "camera_vision",
          language: preferredLang,
          title: preferredLang === "ne" ? "फोटो हेर्ने AI उपलब्ध छैन" : "Camera AI not connected",
          detail:
            preferredLang === "ne"
              ? ".env मा GEMINI_API_KEY वा OPENAI_API_KEY थप्नुहोस्।"
              : "Add GEMINI_API_KEY or OPENAI_API_KEY in .env to read photos.",
          spokenText:
            preferredLang === "ne"
              ? "फोटो हेर्न AI कुञ्जी सेट गरिएको छैन।"
              : "Camera vision needs an AI key in settings.",
        });
        return;
      }

      const inventory = store.getInventory(tenantId);
      const profile = store.getBusinessProfile(tenantId);
      const currency = profile?.currency || "NPR";
      const visionResult = await analyzeVoiceCameraImage({
        image: { mimeType: match[1], data: match[2] },
        question: rawText || undefined,
        preferredLang,
        inventory,
        currency,
      });

      if (!visionResult) {
        res.json({
          ok: false,
          intent: "camera_vision",
          language: preferredLang,
          title: preferredLang === "ne" ? "फोटो बुझ्न सकिएन" : "Couldn't read that photo",
          detail:
            preferredLang === "ne"
              ? "अझ उज्यालोमा नजिकबाट फेरि खिच्नुहोस्।"
              : "Try a closer photo with clearer lighting.",
          spokenText:
            preferredLang === "ne"
              ? "फोटो स्पष्ट भएन, फेरि खिच्नुहोस्।"
              : "That photo wasn't clear enough. Try again closer.",
        });
        return;
      }

      const wantsAddFromCaption =
        /\b(add|create|new\s+item|save\s+this|list\s+this)\b|थप|नयाँ|राख/i.test(rawText);
      const shouldOpenAddDraft =
        !visionResult.matchedItemId &&
        (Boolean(visionResult.wantsAddNewItem) || wantsAddFromCaption) &&
        Boolean(visionResult.draftPatch?.name || wantsAddFromCaption);

      if (shouldOpenAddDraft) {
        const captionPatch = rawText ? extractAddItemFieldsFromText(rawText) : {};
        const draft = mergeAddItemDraft(
          mergeAddItemDraft(visionResult.draftPatch || {}, captionPatch),
          { image_url: rawImage }
        );
        const prompt = buildAddItemPrompt(draft, visionResult.language, currency);
        res.json({
          ok: true,
          intent: "add_item",
          language: visionResult.language,
          navigateTo: "/inventory",
          draftAction: "open",
          addItemDraft: draft,
          missingFields: prompt.missingFields,
          title: prompt.title,
          detail: prompt.detail,
          spokenText: prompt.spokenText,
          data: {
            matchedItemId: null,
            matchedItemName: null,
          },
        });
        return;
      }

      res.json({
        ok: true,
        intent: "camera_vision",
        language: visionResult.language,
        title: visionResult.title,
        detail: visionResult.detail,
        spokenText: visionResult.spokenText,
        data: {
          matchedItemId: visionResult.matchedItemId || null,
          matchedItemName: visionResult.matchedItemName || null,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Camera analysis failed";
      res.status(500).json({ detail: msg });
    }
  });

  api.post("/voice/command", requireAuth, async (req: AuthedRequest, res) => {
    try {
      const tenantId = req.tenant!.id;
      const rawText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      const preferredLang: VoiceLang = req.body?.lang === "ne" ? "ne" : "en";
      const rawDraft = req.body?.activeItemDraft;
      const activeItemDraft: AddItemDraft | null =
        rawDraft && typeof rawDraft === "object" && !Array.isArray(rawDraft)
          ? mergeAddItemDraft({}, rawDraft as AddItemDraft)
          : null;

      if (!rawText) {
        res.status(400).json({ detail: "Voice command text is required." });
        return;
      }

      const inventory = store.getInventory(tenantId);
      const profile = store.getBusinessProfile(tenantId);
      const currency = profile?.currency || "NPR";
      let parsed = activeItemDraft
        ? parseAddItemDraftReply(rawText, activeItemDraft, preferredLang)
        : parseVoiceCommandRuleBased(rawText, inventory, preferredLang);
      let aiFallbackReply: string | null = null;

      // Only fall through to general navigation/queries while draft is open if the user clearly didn't answer the draft
      if (activeItemDraft && parsed.intent === "unknown") {
        const generalCheck = parseVoiceCommandRuleBased(rawText, inventory, preferredLang);
        if (generalCheck.intent !== "unknown" && generalCheck.intent !== "add_item") {
          parsed = generalCheck;
        }
      }

      if (parsed.intent === "unknown" && isAiConfigured()) {
        const aiResult = await interpretVoiceCommandWithAi({
          text: rawText,
          preferredLang,
          inventory,
          currency,
          activeItemDraft,
        });
        if (aiResult) {
          aiFallbackReply = aiResult.replyText || null;
          if (aiResult.intent !== "unknown") {
            const matchedInv = aiResult.itemName
              ? findInventoryItemByVoice(aiResult.itemName, inventory)
              : null;
            parsed = {
              intent: aiResult.intent,
              language: aiResult.language,
              normalizedText: rawText,
              targetPath: aiResult.targetPath || undefined,
              itemId: matchedInv?.id,
              itemName: matchedInv?.name || aiResult.itemName || undefined,
              qtyDelta: aiResult.qtyDelta ?? undefined,
              unit: matchedInv?.unit,
              amount: aiResult.amount ?? undefined,
              description: aiResult.description || undefined,
              customerName: aiResult.customerName || undefined,
              draftPatch: aiResult.draftPatch || undefined,
              confidence: "medium",
            };
          } else {
            parsed = { ...parsed, language: aiResult.language };
          }
        }
      }

      const isNe = parsed.language === "ne";
      let result: VoiceCommandExecutionResult;

      switch (parsed.intent) {
        case "navigate": {
          const validPaths = new Set([
            "/dashboard",
            "/whatsapp-orders",
            "/chat/payments",
            "/inventory",
            "/campaigns",
            "/automations",
            "/chat/settings",
            "/chat",
          ]);
          const pathToGo =
            parsed.targetPath && validPaths.has(parsed.targetPath)
              ? parsed.targetPath
              : "/dashboard";
          const label = parsed.targetLabel || pathToGo;
          result = {
            ok: true,
            intent: "navigate",
            language: parsed.language,
            navigateTo: pathToGo,
            title: isNe ? `${label} खुल्यो` : `Opening ${label}`,
            detail: isNe ? `तपाईंलाई ${label} पेजमा लैजाँदै छु।` : `Navigating to ${label}.`,
            spokenText: isNe ? `${label} खोल्दै छु।` : `Opening ${label}.`,
          };
          break;
        }
        case "query_stock": {
          const item =
            inventory.find((i) => i.id === parsed.itemId) ||
            findInventoryItemByVoice(parsed.itemName || rawText, inventory);
          if (!item) {
            result = {
              ok: false,
              intent: "query_stock",
              language: parsed.language,
              title: isNe ? "सामान भेटिएन" : "Item not found",
              detail: isNe
                ? "तपाईंको स्टकमा त्यो सामान भेटिएन। नाम फेरि भन्नुहोस्।"
                : "I could not find that item in your stock yet.",
              spokenText: isNe
                ? "त्यो सामान स्टकमा भेटिएन।"
                : "I could not find that item in your stock.",
            };
          } else {
            const low = item.stock_qty <= item.low_stock_threshold;
            result = {
              ok: true,
              intent: "query_stock",
              language: parsed.language,
              navigateTo: undefined,
              title: `${item.name}: ${item.stock_qty} ${item.unit}`,
              detail: `${currency} ${item.price}/${item.unit}${low ? (isNe ? " · स्टक कम छ" : " · Running low") : ""}`,
              spokenText: isNe
                ? `${item.name} ${item.stock_qty} ${item.unit} बाँकी छ। मूल्य ${item.price} ${currency} प्रति ${item.unit} हो।`
                : `You have ${item.stock_qty} ${item.unit} of ${item.name} left, priced at ${currency} ${item.price} per ${item.unit}.`,
              data: { item },
            };
          }
          break;
        }
        case "query_price": {
          const item =
            inventory.find((i) => i.id === parsed.itemId) ||
            findInventoryItemByVoice(parsed.itemName || rawText, inventory);
          if (!item) {
            result = {
              ok: false,
              intent: "query_price",
              language: parsed.language,
              title: isNe ? "सामान भेटिएन" : "Item not found",
              detail: isNe ? "कृपया सामानको नाम फेरि भन्नुहोस्।" : "Please repeat the item name.",
              spokenText: isNe ? "त्यो सामान भेटिएन।" : "I could not find that item.",
            };
          } else {
            result = {
              ok: true,
              intent: "query_price",
              language: parsed.language,
              title: `${item.name}: ${currency} ${item.price}/${item.unit}`,
              detail: isNe
                ? `स्टकमा ${item.stock_qty} ${item.unit} छ`
                : `${item.stock_qty} ${item.unit} in stock`,
              spokenText: isNe
                ? `${item.name} को मूल्य ${item.price} ${currency} प्रति ${item.unit} हो।`
                : `${item.name} is ${currency} ${item.price} per ${item.unit}.`,
              data: { item },
            };
          }
          break;
        }
        case "query_low_stock": {
          const lowItems = inventory.filter(
            (i) => i.stock_policy !== "discontinue" && i.stock_qty <= i.low_stock_threshold
          );
          if (lowItems.length === 0) {
            result = {
              ok: true,
              intent: "query_low_stock",
              language: parsed.language,
              title: isNe ? "सबै सामान पर्याप्त छ" : "All stock looks good",
              detail: isNe
                ? "कुनै पनि सामान सकिन लागेको छैन।"
                : "No items are below their restock limit right now.",
              spokenText: isNe
                ? "सबै सामान पर्याप्त छ।"
                : "All items are well stocked right now.",
            };
          } else {
            const names = lowItems
              .slice(0, 5)
              .map((i) => `${i.name} (${i.stock_qty} ${i.unit})`)
              .join(", ");
            result = {
              ok: true,
              intent: "query_low_stock",
              language: parsed.language,
              title: isNe
                ? `${lowItems.length} सामान कम छ`
                : `${lowItems.length} items running low`,
              detail: names,
              spokenText: isNe
                ? `${lowItems.length} सामान कम छ: ${names}।`
                : `You have ${lowItems.length} low stock items: ${names}.`,
              data: { lowItems },
            };
          }
          break;
        }
        case "query_sales": {
          const summary = store.getAccountingSummary(tenantId);
          const ordersRes = store.getOrdersResponse(tenantId);
          result = {
            ok: true,
            intent: "query_sales",
            language: parsed.language,
            title: isNe
              ? `बिक्री: ${currency} ${summary.gross_revenue_npr.toLocaleString()}`
              : `Sales: ${currency} ${summary.gross_revenue_npr.toLocaleString()}`,
            detail: isNe
              ? `नाफा ${currency} ${summary.net_profit_npr.toLocaleString()} · ${ordersRes.stats.pending_count} पेन्डिङ अर्डर`
              : `Net profit ${currency} ${summary.net_profit_npr.toLocaleString()} · ${ordersRes.stats.pending_count} pending bills`,
            spokenText: isNe
              ? `कुल बिक्री ${summary.gross_revenue_npr.toLocaleString()} ${currency} र नाफा ${summary.net_profit_npr.toLocaleString()} ${currency} छ।`
              : `Total sales are ${currency} ${summary.gross_revenue_npr.toLocaleString()} with ${currency} ${summary.net_profit_npr.toLocaleString()} net profit.`,
            data: { summary, stats: ordersRes.stats },
          };
          break;
        }
        case "query_pending": {
          const ordersRes = store.getOrdersResponse(tenantId);
          const pendingAmount = ordersRes.orders
            .filter((o) => o.status === "Pending")
            .reduce((sum, o) => sum + o.amount, 0);
          result = {
            ok: true,
            intent: "query_pending",
            language: parsed.language,
            title: isNe
              ? `बाँकी पैसा: ${currency} ${pendingAmount.toLocaleString()}`
              : `Pending: ${currency} ${pendingAmount.toLocaleString()}`,
            detail: isNe
              ? `${ordersRes.stats.pending_count} वटा बिल भुक्तानी बाँकी`
              : `${ordersRes.stats.pending_count} unpaid bills awaiting collection`,
            spokenText: isNe
              ? `${ordersRes.stats.pending_count} वटा बिलबाट ${pendingAmount.toLocaleString()} ${currency} लिन बाँकी छ।`
              : `You have ${currency} ${pendingAmount.toLocaleString()} pending across ${ordersRes.stats.pending_count} bills.`,
            data: { pendingAmount, count: ordersRes.stats.pending_count },
          };
          break;
        }
        case "add_item": {
          const initialDraft = mergeAddItemDraft(
            activeItemDraft,
            parsed.draftPatch || extractAddItemFieldsFromText(rawText)
          );
          const prompt = buildAddItemPrompt(initialDraft, parsed.language, currency);
          result = {
            ok: true,
            intent: "add_item",
            language: parsed.language,
            navigateTo: "/inventory",
            draftAction: "open",
            addItemDraft: initialDraft,
            missingFields: prompt.missingFields,
            title: prompt.title,
            detail: prompt.detail,
            spokenText: prompt.spokenText,
          };
          break;
        }
        case "fill_item_field": {
          const updatedDraft = mergeAddItemDraft(
            activeItemDraft,
            parsed.draftPatch || extractAddItemFieldsFromText(rawText)
          );
          const prompt = buildAddItemPrompt(updatedDraft, parsed.language, currency);
          result = {
            ok: true,
            intent: "fill_item_field",
            language: parsed.language,
            draftAction: "patch",
            addItemDraft: updatedDraft,
            missingFields: prompt.missingFields,
            title: prompt.title,
            detail: prompt.detail,
            spokenText: prompt.spokenText,
          };
          break;
        }
        case "confirm_save_item": {
          const merged = mergeAddItemDraft(activeItemDraft, parsed.draftPatch);
          const missing = getMissingAddItemFields(merged);
          if (missing.length > 0) {
            const prompt = buildAddItemPrompt(merged, parsed.language, currency);
            result = {
              ok: false,
              intent: "fill_item_field",
              language: parsed.language,
              draftAction: "patch",
              addItemDraft: merged,
              missingFields: prompt.missingFields,
              title: isNe ? "अझै केही विवरण बाँकी छ" : "A couple details left",
              detail: prompt.detail,
              spokenText: prompt.spokenText,
            };
          } else {
            result = {
              ok: true,
              intent: "confirm_save_item",
              language: parsed.language,
              draftAction: "confirm_save",
              addItemDraft: merged,
              missingFields: [],
              title: isNe
                ? `${merged.name} सेभ हुँदैछ`
                : `Saving ${merged.name}...`,
              detail: `${merged.name} · ${currency} ${merged.price}/${merged.unit} · ${merged.stock_qty} ${merged.unit}`,
              spokenText: isNe
                ? `${merged.name} तपाईंको स्टकमा सेभ गरियो।`
                : `Saving ${merged.name} to your stock now.`,
            };
          }
          break;
        }
        case "cancel_draft": {
          result = {
            ok: true,
            intent: "cancel_draft",
            language: parsed.language,
            draftAction: "cancel",
            title: isNe ? "रद्द गरियो" : "Cancelled",
            detail: isNe ? "सामान थप्ने फारम बन्द गरियो।" : "Closed Add Item without saving.",
            spokenText: isNe ? "ठीक छ, रद्द गरियो।" : "Okay, cancelled.",
          };
          break;
        }
        case "adjust_stock": {
          const item =
            inventory.find((i) => i.id === parsed.itemId) ||
            findInventoryItemByVoice(parsed.itemName || rawText, inventory);
          const delta = Number(parsed.qtyDelta || 0);
          if (!item || !Number.isFinite(delta) || delta === 0) {
            result = {
              ok: false,
              intent: "adjust_stock",
              language: parsed.language,
              title: isNe ? "स्टक अपडेट भएन" : "Could not update stock",
              detail: isNe
                ? "उदाहरण: चिनी १० केजी थप"
                : "Try saying: add 10 kg sugar",
              spokenText: isNe
                ? "सामानको नाम र संख्या फेरि भन्नुहोस्।"
                : "Please mention the item name and quantity.",
            };
          } else {
            const updated = store.adjustInventoryStock(tenantId, item.id, { delta });
            if (!updated) {
              throw new Error("Stock update failed");
            }
            const verbNe = delta > 0 ? "थपियो" : "घटाइयो";
            const verbEn = delta > 0 ? "Added" : "Removed";
            const absQty = Math.abs(delta);
            result = {
              ok: true,
              intent: "adjust_stock",
              language: parsed.language,
              title: isNe
                ? `${updated.name} ${absQty} ${updated.unit} ${verbNe}`
                : `${verbEn} ${absQty} ${updated.unit} ${updated.name}`,
              detail: isNe
                ? `अब जम्मा ${updated.stock_qty} ${updated.unit} बाँकी छ`
                : `Now ${updated.stock_qty} ${updated.unit} in stock`,
              spokenText: isNe
                ? `${updated.name} मा ${absQty} ${updated.unit} ${verbNe}। अब ${updated.stock_qty} ${updated.unit} छ।`
                : `${verbEn} ${absQty} ${updated.unit} of ${updated.name}. You now have ${updated.stock_qty} ${updated.unit}.`,
              undo: {
                type: "adjust_stock",
                itemId: updated.id,
                delta: -delta,
                itemName: updated.name,
              },
              data: { item: updated },
            };
          }
          break;
        }
        case "record_expense": {
          const amount = Number(parsed.amount || 0);
          if (!Number.isFinite(amount) || amount <= 0) {
            result = {
              ok: false,
              intent: "record_expense",
              language: parsed.language,
              title: isNe ? "खर्च रकम भन्नुहोस्" : "Missing expense amount",
              detail: isNe ? "उदाहरण: खर्च ५०० भाडा" : "Try saying: expense 500 delivery",
              spokenText: isNe
                ? "कृपया खर्चको रकम भन्नुहोस्।"
                : "Please tell me the expense amount.",
            };
          } else {
            const desc = parsed.description || (isNe ? "दैनिक खर्च" : "Shop expense");
            const exp = store.addExpense(tenantId, {
              description: desc,
              amount,
              category: "Other",
              method: "Cash",
            });
            result = {
              ok: true,
              intent: "record_expense",
              language: parsed.language,
              title: isNe
                ? `खर्च दर्ता भयो: ${currency} ${amount.toLocaleString()}`
                : `Expense logged: ${currency} ${amount.toLocaleString()}`,
              detail: desc,
              spokenText: isNe
                ? `${amount.toLocaleString()} ${currency} ${desc} खर्च दर्ता भयो।`
                : `Logged ${currency} ${amount.toLocaleString()} expense for ${desc}.`,
              data: { expense: exp },
            };
          }
          break;
        }
        case "create_order": {
          const item =
            inventory.find((i) => i.id === parsed.itemId) ||
            findInventoryItemByVoice(parsed.itemName || rawText, inventory);
          const qty = Math.abs(Number(parsed.qtyDelta || 1));
          if (!item || !Number.isFinite(qty) || qty <= 0) {
            result = {
              ok: false,
              intent: "create_order",
              language: parsed.language,
              title: isNe ? "बिल बन्न सकेन" : "Could not create bill",
              detail: isNe
                ? "उदाहरण: रामलाई २ केजी चामल बिल बनाउ"
                : "Try saying: new bill for Ram 2 kg rice",
              spokenText: isNe
                ? "कृपया सामान र परिमाण भन्नुहोस्।"
                : "Please tell me which item and how many to bill.",
            };
          } else {
            const customer = parsed.customerName || "Walk-in Customer";
            const total = Math.round(qty * item.price * 100) / 100;
            const order = store.addOrder(tenantId, {
              customer,
              amount: total,
              method: "Cash",
              status: "Pending",
              items: [
                {
                  item_id: item.id,
                  name: item.name,
                  unit: item.unit,
                  qty,
                  unit_price: item.price,
                  line_total: total,
                },
              ],
              items_summary: `${qty} ${item.unit} ${item.name}`,
            });
            store.adjustInventoryStock(tenantId, item.id, { delta: -qty });
            result = {
              ok: true,
              intent: "create_order",
              language: parsed.language,
              title: isNe
                ? `${customer} को बिल बन्यो (${currency} ${total.toLocaleString()})`
                : `Bill created for ${customer} (${currency} ${total.toLocaleString()})`,
              detail: `${qty} ${item.unit} ${item.name}`,
              spokenText: isNe
                ? `${customer} को लागि ${qty} ${item.unit} ${item.name} को बिल ${total.toLocaleString()} ${currency} बन्यो।`
                : `Created a bill for ${customer}: ${qty} ${item.unit} of ${item.name} for ${currency} ${total.toLocaleString()}.`,
              data: { order },
            };
          }
          break;
        }
        default: {
          const fallbackMsg =
            aiFallbackReply ||
            (isNe
              ? "मैले बुझिनँ। प्रयास गर्नुहोस्: 'चामल कति बाँकी छ?', 'चिनी १० केजी थप', 'आजको बिक्री', वा 'बिल खोल'।"
              : "Try saying: 'How much rice is left?', 'Add 10 kg sugar', 'Today's sales', or 'Open bills'.");
          result = {
            ok: false,
            intent: "unknown",
            language: parsed.language,
            title: isNe ? "फेरि प्रयास गर्नुहोस्" : "Try another command",
            detail: fallbackMsg,
            spokenText: fallbackMsg,
          };
        }
      }

      res.json(result);
    } catch (err) {
      console.error("[voice/command] error:", err);
      res.status(500).json({ detail: "Could not process voice command right now." });
    }
  });

  // ==========================================================================
  // Auth Routes
  // ==========================================================================
  api.post("/auth/register", (req, res) => {
    const { email, password, name, clean_workspace } = req.body ?? {};
    if (!email || typeof email !== "string" || !email.includes("@")) {
      res.status(400).json({ detail: "Valid email is required" });
      return;
    }
    if (!password || typeof password !== "string" || password.length < 8) {
      res
        .status(400)
        .json({ detail: "Password must be at least 8 characters" });
      return;
    }
    try {
      const tenant = store.registerTenant({
        email,
        password,
        name,
        clean_workspace: Boolean(clean_workspace),
      });
      res.status(201).json(serializeTenant(tenant));
    } catch (err) {
      if (err instanceof Error && err.message === "EMAIL_EXISTS") {
        res.status(400).json({ detail: "Email already registered" });
        return;
      }
      res.status(500).json({ detail: "Registration failed" });
    }
  });

  api.post("/auth/login", (req, res) => {
    const { email, password } = req.body ?? {};
    if (!email || !password) {
      res.status(400).json({ detail: "Email and password are required" });
      return;
    }
    const tenant = store.authenticateTenant(email, password);
    if (!tenant) {
      res.status(401).json({ detail: "Incorrect email or password" });
      return;
    }
    res.json(createAuthTokens(tenant.id, tenant.email));
  });

  api.post("/auth/refresh", (req, res) => {
    const { refresh_token } = req.body ?? {};
    if (!refresh_token || typeof refresh_token !== "string") {
      res.status(401).json({ detail: "Refresh token required" });
      return;
    }
    if (store.revokedRefreshTokens.has(refresh_token)) {
      res.status(401).json({ detail: "Token not found or revoked" });
      return;
    }
    const payload = verifyToken(refresh_token);
    if (!payload || payload.type !== "refresh") {
      res.status(401).json({ detail: "Invalid refresh token" });
      return;
    }
    const tenant = store.tenants.get(payload.sub);
    if (!tenant) {
      res.status(401).json({ detail: "Tenant not found" });
      return;
    }
    store.revokedRefreshTokens.add(refresh_token);
    res.json(createAuthTokens(tenant.id, tenant.email));
  });

  api.post("/auth/logout", requireAuth, (req, res) => {
    const { refresh_token } = req.body ?? {};
    if (refresh_token && typeof refresh_token === "string") {
      store.revokedRefreshTokens.add(refresh_token);
    }
    res.json({ message: "Logged out successfully" });
  });

  api.get("/auth/me", requireAuth, (req: AuthedRequest, res) => {
    res.json(serializeTenant(req.tenant!));
  });

  api.patch("/auth/me", requireAuth, (req: AuthedRequest, res) => {
    const { name } = req.body ?? {};
    if (typeof name === "string") {
      req.tenant!.name = name.trim() || null;
      store.saveToDisk();
    }
    res.json(serializeTenant(req.tenant!));
  });

  const buildPaymentSettingsPatch = (rawPm: unknown): Partial<PaymentMethodSettings> | undefined => {
    if (!rawPm || typeof rawPm !== "object") return undefined;
    const obj = rawPm as Record<string, unknown>;
    const patch: Partial<PaymentMethodSettings> = {};
    if (typeof obj.cod_enabled === "boolean") patch.cod_enabled = obj.cod_enabled;
    if (typeof obj.esewa_enabled === "boolean") patch.esewa_enabled = obj.esewa_enabled;
    if (typeof obj.esewa_account_label === "string") {
      patch.esewa_account_label = obj.esewa_account_label;
    }
    const rawEsewaQr = obj.esewa_qr_image_url;
    if (rawEsewaQr === null) {
      patch.esewa_qr_image_url = null;
    } else if (typeof rawEsewaQr === "string") {
      patch.esewa_qr_image_url = rawEsewaQr;
    }
    if (typeof obj.khalti_enabled === "boolean") patch.khalti_enabled = obj.khalti_enabled;
    if (typeof obj.khalti_account_label === "string") {
      patch.khalti_account_label = obj.khalti_account_label;
    }
    const rawKhaltiQr = obj.khalti_qr_image_url;
    if (rawKhaltiQr === null) {
      patch.khalti_qr_image_url = null;
    } else if (typeof rawKhaltiQr === "string") {
      patch.khalti_qr_image_url = rawKhaltiQr;
    }
    return patch;
  };

  api.get("/auth/preferences", requireAuth, (req: AuthedRequest, res) => {
    res.json(store.getPreferences(req.tenant!.id));
  });

  api.patch("/auth/preferences", requireAuth, (req: AuthedRequest, res) => {
    const {
      email_alerts_enabled,
      concise_ai_replies,
      auto_discounts_enabled,
      auto_discount_mode,
      auto_discount_type,
      auto_discount_value,
      auto_discount_min_subtotal_npr,
      auto_discount_code,
      auto_discount_label,
      auto_discount_customer_scope,
      payment_methods,
    } = req.body ?? {};
    const pmPatch = buildPaymentSettingsPatch(payment_methods);
    if (pmPatch) {
      const current = store.getPreferences(req.tenant!.id).payment_methods!;
      const nextCod = pmPatch.cod_enabled ?? current.cod_enabled;
      const nextEsewa = pmPatch.esewa_enabled ?? current.esewa_enabled;
      const nextKhalti = pmPatch.khalti_enabled ?? current.khalti_enabled;
      if (!nextCod && !nextEsewa && !nextKhalti) {
        res.status(400).json({ detail: "At least one payment method must remain active." });
        return;
      }
    }
    const updated = store.updatePreferences(req.tenant!.id, {
      email_alerts_enabled:
        typeof email_alerts_enabled === "boolean"
          ? email_alerts_enabled
          : undefined,
      concise_ai_replies:
        typeof concise_ai_replies === "boolean"
          ? concise_ai_replies
          : undefined,
      auto_discounts_enabled:
        typeof auto_discounts_enabled === "boolean"
          ? auto_discounts_enabled
          : undefined,
      auto_discount_mode:
        auto_discount_mode === "custom" || auto_discount_mode === "smart_default"
          ? auto_discount_mode
          : undefined,
      auto_discount_type:
        auto_discount_type === "fixed" || auto_discount_type === "percent"
          ? auto_discount_type
          : undefined,
      auto_discount_value:
        typeof auto_discount_value === "number" && Number.isFinite(auto_discount_value)
          ? auto_discount_value
          : undefined,
      auto_discount_min_subtotal_npr:
        typeof auto_discount_min_subtotal_npr === "number" &&
        Number.isFinite(auto_discount_min_subtotal_npr)
          ? auto_discount_min_subtotal_npr
          : undefined,
      auto_discount_code:
        typeof auto_discount_code === "string" ? auto_discount_code : undefined,
      auto_discount_label:
        typeof auto_discount_label === "string" ? auto_discount_label : undefined,
      auto_discount_customer_scope:
        auto_discount_customer_scope === "repeat_or_vip" ||
        auto_discount_customer_scope === "all"
          ? auto_discount_customer_scope
          : undefined,
      payment_methods: pmPatch,
    });
    res.json(updated);
  });

  // ==========================================================================
  // Universal Business Profile, Website AI Analysis & First-Time Setup Routes
  // ==========================================================================
  api.get("/business-profile/categories", requireAuth, (_req, res) => {
    res.json({
      categories: BUSINESS_CATEGORIES,
      currencies: SUPPORTED_CURRENCIES,
    });
  });

  api.get("/business-profile", requireAuth, (req: AuthedRequest, res) => {
    res.json({
      profile: store.getBusinessProfile(req.tenant!.id),
      categories: BUSINESS_CATEGORIES,
      currencies: SUPPORTED_CURRENCIES,
      service_level_insight: store.getServiceLevelInsight(req.tenant!.id),
      service_level_presets: SERVICE_LEVEL_PRESETS,
    });
  });

  api.patch("/business-profile", requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const validCategories: BusinessCategory[] = [
      "grocery_mart",
      "apparel_fashion",
      "cafe_restaurant",
      "electronics",
      "beauty_salon",
      "services",
      "general_retail",
      "other",
    ];
    const validTones: AiReplyTone[] = [
      "warm_friendly",
      "professional_concise",
      "energetic_sales",
      "editorial_boutique",
    ];
    const validOnboarding: OnboardingStatus[] = ["pending", "skipped", "completed"];

    const updated = store.updateBusinessProfile(req.tenant!.id, {
      ...(typeof body.business_name === "string" ? { business_name: body.business_name } : {}),
      ...(body.owner_name === null || typeof body.owner_name === "string"
        ? { owner_name: body.owner_name as string | null }
        : {}),
      ...(body.business_phone === null || typeof body.business_phone === "string"
        ? { business_phone: body.business_phone as string | null }
        : {}),
      ...(body.preferred_language === "en" || body.preferred_language === "ne"
        ? { preferred_language: body.preferred_language }
        : {}),
      ...(body.esewa_id === null || typeof body.esewa_id === "string"
        ? { esewa_id: body.esewa_id as string | null }
        : {}),
      ...(body.khalti_id === null || typeof body.khalti_id === "string"
        ? { khalti_id: body.khalti_id as string | null }
        : {}),
      ...(typeof body.accepts_cod === "boolean"
        ? { accepts_cod: body.accepts_cod }
        : {}),
      ...(validCategories.includes(body.business_category as BusinessCategory)
        ? { business_category: body.business_category as BusinessCategory }
        : {}),
      ...(body.custom_category_label === null || typeof body.custom_category_label === "string"
        ? { custom_category_label: body.custom_category_label as string | null }
        : {}),
      ...(typeof body.location === "string" ? { location: body.location } : {}),
      ...(typeof body.currency === "string" ? { currency: body.currency } : {}),
      ...(body.website_url === null || typeof body.website_url === "string"
        ? { website_url: body.website_url as string | null }
        : {}),
      ...(body.website_summary === null || typeof body.website_summary === "string"
        ? { website_summary: body.website_summary as string | null }
        : {}),
      ...(body.brand_tone === null || typeof body.brand_tone === "string"
        ? { brand_tone: body.brand_tone as string | null }
        : {}),
      ...(validTones.includes(body.ai_reply_tone as AiReplyTone)
        ? { ai_reply_tone: body.ai_reply_tone as AiReplyTone }
        : {}),
      ...(body.working_hours === null || typeof body.working_hours === "string"
        ? { working_hours: body.working_hours as string | null }
        : {}),
      ...(body.delivery_policy === null || typeof body.delivery_policy === "string"
        ? { delivery_policy: body.delivery_policy as string | null }
        : {}),
      ...(body.return_refund_policy === null || typeof body.return_refund_policy === "string"
        ? { return_refund_policy: body.return_refund_policy as string | null }
        : {}),
      ...(body.service_level && typeof body.service_level === "object"
        ? { service_level: body.service_level as Partial<ServiceLevelConfig> }
        : {}),
      ...(Array.isArray(body.extracted_offerings)
        ? { extracted_offerings: body.extracted_offerings as ExtractedOffering[] }
        : {}),
      ...(validOnboarding.includes(body.onboarding_status as OnboardingStatus)
        ? { onboarding_status: body.onboarding_status as OnboardingStatus }
        : {}),
      ...(typeof body.onboarding_step === "number"
        ? { onboarding_step: body.onboarding_step }
        : {}),
    });

    if (
      typeof body.esewa_id === "string" ||
      typeof body.khalti_id === "string" ||
      typeof body.accepts_cod === "boolean"
    ) {
      const prefs = store.getPreferences(req.tenant!.id);
      const pm = prefs.payment_methods;
      if (pm) {
        store.updatePreferences(req.tenant!.id, {
          payment_methods: {
            ...pm,
            ...(typeof body.esewa_id === "string" && body.esewa_id.trim()
              ? { esewa_id: body.esewa_id.trim(), esewa_enabled: true }
              : {}),
            ...(typeof body.khalti_id === "string" && body.khalti_id.trim()
              ? { khalti_id: body.khalti_id.trim(), khalti_enabled: true }
              : {}),
            ...(typeof body.accepts_cod === "boolean"
              ? { cod_enabled: body.accepts_cod }
              : {}),
          },
        });
      }
    }

    res.json({
      profile: updated,
      service_level_insight: store.getServiceLevelInsight(req.tenant!.id),
    });
  });

  api.post(
    "/business-profile/upgrade-service-level",
    requireAuth,
    (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const current = store.getBusinessProfile(tenantId);
      const currentSl = normalizeServiceLevelConfig(current.service_level, current);

      const requestedTier = body.tier as ServiceLevelTier | undefined;
      const validTiers: ServiceLevelTier[] = ["standard", "express", "priority_nationwide"];
      const nextTier: ServiceLevelTier =
        requestedTier && validTiers.includes(requestedTier)
          ? requestedTier
          : currentSl.tier === "standard"
            ? "express"
            : "priority_nationwide";

      const preset = SERVICE_LEVEL_PRESETS[nextTier];
      const addCities = Array.isArray(body.add_cities)
        ? body.add_cities.map((c) => normalizeLocationText(String(c || ""))).filter(Boolean)
        : [];
      const mergedCities = Array.from(
        new Set([...currentSl.service_cities, ...preset.default_cities, ...addCities])
      );

      const nextSl: Partial<ServiceLevelConfig> = {
        tier: nextTier,
        coverage_scope: preset.coverage_scope,
        service_cities: mergedCities,
        delivery_eta_local:
          typeof body.delivery_eta_local === "string" && body.delivery_eta_local.trim()
            ? body.delivery_eta_local.trim()
            : preset.delivery_eta_local,
        delivery_eta_outstation:
          typeof body.delivery_eta_outstation === "string" &&
          body.delivery_eta_outstation.trim()
            ? body.delivery_eta_outstation.trim()
            : preset.delivery_eta_outstation,
        free_delivery_min_npr:
          body.free_delivery_min_npr === null
            ? null
            : typeof body.free_delivery_min_npr === "number"
              ? body.free_delivery_min_npr
              : preset.default_free_delivery_min_npr ?? currentSl.free_delivery_min_npr,
        pickup_enabled:
          typeof body.pickup_enabled === "boolean"
            ? body.pickup_enabled
            : true,
        auto_save_customer_location:
          typeof body.auto_save_customer_location === "boolean"
            ? body.auto_save_customer_location
            : true,
      };

      const shouldSyncPolicy = body.sync_delivery_policy !== false;
      const updated = store.updateBusinessProfile(tenantId, {
        service_level: nextSl,
        ...(shouldSyncPolicy ? { delivery_policy: preset.delivery_policy_template } : {}),
      });

      res.json({
        profile: updated,
        service_level_insight: store.getServiceLevelInsight(tenantId),
        saved_customers: store.getSavedCustomers(tenantId),
      });
    }
  );

  api.post(
    "/business-profile/analyze-website",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const { url, extra_notes } = req.body ?? {};
      if (!url || typeof url !== "string" || !url.trim()) {
        res.status(400).json({ detail: "Please provide a valid website URL." });
        return;
      }

      const currentProfile = store.getBusinessProfile(tenantId);
      try {
        const analysis = await analyzeBusinessWebsite({
          url: url.trim(),
          currency: currentProfile.currency,
          extraNotes: typeof extra_notes === "string" ? extra_notes : undefined,
        });

        const updatedProfile = store.updateBusinessProfile(tenantId, {
          website_url: analysis.website_url,
          website_summary: analysis.summary,
          brand_tone: analysis.brand_tone,
          extracted_offerings: analysis.offerings,
          last_website_analyzed_at: new Date().toISOString(),
          ...(analysis.suggested_business_name &&
          (!currentProfile.business_name || currentProfile.business_name === "My Business")
            ? { business_name: analysis.suggested_business_name }
            : {}),
          ...(analysis.working_hours ? { working_hours: analysis.working_hours } : {}),
          ...(analysis.delivery_policy ? { delivery_policy: analysis.delivery_policy } : {}),
          ...(analysis.return_refund_policy
            ? { return_refund_policy: analysis.return_refund_policy }
            : {}),
        });

        res.json({
          analysis,
          profile: updatedProfile,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Could not analyze website right now.";
        const statusCode = /invalid|private|internal|protocol|resolve|credentials|local network/i.test(
          message
        )
          ? 400
          : 502;
        res.status(statusCode).json({ detail: message });
      }
    }
  );

  api.post(
    "/business-profile/apply-workspace-mode",
    requireAuth,
    (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const { mode, category, offerings, complete_onboarding } = req.body ?? {};
      const validModes: WorkspaceInitMode[] = [
        "website_import",
        "category_template",
        "blank",
      ];
      if (!validModes.includes(mode as WorkspaceInitMode)) {
        res.status(400).json({ detail: "Unsupported workspace initialization mode." });
        return;
      }

      const result = store.applyWorkspaceMode(tenantId, {
        mode: mode as WorkspaceInitMode,
        category: typeof category === "string" ? (category as BusinessCategory) : undefined,
        offerings: Array.isArray(offerings)
          ? (offerings as ExtractedOffering[])
          : undefined,
        completeOnboarding: Boolean(complete_onboarding),
      });

      res.json(result);
    }
  );

  api.get("/payments/settings", requireAuth, (req: AuthedRequest, res) => {
    const prefs = store.getPreferences(req.tenant!.id);
    res.json({
      payment_methods: prefs.payment_methods,
      active_methods: getActivePaymentMethodsList(prefs),
    });
  });

  api.patch("/payments/settings", requireAuth, (req: AuthedRequest, res) => {
    const pmPatch = buildPaymentSettingsPatch(req.body?.payment_methods ?? req.body);
    if (!pmPatch) {
      res.status(400).json({ detail: "Payment settings payload is required" });
      return;
    }
    const current = store.getPreferences(req.tenant!.id).payment_methods!;
    const nextCod = pmPatch.cod_enabled ?? current.cod_enabled;
    const nextEsewa = pmPatch.esewa_enabled ?? current.esewa_enabled;
    const nextKhalti = pmPatch.khalti_enabled ?? current.khalti_enabled;
    if (!nextCod && !nextEsewa && !nextKhalti) {
      res.status(400).json({ detail: "At least one payment method must remain active." });
      return;
    }
    const updated = store.updatePreferences(req.tenant!.id, {
      payment_methods: pmPatch,
    });
    res.json({
      payment_methods: updated.payment_methods,
      active_methods: getActivePaymentMethodsList(updated),
    });
  });

  const resolvePublicBaseUrl = (req: express.Request) => {
    const envUrl = process.env.APP_URL?.trim();
    if (envUrl && envUrl !== "MY_APP_URL") {
      return envUrl.replace(/\/+$/, "");
    }
    const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "http")
      .split(",")[0]
      .trim();
    const host = String(req.headers["x-forwarded-host"] || req.get("host") || "localhost:3000")
      .split(",")[0]
      .trim();
    return `${proto}://${host}`;
  };

  const reconcileAndNotifyPaymentLink = async (
    linkId: string,
    opts?: { forceFailureCheck?: boolean }
  ) => {
    const link = store.getPaymentLinkById(linkId);
    if (!link) return null;

    if (link.status === "paid") {
      return {
        link,
        outcome: "already_paid" as const,
        reason: "Payment was already confirmed earlier.",
      };
    }

    const check =
      link.provider === "esewa"
        ? await verifyEsewaStatus({
            transactionUuid: link.id,
            expectedAmountNpr: link.amount_npr,
          })
        : link.pidx
          ? await verifyKhaltiPayment({ pidx: link.pidx })
          : {
              provider: "khalti" as const,
              gatewayStatus: opts?.forceFailureCheck ? "FAILED" : "PENDING",
              paidAmountNpr: null,
              refId: null,
              rawOk: false,
              error: "Khalti checkout has not been started yet.",
            };

    const decision = evaluateGatewayVerification({
      currentStatus: link.status,
      expectedAmountNpr: link.amount_npr,
      expiresAtIso: link.expires_at,
      check,
    });

    const nowIso = new Date().toISOString();
    const effectiveOutcome =
      opts?.forceFailureCheck && decision.outcome === "pending"
        ? "failed"
        : decision.outcome;
    const providerLabel = link.provider === "khalti" ? "Khalti" : "eSewa";

    if (effectiveOutcome === "paid") {
      const updatedLink = store.updatePaymentLink(link.id, {
        status: "paid",
        gateway_ref_id: decision.refId,
        paid_amount_npr: decision.paidAmountNpr ?? link.amount_npr,
        failure_reason: null,
        verified_at: nowIso,
        last_checked_at: nowIso,
      })!;

      if (updatedLink.order_id) {
        store.updateOrder(updatedLink.tenant_id, updatedLink.order_id, {
          status: "Completed",
          method: providerLabel,
          payment_verified_ref: decision.refId,
          payment_flag: null,
          payment_flag_reason: null,
        });
      }

      if (updatedLink.thread_id) {
        store.updateWhatsAppThread(updatedLink.tenant_id, updatedLink.thread_id, {
          payment_status: "verified",
          selected_payment_method: providerLabel,
          verified_payment_ref: decision.refId,
        });
      }

      if (!updatedLink.whatsapp_reply_sent_at) {
        const refLine = decision.refId ? `\nRef: ${decision.refId}` : "";
        const orderLine = updatedLink.order_id
          ? `\nOrder: ${updatedLink.order_id}`
          : "";
        const receiptText = `Payment received! Thank you, ${updatedLink.customer_name}.\n\nWe confirmed *NPR ${updatedLink.amount_npr.toLocaleString()}* via *${providerLabel}*.${orderLine}${refLine}\nYour order is now confirmed and being prepared.`;

        let localMsgId: string | undefined;
        if (updatedLink.thread_id) {
          const appended = store.appendWhatsAppMessage(
            updatedLink.tenant_id,
            updatedLink.thread_id,
            {
              sender: "ai",
              text: receiptText,
              delivery_status: "local_only",
              payment_method: providerLabel,
              order_total_npr: updatedLink.amount_npr,
              payment_verification: {
                verified: true,
                method: providerLabel,
                detected_amount_npr: decision.paidAmountNpr ?? updatedLink.amount_npr,
                reference_id: decision.refId ?? null,
                confidence: "high",
                reason: `Verified via ${providerLabel} server API${decision.refId ? ` (Ref: ${decision.refId})` : ""}.`,
              },
            }
          );
          localMsgId = appended?.id;
        }

        let deliveryStatus: "sent" | "local_only" | "failed" = "local_only";
        if (updatedLink.customer_phone || updatedLink.remote_jid) {
          const outcome = await dispatchTenantWhatsAppMessage({
            tenantId: updatedLink.tenant_id,
            phone: updatedLink.customer_phone,
            remoteJid: updatedLink.remote_jid ?? undefined,
            text: receiptText,
          });
          const waConn = store.whatsappByTenant.get(updatedLink.tenant_id);
          const waActive =
            Boolean(waConn?.is_connected) &&
            (waConn?.mode === "cloud_api" || waConn?.mode === "evolution_qr");
          deliveryStatus = outcome.sent
            ? "sent"
            : waActive
              ? "failed"
              : "local_only";
          if (localMsgId) {
            store.updateWhatsAppMessageDelivery(updatedLink.tenant_id, {
              localMessageId: localMsgId,
              externalMessageId: outcome.messageId,
              status: deliveryStatus,
              error: outcome.sent ? undefined : outcome.detail,
            });
          }
        }

        store.updatePaymentLink(updatedLink.id, {
          whatsapp_reply_sent_at: nowIso,
          whatsapp_delivery_status: deliveryStatus,
        });
      }

      return {
        link: store.getPaymentLinkById(link.id)!,
        outcome: "paid" as const,
        reason: decision.reason,
      };
    }

    if (effectiveOutcome === "amount_mismatch") {
      const updatedLink = store.updatePaymentLink(link.id, {
        status: "amount_mismatch",
        gateway_ref_id: decision.refId,
        paid_amount_npr: decision.paidAmountNpr,
        failure_reason: decision.reason,
        last_checked_at: nowIso,
      })!;

      if (updatedLink.order_id) {
        store.updateOrder(updatedLink.tenant_id, updatedLink.order_id, {
          payment_flag: "amount_mismatch",
          payment_flag_reason: decision.reason,
        });
      }

      if (updatedLink.thread_id) {
        store.appendWhatsAppMessage(
          updatedLink.tenant_id,
          updatedLink.thread_id,
          {
            sender: "ai",
            text: `Payment hold (${providerLabel}): ${decision.reason} Please contact the store to verify.`,
            delivery_status: "local_only",
            payment_method: providerLabel,
            payment_verification: {
              verified: false,
              method: providerLabel,
              detected_amount_npr: decision.paidAmountNpr,
              reference_id: decision.refId ?? null,
              confidence: "high",
              reason: decision.reason,
            },
          }
        );
      }

      return {
        link: updatedLink,
        outcome: "amount_mismatch" as const,
        reason: decision.reason,
      };
    }

    if (effectiveOutcome === "failed" || effectiveOutcome === "expired") {
      const updatedLink = store.updatePaymentLink(link.id, {
        status: effectiveOutcome,
        gateway_ref_id: decision.refId,
        failure_reason:
          opts?.forceFailureCheck && decision.outcome === "pending"
            ? "Payment was cancelled or failed on the gateway page."
            : decision.reason,
        last_checked_at: nowIso,
      })!;
      if (updatedLink.order_id) {
        const order = (store.ordersByTenant.get(updatedLink.tenant_id) || []).find(
          (o) => o.id === updatedLink.order_id
        );
        if (order && order.status.toLowerCase() !== "completed") {
          store.updateOrder(updatedLink.tenant_id, updatedLink.order_id, {
            payment_flag: effectiveOutcome,
            payment_flag_reason: updatedLink.failure_reason,
          });
        }
      }
      return {
        link: updatedLink,
        outcome: effectiveOutcome,
        reason: updatedLink.failure_reason || decision.reason,
      };
    }

    const updatedLink = store.updatePaymentLink(link.id, {
      last_checked_at: nowIso,
      gateway_ref_id: decision.refId ?? link.gateway_ref_id,
    })!;
    return {
      link: updatedLink,
      outcome: "pending" as const,
      reason: decision.reason,
    };
  };

  // Authenticated payment gateway & link routes
  api.get("/payments/gateway/status", requireAuth, (_req, res) => {
    res.json(getGatewayPublicStatus());
  });

  api.get("/payments/links", requireAuth, (req: AuthedRequest, res) => {
    res.json({ links: store.listPaymentLinksForTenant(req.tenant!.id) });
  });

  api.post("/payments/links", requireAuth, (req: AuthedRequest, res) => {
    const tenantId = req.tenant!.id;
    const rawProvider = String(req.body?.provider || "").trim().toLowerCase();
    if (rawProvider !== "esewa" && rawProvider !== "khalti") {
      res.status(400).json({ detail: "Provider must be 'esewa' or 'khalti'." });
      return;
    }
    const orderId =
      typeof req.body?.order_id === "string" && req.body.order_id.trim()
        ? req.body.order_id.trim()
        : null;
    const threadId =
      typeof req.body?.thread_id === "string" && req.body.thread_id.trim()
        ? req.body.thread_id.trim()
        : null;

    if (!orderId && !threadId) {
      res
        .status(400)
        .json({ detail: "Provide an order_id or thread_id to generate a payment link." });
      return;
    }

    let amountNpr = 0;
    let customerName = "Customer";
    let customerPhone = "";
    let remoteJid: string | null = null;
    let resolvedOrderId: string | null = null;
    let resolvedThreadId: string | null = null;

    if (orderId) {
      const order = (store.ordersByTenant.get(tenantId) || []).find(
        (o) => o.id === orderId
      );
      if (!order) {
        res.status(404).json({ detail: "Order not found." });
        return;
      }
      amountNpr = Number(order.amount);
      customerName = order.customer || "Customer";
      customerPhone = order.phone || "";
      resolvedOrderId = order.id;

      // Match original WhatsApp thread by phone if available
      const digits = customerPhone.replace(/\D/g, "").slice(-10);
      if (digits.length >= 7) {
        const matchThread = (store.whatsappThreadsByTenant.get(tenantId) || []).find(
          (t) => (t.phone || "").replace(/\D/g, "").slice(-10) === digits
        );
        if (matchThread) {
          resolvedThreadId = matchThread.id;
          remoteJid = matchThread.remote_jid ?? null;
        }
      }
    }

    if (threadId) {
      const thread = (store.whatsappThreadsByTenant.get(tenantId) || []).find(
        (t) => t.id === threadId
      );
      if (!thread) {
        res.status(404).json({ detail: "WhatsApp chat thread not found." });
        return;
      }
      resolvedThreadId = thread.id;
      remoteJid = thread.remote_jid ?? null;
      customerName = thread.customer_name || customerName;
      customerPhone = thread.phone || customerPhone;
      if (!resolvedOrderId) {
        amountNpr = thread.draft_items.reduce(
          (sum, line) => sum + Number(line.line_total || 0),
          0
        );
      }
    }

    if (!Number.isFinite(amountNpr) || amountNpr <= 0) {
      res.status(400).json({
        detail: "Cannot create a payment link for an empty or zero-amount order.",
      });
      return;
    }

    const link = store.createPaymentLink({
      tenant_id: tenantId,
      order_id: resolvedOrderId,
      thread_id: resolvedThreadId,
      customer_name: customerName,
      customer_phone: customerPhone,
      remote_jid: remoteJid,
      provider: rawProvider,
      amount_npr: amountNpr,
    });

    const baseUrl = resolvePublicBaseUrl(req);
    const payUrl = `${baseUrl}/pay/${encodeURIComponent(link.id)}`;
    res.status(201).json({ link, pay_url: payUrl });
  });

  api.post(
    "/payments/links/:linkId/verify",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const link = store.getPaymentLinkById(req.params.linkId);
      if (!link || link.tenant_id !== req.tenant!.id) {
        res.status(404).json({ detail: "Payment link not found." });
        return;
      }
      const result = await reconcileAndNotifyPaymentLink(link.id);
      if (!result) {
        res.status(404).json({ detail: "Payment link not found." });
        return;
      }
      res.json(result);
    }
  );

  // Public checkout & gateway return routes (mounted on app, no auth cookie needed)
  app.get("/api/payments/public/:linkId", (req, res) => {
    const link = store.getPaymentLinkById(req.params.linkId);
    if (!link) {
      res.status(404).json({ detail: "Payment link not found." });
      return;
    }
    const tenant = store.tenants.get(link.tenant_id);
    const gatewayStatus = getGatewayPublicStatus();
    res.json({
      id: link.id,
      store_name: tenant?.name || "MerchantHQ Store",
      order_id: link.order_id,
      customer_name: link.customer_name,
      provider: link.provider,
      amount_npr: link.amount_npr,
      status: link.status,
      gateway_ref_id: link.gateway_ref_id ?? null,
      failure_reason: link.failure_reason ?? null,
      expires_at: link.expires_at,
      verified_at: link.verified_at ?? null,
      env: gatewayStatus.env,
      provider_configured:
        link.provider === "esewa"
          ? gatewayStatus.esewa_configured
          : gatewayStatus.khalti_configured,
    });
  });

  app.get("/api/payments/esewa/checkout/:linkId", (req, res) => {
    const link = store.getPaymentLinkById(req.params.linkId);
    if (!link || link.provider !== "esewa") {
      res.status(404).send("Payment link not found.");
      return;
    }
    if (link.status === "paid") {
      res.redirect(302, `/payment/status?linkId=${encodeURIComponent(link.id)}`);
      return;
    }
    const esewaCfg = getEsewaConfig();
    if (!esewaCfg.configured) {
      res.status(503).send("eSewa merchant credentials are not configured.");
      return;
    }
    const baseUrl = resolvePublicBaseUrl(req);
    const form = buildEsewaPaymentFormFields({
      amountNpr: link.amount_npr,
      transactionUuid: link.id,
      successUrl: `${baseUrl}/api/payments/esewa/return`,
      failureUrl: `${baseUrl}/api/payments/esewa/failed?linkId=${encodeURIComponent(link.id)}`,
    });
    const hiddenInputs = Object.entries(form.fields)
      .map(
        ([k, v]) =>
          `<input type="hidden" name="${escapeHtmlAttr(k)}" value="${escapeHtmlAttr(v)}" />`
      )
      .join("\n");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Redirecting to eSewa...</title></head>
<body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#f8fafc;color:#0f172a;">
  <div style="text-align:center;padding:24px;">
    <p style="font-size:15px;font-weight:600;">Redirecting to eSewa...</p>
    <p style="font-size:13px;color:#64748b;">Please wait while we open the secure payment page.</p>
    <form id="esewa-pay-form" action="${escapeHtmlAttr(form.actionUrl)}" method="POST">
      ${hiddenInputs}
      <button type="submit" style="margin-top:12px;padding:10px 18px;background:#16a34a;color:#fff;border:none;border-radius:8px;font-weight:600;cursor:pointer;">Continue to eSewa</button>
    </form>
  </div>
  <script>document.getElementById("esewa-pay-form").submit();</script>
</body>
</html>`);
  });

  app.post("/api/payments/khalti/start/:linkId", async (req, res) => {
    const link = store.getPaymentLinkById(req.params.linkId);
    if (!link || link.provider !== "khalti") {
      res.status(404).json({ detail: "Payment link not found." });
      return;
    }
    if (link.status === "paid") {
      res.status(409).json({ detail: "This payment link is already paid." });
      return;
    }
    const khaltiCfg = getKhaltiConfig();
    if (!khaltiCfg.configured) {
      res.status(503).json({
        detail: "Khalti secret key is not configured on the server (set KHALTI_SECRET_KEY in .env).",
      });
      return;
    }
    try {
      const baseUrl = resolvePublicBaseUrl(req);
      const started = await initiateKhaltiPayment({
        amountNpr: link.amount_npr,
        purchaseOrderId: link.id,
        purchaseOrderName: link.order_id
          ? `Order ${link.order_id}`
          : `Payment ${link.id}`,
        returnUrl: `${baseUrl}/api/payments/khalti/return`,
        websiteUrl: baseUrl,
        customerName: link.customer_name,
        customerPhone: link.customer_phone,
      });
      store.updatePaymentLink(link.id, { pidx: started.pidx });
      res.json({ payment_url: started.paymentUrl, pidx: started.pidx });
    } catch (err) {
      res.status(502).json({
        detail:
          err instanceof Error
            ? err.message
            : "Could not start Khalti checkout.",
      });
    }
  });

  app.get("/api/payments/esewa/return", async (req, res) => {
    const rawData = String(req.query.data || "").trim();
    const decoded = safeDecodeEsewaReturnData(rawData);
    const linkId = decoded?.transaction_uuid || String(req.query.linkId || "").trim();
    if (!linkId) {
      res.redirect(302, "/payment/status?error=missing");
      return;
    }
    await reconcileAndNotifyPaymentLink(linkId).catch(() => undefined);
    res.redirect(302, `/payment/status?linkId=${encodeURIComponent(linkId)}`);
  });

  app.get("/api/payments/esewa/failed", async (req, res) => {
    const linkId = String(req.query.linkId || "").trim();
    if (!linkId) {
      res.redirect(302, "/payment/status?error=cancelled");
      return;
    }
    await reconcileAndNotifyPaymentLink(linkId, { forceFailureCheck: true }).catch(
      () => undefined
    );
    res.redirect(302, `/payment/status?linkId=${encodeURIComponent(linkId)}`);
  });

  app.get("/api/payments/khalti/return", async (req, res) => {
    const pidx = String(req.query.pidx || "").trim();
    const orderIdParam = String(req.query.purchase_order_id || "").trim();
    const link =
      (pidx ? store.getPaymentLinkByPidx(pidx) : null) ||
      (orderIdParam ? store.getPaymentLinkById(orderIdParam) : null);
    if (!link) {
      res.redirect(302, "/payment/status?error=missing");
      return;
    }
    if (pidx && !link.pidx) {
      store.updatePaymentLink(link.id, { pidx });
    }
    await reconcileAndNotifyPaymentLink(link.id).catch(() => undefined);
    res.redirect(302, `/payment/status?linkId=${encodeURIComponent(link.id)}`);
  });

  if (!process.env.NODE_TEST_CONTEXT) {
    const paymentPollTimer = setInterval(() => {
      const pending = store.listPendingPaymentLinks(35);
      for (const link of pending) {
        if (link.provider === "khalti" && !link.pidx) continue;
        reconcileAndNotifyPaymentLink(link.id).catch(() => undefined);
      }
    }, 60_000);
    paymentPollTimer.unref?.();
  }


  api.get("/payments/qr/:tenantId/:provider.png", async (req, res) => {
    const tenantId = req.params.tenantId;
    const rawProvider = String(req.params.provider || "").toLowerCase();
    const provider = rawProvider === "khalti" ? "Khalti" : rawProvider === "esewa" ? "eSewa" : null;
    if (!provider) {
      res.status(404).send("Unknown provider");
      return;
    }
    const tenant = store.tenants.get(tenantId);
    if (!tenant) {
      res.status(404).send("Store not found");
      return;
    }
    const prefs = store.getPreferences(tenantId);
    const amountRaw = Number(req.query.amount);
    const amountNpr = Number.isFinite(amountRaw) && amountRaw > 0 ? amountRaw : undefined;
    const qr = await resolvePaymentQrPngDataUrl({
      prefs,
      provider,
      storeName: tenant.name || "MerchantHQ Store",
      amountNpr,
    });
    if (qr.pngBuffer) {
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "no-store");
      res.send(qr.pngBuffer);
      return;
    }
    const fallbackBuf = await buildMerchantQrPngBuffer({
      provider,
      accountLabel: qr.accountLabel,
      storeName: tenant.name || "MerchantHQ Store",
      amountNpr,
    });
    res.setHeader("Content-Type", "image/png");
    res.send(fallbackBuf);
  });

  api.get("/payments/qr/:tenantId/:provider", (req, res) => {
    const tenantId = req.params.tenantId;
    const rawProvider = String(req.params.provider || "").toLowerCase();
    const provider = rawProvider === "khalti" ? "Khalti" : rawProvider === "esewa" ? "eSewa" : null;
    if (!provider) {
      res.status(404).send("Unknown provider");
      return;
    }
    const tenant = store.tenants.get(tenantId);
    if (!tenant) {
      res.status(404).send("Store not found");
      return;
    }
    const prefs = store.getPreferences(tenantId);
    const qr = resolvePaymentQrDataUrl({
      prefs,
      provider,
      storeName: tenant.name || "MerchantHQ Store",
    });
    const match = qr.imageUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (match) {
      res.setHeader("Content-Type", match[1]);
      res.send(Buffer.from(match[2], "base64"));
      return;
    }
    res.redirect(qr.imageUrl);
  });

  api.get("/auth/verify-token", requireAuth, (req: AuthedRequest, res) => {
    res.json({
      valid: true,
      tenant_id: req.tenant!.id,
      email: req.tenant!.email,
      user_id: req.tenant!.id,
    });
  });

  api.get("/auth/password-status", requireAuth, (req: AuthedRequest, res) => {
    const t = req.tenant!;
    res.json({
      has_password: Boolean(t.password_hash),
      is_oauth_user: t.is_oauth_user,
      oauth_provider: t.oauth_provider,
    });
  });

  api.post("/auth/add-password", requireAuth, (req: AuthedRequest, res) => {
    const t = req.tenant!;
    const { new_password, confirm_password } = req.body ?? {};
    if (t.password_hash) {
      res.status(400).json({ detail: "Password already set" });
      return;
    }
    if (!new_password || new_password.length < 8) {
      res
        .status(400)
        .json({ detail: "Password must be at least 8 characters" });
      return;
    }
    if (new_password !== confirm_password) {
      res.status(400).json({ detail: "Passwords do not match" });
      return;
    }
    t.password_hash = hashPassword(new_password);
    res.json({ success: true, message: "Password added successfully" });
  });

  api.post("/auth/change-password", requireAuth, (req: AuthedRequest, res) => {
    const t = req.tenant!;
    const { old_password, new_password } = req.body ?? {};
    if (!t.password_hash || !verifyPassword(old_password ?? "", t.password_hash)) {
      res.status(400).json({ detail: "Current password is incorrect" });
      return;
    }
    if (!new_password || new_password.length < 8) {
      res
        .status(400)
        .json({ detail: "New password must be at least 8 characters" });
      return;
    }
    t.password_hash = hashPassword(new_password);
    res.json({ success: true, message: "Password updated successfully" });
  });

  api.get("/auth/waitlist-status", (_req, res) => {
    res.json({ waitlist_enabled: store.appSettings.waitlist_enabled });
  });

  // ==========================================================================
  // OAuth Routes
  // ==========================================================================
  const resolveRequestOrigin = (req: Request) => {
    const reqHost = (req.get("host") || "").trim();
    const envAppUrl = process.env.APP_URL?.trim();
    if (
      reqHost &&
      !reqHost.startsWith("localhost") &&
      !reqHost.startsWith("127.0.0.1") &&
      !reqHost.startsWith("ais-dev-")
    ) {
      const proto = req.headers["x-forwarded-proto"]
        ? String(req.headers["x-forwarded-proto"]).split(",")[0].trim()
        : req.protocol || "https";
      return `${proto}://${reqHost}`;
    }
    return envAppUrl && envAppUrl !== "MY_APP_URL"
      ? envAppUrl.replace(/\/+$/, "")
      : `${req.protocol}://${reqHost || "localhost:3000"}`;
  };

  api.get("/oauth/google/auth-url", (req, res) => {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    if (!clientId) {
      res.json({ auth_url: null });
      return;
    }
    const baseUrl = resolveRequestOrigin(req);
    const redirectUri = `${baseUrl}/api/v1/oauth/google/callback`;
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      access_type: "offline",
    });
    res.json({
      auth_url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    });
  });

  api.post("/oauth/google/token", (_req, res) => {
    res.status(400).json({
      detail: "Google OAuth token exchange requires configured Google credentials",
    });
  });

  // ==========================================================================
  // Waitlist Routes
  // ==========================================================================
  api.get("/waitlist/status", requireAuth, (req: AuthedRequest, res) => {
    res.json(store.getWaitlistStatusForTenant(req.tenant!.id));
  });

  api.post("/waitlist/submit", requireAuth, (req: AuthedRequest, res) => {
    const { message, use_case, business_type } = req.body ?? {};
    res.json(
      store.submitWaitlistForTenant(req.tenant!, {
        message,
        use_case,
        business_type,
      })
    );
  });

  api.get("/waitlist/check-access", requireAuth, (req: AuthedRequest, res) => {
    const tenant = req.tenant!;
    const entry = Array.from(store.waitlist.values()).find(
      (w) => w.tenant_id === tenant.id && w.is_approved
    );
    const hasAccess =
      !store.appSettings.waitlist_enabled ||
      tenant.is_waitlist_approved ||
      Boolean(entry);
    res.json({ has_access: hasAccess, is_approved: hasAccess });
  });

  // ==========================================================================
  // Chat & Conversations Routes (SSE Streaming with Gemini)
  // ==========================================================================
  api.post("/chat/stream", requireAuth, async (req: AuthedRequest, res) => {
    const tenant = req.tenant!;
    const { messages, conversation_id } = req.body ?? {};

    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ detail: "Messages array cannot be empty" });
      return;
    }

    const lastMessage = messages[messages.length - 1];
    const lastText =
      typeof lastMessage?.content === "string" ? lastMessage.content.trim() : "";
    const lastImages: ImageAttachmentInput[] = Array.isArray(lastMessage?.images)
      ? lastMessage.images
          .filter(
            (img: unknown): img is ImageAttachmentInput =>
              Boolean(img) &&
              typeof (img as ImageAttachmentInput).data === "string" &&
              typeof (img as ImageAttachmentInput).mimeType === "string"
          )
          .slice(0, 4)
      : [];

    if (!lastText && lastImages.length === 0) {
      res.status(400).json({ detail: "Message text or image is required" });
      return;
    }

    let conversation: ConversationRecord | undefined;
    if (conversation_id && typeof conversation_id === "string") {
      const existing = store.conversations.get(conversation_id);
      if (existing && existing.tenant_id === tenant.id) {
        conversation = existing;
      }
    }

    if (!conversation) {
      const newConvId = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const titleSource = lastText || "Product Image Analysis";
      conversation = {
        id: newConvId,
        tenant_id: tenant.id,
        title: titleSource.slice(0, 60),
        model: getActiveModelName(),
        created_at: nowIso,
        last_message_at: nowIso,
        messages: [],
      };
      store.conversations.set(newConvId, conversation);
    }

    if (!isAiConfigured()) {
      res.status(503).json({
        detail:
          "No AI provider key is configured. Add GEMINI_API_KEY, OPENAI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in .env (or Secrets) to enable AI chat, image analysis, and tools.",
      });
      return;
    }

    const ordersSummary = store.getOrdersResponse(tenant.id);
    const bookkeepingSummary = store.getAccountingSummary(tenant.id);
    const sheetsState = store.googleSheetsByTenant.get(tenant.id);
    const waState = store.whatsappByTenant.get(tenant.id);
    const automationsList = store.listAutomations(tenant.id);
    const recentInvoices = store.getInvoices(tenant.id).slice(0, 5);
    const intelligence = store.getBusinessIntelligence(tenant.id);
    const tenantPrefs = store.getPreferences(tenant.id);
    const businessProfile = store.getBusinessProfile(tenant.id);

    const businessContext = JSON.stringify(
      {
        business_owner: tenant.name || tenant.email,
        business_profile: {
          business_name: businessProfile.business_name,
          category: businessProfile.business_category,
          custom_category_label: businessProfile.custom_category_label,
          location: businessProfile.location,
          currency: businessProfile.currency,
          website_url: businessProfile.website_url,
          website_summary: businessProfile.website_summary,
          brand_tone: businessProfile.brand_tone,
          working_hours: businessProfile.working_hours,
          delivery_policy: businessProfile.delivery_policy,
          return_refund_policy: businessProfile.return_refund_policy,
        },
        owner_invoice_email: store.getOwnerInvoiceEmail(tenant.id),
        ai_preferences: {
          concise_ai_replies: tenantPrefs.concise_ai_replies,
          email_alerts_enabled: tenantPrefs.email_alerts_enabled,
        },
        orders_stats: ordersSummary.stats,
        recent_orders: ordersSummary.orders.slice(0, 5),
        bookkeeping_pnl: bookkeepingSummary,
        recent_expenses: store.getExpenses(tenant.id).slice(0, 5),
        longitudinal_summary: intelligence.period_summary,
        weekly_trajectory: intelligence.weekly_series,
        what_to_keep: intelligence.keep_list.map((s) => ({
          name: s.name,
          stock_qty: s.current_stock,
          unit: s.unit,
          decision: s.decision_tag,
          weekly_requests: s.weekly_requests,
          trend_pct: s.trend_pct,
          captured_npr: s.captured_revenue_npr,
          missed_npr: s.missed_revenue_npr,
          headline: s.headline,
        })),
        what_not_to_keep_or_reduce: intelligence.drop_or_reduce_list.map((s) => ({
          name: s.name,
          stock_qty: s.current_stock,
          unit: s.unit,
          decision: s.decision_tag,
          capital_tied_npr: s.capital_tied_npr,
          headline: s.headline,
          reason: s.reason,
        })),
        growth_opportunities: intelligence.opportunities,
        top_delivery_locations: intelligence.top_locations,
        co_ordered_pairs: intelligence.co_ordered_pairs,
        payment_mix: intelligence.payment_mix,
        saved_business_memories: intelligence.memories.map((m) => ({
          category: m.category,
          fact: m.fact,
        })),
        recent_whatsapp_invoices: recentInvoices.map((inv) => ({
          id: inv.id,
          customer: inv.customer_name,
          phone: inv.customer_phone,
          location: inv.delivery_location,
          total: inv.total_display,
        })),
        automations: automationsList.map((a) => ({
          id: a.id,
          name: a.name,
          channel: a.channel,
          trigger: a.trigger,
          action: a.action,
          enabled: a.enabled,
        })),
        integrations: {
          google_sheets: Boolean(sheetsState?.is_connected),
          built_in_bookkeeping: true,
          whatsapp: Boolean(waState?.is_connected),
        },
      },
      null,
      2
    );

    const toolExecutor: ChatToolExecutor = async (name, args) => {
      if (name === "create_campaign_poster") {
        const productName = String(args.productName || "Featured Product").trim();
        const price = args.price ? String(args.price).trim() : undefined;
        const offer = args.offer ? String(args.offer).trim() : undefined;
        const channel = args.channel ? String(args.channel).trim() : undefined;
        const primaryImage = lastImages[0] ?? null;

        const creative = await generateCampaignCreative({
          productName,
          price,
          offer,
          channel,
          image: primaryImage,
          businessProfile,
        });

        let photoDataUrl = primaryImage
          ? `data:${primaryImage.mimeType};base64,${primaryImage.data}`
          : null;
        let imageSource: "cloudflare_ai" | "uploaded_photo" | "catalog_photo" | "layout_only" =
          photoDataUrl ? "uploaded_photo" : "layout_only";

        if (!photoDataUrl) {
          const invMatch = store
            .getInventory(tenant.id)
            .find((i) =>
              productName.toLowerCase().includes(i.name.toLowerCase()) ||
              i.name.toLowerCase().includes(productName.toLowerCase())
            );
          if (invMatch?.image_url?.startsWith("data:image/")) {
            photoDataUrl = invMatch.image_url;
            imageSource = "catalog_photo";
          }
        }

        if (isCloudflareWorkersAiConfigured()) {
          try {
            const enhanced = await enhanceProductPhotoWithCloudflare({
              productName,
              imageBase64: photoDataUrl || undefined,
              visualNotes: offer || creative.subheadline,
              style: "marketing",
            });
            photoDataUrl = enhanced.dataUrl;
            imageSource = "cloudflare_ai";
          } catch {
            // Keep uploaded/catalog photo cleanly if Cloudflare image call fails
          }
        }

        // Save PURE full-bleed studio/product photo directly (no text boxes, badges, or buttons stamped onto the photo).
        // All headline, pricing, offer, and hashtags live cleanly in the caption below the image.
        const createdPoster = photoDataUrl
          ? store.createPoster(tenant.id, {
              caption: creative.caption,
              imageUrl: photoDataUrl,
            })
          : store.createSvgPoster(tenant.id, {
              productName,
              headline: creative.headline,
              subheadline: creative.subheadline,
              price: price || "",
              badge: creative.badge,
              bullets: creative.bullets,
              cta: creative.cta,
              theme: creative.theme,
              productImageDataUrl: null,
              caption: creative.caption,
            });

        const actionCard: ChatActionResult = {
          id: createdPoster.id,
          type: "poster",
          title: creative.headline,
          subtitle: price || creative.subheadline,
          image_url: createdPoster.image_url,
          caption: createdPoster.image_caption || creative.caption,
          link_path: "/campaigns",
        };

        return {
          actionCard,
          response: {
            success: true,
            poster_id: createdPoster.id,
            image_url: createdPoster.image_url,
            image_source: imageSource,
            has_photo: Boolean(photoDataUrl),
            headline: creative.headline,
            caption: createdPoster.image_caption,
            saved_to: "Marketing Hub (/campaigns)",
            note:
              imageSource === "cloudflare_ai"
                ? "Generated studio product image with Cloudflare Workers AI and embedded it inside the poster."
                : imageSource === "uploaded_photo" || imageSource === "catalog_photo"
                  ? "Embedded the real product photo inside the designed poster image. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in .env for AI studio photo enhancement."
                  : "Saved a branded layout poster without a photo. Upload a photo or add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in .env to generate a real AI product image.",
          },
        };
      }

      if (name === "manage_automation") {
        const operation = String(args.operation || "create").toLowerCase();
        const ruleName = String(args.name || "Custom Store Automation").trim();
        const validChannels: AutomationRuleRecord["channel"][] = [
          "Sales Connector",
          "Agent Payments",
          "Inventory Config",
          "Accounts Agent",
          "Marketing Hub",
        ];
        const rawChannel = String(args.channel || "Sales Connector");
        const channel = validChannels.includes(
          rawChannel as AutomationRuleRecord["channel"]
        )
          ? (rawChannel as AutomationRuleRecord["channel"])
          : "Sales Connector";

        let rule: AutomationRuleRecord | null = null;
        if (operation === "toggle") {
          rule = store.toggleAutomation(
            tenant.id,
            ruleName,
            typeof args.enabled === "boolean" ? args.enabled : undefined
          );
        }
        if (!rule) {
          rule = store.createAutomation(tenant.id, {
            name: ruleName,
            trigger: String(args.trigger || "New customer event"),
            action: String(args.action || "Run automated store workflow"),
            channel,
            enabled: typeof args.enabled === "boolean" ? args.enabled : true,
          });
        }

        const actionCard: ChatActionResult = {
          id: rule.id,
          type: "automation",
          title: rule.name,
          subtitle: `${rule.trigger} -> ${rule.action}`,
          status: rule.enabled ? "Active" : "Paused",
          link_path: "/automations",
        };

        return {
          actionCard,
          response: {
            success: true,
            automation_id: rule.id,
            name: rule.name,
            enabled: rule.enabled,
            channel: rule.channel,
            saved_to: "Automations (/automations)",
          },
        };
      }

      if (name === "get_bookkeeping_summary") {
        return {
          response: {
            success: true,
            summary: store.getAccountingSummary(tenant.id),
            recent_expenses: store.getExpenses(tenant.id).slice(0, 8),
          },
        };
      }

      if (name === "record_expense") {
        const description = String(args.description || "Store expense").trim();
        const amount = Math.max(1, Number(args.amount) || 0);
        const category = args.category ? String(args.category) : "Other";
        const method = args.method ? String(args.method) : "Cash";
        const expense = store.addExpense(tenant.id, {
          description,
          amount,
          category,
          method,
        });
        const actionCard: ChatActionResult = {
          id: expense.id,
          type: "order",
          title: `${expense.id} · ${expense.description}`,
          subtitle: `${expense.amount_display} (${expense.category})`,
          status: expense.method,
          link_path: "/chat/payments?view=accounting",
        };
        return {
          actionCard,
          response: {
            success: true,
            expense,
            summary: store.getAccountingSummary(tenant.id),
          },
        };
      }

      if (name === "record_order") {
        const customer = String(args.customer || "Walk-in Customer").trim();
        const amount = Math.max(1, Number(args.amount) || 0);
        const method = String(args.method || "eSewa").trim();
        const status = args.status ? String(args.status) : "Pending";
        const order = store.addOrder(tenant.id, {
          customer,
          amount,
          method,
          status,
        });

        const actionCard: ChatActionResult = {
          id: order.id,
          type: "order",
          title: `${order.id} · ${order.customer}`,
          subtitle: `${order.amount_display} via ${order.method}`,
          status: order.status,
          link_path: "/chat/payments",
        };

        return {
          actionCard,
          response: {
            success: true,
            order_id: order.id,
            amount_display: order.amount_display,
            status: order.status,
          },
        };
      }

      if (name === "get_stock_demand_insights") {
        const focus = String(args.focus || "all").toLowerCase();
        const all = store.getStockSuggestions(tenant.id);
        const filtered =
          focus === "keep_more" || focus === "keep_less"
            ? all.filter((s) => s.recommendation === focus)
            : all;

        return {
          response: {
            success: true,
            keep_more: all.filter((s) => s.recommendation === "keep_more"),
            keep_less: all.filter((s) => s.recommendation === "keep_less"),
            suggestions: filtered,
          },
        };
      }

      if (name === "get_business_growth_plan") {
        const intel = store.getBusinessIntelligence(tenant.id);
        return {
          response: {
            success: true,
            period_summary: intel.period_summary,
            weekly_series: intel.weekly_series,
            what_to_keep: intel.keep_list,
            what_not_to_keep_or_reduce: intel.drop_or_reduce_list,
            top_locations: intel.top_locations,
            co_ordered_pairs: intel.co_ordered_pairs,
            payment_mix: intel.payment_mix,
            opportunities: intel.opportunities,
            memories: intel.memories,
          },
        };
      }

      if (name === "update_inventory_decision") {
        const productName = String(args.productName || "").trim();
        const inv = store.getInventory(tenant.id);
        const target =
          findMatchingInventoryItem(productName, inv) ||
          inv.find((i) =>
            i.name.toLowerCase().includes(productName.toLowerCase())
          );

        if (!target) {
          return {
            response: {
              success: false,
              error: `Product "${productName}" not found in inventory.`,
            },
          };
        }

        const addQty =
          typeof args.addQty === "number" && Number.isFinite(args.addQty)
            ? Math.round(args.addQty)
            : undefined;
        const validPolicies: StockPolicy[] = [
          "auto",
          "keep_more",
          "keep_steady",
          "reduce_stock",
          "discontinue",
        ];
        const rawPolicy = String(args.stockPolicy || "").toLowerCase();
        const stockPolicy = validPolicies.includes(rawPolicy as StockPolicy)
          ? (rawPolicy as StockPolicy)
          : undefined;

        const updated = store.adjustInventoryStock(tenant.id, target.id, {
          delta: addQty,
          stock_policy: stockPolicy,
        });

        const policyLabel = stockPolicy
          ? stockPolicy === "discontinue"
            ? "Discontinued"
            : stockPolicy === "keep_more"
              ? "Keep More"
              : stockPolicy === "reduce_stock"
                ? "Reduce Stock"
                : stockPolicy === "keep_steady"
                  ? "Keep Steady"
                  : "Auto"
          : `${updated?.stock_qty ?? target.stock_qty} ${target.unit}`;

        const actionCard: ChatActionResult = {
          id: target.id,
          type: "inventory",
          title: `${target.name} updated`,
          subtitle: `${addQty ? `${addQty > 0 ? "+" : ""}${addQty} ${target.unit} · ` : ""}Now ${updated?.stock_qty ?? target.stock_qty} ${target.unit}`,
          status: policyLabel,
          link_path: "/inventory",
        };

        return {
          actionCard,
          response: {
            success: true,
            item: updated,
            suggestions: store.getStockSuggestions(tenant.id),
          },
        };
      }

      if (name === "save_business_memory") {
        const fact = String(args.fact || "").trim();
        if (!fact) {
          return { response: { success: false, error: "Fact is required" } };
        }
        const validCategories: BusinessMemoryCategory[] = [
          "demand_pattern",
          "inventory_rule",
          "customer_insight",
          "growth_goal",
        ];
        const rawCat = String(args.category || "customer_insight");
        const category = validCategories.includes(
          rawCat as BusinessMemoryCategory
        )
          ? (rawCat as BusinessMemoryCategory)
          : "customer_insight";

        const saved = store.addBusinessMemory(tenant.id, {
          fact,
          category,
          source: "ai_learned",
        });

        const actionCard: ChatActionResult = {
          id: saved.id,
          type: "memory",
          title: "Saved Business Memory",
          subtitle: saved.fact,
          status: saved.category.replace("_", " "),
        };

        return {
          actionCard,
          response: {
            success: true,
            memory: saved,
          },
        };
      }

      if (name === "get_customer_and_order_analytics") {
        return {
          response: {
            success: true,
            ...store.getCustomerAndOrderAnalytics(tenant.id),
          },
        };
      }

      if (name === "create_promotional_email") {
        const requestedProduct = String(args.productName || "").trim();
        const offerText = String(args.offerText || "Limited-time fresh store offer").trim();
        const recipientEmail = String(args.recipientEmail || "").trim();
        const inv = store.getInventory(tenant.id);
        const matched = findMatchingInventoryItem(requestedProduct, inv);
        const productTitle = matched?.name || requestedProduct || "Featured Store Pick";
        const priceDisplay = matched ? `NPR ${matched.price.toLocaleString()} / ${matched.unit}` : "Special Store Price";
        const storeLabel = tenant.name || "MerchantHQ Store";
        const esc = (s: string) =>
          s
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");

        const subject = `${storeLabel}: ${productTitle} — ${offerText}`;
        const htmlBody = `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;">
          <p style="font-size:12px;font-weight:600;color:#047857;text-transform:uppercase;letter-spacing:0.06em;margin:0 0 8px;">${esc(storeLabel)}</p>
          <h2 style="margin:0 0 8px;font-size:22px;">${esc(productTitle)}</h2>
          <p style="margin:0 0 14px;font-size:16px;font-weight:700;color:#0f172a;">${esc(priceDisplay)}</p>
          <p style="margin:0 0 18px;font-size:14px;line-height:1.5;color:#475569;">${esc(offerText)}. Reply on WhatsApp anytime to reserve yours for fast local delivery.</p>
        </div>`;

        let emailDeliveryNote = "Drafted promotional email preview (no recipient specified).";
        let emailStatus = "Draft Ready";
        const resendKey = process.env.RESEND_API_KEY?.trim();
        if (recipientEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
          if (resendKey) {
            try {
              const fromEmail =
                process.env.RESEND_FROM_EMAIL?.trim() || "MerchantHQ <onboarding@resend.dev>";
              const sendResp = await fetch("https://api.resend.com/emails", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${resendKey}`,
                },
                body: JSON.stringify({
                  from: fromEmail,
                  to: [recipientEmail],
                  subject,
                  html: htmlBody,
                }),
              });
              if (sendResp.ok) {
                emailDeliveryNote = `Sent promotional email to ${recipientEmail}.`;
                emailStatus = "Sent";
              } else {
                emailDeliveryNote = `Draft ready for ${recipientEmail} (email provider returned ${sendResp.status}).`;
              }
            } catch {
              emailDeliveryNote = `Draft ready for ${recipientEmail} (email transport unavailable).`;
            }
          } else {
            emailDeliveryNote = `Draft ready for ${recipientEmail}. Add RESEND_API_KEY in Secrets to dispatch live emails.`;
          }
        }

        const actionCard: ChatActionResult = {
          id: `email-${crypto.randomUUID().slice(0, 8)}`,
          type: "poster",
          title: subject,
          subtitle: `${priceDisplay} · ${emailDeliveryNote}`,
          caption: `${productTitle} (${priceDisplay}) — ${offerText}`,
          status: emailStatus,
          link_path: "/campaigns",
        };

        return {
          actionCard,
          response: {
            success: true,
            subject,
            product: productTitle,
            price: priceDisplay,
            offer: offerText,
            delivery_note: emailDeliveryNote,
            html_preview: htmlBody,
          },
        };
      }

      return {
        response: { error: `Unknown tool: ${name}` },
      };
    };

    const streamResult = streamBusinessAgentReply({
      messages: messages.map(
        (m: {
          role?: string;
          content?: string;
          images?: ImageAttachmentInput[];
        }) => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: String(m.content || ""),
          images: Array.isArray(m.images) ? m.images.slice(0, 4) : undefined,
        })
      ),
      businessContext,
      businessProfile,
      conciseReplies: tenantPrefs.concise_ai_replies,
      toolExecutor,
    });

    const nowIso = new Date().toISOString();
    const userMsgId = crypto.randomUUID();
    const assistantMsgId = crypto.randomUUID();
    const imagePreviews = lastImages.map(
      (img) => `data:${img.mimeType};base64,${img.data}`
    );

    const userRecord: ChatMessageRecord = {
      id: userMsgId,
      conversation_id: conversation.id,
      tenant_id: tenant.id,
      role: "user",
      content: lastText || "Analyze attached image",
      image_previews: imagePreviews.length > 0 ? imagePreviews : undefined,
      status: "completed",
      created_at: nowIso,
    };

    const assistantRecord: ChatMessageRecord = {
      id: assistantMsgId,
      conversation_id: conversation.id,
      tenant_id: tenant.id,
      role: "assistant",
      content: "",
      actions: [],
      status: "pending",
      created_at: nowIso,
    };

    conversation.messages.push(userRecord, assistantRecord);
    conversation.last_message_at = nowIso;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.setHeader("Connection", "keep-alive");

    const snapshotPayload = {
      conversation: {
        id: conversation.id,
        title: conversation.title,
        model: conversation.model,
        tenant_id: conversation.tenant_id,
        created_at: conversation.created_at,
      },
      message: {
        id: userRecord.id,
        conversation_id: userRecord.conversation_id,
        role: userRecord.role,
        content: userRecord.content,
        status: userRecord.status,
        created_at: userRecord.created_at,
      },
    };

    res.write(`event: snapshot\n`);
    res.write(`data: ${JSON.stringify(snapshotPayload)}\n\n`);

    let fullContent = "";
    try {
      for await (const chunk of streamResult) {
        if (chunk.actionCard) {
          assistantRecord.actions = [
            ...(assistantRecord.actions || []),
            chunk.actionCard,
          ];
          res.write(`event: tool_result\n`);
          res.write(`data: ${JSON.stringify(chunk.actionCard)}\n\n`);
        }
        const delta = chunk.text || "";
        if (!delta) continue;
        fullContent += delta;
        res.write(
          `data: ${JSON.stringify({
            conversation_id: conversation.id,
            message_id: assistantMsgId,
            delta,
            done: false,
          })}\n\n`
        );
      }

      assistantRecord.content = fullContent;
      assistantRecord.status = "completed";
      conversation.last_message_at = new Date().toISOString();
      store.saveToDisk();
    } catch (err) {
      const rawErr =
        err instanceof Error ? err.message : "Streaming interrupted";
      let friendlyMsg = rawErr;
      if (/429|RESOURCE_EXHAUSTED|quota/i.test(rawErr)) {
        friendlyMsg =
          "AI request limit reached on the current Gemini free-tier quota. Please wait a moment and try again, or configure a billing-enabled API key in Settings > Secrets.";
      } else if (/503|UNAVAILABLE|high demand/i.test(rawErr)) {
        friendlyMsg =
          "The AI model is temporarily experiencing high demand. Please retry in a few seconds.";
      } else {
        try {
          const parsed = JSON.parse(rawErr) as { error?: { message?: string } };
          if (parsed.error?.message) {
            friendlyMsg = parsed.error.message;
          }
        } catch {
          // keep rawErr if plain text
        }
      }
      assistantRecord.content = fullContent || `Error: ${friendlyMsg}`;
      assistantRecord.status = "failed";
      store.saveToDisk();
      res.write(
        `data: ${JSON.stringify({
          conversation_id: conversation.id,
          message_id: assistantMsgId,
          delta: `\n\n> **Error:** ${friendlyMsg}`,
          done: false,
        })}\n\n`
      );
    }

    res.write(
      `data: ${JSON.stringify({
        conversation_id: conversation.id,
        message_id: assistantMsgId,
        delta: "",
        done: true,
      })}\n\n`
    );
    res.write("data: [DONE]\n\n");
    res.end();
  });

  api.get("/chat/conversations", requireAuth, (req: AuthedRequest, res) => {
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    res.json(store.getConversationsForTenant(req.tenant!.id, limit, offset));
  });

  api.get(
    "/chat/conversations/:conversationId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const conv = store.conversations.get(req.params.conversationId);
      if (!conv || conv.tenant_id !== req.tenant!.id) {
        res.status(404).json({ detail: "Conversation not found" });
        return;
      }
      res.json({
        id: conv.id,
        title: conv.title,
        created_at: conv.created_at,
        last_message_at: conv.last_message_at,
        messages: conv.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          image_previews: m.image_previews,
          actions: m.actions,
          created_at: m.created_at,
          status: m.status,
        })),
        message_count: conv.messages.length,
      });
    }
  );

  // ==========================================================================
  // Posters / Campaigns Routes
  // ==========================================================================
  api.get("/posters", requireAuth, (req: AuthedRequest, res) => {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(req.query.page_size) || 20, 1), 100);
    const tenantPosters = Array.from(store.posters.values())
      .filter((p) => p.tenant_id === req.tenant!.id)
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
    const total = tenantPosters.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const start = (page - 1) * pageSize;
    const items = tenantPosters.slice(start, start + pageSize).map((p) => ({
      id: p.id,
      tenant_id: p.tenant_id,
      image_url: p.image_url,
      image_caption: p.image_caption,
      created_at: p.created_at,
    }));

    res.json({
      items,
      total,
      page,
      page_size: pageSize,
      total_pages: totalPages,
    });
  });

  api.get("/posters/:posterId/image", (req, res) => {
    const poster = store.posters.get(req.params.posterId);
    if (!poster || !poster.svg_markup) {
      res.status(404).send("Not found");
      return;
    }
    res.setHeader("Content-Type", "image/svg+xml");
    res.send(poster.svg_markup);
  });

  api.get("/posters/:posterId/image.png", async (req, res) => {
    const posterId = String(req.params.posterId || "").trim();
    if (!/^[a-zA-Z0-9_-]+$/.test(posterId)) {
      res.status(400).send("Invalid poster ID");
      return;
    }
    const poster = store.posters.get(posterId);
    if (!poster) {
      res.status(404).send("Not found");
      return;
    }
    try {
      const raster = await resolvePosterRasterBuffer(poster, __dirname);
      if (!raster) {
        res.status(404).send("Raster image unavailable");
        return;
      }
      res.setHeader("Content-Type", raster.mimeType);
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.send(raster.buffer);
    } catch {
      res.status(500).send("Failed to render poster image");
    }
  });

  api.post("/posters/generate", requireAuth, async (req: AuthedRequest, res) => {
    const {
      productName,
      price,
      offer,
      channel,
      image,
      auto_publish_account_ids,
      auto_publish_whatsapp_phones,
      include_whatsapp_cta,
    } = req.body ?? {};
    if (!productName || typeof productName !== "string" || !productName.trim()) {
      res.status(400).json({ detail: "Product name is required" });
      return;
    }

    const validImage: ImageAttachmentInput | null =
      image &&
      typeof image.data === "string" &&
      typeof image.mimeType === "string"
        ? { data: image.data, mimeType: image.mimeType }
        : null;

    try {
      const tenantId = req.tenant!.id;
      const tenantBusinessProfile = store.getBusinessProfile(tenantId);
      const creative = await generateCampaignCreative({
        productName: productName.trim(),
        price: typeof price === "string" ? price.trim() : undefined,
        offer: typeof offer === "string" ? offer.trim() : undefined,
        channel: typeof channel === "string" ? channel.trim() : undefined,
        image: validImage,
        businessProfile: tenantBusinessProfile,
      });

      let productImageDataUrl = validImage
        ? `data:${validImage.mimeType};base64,${validImage.data}`
        : null;

      if (!productImageDataUrl) {
        const invMatch = store
          .getInventory(tenantId)
          .find((i) =>
            productName.trim().toLowerCase().includes(i.name.toLowerCase()) ||
            i.name.toLowerCase().includes(productName.trim().toLowerCase())
          );
        if (invMatch?.image_url?.startsWith("data:image/")) {
          productImageDataUrl = invMatch.image_url;
        }
      }

      if (isCloudflareWorkersAiConfigured()) {
        try {
          const enhanced = await enhanceProductPhotoWithCloudflare({
            productName: productName.trim(),
            imageBase64: productImageDataUrl || undefined,
            visualNotes: typeof offer === "string" ? offer.trim() : creative.subheadline,
            style: "marketing",
          });
          productImageDataUrl = enhanced.dataUrl;
        } catch {
          // Keep uploaded/catalog photo cleanly if Cloudflare image call fails
        }
      }

      const origin = resolveRequestOrigin(req);
      const storeUrl = req.tenant?.slug
        ? buildStorefrontUrl(origin, req.tenant.slug)
        : null;
      const waState = store.whatsappByTenant.get(tenantId);
      const waPhone =
        waState?.business_phone || waState?.cloud_display_phone || "";
      const waOrderUrl =
        include_whatsapp_cta !== false && waPhone
          ? buildWhatsAppOrderLink(waPhone, productName.trim())
          : null;

      const enrichedCaption = formatCampaignCaptionWithTagsAndLinks({
        baseCaption: creative.caption,
        productName: productName.trim(),
        businessCategory: tenantBusinessProfile.business_category,
        businessName: tenantBusinessProfile.business_name,
        storeUrl,
        waOrderUrl,
      });

      // Pure full-bleed photo whenever we have an AI-generated or uploaded/catalog image
      // (no cheesy borders, badges, or text stamped onto the photo).
      const created = productImageDataUrl
        ? store.createPoster(tenantId, {
            caption: enrichedCaption,
            imageUrl: productImageDataUrl,
          })
        : store.createPoster(tenantId, {
            caption: enrichedCaption,
            svgMarkup: buildCommercialAdPosterSvg({
              productName: productName.trim(),
              price: typeof price === "string" ? price.trim() : undefined,
              headline: creative.headline,
              subheadline: creative.subheadline,
              badge: creative.badge,
              bullets: creative.bullets,
              cta: creative.cta,
              theme: creative.theme,
              productImageDataUrl: null,
            }),
          });

      let publish_summary: {
        jobs: SocialPostJobRecord[];
        published_count: number;
        failed_count: number;
        whatsapp_sent_count: number;
        whatsapp_failed_count: number;
      } | null = null;

      const requestedAccountIds = Array.isArray(auto_publish_account_ids)
        ? auto_publish_account_ids.filter(
            (id): id is string => typeof id === "string" && id.trim().length > 0
          )
        : [];
      const requestedWaPhones = Array.isArray(auto_publish_whatsapp_phones)
        ? auto_publish_whatsapp_phones
            .map((p) => (typeof p === "string" ? p.trim() : ""))
            .filter(Boolean)
        : [];

      if (requestedAccountIds.length > 0 || requestedWaPhones.length > 0) {
        const tenantAccounts = store.getSocialAccounts(tenantId);
        const selectedAccounts = tenantAccounts.filter((a) =>
          requestedAccountIds.includes(a.id)
        );
        const imagePngUrl = `${origin}/api/v1/posters/${encodeURIComponent(created.id)}/image.png`;
        const jobs: SocialPostJobRecord[] = [];

        for (const account of selectedAccounts) {
          const job = store.createSocialPostJob(tenantId, {
            poster_id: created.id,
            social_account_id: account.id,
            platform: account.platform,
            account_name: account.account_name,
            campaign_title: productName.trim(),
            caption: enrichedCaption,
            image_png_url: imagePngUrl,
            include_whatsapp_cta: Boolean(waOrderUrl),
            scheduled_for: null,
            status: "queued",
          });
          const ran = await executeSocialPostJob({
            tenantId,
            jobId: job.id,
            publicOrigin: origin,
            rootDir: __dirname,
          });
          jobs.push(ran || job);
        }

        const cleanWhatsAppPhotoCaption = (enrichedCaption || "")
          .replace(/(?:order\s+(?:directly\s+)?on\s+whatsapp|browse\s+more|order\s+online)\s*:?\s*https?:\/\/\S+/gi, "")
          .replace(/https?:\/\/\S+/gi, "")
          .replace(/#[A-Za-z0-9_]+/g, "")
          .replace(/[ \t]{2,}/g, " ")
          .replace(/\n{3,}/g, "\n\n")
          .trim() || productName.trim();

        let waSent = 0;
        let waFailed = 0;
        for (const phone of requestedWaPhones) {
          const waOutcome = await dispatchTenantWhatsAppMessage({
            tenantId,
            phone,
            text: cleanWhatsAppPhotoCaption,
            mediaUrl: imagePngUrl,
            fileName: `campaign-${created.id.slice(0, 8)}.png`,
          });
          if (waOutcome.sent) waSent += 1;
          else waFailed += 1;
        }

        publish_summary = {
          jobs,
          published_count: jobs.filter((j) => j.status === "published").length,
          failed_count: jobs.filter((j) => j.status === "failed").length,
          whatsapp_sent_count: waSent,
          whatsapp_failed_count: waFailed,
        };
      }

      res.status(201).json({
        id: created.id,
        tenant_id: created.tenant_id,
        image_url: created.image_url,
        image_caption: created.image_caption,
        created_at: created.created_at,
        storefront_url: storeUrl,
        publish_summary,
      });
    } catch (err) {
      const detail =
        err instanceof Error
          ? err.message
          : "Failed to generate campaign poster";
      res.status(503).json({ detail });
    }
  });

  api.delete("/posters/:posterId", requireAuth, (req: AuthedRequest, res) => {
    const deleted = store.deletePoster(req.tenant!.id, req.params.posterId);
    if (!deleted) {
      res.status(404).json({ detail: "Poster not found" });
      return;
    }
    res.json({ success: true });
  });

  api.get("/posters/:posterId", requireAuth, (req: AuthedRequest, res) => {
    const poster = store.posters.get(req.params.posterId);
    if (!poster || poster.tenant_id !== req.tenant!.id) {
      res.status(404).json({ detail: "Poster not found" });
      return;
    }
    res.json({
      id: poster.id,
      tenant_id: poster.tenant_id,
      image_url: poster.image_url,
      image_caption: poster.image_caption,
      created_at: poster.created_at,
    });
  });

  // ==========================================================================
  // Official Free Social Media Connections & Campaign Publishing Routes
  // ==========================================================================
  api.get("/social/accounts", requireAuth, (req: AuthedRequest, res) => {
    const baseUrl = resolveRequestOrigin(req);
    const tenantId = req.tenant!.id;
    const accounts = store
      .getSocialAccounts(tenantId)
      .map(serializeSocialAccount);
    const waState = store.whatsappByTenant.get(tenantId);
    res.json({
      accounts,
      availability: getSocialProviderAvailability(),
      whatsapp_business_phone:
        waState?.business_phone || waState?.cloud_display_phone || null,
      whatsapp_connected: Boolean(waState?.is_connected),
      whatsapp_mode: waState?.mode || null,
      store_slug: req.tenant!.slug,
      storefront_url: buildStorefrontUrl(baseUrl, req.tenant!.slug),
      callback_urls: {
        meta: `${baseUrl}/api/v1/social/meta/callback`,
        linkedin: `${baseUrl}/api/v1/social/linkedin/callback`,
        whatsapp_cloud_webhook: `${baseUrl}/api/v1/whatsapp/cloud-webhook/${tenantId}`,
      },
    });
  });

  api.get("/social/meta/auth-url", requireAuth, (req: AuthedRequest, res) => {
    const clientId = process.env.META_APP_ID?.trim();
    const clientSecret = process.env.META_APP_SECRET?.trim();
    const baseUrl = resolveRequestOrigin(req);
    const redirectUri = `${baseUrl}/api/v1/social/meta/callback`;
    if (!clientId || !clientSecret) {
      res.json({
        configured: false,
        auth_url: null,
        redirect_uri: redirectUri,
      });
      return;
    }
    const state = createOAuthStateToken({
      tenantId: req.tenant!.id,
      provider: "meta",
      origin: baseUrl,
    });
    res.json({
      configured: true,
      auth_url: buildMetaOAuthUrl({ clientId, redirectUri, state }),
      redirect_uri: redirectUri,
    });
  });

  api.get(
    ["/social/meta/callback", "/social/meta/callback/"],
    async (req, res) => {
      const code = typeof req.query.code === "string" ? req.query.code : "";
      const state = typeof req.query.state === "string" ? req.query.state : "";
      const errDesc =
        typeof req.query.error_description === "string"
          ? req.query.error_description
          : "";

      if (errDesc || !code || !state) {
        res.status(400).send(
          renderOAuthCallbackHtml({
            ok: false,
            provider: "meta",
            message: errDesc || "Meta authorization was cancelled or missing code.",
          })
        );
        return;
      }

      const verifiedState = verifyOAuthStateToken(state, "meta");
      if (!verifiedState) {
        res.status(400).send(
          renderOAuthCallbackHtml({
            ok: false,
            provider: "meta",
            message: "Invalid or expired Meta OAuth state. Please try connecting again.",
          })
        );
        return;
      }

      const clientId = process.env.META_APP_ID?.trim();
      const clientSecret = process.env.META_APP_SECRET?.trim();
      if (!clientId || !clientSecret) {
        res.status(503).send(
          renderOAuthCallbackHtml({
            ok: false,
            provider: "meta",
            message: "META_APP_ID and META_APP_SECRET are not configured on the server.",
          })
        );
        return;
      }

      try {
        const redirectUri = `${verifiedState.origin}/api/v1/social/meta/callback`;
        const discovered = await exchangeMetaCodeAndFetchAccounts({
          code,
          redirectUri,
          clientId,
          clientSecret,
        });

        for (const acc of discovered) {
          store.upsertSocialAccount(verifiedState.tenantId, {
            platform: acc.platform,
            account_name: acc.accountName,
            handle: acc.handle,
            external_account_id: acc.externalAccountId,
            avatar_url: acc.avatarUrl,
            encrypted_access_token: encryptSecret(acc.accessToken),
            token_expires_at: acc.expiresAt,
            scopes: acc.scopes,
            metadata: acc.metadata,
          });
        }

        const msg =
          discovered.length > 0
            ? `Connected ${discovered.length} Meta channel${discovered.length > 1 ? "s" : ""} (Facebook Page / Instagram).`
            : "Signed in to Meta, but no Facebook Page was found on this account.";
        res.send(
          renderOAuthCallbackHtml({
            ok: discovered.length > 0,
            provider: "meta",
            count: discovered.length,
            message: msg,
          })
        );
      } catch (err) {
        res.status(500).send(
          renderOAuthCallbackHtml({
            ok: false,
            provider: "meta",
            message:
              err instanceof Error
                ? err.message
                : "Failed to complete Meta connection.",
          })
        );
      }
    }
  );

  api.get(
    "/social/linkedin/auth-url",
    requireAuth,
    (req: AuthedRequest, res) => {
      const clientId = process.env.LINKEDIN_CLIENT_ID?.trim();
      const clientSecret = process.env.LINKEDIN_CLIENT_SECRET?.trim();
      const baseUrl = resolveRequestOrigin(req);
      const redirectUri = `${baseUrl}/api/v1/social/linkedin/callback`;
      if (!clientId || !clientSecret) {
        res.json({
          configured: false,
          auth_url: null,
          redirect_uri: redirectUri,
        });
        return;
      }
      const state = createOAuthStateToken({
        tenantId: req.tenant!.id,
        provider: "linkedin",
        origin: baseUrl,
      });
      res.json({
        configured: true,
        auth_url: buildLinkedInOAuthUrl({ clientId, redirectUri, state }),
        redirect_uri: redirectUri,
      });
    }
  );

  api.get(
    ["/social/linkedin/callback", "/social/linkedin/callback/"],
    async (req, res) => {
      const code = typeof req.query.code === "string" ? req.query.code : "";
      const state = typeof req.query.state === "string" ? req.query.state : "";
      const errDesc =
        typeof req.query.error_description === "string"
          ? req.query.error_description
          : "";

      if (errDesc || !code || !state) {
        res.status(400).send(
          renderOAuthCallbackHtml({
            ok: false,
            provider: "linkedin",
            message:
              errDesc || "LinkedIn authorization was cancelled or missing code.",
          })
        );
        return;
      }

      const verifiedState = verifyOAuthStateToken(state, "linkedin");
      if (!verifiedState) {
        res.status(400).send(
          renderOAuthCallbackHtml({
            ok: false,
            provider: "linkedin",
            message:
              "Invalid or expired LinkedIn OAuth state. Please try connecting again.",
          })
        );
        return;
      }

      const clientId = process.env.LINKEDIN_CLIENT_ID?.trim();
      const clientSecret = process.env.LINKEDIN_CLIENT_SECRET?.trim();
      if (!clientId || !clientSecret) {
        res.status(503).send(
          renderOAuthCallbackHtml({
            ok: false,
            provider: "linkedin",
            message:
              "LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET are not configured on the server.",
          })
        );
        return;
      }

      try {
        const redirectUri = `${verifiedState.origin}/api/v1/social/linkedin/callback`;
        const profile = await exchangeLinkedInCodeAndFetchProfile({
          code,
          redirectUri,
          clientId,
          clientSecret,
        });
        store.upsertSocialAccount(verifiedState.tenantId, {
          platform: "linkedin",
          account_name: profile.accountName,
          handle: null,
          external_account_id: profile.personSub,
          avatar_url: profile.avatarUrl,
          encrypted_access_token: encryptSecret(profile.accessToken),
          token_expires_at: profile.expiresAt,
          scopes: ["openid", "profile", "w_member_social"],
        });

        res.send(
          renderOAuthCallbackHtml({
            ok: true,
            provider: "linkedin",
            count: 1,
            message: `Connected LinkedIn profile (${profile.accountName}).`,
          })
        );
      } catch (err) {
        res.status(500).send(
          renderOAuthCallbackHtml({
            ok: false,
            provider: "linkedin",
            message:
              err instanceof Error
                ? err.message
                : "Failed to connect LinkedIn account.",
          })
        );
      }
    }
  );

  api.post(
    "/social/telegram/connect",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const { bot_token, channel_id } = req.body ?? {};
      if (
        typeof bot_token !== "string" ||
        !bot_token.trim() ||
        typeof channel_id !== "string" ||
        !channel_id.trim()
      ) {
        res.status(400).json({
          detail: "Both Telegram Bot Token and Channel @username (or Chat ID) are required.",
        });
        return;
      }

      try {
        const verified = await verifyTelegramBotChannel({
          botToken: bot_token,
          channelIdOrHandle: channel_id,
        });
        const saved = store.upsertSocialAccount(req.tenant!.id, {
          platform: "telegram",
          account_name: verified.chatTitle,
          handle: verified.chatUsername,
          external_account_id: verified.chatId,
          encrypted_access_token: encryptSecret(bot_token.trim()),
          scopes: ["sendPhoto", "sendMessage"],
          metadata: { bot_username: verified.botUsername },
        });
        res.status(201).json({
          account: serializeSocialAccount(saved),
        });
      } catch (err) {
        res.status(400).json({
          detail:
            err instanceof Error
              ? err.message
              : "Could not verify Telegram bot and channel.",
        });
      }
    }
  );

  api.delete(
    "/social/accounts/:accountId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const removed = store.disconnectSocialAccount(
        req.tenant!.id,
        req.params.accountId
      );
      if (!removed) {
        res.status(404).json({ detail: "Connected social account not found" });
        return;
      }
      res.json({ success: true });
    }
  );

  api.get("/social/jobs", requireAuth, (req: AuthedRequest, res) => {
    const jobs = store.getSocialPostJobs(req.tenant!.id);
    res.json({ jobs });
  });

  api.post(
    "/social/publish",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const {
        poster_id,
        account_ids,
        caption,
        campaign_title,
        include_whatsapp_cta,
        whatsapp_phone,
        whatsapp_phones,
        scheduled_for,
      } = req.body ?? {};

      if (typeof poster_id !== "string" || !poster_id.trim()) {
        res.status(400).json({ detail: "poster_id is required" });
        return;
      }
      const poster = store.posters.get(poster_id.trim());
      if (!poster || poster.tenant_id !== tenantId) {
        res.status(404).json({ detail: "Campaign poster not found" });
        return;
      }

      const rawAccountIds = Array.isArray(account_ids) ? account_ids : [];
      const rawWaPhones = Array.isArray(whatsapp_phones)
        ? whatsapp_phones
            .map((p) => (typeof p === "string" ? p.trim() : ""))
            .filter(Boolean)
        : [];

      if (rawAccountIds.length === 0 && rawWaPhones.length === 0) {
        res.status(400).json({
          detail: "Select at least one connected social channel or WhatsApp recipient to publish.",
        });
        return;
      }

      const tenantAccounts = store.getSocialAccounts(tenantId);
      const selectedAccounts = tenantAccounts.filter((a) =>
        rawAccountIds.includes(a.id)
      );
      if (rawAccountIds.length > 0 && selectedAccounts.length === 0 && rawWaPhones.length === 0) {
        res.status(400).json({
          detail: "No valid connected social accounts selected.",
        });
        return;
      }

      const baseCaption =
        typeof caption === "string" && caption.trim()
          ? caption.trim()
          : poster.image_caption || "Check out our latest store offer!";

      let finalCaption = baseCaption;
      const waState = store.whatsappByTenant.get(tenantId);
      const rawWaPhone =
        typeof whatsapp_phone === "string" && whatsapp_phone.trim()
          ? whatsapp_phone.trim()
          : waState?.business_phone || waState?.cloud_display_phone || "";
      const waDigits = rawWaPhone.replace(/\D/g, "");
      if (include_whatsapp_cta && waDigits && !finalCaption.includes("wa.me/")) {
        const orderPrompt = `Hi! I'd like to order from your campaign: ${
          typeof campaign_title === "string" && campaign_title.trim()
            ? campaign_title.trim()
            : baseCaption.slice(0, 60)
        }`;
        finalCaption = `${baseCaption}\n\nOrder on WhatsApp: https://wa.me/${waDigits}?text=${encodeURIComponent(orderPrompt)}`;
      }

      let scheduleIso: string | null = null;
      if (typeof scheduled_for === "string" && scheduled_for.trim()) {
        const parsedDate = new Date(scheduled_for);
        if (Number.isNaN(parsedDate.getTime())) {
          res.status(400).json({ detail: "Invalid scheduled_for timestamp" });
          return;
        }
        if (parsedDate.getTime() > Date.now() + 15_000) {
          scheduleIso = parsedDate.toISOString();
        }
      }

      const origin = resolveRequestOrigin(req);
      const imagePngUrl = `${origin}/api/v1/posters/${encodeURIComponent(poster.id)}/image.png`;
      const createdJobs = [];

      for (const account of selectedAccounts) {
        const job = store.createSocialPostJob(tenantId, {
          poster_id: poster.id,
          social_account_id: account.id,
          platform: account.platform,
          account_name: account.account_name,
          campaign_title:
            typeof campaign_title === "string" && campaign_title.trim()
              ? campaign_title.trim()
              : null,
          caption: finalCaption,
          image_png_url: imagePngUrl,
          include_whatsapp_cta: Boolean(include_whatsapp_cta && waDigits),
          scheduled_for: scheduleIso,
          status: "queued",
        });

        if (scheduleIso) {
          createdJobs.push(job);
        } else {
          const ran = await executeSocialPostJob({
            tenantId,
            jobId: job.id,
            publicOrigin: origin,
            rootDir: __dirname,
          });
          createdJobs.push(ran || job);
        }
      }

      const whatsapp_results: Array<{
        phone: string;
        sent: boolean;
        detail?: string;
      }> = [];
      if (!scheduleIso && rawWaPhones.length > 0) {
        const cleanWhatsAppPhotoCaption = (baseCaption || "")
          .replace(/(?:order\s+(?:directly\s+)?on\s+whatsapp|browse\s+more|order\s+online)\s*:?\s*https?:\/\/\S+/gi, "")
          .replace(/https?:\/\/\S+/gi, "")
          .replace(/#[A-Za-z0-9_]+/g, "")
          .replace(/[ \t]{2,}/g, " ")
          .replace(/\n{3,}/g, "\n\n")
          .trim() || "New offer available now! Reply to order.";
        for (const phone of rawWaPhones) {
          const outcome = await dispatchTenantWhatsAppMessage({
            tenantId,
            phone,
            text: cleanWhatsAppPhotoCaption,
            mediaUrl: imagePngUrl,
            fileName: `campaign-${poster.id.slice(0, 8)}.png`,
          });
          whatsapp_results.push({
            phone,
            sent: outcome.sent,
            detail: outcome.detail,
          });
        }
      }

      res.status(201).json({
        jobs: createdJobs,
        published_count: createdJobs.filter((j) => j.status === "published")
          .length,
        queued_count: createdJobs.filter((j) => j.status === "queued").length,
        failed_count: createdJobs.filter((j) => j.status === "failed").length,
        whatsapp_sent_count: whatsapp_results.filter((r) => r.sent).length,
        whatsapp_failed_count: whatsapp_results.filter((r) => !r.sent).length,
        whatsapp_results,
      });
    }
  );

  api.post(
    "/social/jobs/:jobId/retry",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const origin = resolveRequestOrigin(req);
      const updated = await executeSocialPostJob({
        tenantId: req.tenant!.id,
        jobId: req.params.jobId,
        publicOrigin: origin,
        rootDir: __dirname,
      });
      if (!updated) {
        res.status(404).json({ detail: "Campaign post job not found" });
        return;
      }
      res.json({ job: updated });
    }
  );

  api.delete(
    "/social/jobs/:jobId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const removed = store.deleteSocialPostJob(
        req.tenant!.id,
        req.params.jobId
      );
      if (!removed) {
        res.status(404).json({ detail: "Campaign post job not found" });
        return;
      }
      res.json({ success: true });
    }
  );

  // ==========================================================================
  // Google Sheets & Orders Routes
  // ==========================================================================
  api.get("/google-sheets/status", requireAuth, (req: AuthedRequest, res) => {
    const gs = store.googleSheetsByTenant.get(req.tenant!.id) ?? {
      is_connected: false,
      refresh_token: null,
      token_expires_at: null,
      is_token_expired: false,
      inventory_workbook_id: null,
      inventory_worksheet_name: null,
      orders_workbook_id: null,
      orders_worksheet_name: null,
      last_synced_at: null,
    };
    res.json(gs);
  });

  api.get("/google-sheets/auth-url", requireAuth, (req, res) => {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    if (!clientId) {
      res.json({ auth_url: null });
      return;
    }
    const baseUrl = resolveRequestOrigin(req);
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: `${baseUrl}/api/v1/google-sheets/callback`,
      response_type: "code",
      scope:
        "https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.readonly",
      access_type: "offline",
    });
    res.json({
      auth_url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    });
  });

  api.get("/google-sheets/spreadsheets", requireAuth, (_req, res) => {
    res.json({
      spreadsheets: [
        { id: "sheet-merchanthq-store-01", name: "MerchantHQ Store Ledger 2025" },
        { id: "sheet-warehouse-02", name: "Warehouse Inventory Master" },
      ],
    });
  });

  api.get(
    "/google-sheets/spreadsheets/:spreadsheetId/worksheets",
    requireAuth,
    (req, res) => {
      if (req.params.spreadsheetId === "sheet-warehouse-02") {
        res.json({
          worksheets: [
            { name: "Main Stock", index: 0, row_count: 140, column_count: 8 },
            { name: "Dispatch Log", index: 1, row_count: 85, column_count: 6 },
          ],
        });
        return;
      }
      res.json({
        worksheets: [
          { name: "Inventory Stock", index: 0, row_count: 120, column_count: 7 },
          { name: "Customer Orders", index: 1, row_count: 245, column_count: 6 },
        ],
      });
    }
  );

  api.post("/google-sheets/config", requireAuth, (req: AuthedRequest, res) => {
    const { inventory, orders } = req.body ?? {};
    const existing = store.googleSheetsByTenant.get(req.tenant!.id) ?? {
      is_connected: true,
      refresh_token: null,
      token_expires_at: new Date(Date.now() + 86400_000 * 30).toISOString(),
      is_token_expired: false,
      inventory_workbook_id: null,
      inventory_worksheet_name: null,
      orders_workbook_id: null,
      orders_worksheet_name: null,
      last_synced_at: null,
    };

    const updated = {
      ...existing,
      is_connected: true,
      inventory_workbook_id:
        inventory?.workbook_id ?? existing.inventory_workbook_id,
      inventory_worksheet_name:
        inventory?.worksheet_name ?? existing.inventory_worksheet_name,
      orders_workbook_id: orders?.workbook_id ?? existing.orders_workbook_id,
      orders_worksheet_name:
        orders?.worksheet_name ?? existing.orders_worksheet_name,
      last_synced_at: new Date().toISOString(),
    };
    store.googleSheetsByTenant.set(req.tenant!.id, updated);
    store.saveToDisk();
    res.json(updated);
  });

  api.post(
    "/google-sheets/disconnect",
    requireAuth,
    (req: AuthedRequest, res) => {
      store.googleSheetsByTenant.set(req.tenant!.id, {
        is_connected: false,
        refresh_token: null,
        token_expires_at: null,
        is_token_expired: false,
        inventory_workbook_id: null,
        inventory_worksheet_name: null,
        orders_workbook_id: null,
        orders_worksheet_name: null,
        last_synced_at: null,
      });
      store.saveToDisk();
      res.json({ success: true, message: "Disconnected from Google Sheets" });
    }
  );

  api.get("/google-sheets/orders", requireAuth, (req: AuthedRequest, res) => {
    const gs = store.googleSheetsByTenant.get(req.tenant!.id);
    if (!gs?.is_connected) {
      res.status(404).json({ detail: "Google Sheets not connected" });
      return;
    }
    res.json(store.getOrdersResponse(req.tenant!.id));
  });

  api.get("/orders", requireAuth, (req: AuthedRequest, res) => {
    const gs = store.googleSheetsByTenant.get(req.tenant!.id);
    res.json({
      ...store.getOrdersResponse(req.tenant!.id),
      gs_connected: Boolean(gs?.is_connected),
    });
  });

  api.post("/orders", requireAuth, (req: AuthedRequest, res) => {
    const {
      customer,
      amount,
      method,
      status,
      fulfillment_status,
      items_summary,
      phone,
      location,
      items,
    } = req.body ?? {};
    if (!customer || typeof customer !== "string" || !customer.trim()) {
      res.status(400).json({ detail: "Customer name is required" });
      return;
    }
    const validStages: OrderFulfillmentStatus[] = [
      "new",
      "packed",
      "dispatched",
      "delivered",
    ];
    let resolvedItems: WhatsAppOrderLine[] | undefined;
    let computedFromItems = 0;
    if (Array.isArray(items) && items.length > 0) {
      const inv = store.getInventory(req.tenant!.id);
      resolvedItems = [];
      for (const rawLine of items) {
        if (!rawLine || typeof rawLine !== "object") continue;
        const invMatch =
          typeof rawLine.item_id === "string"
            ? inv.find((i) => i.id === rawLine.item_id)
            : undefined;
        const name =
          typeof rawLine.name === "string" && rawLine.name.trim()
            ? rawLine.name.trim()
            : invMatch?.name || "";
        const unit =
          typeof rawLine.unit === "string" && rawLine.unit.trim()
            ? rawLine.unit.trim()
            : invMatch?.unit || "unit";
        const qty = Number(rawLine.qty);
        const unitPrice = Number(rawLine.unit_price ?? invMatch?.price ?? 0);
        if (!name || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitPrice) || unitPrice <= 0) {
          continue;
        }
        const lineTotal = Math.round(qty * unitPrice * 100) / 100;
        resolvedItems.push({
          item_id: invMatch?.id || String(rawLine.item_id || `custom-${name.toLowerCase()}`),
          name,
          unit,
          qty,
          unit_price: unitPrice,
          line_total: lineTotal,
        });
        computedFromItems += lineTotal;
      }
      if (resolvedItems.length === 0) resolvedItems = undefined;
    }

    const numericAmount =
      Number.isFinite(Number(amount)) && Number(amount) > 0
        ? Number(amount)
        : computedFromItems;
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      res.status(400).json({ detail: "Valid positive order amount is required" });
      return;
    }
    const order = store.addOrder(req.tenant!.id, {
      customer,
      amount: numericAmount,
      method: typeof method === "string" ? method : "COD",
      status: typeof status === "string" ? status : "Pending",
      fulfillment_status: validStages.includes(fulfillment_status)
        ? (fulfillment_status as OrderFulfillmentStatus)
        : undefined,
      items: resolvedItems,
      items_summary:
        typeof items_summary === "string" ? items_summary : undefined,
      phone: typeof phone === "string" ? phone.trim() : undefined,
      location: typeof location === "string" ? location.trim() : undefined,
    });
    res.status(201).json(order);
  });

  api.patch("/orders/:orderId", requireAuth, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const hasStructuredPatch =
      body.status !== undefined ||
      body.fulfillment_status !== undefined ||
      body.method !== undefined ||
      body.phone !== undefined ||
      body.location !== undefined ||
      body.items_summary !== undefined;

    const updated = hasStructuredPatch
      ? store.updateOrder(req.tenant!.id, req.params.orderId, {
          status: typeof body.status === "string" ? body.status : undefined,
          fulfillment_status: body.fulfillment_status as OrderFulfillmentStatus | undefined,
          method: typeof body.method === "string" ? body.method : undefined,
          phone: typeof body.phone === "string" ? body.phone : undefined,
          location: typeof body.location === "string" ? body.location : undefined,
          items_summary:
            typeof body.items_summary === "string" ? body.items_summary : undefined,
        })
      : store.toggleOrderStatus(req.tenant!.id, req.params.orderId);
    if (!updated) {
      res.status(404).json({ detail: "Order not found" });
      return;
    }
    res.json(updated);
  });

  api.delete("/orders/:orderId", requireAuth, (req: AuthedRequest, res) => {
    const deleted = store.deleteOrder(req.tenant!.id, req.params.orderId);
    if (!deleted) {
      res.status(404).json({ detail: "Order not found" });
      return;
    }
    res.json({ success: true });
  });

  // ==========================================================================
  // Automations Routes
  // ==========================================================================
  api.get("/automations", requireAuth, (req: AuthedRequest, res) => {
    const automations = store.listAutomations(req.tenant!.id);
    res.json({ automations });
  });

  api.post("/automations", requireAuth, (req: AuthedRequest, res) => {
    const { name, trigger, action, channel, enabled } = req.body ?? {};
    if (!name || typeof name !== "string" || !name.trim()) {
      res.status(400).json({ detail: "Automation name is required" });
      return;
    }
    const created = store.createAutomation(req.tenant!.id, {
      name,
      trigger: typeof trigger === "string" && trigger.trim() ? trigger : "New customer event",
      action: typeof action === "string" && action.trim() ? action : "Run automated workflow",
      channel,
      enabled,
    });
    res.status(201).json(created);
  });

  api.patch(
    "/automations/:automationId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const { enabled } = req.body ?? {};
      const updated = store.toggleAutomation(
        req.tenant!.id,
        req.params.automationId,
        typeof enabled === "boolean" ? enabled : undefined
      );
      if (!updated) {
        res.status(404).json({ detail: "Automation not found" });
        return;
      }
      res.json(updated);
    }
  );

  api.delete(
    "/automations/:automationId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const deleted = store.deleteAutomation(
        req.tenant!.id,
        req.params.automationId
      );
      if (!deleted) {
        res.status(404).json({ detail: "Automation not found" });
        return;
      }
      res.json({ success: true });
    }
  );

  // ==========================================================================
  // Built-In Bookkeeping & P&L Routes (No external accounting subscription needed)
  // ==========================================================================
  api.get("/accounting/summary", requireAuth, (req: AuthedRequest, res) => {
    const tenantId = req.tenant!.id;
    res.json({
      expenses: store.getExpenses(tenantId),
      summary: store.getAccountingSummary(tenantId),
    });
  });

  api.post("/accounting/expenses", requireAuth, (req: AuthedRequest, res) => {
    const { description, amount, category, method, date } = req.body ?? {};
    if (!description || typeof description !== "string" || !description.trim()) {
      res.status(400).json({ detail: "Expense description is required" });
      return;
    }
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      res.status(400).json({ detail: "Valid positive NPR expense amount is required" });
      return;
    }
    const tenantId = req.tenant!.id;
    const expense = store.addExpense(tenantId, {
      description,
      amount: numericAmount,
      category: typeof category === "string" ? category : "Other",
      method: typeof method === "string" ? method : "Cash",
      date: typeof date === "string" ? date : undefined,
    });
    res.status(201).json({
      expense,
      expenses: store.getExpenses(tenantId),
      summary: store.getAccountingSummary(tenantId),
    });
  });

  api.delete(
    "/accounting/expenses/:expenseId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const deleted = store.deleteExpense(tenantId, req.params.expenseId);
      if (!deleted) {
        res.status(404).json({ detail: "Expense entry not found" });
        return;
      }
      res.json({
        success: true,
        expenses: store.getExpenses(tenantId),
        summary: store.getAccountingSummary(tenantId),
      });
    }
  );

  api.get("/accounting/export.csv", requireAuth, (req: AuthedRequest, res) => {
    const tenantId = req.tenant!.id;
    const orders = store.ordersByTenant.get(tenantId) || [];
    const expenses = store.getExpenses(tenantId);
    const summary = store.getAccountingSummary(tenantId);
    const profile = store.getBusinessProfile(tenantId);
    const csv = formatBookkeepingCsv(orders, expenses, summary, profile.currency);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="merchanthq-bookkeeping-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csv);
  });

  // ==========================================================================
  // WhatsApp Sales Connector Routes (Official Cloud API, Free Link & Evolution QR)
  // ==========================================================================
  const resolveWebhookUrl = (req: Request, tenantId: string) =>
    `${resolveRequestOrigin(req)}/api/v1/whatsapp/evolution-webhook/${tenantId}`;

  const resolveCloudWebhookUrl = (req: Request, tenantId: string) =>
    `${resolveRequestOrigin(req)}/api/v1/whatsapp/cloud-webhook/${tenantId}`;

  api.get("/instance_connect", requireAuth, async (req: AuthedRequest, res) => {
    const tenantId = req.tenant!.id;
    const instanceName = getTenantInstanceName(tenantId);
    const webhookUrl = resolveWebhookUrl(req, tenantId);
    const cloudWebhookUrl = resolveCloudWebhookUrl(req, tenantId);
    const evoConfig = getEvolutionConfig();
    const cached = store.whatsappByTenant.get(tenantId) ?? {
      instance_exists: false,
      is_connected: false,
      state: "not_found" as const,
    };

    if (cached.mode === "cloud_api" || cached.mode === "free_link") {
      res.json(
        serializeWhatsAppState(cached, {
          instance_name: instanceName,
          webhook_url: webhookUrl,
          cloud_webhook_url: cloudWebhookUrl,
          configured: Boolean(evoConfig),
        })
      );
      return;
    }

    if (!evoConfig) {
      const baileys = getBaileysConnectionStatus(tenantId);
      if (
        baileys.is_connected ||
        baileys.state === "connecting" ||
        cached.mode === "evolution_qr"
      ) {
        const nextState: WhatsAppState = {
          ...cached,
          mode: "evolution_qr",
          instance_exists: baileys.instance_exists,
          is_connected: baileys.is_connected,
          state: baileys.state,
          business_phone: baileys.businessPhone || cached.business_phone,
          instance_name: instanceName,
          webhook_url: webhookUrl,
          qrcode: baileys.qrcode,
          pairing_code: baileys.pairingCode,
          cloud_last_error:
            baileys.state === "open"
              ? null
              : baileys.lastError || cached.cloud_last_error,
          configured: true,
        };
        store.whatsappByTenant.set(tenantId, nextState);
        store.saveToDisk();
        res.json(
          serializeWhatsAppState(nextState, {
            cloud_webhook_url: cloudWebhookUrl,
          })
        );
        return;
      }

      res.json(
        serializeWhatsAppState(cached, {
          instance_name: instanceName,
          webhook_url: webhookUrl,
          cloud_webhook_url: cloudWebhookUrl,
          configured: true,
        })
      );
      return;
    }

    try {
      const liveState = await fetchEvolutionConnectionState(
        evoConfig,
        instanceName
      );
      const nextState: WhatsAppState = {
        ...cached,
        ...liveState,
        mode: liveState.is_connected ? "evolution_qr" : cached.mode,
        instance_name: instanceName,
        webhook_url: webhookUrl,
        configured: true,
      };
      store.whatsappByTenant.set(tenantId, nextState);
      store.saveToDisk();
      res.json(
        serializeWhatsAppState(nextState, {
          cloud_webhook_url: cloudWebhookUrl,
        })
      );
    } catch {
      res.json(
        serializeWhatsAppState(cached, {
          instance_name: instanceName,
          webhook_url: webhookUrl,
          cloud_webhook_url: cloudWebhookUrl,
          configured: true,
        })
      );
    }
  });

  api.post("/whatsapp/free-link", requireAuth, (req: AuthedRequest, res) => {
    const tenantId = req.tenant!.id;
    const rawPhone = String(req.body?.business_phone || "").trim();
    const digits = rawPhone.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) {
      res.status(400).json({
        detail:
          "Enter a valid WhatsApp phone number with country code (e.g. +9779841000000).",
      });
      return;
    }
    const formattedPhone = `+${digits}`;
    const existing = store.whatsappByTenant.get(tenantId);
    const nextState: WhatsAppState = {
      ...(existing || {
        instance_exists: false,
        is_connected: false,
        state: "not_found" as const,
      }),
      mode: existing?.mode === "cloud_api" ? "cloud_api" : "free_link",
      is_connected: true,
      state: "open",
      business_phone: formattedPhone,
    };
    store.whatsappByTenant.set(tenantId, nextState);
    store.saveToDisk();
    res.json(
      serializeWhatsAppState(nextState, {
        instance_name: getTenantInstanceName(tenantId),
        webhook_url: resolveWebhookUrl(req, tenantId),
        cloud_webhook_url: resolveCloudWebhookUrl(req, tenantId),
        configured: Boolean(getEvolutionConfig()),
      })
    );
  });

  api.post(
    "/whatsapp/cloud/connect",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const { phone_number_id, access_token, verify_token } = req.body ?? {};
      const existing = store.whatsappByTenant.get(tenantId);
      const trimmedPhoneId =
        typeof phone_number_id === "string" ? phone_number_id.trim() : "";
      const trimmedToken =
        typeof access_token === "string" ? access_token.trim() : "";

      if (!trimmedPhoneId) {
        res.status(400).json({
          detail: "Meta WhatsApp Phone Number ID is required.",
        });
        return;
      }

      try {
        let effectiveEncryptedToken = existing?.cloud_encrypted_token || null;
        let verified = {
          id: trimmedPhoneId,
          displayPhoneNumber:
            existing?.cloud_display_phone || existing?.business_phone || trimmedPhoneId,
          verifiedName: existing?.cloud_verified_name || "WhatsApp Business",
        };

        let resolvedPlainToken = trimmedToken;
        if (trimmedToken) {
          verified = await verifyWhatsAppCloudCredentials({
            phoneNumberId: trimmedPhoneId,
            accessToken: trimmedToken,
          });
          effectiveEncryptedToken = encryptSecret(trimmedToken);
        } else if (
          existing?.mode === "cloud_api" &&
          existing.cloud_encrypted_token &&
          existing.cloud_phone_number_id === trimmedPhoneId
        ) {
          // Verify existing stored token still decrypts and works with Meta
          resolvedPlainToken = decryptSecret(existing.cloud_encrypted_token);
          verified = await verifyWhatsAppCloudCredentials({
            phoneNumberId: trimmedPhoneId,
            accessToken: resolvedPlainToken,
          });
        } else {
          res.status(400).json({
            detail:
              "Both Meta WhatsApp Phone Number ID and Access Token are required.",
          });
          return;
        }

        const health = resolvedPlainToken
          ? await fetchWhatsAppCloudHealthStatus({
              phoneNumberId: verified.id,
              accessToken: resolvedPlainToken,
            })
          : null;

        const cleanVerifyToken =
          typeof verify_token === "string" && verify_token.trim()
            ? verify_token.trim()
            : existing?.cloud_verify_token ||
              process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() ||
              `merchanthq-${tenantId.slice(0, 8)}`;

        const samePhoneId = existing?.cloud_phone_number_id === verified.id;
        const nextState: WhatsAppState = {
          instance_exists: true,
          is_connected: true,
          state: "open",
          mode: "cloud_api",
          business_phone: verified.displayPhoneNumber,
          cloud_phone_number_id: verified.id,
          cloud_display_phone: verified.displayPhoneNumber,
          cloud_verified_name: verified.verifiedName,
          cloud_encrypted_token: effectiveEncryptedToken,
          cloud_verify_token: cleanVerifyToken,
          cloud_webhook_verified_at: samePhoneId
            ? existing?.cloud_webhook_verified_at ?? null
            : null,
          cloud_last_webhook_at: samePhoneId
            ? existing?.cloud_last_webhook_at ?? null
            : null,
          cloud_last_reply_at: samePhoneId
            ? existing?.cloud_last_reply_at ?? null
            : null,
          cloud_last_error:
            health?.can_send_message === "BLOCKED" ? health.summary : null,
          webhook_url: resolveCloudWebhookUrl(req, tenantId),
        };
        store.whatsappByTenant.set(tenantId, nextState);
        store.saveToDisk();
        res.json(
          serializeWhatsAppState(nextState, {
            instance_name: getTenantInstanceName(tenantId),
            webhook_url: resolveWebhookUrl(req, tenantId),
            cloud_webhook_url: resolveCloudWebhookUrl(req, tenantId),
            configured: true,
          })
        );
      } catch (err) {
        res.status(400).json({
          detail:
            err instanceof Error
              ? err.message
              : "Failed to verify Meta WhatsApp Cloud credentials.",
        });
      }
    }
  );

  api.get(
    "/whatsapp/cloud/diagnostics",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const waState = store.whatsappByTenant.get(tenantId);
      const threads = store.getWhatsAppThreads(tenantId);
      const inboundCount = threads.reduce(
        (acc, t) =>
          acc +
          t.messages.filter((m) => m.sender === "customer").length,
        0
      );
      const outboundMessages = threads.flatMap((t) =>
        t.messages.filter((m) => m.sender !== "customer")
      );

      if (
        !waState?.is_connected ||
        waState.mode !== "cloud_api" ||
        !waState.cloud_phone_number_id ||
        !waState.cloud_encrypted_token
      ) {
        res.status(400).json({
          ok: false,
          detail:
            "Meta WhatsApp Cloud API is not connected yet. Enter Phone Number ID and Access Token first.",
          inbound_count: inboundCount,
          outbound_count: outboundMessages.length,
        });
        return;
      }

      try {
        const token = decryptSecret(waState.cloud_encrypted_token);
        const [phoneInfo, businessProfile, healthStatus] = await Promise.all([
          verifyWhatsAppCloudCredentials({
            phoneNumberId: waState.cloud_phone_number_id,
            accessToken: token,
          }),
          fetchWhatsAppCloudBusinessProfile({
            phoneNumberId: waState.cloud_phone_number_id,
            accessToken: token,
          }),
          fetchWhatsAppCloudHealthStatus({
            phoneNumberId: waState.cloud_phone_number_id,
            accessToken: token,
          }),
        ]);
        waState.cloud_display_phone = phoneInfo.displayPhoneNumber;
        waState.cloud_verified_name = phoneInfo.verifiedName;
        waState.business_phone = phoneInfo.displayPhoneNumber;
        if (healthStatus?.can_send_message === "BLOCKED") {
          waState.cloud_last_error = healthStatus.summary;
        } else if (healthStatus?.can_send_message === "AVAILABLE") {
          waState.cloud_last_error = null;
        }
        store.whatsappByTenant.set(tenantId, waState);
        store.saveToDisk();

        const cloudWebhookUrl = resolveCloudWebhookUrl(req, tenantId);
        res.json({
          ok: true,
          phone_number_id: phoneInfo.id,
          display_phone_number: phoneInfo.displayPhoneNumber,
          verified_name: phoneInfo.verifiedName,
          can_send_message: healthStatus?.can_send_message || "UNKNOWN",
          account_mode: healthStatus?.account_mode || null,
          waba_id: healthStatus?.waba_id || null,
          webhook_subscribed: healthStatus?.webhook_subscribed ?? false,
          health_blockers: healthStatus?.blockers || [],
          business_profile: businessProfile,
          webhook_url: cloudWebhookUrl,
          webhook_public_reachable: isPublicWebhookUrl(cloudWebhookUrl),
          webhook_verified_at: waState.cloud_webhook_verified_at ?? null,
          last_webhook_at: waState.cloud_last_webhook_at ?? null,
          last_reply_at: waState.cloud_last_reply_at ?? null,
          last_error: waState.cloud_last_error ?? null,
          threads_count: threads.length,
          inbound_count: inboundCount,
          outbound_count: outboundMessages.length,
          delivered_count: outboundMessages.filter(
            (m) =>
              m.delivery_status === "sent" ||
              m.delivery_status === "delivered" ||
              m.delivery_status === "read"
          ).length,
          failed_count: outboundMessages.filter(
            (m) => m.delivery_status === "failed"
          ).length,
        });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Meta Graph API verification failed";
        waState.cloud_last_error = message;
        store.whatsappByTenant.set(tenantId, waState);
        store.saveToDisk();
        res.status(400).json({
          ok: false,
          detail: message,
          inbound_count: inboundCount,
          outbound_count: outboundMessages.length,
        });
      }
    }
  );

  api.post(
    "/whatsapp/cloud/test-reply",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const waState = store.whatsappByTenant.get(tenantId);
      if (
        !waState?.is_connected ||
        waState.mode !== "cloud_api" ||
        !waState.cloud_encrypted_token
      ) {
        res.status(400).json({
          detail:
            "Connect Official Meta WhatsApp Cloud API with a valid Access Token first.",
        });
        return;
      }

      const rawPhone = String(req.body?.to_phone || "").trim();
      const digits = rawPhone.replace(/\D/g, "");
      if (digits.length < 7 || digits.length > 15) {
        res.status(400).json({
          detail:
            "Enter a customer WhatsApp number with country code (e.g. +9198... or +97798...).",
        });
        return;
      }
      const normalizedPhone = `+${digits}`;
      const senderDigits = (
        waState.cloud_display_phone ||
        waState.business_phone ||
        ""
      ).replace(/\D/g, "");
      if (senderDigits && digits === senderDigits) {
        res.status(400).json({
          detail: `You entered your own Meta sender number (${waState.cloud_display_phone || normalizedPhone}). Enter YOUR personal WhatsApp number instead (e.g. +9779847260325).`,
        });
        return;
      }

      const sendMode = req.body?.mode === "template" ? "template" : "text";
      const templateName =
        typeof req.body?.template_name === "string" &&
        req.body.template_name.trim()
          ? req.body.template_name.trim()
          : "hello_world";

      let thread = store
        .getWhatsAppThreads(tenantId)
        .find((t) => t.phone.replace(/\D/g, "") === digits);
      if (!thread) {
        thread = store.createWhatsAppThread(tenantId, {
          customer_name: `WhatsApp ${normalizedPhone}`,
          phone: normalizedPhone,
          location: "",
        });
      }

      let replyText = "";
      let trackedLocalMsgId: string | undefined;

      if (sendMode === "template") {
        replyText = `[Template: ${templateName}] Hello World! Welcome to MerchantHQ on WhatsApp.`;
        const saved = store.appendWhatsAppMessage(tenantId, thread.id, {
          sender: "owner",
          text: replyText,
        });
        trackedLocalMsgId = saved?.id;
      } else {
        const customerText =
          typeof req.body?.message === "string" && req.body.message.trim()
            ? req.body.message.trim()
            : "Hi! What items do you have in stock?";

        const turnResult = await processWhatsAppIncomingTurn({
          tenantId,
          threadId: thread.id,
          text: customerText,
          phoneOverride: normalizedPhone,
        });

        replyText =
          turnResult?.ai_message?.text ||
          "Hello! Our WhatsApp AI Order Assistant is active. Tell us which items you would like to order.";
        trackedLocalMsgId = turnResult?.ai_message?.id;
      }

      const outcome = await dispatchTenantWhatsAppMessage({
        tenantId,
        phone: normalizedPhone,
        text: replyText,
        ...(sendMode === "template"
          ? { templateName, languageCode: "en_US" }
          : {}),
      });

      if (trackedLocalMsgId) {
        store.updateWhatsAppMessageDelivery(tenantId, {
          localMessageId: trackedLocalMsgId,
          externalMessageId: outcome.messageId,
          status: outcome.sent ? "sent" : "failed",
          error: outcome.sent ? undefined : outcome.detail,
        });
      }

      if (outcome.sent) {
        waState.cloud_last_reply_at = new Date().toISOString();
        waState.cloud_last_error = null;
      } else {
        waState.cloud_last_error =
          outcome.detail || "Meta Cloud API could not deliver reply.";
      }
      store.whatsappByTenant.set(tenantId, waState);
      store.saveToDisk();

      const updatedThread = store
        .getWhatsAppThreads(tenantId)
        .find((t) => t.id === thread!.id);

      if (!outcome.sent) {
        res.status(400).json({
          sent: false,
          detail: outcome.detail || "Meta Cloud API could not send message.",
          ai_reply: replyText,
          thread_id: thread.id,
          thread: updatedThread,
          state: serializeWhatsAppState(waState, {
            instance_name: getTenantInstanceName(tenantId),
            webhook_url: resolveWebhookUrl(req, tenantId),
            cloud_webhook_url: resolveCloudWebhookUrl(req, tenantId),
            configured: true,
          }),
        });
        return;
      }

      res.json({
        sent: true,
        message_id: outcome.messageId || null,
        detail:
          sendMode === "template"
            ? `Template '${templateName}' accepted by Meta for ${normalizedPhone} (ID: ${outcome.messageId || "pending"}).`
            : `Message accepted by Meta for ${normalizedPhone} (ID: ${outcome.messageId || "pending"}). Note: free-form text only delivers if ${normalizedPhone} messaged your business number in the last 24h; otherwise use Template mode.`,
        ai_reply: replyText,
        thread_id: thread.id,
        thread: updatedThread,
        state: serializeWhatsAppState(waState, {
          instance_name: getTenantInstanceName(tenantId),
          webhook_url: resolveWebhookUrl(req, tenantId),
          cloud_webhook_url: resolveCloudWebhookUrl(req, tenantId),
          configured: true,
        }),
      });
    }
  );

  const handleCloudWebhookVerify = (
    explicitTenantId: string | null,
    req: Request,
    res: Response
  ) => {
    const mode = req.query["hub.mode"];
    const token = String(req.query["hub.verify_token"] || "").trim();
    const challenge = String(req.query["hub.challenge"] || "");

    let targetTenantId = explicitTenantId;
    if (!targetTenantId && token) {
      for (const [tid, state] of store.whatsappByTenant.entries()) {
        const expected =
          state.cloud_verify_token ||
          process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() ||
          `merchanthq-${tid.slice(0, 8)}`;
        if (state.mode === "cloud_api" && token === expected) {
          targetTenantId = tid;
          break;
        }
      }
    }

    if (!targetTenantId) {
      res.status(403).send("Verification failed");
      return;
    }

    const waState = store.whatsappByTenant.get(targetTenantId);
    const expectedToken =
      waState?.cloud_verify_token ||
      process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() ||
      `merchanthq-${targetTenantId.slice(0, 8)}`;

    if (mode === "subscribe" && token && token === expectedToken) {
      if (waState) {
        waState.cloud_webhook_verified_at = new Date().toISOString();
        waState.cloud_last_error = null;
        store.whatsappByTenant.set(targetTenantId, waState);
        store.saveToDisk();
      }
      res.status(200).send(challenge);
      return;
    }
    res.status(403).send("Verification failed");
  };

  const handleCloudWebhookInbound = async (
    explicitTenantId: string | null,
    req: Request,
    res: Response
  ) => {
    const events = parseWhatsAppCloudWebhookEvents(req.body);
    const inboundMessages = events.messages;
    const statusUpdates = events.statuses;

    let tenantId = explicitTenantId;
    if (!tenantId) {
      const phoneNumberIdFromPayload =
        inboundMessages.find((m) => m.phoneNumberId)?.phoneNumberId ||
        statusUpdates.find((s) => s.phoneNumberId)?.phoneNumberId ||
        events.phoneNumberId;

      if (phoneNumberIdFromPayload) {
        for (const [tid, state] of store.whatsappByTenant.entries()) {
          if (
            state.mode === "cloud_api" &&
            state.cloud_phone_number_id === phoneNumberIdFromPayload
          ) {
            tenantId = tid;
            break;
          }
        }
      }
    }

    if (!tenantId || !store.tenants.get(tenantId)) {
      if (inboundMessages.length === 0 && statusUpdates.length === 0) {
        res.status(200).json({ received: true, processed: 0 });
        return;
      }
      res.status(404).json({ detail: "Store tenant not found" });
      return;
    }

    const waState = store.whatsappByTenant.get(tenantId);
    const appSecret = process.env.META_APP_SECRET?.trim();
    if (appSecret) {
      const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
      const sig = req.headers["x-hub-signature-256"] as string | undefined;
      if (
        !rawBody ||
        !verifyMetaWebhookSignature({ rawBody, signatureHeader: sig, appSecret })
      ) {
        if (waState) {
          waState.cloud_last_error =
            "Meta webhook signature verification failed (check META_APP_SECRET in Secrets matches your Meta App Secret).";
          store.whatsappByTenant.set(tenantId, waState);
          store.saveToDisk();
        }
        res.status(401).json({ detail: "Invalid Meta webhook signature" });
        return;
      }
    }

    if (waState) {
      waState.cloud_last_webhook_at = new Date().toISOString();
      store.whatsappByTenant.set(tenantId, waState);
      store.saveToDisk();
    }

    for (const st of statusUpdates) {
      store.updateWhatsAppMessageDelivery(tenantId, {
        externalMessageId: st.messageId,
        status: st.status,
        error: st.errorMessage,
      });
      if (st.status === "failed" && st.errorMessage && waState) {
        waState.cloud_last_error = st.errorMessage;
        store.whatsappByTenant.set(tenantId, waState);
        store.saveToDisk();
      }
    }

    if (inboundMessages.length === 0) {
      res.status(200).json({
        received: true,
        processed: 0,
        statuses_updated: statusUpdates.length,
      });
      return;
    }

    const autos = store.listAutomations(tenantId);
    const waRule = autos.find((a) => a.channel === "Sales Connector");
    const autoReplyEnabled = waRule ? waRule.enabled : true;

    let cloudToken: string | null = null;
    if (waState?.cloud_encrypted_token) {
      try {
        cloudToken = decryptSecret(waState.cloud_encrypted_token);
      } catch {
        cloudToken = null;
      }
    }

    let processedCount = 0;

    for (const msg of inboundMessages) {
      let thread = store
        .getWhatsAppThreads(tenantId)
        .find(
          (t) => t.phone.replace(/\D/g, "") === msg.phone.replace(/\D/g, "")
        );
      if (!thread) {
        thread = store.createWhatsAppThread(tenantId, {
          customer_name: msg.customerName,
          phone: msg.phone,
          location: "",
        });
      } else if (
        msg.customerName &&
        !msg.customerName.startsWith("+") &&
        (thread.customer_name.startsWith("+") ||
          thread.customer_name.startsWith("WhatsApp "))
      ) {
        store.updateWhatsAppThread(tenantId, thread.id, {
          customer_name: msg.customerName,
        });
      }

      if (
        msg.messageId &&
        thread.messages.some((m) => m.external_message_id === msg.messageId)
      ) {
        continue;
      }

      let downloadedImage: ImageAttachmentInput | null = null;
      if (msg.imageId && cloudToken) {
        downloadedImage = await downloadWhatsAppCloudMedia({
          mediaId: msg.imageId,
          accessToken: cloudToken,
        });
      }

      if (!autoReplyEnabled) {
        const imageDataUrl = downloadedImage
          ? `data:${downloadedImage.mimeType};base64,${downloadedImage.data}`
          : undefined;
        store.appendWhatsAppMessage(tenantId, thread.id, {
          sender: "customer",
          text: msg.text,
          ...(msg.messageId ? { external_message_id: msg.messageId } : {}),
          ...(imageDataUrl
            ? {
                attachment_kind: "payment_screenshot" as const,
                image_url: imageDataUrl,
              }
            : {}),
        });
        processedCount += 1;
        continue;
      }

      const result = await processWhatsAppIncomingTurn({
        tenantId,
        threadId: thread.id,
        text: msg.text,
        phoneOverride: msg.phone,
        image: downloadedImage,
      });

      if (msg.messageId && result?.thread) {
        const lastCustMsg = [...result.thread.messages]
          .reverse()
          .find((m) => m.sender === "customer" && !m.external_message_id);
        if (lastCustMsg) {
          lastCustMsg.external_message_id = msg.messageId;
          store.saveToDisk();
        }
      }

      if (result?.ai_message?.text) {
        const origin = resolveRequestOrigin(req);
        const mediaUrl =
          result.ai_message.image_url &&
          !result.ai_message.image_url.startsWith("data:")
            ? new URL(result.ai_message.image_url, origin).toString()
            : result.ai_message.attachment_kind === "payment_qr" &&
                result.ai_message.payment_method
              ? `${origin}/api/v1/payments/qr/${tenantId}/${result.ai_message.payment_method.toLowerCase()}.png?amount=${result.ai_message.order_total_npr || 0}`
              : null;
        const outcome = await dispatchTenantWhatsAppMessage({
          tenantId,
          phone: msg.phone,
          text: result.ai_message.text,
          mediaUrl,
        });
        store.updateWhatsAppMessageDelivery(tenantId, {
          localMessageId: result.ai_message.id,
          externalMessageId: outcome.messageId,
          status: outcome.sent ? "sent" : "failed",
          error: outcome.sent ? undefined : outcome.detail,
        });
        if (waState) {
          if (outcome.sent) {
            waState.cloud_last_reply_at = new Date().toISOString();
            waState.cloud_last_error = null;
          } else {
            waState.cloud_last_error =
              outcome.detail || "Meta Cloud API could not deliver reply.";
            console.error(
              `[whatsapp-cloud-reply] tenant=${tenantId} to=${msg.phone} failed: ${waState.cloud_last_error}`
            );
          }
          store.whatsappByTenant.set(tenantId, waState);
          store.saveToDisk();
        }
      }
      processedCount += 1;
    }

    res.status(200).json({
      received: true,
      processed: processedCount,
      statuses_updated: statusUpdates.length,
    });
  };

  api.get("/whatsapp/cloud-webhook", (req, res) => {
    handleCloudWebhookVerify(null, req, res);
  });

  api.post("/whatsapp/cloud-webhook", async (req, res) => {
    await handleCloudWebhookInbound(null, req, res);
  });

  api.get("/whatsapp/cloud-webhook/:tenantId", (req, res) => {
    handleCloudWebhookVerify(req.params.tenantId, req, res);
  });

  api.post("/whatsapp/cloud-webhook/:tenantId", async (req, res) => {
    await handleCloudWebhookInbound(req.params.tenantId, req, res);
  });

  api.get("/instance_create", requireAuth, async (req: AuthedRequest, res) => {
    const tenantId = req.tenant!.id;
    const instanceName = getTenantInstanceName(tenantId);
    const webhookUrl = resolveWebhookUrl(req, tenantId);
    const evoConfig = getEvolutionConfig();

    if (!evoConfig) {
      const pairingPhone =
        typeof req.query.pairing_phone === "string"
          ? req.query.pairing_phone.trim()
          : undefined;
      const forceRefresh = req.query.refresh === "1";
      try {
        const created = await createOrConnectBaileysQR(
          tenantId,
          baileysCallbacksForTenant(tenantId),
          { pairingPhone, forceRefresh }
        );
        if (
          created.error &&
          !created.qrcode &&
          !created.pairingCode &&
          !created.is_connected
        ) {
          res.status(503).json({
            code: "WHATSAPP_QR_UNAVAILABLE",
            instance_name: instanceName,
            webhook_url: webhookUrl,
            detail: created.error,
          });
          return;
        }
        const nextState: WhatsAppState = {
          instance_exists: true,
          is_connected: created.is_connected,
          state: created.state,
          mode: "evolution_qr",
          business_phone: created.businessPhone || undefined,
          instance_name: instanceName,
          qrcode: created.qrcode,
          pairing_code: created.pairingCode,
          cloud_last_error: created.error || null,
          webhook_url: webhookUrl,
          configured: true,
        };
        store.whatsappByTenant.set(tenantId, nextState);
        store.saveToDisk();
        res.json({
          ...serializeWhatsAppState(nextState, {
            cloud_webhook_url: resolveCloudWebhookUrl(req, tenantId),
          }),
          qrcode: created.qrcode,
          pairingCode: created.pairingCode,
        });
      } catch (err) {
        const detail =
          err instanceof Error
            ? err.message
            : "Could not initialize WhatsApp Web QR pairing.";
        res.status(503).json({
          code: "WHATSAPP_QR_FAILED",
          instance_name: instanceName,
          webhook_url: webhookUrl,
          detail,
        });
      }
      return;
    }

    try {
      const created = await createOrConnectEvolutionInstance(evoConfig, {
        instanceName,
        webhookUrl,
      });
      const nextState: WhatsAppState = {
        ...created.state,
        mode: "evolution_qr",
        instance_name: instanceName,
        qrcode: created.qrcode,
        pairing_code: created.pairingCode,
        webhook_url: webhookUrl,
        configured: true,
      };
      store.whatsappByTenant.set(tenantId, nextState);
      store.saveToDisk();
      res.json({
        ...serializeWhatsAppState(nextState),
        qrcode: created.qrcode,
        pairingCode: created.pairingCode,
      });
    } catch (err) {
      const detail =
        err instanceof Error
          ? err.message
          : "Unable to reach configured Evolution API endpoint.";
      res.status(503).json({
        code: "EVOLUTION_UNREACHABLE",
        instance_name: instanceName,
        webhook_url: webhookUrl,
        detail,
      });
    }
  });

  api.post("/whatsapp/pair-code", requireAuth, async (req: AuthedRequest, res) => {
    const tenantId = req.tenant!.id;
    const rawPhone = String(req.body?.phone_number || "").trim();
    const digits = rawPhone.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) {
      res.status(400).json({
        detail:
          "Enter your WhatsApp phone number with country code (e.g. +9779841000000).",
      });
      return;
    }

    const instanceName = getTenantInstanceName(tenantId);
    const webhookUrl = resolveWebhookUrl(req, tenantId);
    const evoConfig = getEvolutionConfig();
    if (evoConfig) {
      res.status(400).json({
        detail:
          "Use QR pairing when connected to an external Evolution API server.",
      });
      return;
    }

    try {
      const created = await createOrConnectBaileysQR(
        tenantId,
        baileysCallbacksForTenant(tenantId),
        { pairingPhone: digits, forceRefresh: true }
      );
      if (!created.pairingCode && !created.is_connected) {
        res.status(503).json({
          detail:
            created.error ||
            "Could not generate a WhatsApp pairing code right now. Try scanning the QR code instead.",
        });
        return;
      }
      const nextState: WhatsAppState = {
        instance_exists: true,
        is_connected: created.is_connected,
        state: created.state,
        mode: "evolution_qr",
        business_phone: created.businessPhone || undefined,
        instance_name: instanceName,
        qrcode: created.qrcode,
        pairing_code: created.pairingCode,
        cloud_last_error: created.error || null,
        webhook_url: webhookUrl,
        configured: true,
      };
      store.whatsappByTenant.set(tenantId, nextState);
      store.saveToDisk();
      res.json({
        ...serializeWhatsAppState(nextState, {
          cloud_webhook_url: resolveCloudWebhookUrl(req, tenantId),
        }),
        qrcode: created.qrcode,
        pairingCode: created.pairingCode,
      });
    } catch (err) {
      res.status(503).json({
        detail:
          err instanceof Error
            ? err.message
            : "Could not request WhatsApp pairing code.",
      });
    }
  });

  api.post("/disconnect", requireAuth, async (req: AuthedRequest, res) => {
    const tenantId = req.tenant!.id;
    const instanceName = getTenantInstanceName(tenantId);
    const evoConfig = getEvolutionConfig();
    if (evoConfig) {
      await logoutAndDeleteEvolutionInstance(evoConfig, instanceName);
    }
    await disconnectBaileysSession(tenantId);
    store.whatsappByTenant.set(tenantId, {
      instance_exists: false,
      is_connected: false,
      state: "not_found",
      instance_name: instanceName,
      configured: true,
    });
    store.saveToDisk();
    res.json({
      success: true,
      message: "WhatsApp connection removed.",
      instance_name: instanceName,
    });
  });

  // ==========================================================================
  // WhatsApp Order Desk, Inventory & Demand Intelligence Routes
  // ==========================================================================
  api.get("/whatsapp/workspace", requireAuth, (req: AuthedRequest, res) => {
    const tenantId = req.tenant!.id;
    const threads = store.getWhatsAppThreads(tenantId);
    const prefs = store.getPreferences(tenantId);
    const discountsEnabled = prefs.auto_discounts_enabled !== false;
    const customer_profiles: Record<string, CustomerPurchaseProfile> = {};
    const eligible_offers: Record<string, PersonalizedOffer | null> = {};

    for (const thread of threads) {
      const profile = getCustomerProfileForThread(tenantId, thread);
      customer_profiles[thread.id] = profile;
      eligible_offers[thread.id] =
        !discountsEnabled ||
        thread.status === "completed" ||
        thread.draft_items.length === 0
          ? null
          : evaluatePersonalizedOffer({
              thread,
              draftItems: thread.draft_items,
              customerProfile: profile,
              forceShow: true,
              discountsEnabled,
              discountRule: prefs,
            });
    }

    const autoReplyRule = store.getSalesAutoReplyRule(tenantId);
    const waState = store.whatsappByTenant.get(tenantId);

    res.json({
      owner_email: store.getOwnerInvoiceEmail(tenantId),
      store_slug: req.tenant!.slug,
      business_profile: store.getBusinessProfile(tenantId),
      service_level_insight: store.getServiceLevelInsight(tenantId),
      service_level_presets: SERVICE_LEVEL_PRESETS,
      saved_customers: store.getSavedCustomers(tenantId),
      auto_reply_enabled: autoReplyRule.enabled,
      auto_reply_rule_id: autoReplyRule.ruleId,
      whatsapp_connected: Boolean(waState?.is_connected),
      whatsapp_mode: waState?.mode || null,
      whatsapp_phone:
        waState?.business_phone || waState?.cloud_display_phone || null,
      auto_discounts_enabled: discountsEnabled,
      discount_preferences: prefs,
      payment_methods: prefs.payment_methods,
      inventory: store.getInventory(tenantId),
      combos: store.getCombos(tenantId),
      suggestions: store.getStockSuggestions(tenantId),
      threads,
      invoices: store.getInvoices(tenantId),
      intelligence: store.getBusinessIntelligence(tenantId),
      customer_profiles,
      eligible_offers,
    });
  });

  api.get("/business-intelligence", requireAuth, (req: AuthedRequest, res) => {
    res.json(store.getBusinessIntelligence(req.tenant!.id));
  });

  api.post("/business-memory", requireAuth, (req: AuthedRequest, res) => {
    const { fact, category } = req.body ?? {};
    if (!fact || typeof fact !== "string" || !fact.trim()) {
      res.status(400).json({ detail: "Memory fact is required" });
      return;
    }
    const validCategories: BusinessMemoryCategory[] = [
      "demand_pattern",
      "inventory_rule",
      "customer_insight",
      "growth_goal",
    ];
    const resolvedCategory = validCategories.includes(category)
      ? (category as BusinessMemoryCategory)
      : "growth_goal";
    const memory = store.addBusinessMemory(req.tenant!.id, {
      fact: fact.trim(),
      category: resolvedCategory,
      source: "owner_note",
    });
    res.status(201).json({
      memory,
      memories: store.getBusinessMemories(req.tenant!.id),
    });
  });

  api.delete(
    "/business-memory/:memoryId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const deleted = store.deleteBusinessMemory(
        req.tenant!.id,
        req.params.memoryId
      );
      if (!deleted) {
        res.status(404).json({ detail: "Memory note not found" });
        return;
      }
      res.json({
        success: true,
        memories: store.getBusinessMemories(req.tenant!.id),
      });
    }
  );

  api.patch("/whatsapp/owner-email", requireAuth, (req: AuthedRequest, res) => {
    const { email } = req.body ?? {};
    if (!email || typeof email !== "string" || !email.includes("@")) {
      res.status(400).json({ detail: "Valid owner email is required" });
      return;
    }
    const updated = store.setOwnerInvoiceEmail(req.tenant!.id, email);
    res.json({ owner_email: updated });
  });

  api.post("/whatsapp/inventory", requireAuth, (req: AuthedRequest, res) => {
    const {
      id,
      name,
      unit,
      price,
      stock_qty,
      low_stock_threshold,
      sell_mode,
      pack_sizes,
      image_url,
    } = req.body ?? {};
    if (!name || typeof name !== "string" || !name.trim()) {
      res.status(400).json({ detail: "Product name is required" });
      return;
    }
    const numericPrice = Number(price);
    const numericStock = Number(stock_qty);
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      res.status(400).json({ detail: "Valid positive NPR price is required" });
      return;
    }
    const resolvedSellMode: InventorySellMode | undefined =
      sell_mode === "loose" || sell_mode === "fixed_packs"
        ? sell_mode
        : undefined;
    const resolvedPackSizes: string[] | undefined = Array.isArray(pack_sizes)
      ? pack_sizes.map((s) => String(s).trim()).filter(Boolean)
      : typeof pack_sizes === "string"
        ? pack_sizes
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
    const safeImageUrl =
      typeof image_url === "string" &&
      (image_url.startsWith("data:image/") || image_url.startsWith("http") || image_url.startsWith("/"))
        ? image_url.slice(0, 6_000_000)
        : undefined;
    const item = store.upsertInventoryItem(req.tenant!.id, {
      id: typeof id === "string" ? id.trim() : undefined,
      name,
      unit: typeof unit === "string" ? unit : "kg",
      price: numericPrice,
      stock_qty: Number.isFinite(numericStock) ? numericStock : 0,
      low_stock_threshold:
        typeof low_stock_threshold === "number" ? low_stock_threshold : undefined,
      sell_mode: resolvedSellMode,
      pack_sizes: resolvedPackSizes,
      image_url: safeImageUrl,
    });
    res.status(201).json({
      item,
      suggestions: store.getStockSuggestions(req.tenant!.id),
      intelligence: store.getBusinessIntelligence(req.tenant!.id),
    });
  });

  // Camera photo -> Cloudflare Workers AI studio enhancement endpoint
  api.post("/inventory/enhance-photo", requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { itemId, productName, imageBase64 } = req.body ?? {};
      const cleanName = typeof productName === "string" ? productName.trim() : "";
      if (!cleanName) {
        res.status(400).json({ detail: "Product name is required to enhance a photo." });
        return;
      }

      if (!isCloudflareWorkersAiConfigured()) {
        res.status(503).json({
          configured: false,
          detail:
            "Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in your .env file to enable AI product photo enhancement.",
        });
        return;
      }

      const rawImg =
        typeof imageBase64 === "string" && imageBase64.startsWith("data:image/")
          ? imageBase64.slice(0, 6_000_000)
          : undefined;

      const enhanced = await enhanceProductPhotoWithCloudflare({
        productName: cleanName,
        imageBase64: rawImg,
      });

      let updatedItem = null;
      if (typeof itemId === "string" && itemId.trim()) {
        updatedItem = store.adjustInventoryStock(req.tenant!.id, itemId.trim(), {
          image_url: enhanced.dataUrl,
        });
      }

      res.json({
        ok: true,
        configured: true,
        image_url: enhanced.dataUrl,
        provider: "cloudflare",
        model: enhanced.model,
        mode: enhanced.mode,
        item: updatedItem,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not enhance product photo";
      res.status(502).json({ detail: message });
    }
  });

  api.patch(
    "/whatsapp/inventory/:itemId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const {
        delta,
        stock_qty,
        price,
        stock_policy,
        sell_mode,
        pack_sizes,
        low_stock_threshold,
        image_url,
      } = req.body ?? {};
      const validPolicies: StockPolicy[] = [
        "auto",
        "keep_more",
        "keep_steady",
        "reduce_stock",
        "discontinue",
      ];
      const resolvedSellMode: InventorySellMode | undefined =
        sell_mode === "loose" || sell_mode === "fixed_packs"
          ? sell_mode
          : undefined;
      const resolvedPackSizes: string[] | undefined = Array.isArray(pack_sizes)
        ? pack_sizes.map((s) => String(s).trim()).filter(Boolean)
        : typeof pack_sizes === "string"
          ? pack_sizes
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
      const safeImageUrl =
        typeof image_url === "string" &&
        (image_url.startsWith("data:image/") || image_url.startsWith("http") || image_url.startsWith("/"))
          ? image_url.slice(0, 6_000_000)
          : undefined;
      const item = store.adjustInventoryStock(
        req.tenant!.id,
        req.params.itemId,
        {
          delta: typeof delta === "number" ? delta : undefined,
          stock_qty: typeof stock_qty === "number" ? stock_qty : undefined,
          price: typeof price === "number" ? price : undefined,
          low_stock_threshold:
            typeof low_stock_threshold === "number"
              ? low_stock_threshold
              : undefined,
          stock_policy: validPolicies.includes(stock_policy)
            ? (stock_policy as StockPolicy)
            : undefined,
          sell_mode: resolvedSellMode,
          pack_sizes: resolvedPackSizes,
          image_url: safeImageUrl,
        }
      );
      if (!item) {
        res.status(404).json({ detail: "Inventory item not found" });
        return;
      }
      res.json({
        item,
        suggestions: store.getStockSuggestions(req.tenant!.id),
        intelligence: store.getBusinessIntelligence(req.tenant!.id),
      });
    }
  );

  api.delete(
    "/whatsapp/inventory/:itemId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const deleted = store.deleteInventoryItem(
        req.tenant!.id,
        req.params.itemId
      );
      if (!deleted) {
        res.status(404).json({ detail: "Inventory item not found" });
        return;
      }
      res.json({
        success: true,
        suggestions: store.getStockSuggestions(req.tenant!.id),
        intelligence: store.getBusinessIntelligence(req.tenant!.id),
      });
    }
  );

  api.get("/whatsapp/combos", requireAuth, (req: AuthedRequest, res) => {
    res.json({ combos: store.getCombos(req.tenant!.id) });
  });

  api.post("/whatsapp/combos", requireAuth, (req: AuthedRequest, res) => {
    const { id, name, description, components, combo_price } = req.body ?? {};
    if (!name || typeof name !== "string" || !name.trim()) {
      res.status(400).json({ detail: "Combo name is required" });
      return;
    }
    if (!Array.isArray(components) || components.length < 2) {
      res.status(400).json({
        detail: "Select at least 2 independent inventory products for a combo",
      });
      return;
    }
    const normalizedComponents = components
      .filter(
        (c): c is { item_id: string; qty: number } =>
          Boolean(c) && typeof c.item_id === "string"
      )
      .map((c) => ({
        item_id: c.item_id,
        qty: Math.max(0.1, Number(c.qty) || 1),
      }));

    const combo = store.upsertCombo(req.tenant!.id, {
      id: typeof id === "string" ? id.trim() : undefined,
      name: name.trim(),
      description: typeof description === "string" ? description.trim() : undefined,
      components: normalizedComponents,
      combo_price:
        typeof combo_price === "number" && Number.isFinite(combo_price)
          ? combo_price
          : undefined,
    });

    if (!combo) {
      res.status(400).json({
        detail:
          "At least 2 valid catalog products are required to create a combo",
      });
      return;
    }

    res.status(201).json({
      combo,
      combos: store.getCombos(req.tenant!.id),
    });
  });

  api.patch(
    "/whatsapp/combos/:comboId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const { active } = req.body ?? {};
      const combo = store.toggleCombo(
        req.tenant!.id,
        req.params.comboId,
        typeof active === "boolean" ? active : undefined
      );
      if (!combo) {
        res.status(404).json({ detail: "Combo not found" });
        return;
      }
      res.json({
        combo,
        combos: store.getCombos(req.tenant!.id),
      });
    }
  );

  api.delete(
    "/whatsapp/combos/:comboId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const deleted = store.deleteCombo(req.tenant!.id, req.params.comboId);
      if (!deleted) {
        res.status(404).json({ detail: "Combo not found" });
        return;
      }
      res.json({
        success: true,
        combos: store.getCombos(req.tenant!.id),
      });
    }
  );

  api.post("/whatsapp/threads", requireAuth, (req: AuthedRequest, res) => {
    const { customer_name, phone, location } = req.body ?? {};
    if (!customer_name || typeof customer_name !== "string" || !customer_name.trim()) {
      res.status(400).json({ detail: "Customer name is required" });
      return;
    }
    const thread = store.createWhatsAppThread(req.tenant!.id, {
      customer_name,
      phone: typeof phone === "string" ? phone : "",
      location: typeof location === "string" ? location : "",
    });
    res.status(201).json(thread);
  });

  api.patch(
    "/whatsapp/threads/:threadId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const { customer_name, phone, location } = req.body ?? {};
      const updated = store.updateWhatsAppThread(
        req.tenant!.id,
        req.params.threadId,
        {
          customer_name:
            typeof customer_name === "string" ? customer_name : undefined,
          phone: typeof phone === "string" ? phone : undefined,
          location: typeof location === "string" ? location : undefined,
        }
      );
      if (!updated) {
        res.status(404).json({ detail: "WhatsApp thread not found" });
        return;
      }
      res.json(updated);
    }
  );

  api.delete(
    "/whatsapp/threads/:threadId",
    requireAuth,
    (req: AuthedRequest, res) => {
      const deleted = store.deleteWhatsAppThread(
        req.tenant!.id,
        req.params.threadId
      );
      if (!deleted) {
        res.status(404).json({ detail: "WhatsApp thread not found" });
        return;
      }
      res.json({ success: true });
    }
  );

  api.put(
    "/whatsapp/threads/:threadId/cart",
    requireAuth,
    (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const { item_id, delta, qty, clear, reopen } = req.body ?? {};
      const outcome = store.updateWhatsAppThreadCart(
        tenantId,
        req.params.threadId,
        {
          item_id: typeof item_id === "string" ? item_id : undefined,
          delta: typeof delta === "number" ? delta : undefined,
          qty: typeof qty === "number" ? qty : undefined,
          clear: Boolean(clear),
          reopen: Boolean(reopen),
        }
      );
      if (outcome.ok === false) {
        res.status(outcome.status).json({ detail: outcome.error });
        return;
      }
      const prefs = store.getPreferences(tenantId);
      const discountsEnabled = prefs.auto_discounts_enabled !== false;
      if (outcome.thread.applied_offer) {
        store.applyOfferToThread(
          tenantId,
          outcome.thread.id,
          discountsEnabled ? outcome.thread.applied_offer : null
        );
      }
      const profile = getCustomerProfileForThread(tenantId, outcome.thread);
      const eligibleOffer =
        !discountsEnabled ||
        outcome.thread.status === "completed" ||
        outcome.thread.draft_items.length === 0
          ? null
          : evaluatePersonalizedOffer({
              thread: outcome.thread,
              draftItems: outcome.thread.draft_items,
              customerProfile: profile,
              forceShow: true,
              discountsEnabled,
              discountRule: prefs,
            });
      res.json({
        thread: outcome.thread,
        customer_profile: profile,
        eligible_offer: eligibleOffer,
        inventory: store.getInventory(tenantId),
        suggestions: store.getStockSuggestions(tenantId),
        intelligence: store.getBusinessIntelligence(tenantId),
      });
    }
  );

  api.post(
    "/whatsapp/threads/:threadId/bundle",
    requireAuth,
    (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const threadId = req.params.threadId;
      const { items, dish_name } = req.body ?? {};
      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ detail: "Bundle items are required" });
        return;
      }
      const outcome = store.confirmBundleInThread(
        tenantId,
        threadId,
        items as WhatsAppOrderLine[]
      );
      if (!outcome) {
        res.status(404).json({ detail: "WhatsApp thread not found" });
        return;
      }
      for (const acc of outcome.added) {
        store.recordDemandEvent(tenantId, {
          item_id: acc.item_id,
          item_name: acc.name,
          unit: acc.unit,
          qty: acc.qty,
          unit_price: acc.unit_price,
          npr_value: acc.line_total,
          outcome: "accepted",
          customer_name: outcome.thread.customer_name,
          location: outcome.thread.location,
          channel: "whatsapp",
        });
      }
      const pricing = computeCartPricing({
        draftItems: outcome.thread.draft_items,
        appliedOffer: outcome.thread.applied_offer,
      });
      const label =
        typeof dish_name === "string" && dish_name.trim()
          ? dish_name.trim()
          : "selected bundle";
      const aiMsg = store.appendWhatsAppMessage(tenantId, threadId, {
        sender: "ai",
        text: `Added ${outcome.added.length} items from ${label} to your cart. Cart total is now NPR ${pricing.total.toLocaleString()} — reply "done" anytime to check out.`,
        accepted_items: outcome.added.length > 0 ? outcome.added : undefined,
        order_total_npr: pricing.total,
      });
      const prefs = store.getPreferences(tenantId);
      const discountsEnabled = prefs.auto_discounts_enabled !== false;
      const profile = getCustomerProfileForThread(tenantId, outcome.thread);
      const eligibleOffer =
        !discountsEnabled || outcome.thread.draft_items.length === 0
          ? null
          : evaluatePersonalizedOffer({
              thread: outcome.thread,
              draftItems: outcome.thread.draft_items,
              customerProfile: profile,
              forceShow: true,
              discountsEnabled,
              discountRule: prefs,
            });
      res.json({
        thread: outcome.thread,
        added: outcome.added,
        ai_message: aiMsg,
        customer_profile: profile,
        eligible_offer: eligibleOffer,
        inventory: store.getInventory(tenantId),
        suggestions: store.getStockSuggestions(tenantId),
        intelligence: store.getBusinessIntelligence(tenantId),
      });
    }
  );

  api.post(
    "/whatsapp/threads/:threadId/offer",
    requireAuth,
    (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const threadId = req.params.threadId;
      const { action, offer } = req.body ?? {};
      const thread = store
        .getWhatsAppThreads(tenantId)
        .find((t) => t.id === threadId);
      if (!thread) {
        res.status(404).json({ detail: "WhatsApp thread not found" });
        return;
      }

      const prefs = store.getPreferences(tenantId);
      const discountsEnabled = prefs.auto_discounts_enabled !== false;
      const profile = getCustomerProfileForThread(tenantId, thread);
      const resolvedOffer =
        (offer as PersonalizedOffer | undefined) ||
        evaluatePersonalizedOffer({
          thread,
          draftItems: thread.draft_items,
          customerProfile: profile,
          forceShow: true,
          discountsEnabled,
          discountRule: prefs,
        });

      if (action === "remove") {
        store.applyOfferToThread(tenantId, threadId, null);
      } else if (action === "dismiss" && resolvedOffer?.code) {
        store.dismissOfferOnThread(tenantId, threadId, resolvedOffer.code);
      } else if (action === "apply") {
        if (!discountsEnabled) {
          res.status(400).json({ detail: "Auto discounts are turned off for this store." });
          return;
        }
        if (thread.status === "completed" || thread.draft_items.length === 0) {
          res.status(400).json({ detail: "Add items to the active order before applying an offer." });
          return;
        }
        if (!resolvedOffer) {
          res.status(400).json({ detail: "No eligible personalized offer found" });
          return;
        }
        store.applyOfferToThread(tenantId, threadId, resolvedOffer);
        const pricing = computeCartPricing({
          draftItems: thread.draft_items,
          appliedOffer: thread.applied_offer,
        });
        store.appendWhatsAppMessage(tenantId, threadId, {
          sender: "ai",
          text:
            pricing.discountAmount > 0
              ? `Applied ${resolvedOffer.code} (${resolvedOffer.title}) — you save NPR ${pricing.discountAmount.toLocaleString()}! New total is NPR ${pricing.total.toLocaleString()}.`
              : `Offer ${resolvedOffer.code} saved to your order — add items totaling NPR ${resolvedOffer.min_subtotal_npr.toLocaleString()} to unlock NPR ${resolvedOffer.estimated_savings_npr.toLocaleString()} off.`,
          order_total_npr: pricing.total,
        });
      } else if (action === "send") {
        if (!discountsEnabled) {
          res.status(400).json({ detail: "Auto discounts are turned off for this store." });
          return;
        }
        if (thread.status === "completed" || thread.draft_items.length === 0) {
          res.status(400).json({ detail: "Add items to the active order before sending an offer." });
          return;
        }
        if (!resolvedOffer) {
          res.status(400).json({ detail: "No eligible personalized offer to send" });
          return;
        }
        thread.last_offer_shown_at = new Date().toISOString();
        store.appendWhatsAppMessage(tenantId, threadId, {
          sender: "ai",
          text: `Special offer for ${thread.customer_name}: ${resolvedOffer.title} (code ${resolvedOffer.code}). Reply "apply offer" anytime to claim your savings!`,
          personalized_offer: resolvedOffer,
        });
      } else {
        res.status(400).json({ detail: "Unsupported offer action" });
        return;
      }

      const updatedThread = store
        .getWhatsAppThreads(tenantId)
        .find((t) => t.id === threadId)!;
      const eligibleOffer =
        !discountsEnabled ||
        updatedThread.status === "completed" ||
        updatedThread.draft_items.length === 0
          ? null
          : evaluatePersonalizedOffer({
              thread: updatedThread,
              draftItems: updatedThread.draft_items,
              customerProfile: profile,
              forceShow: true,
              discountsEnabled,
              discountRule: prefs,
            });

      res.json({
        thread: updatedThread,
        customer_profile: profile,
        eligible_offer: eligibleOffer,
        inventory: store.getInventory(tenantId),
        suggestions: store.getStockSuggestions(tenantId),
      });
    }
  );

  api.post(
    "/whatsapp/threads/:threadId/finalize",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const threadId = req.params.threadId;
      const { payment_method, request_qr, payment_verified, payment_reference } =
        req.body ?? {};
      const thread = store
        .getWhatsAppThreads(tenantId)
        .find((t) => t.id === threadId);

      if (!thread) {
        res.status(404).json({ detail: "WhatsApp thread not found" });
        return;
      }
      if (thread.status === "completed" && thread.invoice_id) {
        res.status(400).json({ detail: "Order already finalized" });
        return;
      }
      if (thread.draft_items.length === 0) {
        res
          .status(400)
          .json({ detail: "Add at least one item before confirming order" });
        return;
      }
      if (!thread.phone.trim() || !thread.location.trim()) {
        res.status(400).json({
          detail:
            "Customer phone and delivery location are required before checkout",
        });
        return;
      }

      const prefs = store.getPreferences(tenantId);
      const method =
        typeof payment_method === "string" && payment_method.trim()
          ? payment_method.trim()
          : "COD";
      const pricing = computeCartPricing({
        draftItems: thread.draft_items,
        appliedOffer: thread.applied_offer,
      });
      const ownerEmail = store.getOwnerInvoiceEmail(tenantId);
      const tenant = store.tenants.get(tenantId);
      const storeName = tenant?.name || "MerchantHQ Store";

      if (
        Boolean(request_qr) &&
        (method === "eSewa" || method === "Khalti")
      ) {
        if (!isPaymentMethodEnabled(prefs, method)) {
          res.status(400).json({
            detail: `${method} is currently disabled in Payment Settings.`,
          });
          return;
        }
        const qr = await resolvePaymentQrPngDataUrl({
          prefs,
          provider: method,
          storeName,
          amountNpr: pricing.total,
        });
        store.setThreadPaymentState(tenantId, threadId, {
          selected_payment_method: method,
          payment_status: "awaiting_screenshot",
          status: "awaiting_details",
        });
        const qrPrompt = `Please pay *NPR ${pricing.total.toLocaleString()}* using the *${method}* QR code below (${qr.accountLabel}) and reply with a payment screenshot so I can verify it and send your invoice.`;
        const qrMessage = store.appendWhatsAppMessage(tenantId, threadId, {
          sender: "ai",
          text: qrPrompt,
          order_total_npr: pricing.total,
          attachment_kind: "payment_qr",
          image_url: qr.imageUrl,
          payment_method: method,
        });

        await dispatchTenantWhatsAppMessage({
          tenantId,
          phone: thread.phone,
          remoteJid: thread.remote_jid,
          text: qrPrompt,
          mediaUrl: qr.imageUrl,
          mediaBuffer: qr.pngBuffer,
          fileName: `${method.toLowerCase()}-qr.png`,
        });

        const updatedThread = store
          .getWhatsAppThreads(tenantId)
          .find((t) => t.id === threadId);
        res.json({
          thread: updatedThread,
          qr_message: qrMessage,
          inventory: store.getInventory(tenantId),
          suggestions: store.getStockSuggestions(tenantId),
          intelligence: store.getBusinessIntelligence(tenantId),
        });
        return;
      }

      const isVerifiedPayment =
        Boolean(payment_verified) || thread.payment_status === "verified";
      const resolvedRef =
        typeof payment_reference === "string" && payment_reference.trim()
          ? payment_reference.trim()
          : thread.verified_payment_ref || null;

      const emailOutcome = await dispatchInvoiceEmailToOwner({
        ownerEmail,
        storeName,
        customerName: thread.customer_name,
        customerPhone: thread.phone,
        deliveryLocation: thread.location,
        items: thread.draft_items,
        subtotal: pricing.subtotal,
        discountAmount: pricing.discountAmount,
        discountCode: thread.applied_offer?.code || null,
        totalDisplay: `NPR ${pricing.total.toLocaleString()}`,
        orderSummaryText: `Confirmed on WhatsApp Order Desk (${method}${isVerifiedPayment ? " · Paid" : ""})`,
      });

      const finalized = store.finalizeWhatsAppOrderThread(
        tenantId,
        threadId,
        emailOutcome,
        method,
        {
          paymentVerified: isVerifiedPayment,
          paymentReference: resolvedRef,
        }
      );
      if (!finalized) {
        res.status(400).json({ detail: "Could not finalize order" });
        return;
      }

      const savingsText =
        pricing.discountAmount > 0
          ? ` (saved NPR ${pricing.discountAmount.toLocaleString()})`
          : "";
      const confirmText = `*Order confirmed!* Invoice *${finalized.invoice.id}* (Total *NPR ${pricing.total.toLocaleString()}*${savingsText} via ${method}${isVerifiedPayment ? " · Paid" : ""}) for ${thread.phone} · ${thread.location} is ready.`;
      const aiMsg = store.appendWhatsAppMessage(tenantId, threadId, {
        sender: "owner",
        text: confirmText,
        invoice_id: finalized.invoice.id,
        attachment_kind: "invoice",
        payment_method: method,
      });

      await dispatchTenantWhatsAppMessage({
        tenantId,
        phone: thread.phone,
        remoteJid: thread.remote_jid,
        text: confirmText,
      });

      const updatedThread = store
        .getWhatsAppThreads(tenantId)
        .find((t) => t.id === threadId);

      res.json({
        thread: updatedThread,
        order: finalized.order,
        invoice: finalized.invoice,
        owner_message: aiMsg,
        inventory: store.getInventory(tenantId),
        suggestions: store.getStockSuggestions(tenantId),
        intelligence: store.getBusinessIntelligence(tenantId),
      });
    }
  );

  api.post(
    "/whatsapp/threads/:threadId/suggest-reply",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const tenantId = req.tenant!.id;
      const thread = store
        .getWhatsAppThreads(tenantId)
        .find((t) => t.id === req.params.threadId);
      if (!thread) {
        res.status(404).json({ detail: "WhatsApp thread not found" });
        return;
      }

      const prefs = store.getPreferences(tenantId);
      const discountsEnabled = prefs.auto_discounts_enabled !== false;
      const profile = getCustomerProfileForThread(tenantId, thread);
      const pricing = computeCartPricing({
        draftItems: thread.draft_items,
        appliedOffer: thread.applied_offer,
      });
      const eligibleOffer = evaluatePersonalizedOffer({
        thread,
        draftItems: thread.draft_items,
        customerProfile: profile,
        forceShow: true,
        discountsEnabled,
        discountRule: prefs,
      });
      const itemSummary = thread.draft_items
        .map((i) => `${formatQtyDisplay(i.qty)}${i.unit} ${i.name}`)
        .join(", ");

      let fallbackDraft = "";
      if (thread.status === "completed" && thread.invoice_id) {
        const favHint =
          profile.top_items.length > 0
            ? ` Next time you need ${profile.top_items[0].name}, just ping us!`
            : "";
        fallbackDraft = `Namaste ${thread.customer_name}! Your invoice ${thread.invoice_id} (NPR ${pricing.total.toLocaleString()}) is confirmed for delivery to ${thread.location || "your address"}.${favHint}`;
      } else if (thread.draft_items.length > 0 && (!thread.phone || !thread.location)) {
        const missing = [
          !thread.phone ? "phone number" : "",
          !thread.location ? "delivery location" : "",
        ]
          .filter(Boolean)
          .join(" and ");
        fallbackDraft = `Namaste ${thread.customer_name}! Your cart has ${itemSummary} (Total NPR ${pricing.total.toLocaleString()}). Share your ${missing} so we can dispatch right away.`;
      } else if (thread.draft_items.length > 0) {
        const offerNote =
          !thread.applied_offer && eligibleOffer
            ? ` You also qualify for ${eligibleOffer.title} (${eligibleOffer.code}).`
            : "";
        fallbackDraft = `Namaste ${thread.customer_name}! Summary: ${itemSummary} — Total NPR ${pricing.total.toLocaleString()}.${offerNote} Reply with eSewa, Khalti, or Cash on Delivery to confirm dispatch to ${thread.location}.`;
      } else if (profile.top_items.length > 0) {
        const usuals = profile.top_items
          .slice(0, 2)
          .map((t) => t.name)
          .join(" and ");
        fallbackDraft = `Namaste ${thread.customer_name}! Ready for your usual ${usuals}? Let me know what you're cooking today and I'll pack your order.`;
      } else {
        const inStockSample = store
          .getInventory(tenantId)
          .filter((i) => i.stock_qty > 0 && i.stock_policy !== "discontinue")
          .slice(0, 3)
          .map((i) => `${i.name} (NPR ${i.price}/${i.unit})`)
          .join(", ");
        fallbackDraft = `Namaste ${thread.customer_name}! Fresh stock ready today: ${inStockSample || "check our store catalog"}. Reply with any dish or items you'd like to order!`;
      }

      const tenant = store.tenants.get(tenantId);
      const businessProfile = store.getBusinessProfile(tenantId);
      const draftReply = await draftOwnerWhatsAppReply({
        storeName: businessProfile.business_name || tenant?.name || "MerchantHQ Store",
        businessProfile,
        customerName: thread.customer_name,
        recentMessages: thread.messages.slice(-8),
        inventory: store.getInventory(tenantId),
        draftItems: thread.draft_items,
        totalNpr: pricing.total,
        phone: thread.phone,
        location: thread.location,
        invoiceId: thread.invoice_id,
        eligibleOffer,
        fallbackDraft,
      });

      res.json({ draft_reply: draftReply });
    }
  );

  api.post(
    "/whatsapp/threads/:threadId/message",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const { text, sender, phone, location, image, template_name, qr_provider } =
        req.body ?? {};
      const validImage: ImageAttachmentInput | null =
        image &&
        typeof image === "object" &&
        typeof image.data === "string" &&
        image.data.trim() &&
        typeof image.mimeType === "string" &&
        image.mimeType.startsWith("image/")
          ? { data: image.data.trim(), mimeType: image.mimeType.trim() }
          : null;

      const templateName =
        typeof template_name === "string" && template_name.trim()
          ? template_name.trim()
          : undefined;
      const requestedQrProvider: "eSewa" | "Khalti" | null =
        qr_provider === "eSewa" || qr_provider === "Khalti" ? qr_provider : null;
      const cleanText =
        typeof text === "string" && text.trim()
          ? text.trim()
          : templateName
            ? `[Template: ${templateName}] Hello World! Welcome to MerchantHQ on WhatsApp.`
            : "";

      if (!cleanText && !validImage && !requestedQrProvider) {
        res.status(400).json({ detail: "Message text or image is required" });
        return;
      }
      const tenantId = req.tenant!.id;
      const threadId = req.params.threadId;

      if (sender === "owner") {
        const existingThread = store
          .getWhatsAppThreads(tenantId)
          .find((t) => t.id === threadId);
        if (!existingThread) {
          res.status(404).json({ detail: "WhatsApp thread not found" });
          return;
        }

        if (requestedQrProvider) {
          const prefs = store.getPreferences(tenantId);
          if (!isPaymentMethodEnabled(prefs, requestedQrProvider)) {
            res.status(400).json({
              detail: `${requestedQrProvider} is currently disabled in Payment Settings.`,
            });
            return;
          }
          const tenant = store.tenants.get(tenantId);
          const profile = store.getBusinessProfile(tenantId);
          const storeName =
            profile.business_name || tenant?.name || "MerchantHQ Store";
          const pricing = computeCartPricing({
            draftItems: existingThread.draft_items,
            appliedOffer: existingThread.applied_offer,
          });
          const qr = await resolvePaymentQrPngDataUrl({
            prefs,
            provider: requestedQrProvider,
            storeName,
            amountNpr: pricing.total > 0 ? pricing.total : undefined,
          });
          if (existingThread.draft_items.length > 0 && existingThread.status !== "completed") {
            store.setThreadPaymentState(tenantId, threadId, {
              selected_payment_method: requestedQrProvider,
              payment_status: "awaiting_screenshot",
              status: "awaiting_details",
            });
          }
          const qrCaption =
            cleanText ||
            (pricing.total > 0
              ? `Please pay *NPR ${pricing.total.toLocaleString()}* using the *${requestedQrProvider}* QR code (${qr.accountLabel}) and reply with a payment screenshot once completed.`
              : `Here is our *${requestedQrProvider}* payment QR (${qr.accountLabel}). Reply with a payment screenshot after sending.`);
          const msg = store.appendWhatsAppMessage(tenantId, threadId, {
            sender: "owner",
            text: qrCaption,
            order_total_npr: pricing.total > 0 ? pricing.total : undefined,
            attachment_kind: "payment_qr",
            image_url: qr.imageUrl,
            payment_method: requestedQrProvider,
          });
          if (!msg) {
            res.status(404).json({ detail: "WhatsApp thread not found" });
            return;
          }
          const waState = store.whatsappByTenant.get(tenantId);
          const origin = resolveRequestOrigin(req);
          const cloudPngUrl = `${origin}/api/v1/payments/qr/${tenantId}/${requestedQrProvider.toLowerCase()}.png?amount=${pricing.total > 0 ? pricing.total : 0}`;
          const whatsapp_dispatch = existingThread.phone
            ? await dispatchTenantWhatsAppMessage({
                tenantId,
                phone: existingThread.phone,
                remoteJid: existingThread.remote_jid,
                text: qrCaption,
                mediaUrl: waState?.mode === "cloud_api" ? cloudPngUrl : qr.imageUrl,
                mediaBuffer: qr.pngBuffer,
                fileName: `${requestedQrProvider.toLowerCase()}-qr.png`,
              })
            : {
                sent: false,
                detail: "Customer phone number is missing on this chat thread.",
              };
          const deliveryStatus = whatsapp_dispatch.sent
            ? ("sent" as const)
            : waState?.is_connected && waState.mode !== "free_link"
              ? ("failed" as const)
              : ("local_only" as const);
          store.updateWhatsAppMessageDelivery(tenantId, {
            localMessageId: msg.id,
            externalMessageId: whatsapp_dispatch.messageId,
            status: deliveryStatus,
            error: whatsapp_dispatch.sent ? undefined : whatsapp_dispatch.detail,
          });
          const updatedThread = store
            .getWhatsAppThreads(tenantId)
            .find((t) => t.id === threadId);
          res.json({
            thread: updatedThread,
            owner_message: msg,
            whatsapp_dispatch,
            suggestions: store.getStockSuggestions(tenantId),
            inventory: store.getInventory(tenantId),
          });
          return;
        }

        const imageDataUrl = validImage
          ? `data:${validImage.mimeType};base64,${validImage.data}`
          : undefined;
        const msg = store.appendWhatsAppMessage(tenantId, threadId, {
          sender: "owner",
          text: cleanText || "Attachment",
          ...(imageDataUrl
            ? {
                attachment_kind: "product_image" as const,
                image_url: imageDataUrl,
              }
            : {}),
        });
        if (!msg) {
          res.status(404).json({ detail: "WhatsApp thread not found" });
          return;
        }
        const thread = store
          .getWhatsAppThreads(tenantId)
          .find((t) => t.id === threadId);

        const waState = store.whatsappByTenant.get(tenantId);
        const whatsapp_dispatch = thread?.phone
          ? await dispatchTenantWhatsAppMessage({
              tenantId,
              phone: thread.phone,
              remoteJid: thread.remote_jid,
              text: cleanText,
              templateName,
              mediaBuffer: validImage
                ? Buffer.from(validImage.data, "base64")
                : null,
            })
          : {
              sent: false,
              detail: "Customer phone number is missing on this chat thread.",
            };

        const deliveryStatus = whatsapp_dispatch.sent
          ? ("sent" as const)
          : waState?.is_connected && waState.mode !== "free_link"
            ? ("failed" as const)
            : ("local_only" as const);

        store.updateWhatsAppMessageDelivery(tenantId, {
          localMessageId: msg.id,
          externalMessageId: whatsapp_dispatch.messageId,
          status: deliveryStatus,
          error: whatsapp_dispatch.sent ? undefined : whatsapp_dispatch.detail,
        });

        if (waState && waState.mode === "cloud_api") {
          if (whatsapp_dispatch.sent) {
            waState.cloud_last_reply_at = new Date().toISOString();
            waState.cloud_last_error = null;
          } else if (whatsapp_dispatch.detail) {
            waState.cloud_last_error = whatsapp_dispatch.detail;
          }
          store.whatsappByTenant.set(tenantId, waState);
          store.saveToDisk();
        }

        const updatedThread = store
          .getWhatsAppThreads(tenantId)
          .find((t) => t.id === threadId);

        res.json({
          thread: updatedThread,
          owner_message: msg,
          whatsapp_dispatch,
          suggestions: store.getStockSuggestions(tenantId),
          inventory: store.getInventory(tenantId),
        });
        return;
      }

      const result = await processWhatsAppIncomingTurn({
        tenantId,
        threadId,
        text: cleanText || "Payment screenshot",
        phoneOverride: typeof phone === "string" ? phone : undefined,
        locationOverride: typeof location === "string" ? location : undefined,
        image: validImage,
      });
      if (!result) {
        res.status(404).json({ detail: "WhatsApp thread not found" });
        return;
      }

      const waState = store.whatsappByTenant.get(tenantId);
      let whatsapp_dispatch:
        | { sent: boolean; messageId?: string; detail?: string }
        | undefined;

      if (result.ai_message?.text) {
        if (
          waState?.is_connected &&
          waState.mode !== "free_link" &&
          result.thread?.phone
        ) {
          const origin = resolveRequestOrigin(req);
          const mediaUrl =
            result.ai_message.image_url &&
            !result.ai_message.image_url.startsWith("data:")
              ? new URL(result.ai_message.image_url, origin).toString()
              : waState.mode === "cloud_api" &&
                  result.ai_message.attachment_kind === "payment_qr" &&
                  result.ai_message.payment_method
                ? `${origin}/api/v1/payments/qr/${tenantId}/${result.ai_message.payment_method.toLowerCase()}.png?amount=${result.ai_message.order_total_npr || 0}`
                : result.ai_message.image_url || null;

          whatsapp_dispatch = await dispatchTenantWhatsAppMessage({
            tenantId,
            phone: result.thread.phone,
            remoteJid: result.thread.remote_jid,
            text: result.ai_message.text,
            mediaUrl,
          });

          store.updateWhatsAppMessageDelivery(tenantId, {
            localMessageId: result.ai_message.id,
            externalMessageId: whatsapp_dispatch.messageId,
            status: whatsapp_dispatch.sent ? "sent" : "failed",
            error: whatsapp_dispatch.sent
              ? undefined
              : whatsapp_dispatch.detail,
          });

          if (waState.mode === "cloud_api" || waState.mode === "evolution_qr") {
            if (whatsapp_dispatch.sent) {
              waState.cloud_last_reply_at = new Date().toISOString();
              waState.cloud_last_error = null;
            } else if (whatsapp_dispatch.detail) {
              waState.cloud_last_error = whatsapp_dispatch.detail;
            }
            store.whatsappByTenant.set(tenantId, waState);
            store.saveToDisk();
          }
        } else {
          whatsapp_dispatch = {
            sent: false,
            detail: !result.thread?.phone
              ? "Customer phone number is missing on this chat thread."
              : "Connect Phone QR Pair or Meta Cloud API to deliver AI replies to real WhatsApp.",
          };
          store.updateWhatsAppMessageDelivery(tenantId, {
            localMessageId: result.ai_message.id,
            status: "local_only",
            error: whatsapp_dispatch.detail,
          });
        }
      }

      const refreshedThread =
        store.getWhatsAppThreads(tenantId).find((t) => t.id === threadId) ||
        result.thread;

      res.json({
        ...result,
        thread: refreshedThread,
        ...(whatsapp_dispatch ? { whatsapp_dispatch } : {}),
      });
    }
  );

  api.post(
    "/whatsapp/webhook",
    requireAuth,
    async (req: AuthedRequest, res) => {
      const { customer_name, phone, location, text, image } = req.body ?? {};
      const validImage: ImageAttachmentInput | null =
        image &&
        typeof image === "object" &&
        typeof image.data === "string" &&
        image.data.trim() &&
        typeof image.mimeType === "string" &&
        image.mimeType.startsWith("image/")
          ? { data: image.data.trim(), mimeType: image.mimeType.trim() }
          : null;
      const cleanText = typeof text === "string" ? text.trim() : "";
      if (!cleanText && !validImage) {
        res.status(400).json({ detail: "Webhook message text or image is required" });
        return;
      }
      const tenantId = req.tenant!.id;
      const cleanPhone = typeof phone === "string" ? phone.trim() : "";
      let thread = store
        .getWhatsAppThreads(tenantId)
        .find(
          (t) =>
            cleanPhone &&
            t.phone.replace(/\D/g, "") === cleanPhone.replace(/\D/g, "")
        );
      if (!thread) {
        thread = store.createWhatsAppThread(tenantId, {
          customer_name:
            typeof customer_name === "string" && customer_name.trim()
              ? customer_name
              : cleanPhone || "WhatsApp Customer",
          phone: cleanPhone,
          location: typeof location === "string" ? location : "",
        });
      }
      const result = await processWhatsAppIncomingTurn({
        tenantId,
        threadId: thread.id,
        text: cleanText || "Payment screenshot",
        phoneOverride: cleanPhone || undefined,
        locationOverride: typeof location === "string" ? location : undefined,
        image: validImage,
      });
      res.status(200).json(result);
    }
  );

  // Public Evolution API Webhook Receiver (called directly by self-hosted Evolution API in production)
  api.post(
    "/whatsapp/evolution-webhook/:tenantId",
    async (req, res) => {
      const tenantId = req.params.tenantId;
      const tenant = store.tenants.get(tenantId);
      if (!tenant) {
        res.status(404).json({ detail: "Store tenant not found" });
        return;
      }

      const configuredSecret = process.env.EVOLUTION_WEBHOOK_SECRET?.trim();
      if (configuredSecret) {
        const providedSecret = String(
          req.headers["x-evolution-webhook-secret"] ||
            req.query.secret ||
            ""
        ).trim();
        if (providedSecret !== configuredSecret) {
          res.status(401).json({ detail: "Invalid webhook secret" });
          return;
        }
      }

      const parsed = parseEvolutionWebhookPayload(req.body);
      const instanceName = getTenantInstanceName(tenantId);

      if (parsed.kind === "connection") {
        store.whatsappByTenant.set(tenantId, {
          instance_exists: true,
          is_connected: parsed.state === "open",
          state: parsed.state,
          instance_name: parsed.instanceName || instanceName,
          configured: Boolean(getEvolutionConfig()),
        });
        res.json({ received: true, kind: "connection", state: parsed.state });
        return;
      }

      if (parsed.kind === "ignored") {
        res.json({ received: true, ignored: true, reason: parsed.reason });
        return;
      }

      if (parsed.kind === "outbound_sync") {
        let syncThread = store
          .getWhatsAppThreads(tenantId)
          .find(
            (t) =>
              parsed.phone &&
              t.phone.replace(/\D/g, "") === parsed.phone.replace(/\D/g, "")
          );
        if (!syncThread) {
          syncThread = store.createWhatsAppThread(tenantId, {
            customer_name: parsed.customerName,
            phone: parsed.phone,
            location: "",
          });
        }
        const nowMs = Date.now();
        const isEcho = syncThread.messages.slice(-4).some((m) => {
          if (m.sender === "customer") return false;
          const ageMs = nowMs - new Date(m.created_at).getTime();
          return m.text.trim() === parsed.text.trim() && ageMs >= 0 && ageMs < 60_000;
        });
        if (!isEcho) {
          store.appendWhatsAppMessage(tenantId, syncThread.id, {
            sender: "owner",
            text: parsed.text,
          });
        }
        res.status(200).json({
          received: true,
          kind: "outbound_sync",
          thread_id: syncThread.id,
          deduplicated: isEcho,
        });
        return;
      }

      // Check whether auto-reply automation is enabled
      const autos = store.listAutomations(tenantId);
      const waRule = autos.find((a) => a.channel === "Sales Connector");
      const autoReplyEnabled = waRule ? waRule.enabled : true;

      let thread = store
        .getWhatsAppThreads(tenantId)
        .find(
          (t) =>
            parsed.phone &&
            t.phone.replace(/\D/g, "") === parsed.phone.replace(/\D/g, "")
        );
      if (!thread) {
        thread = store.createWhatsAppThread(tenantId, {
          customer_name: parsed.customerName,
          phone: parsed.phone,
          location: "",
        });
      }

      const result = await processWhatsAppIncomingTurn({
        tenantId,
        threadId: thread.id,
        text: parsed.text,
        phoneOverride: parsed.phone || undefined,
        image:
          parsed.imageBase64 && parsed.imageMimeType
            ? { data: parsed.imageBase64, mimeType: parsed.imageMimeType }
            : undefined,
      });

      let whatsapp_dispatch: { sent: boolean; detail?: string } = {
        sent: false,
      };
      const evoConfig = getEvolutionConfig();
      if (
        autoReplyEnabled &&
        evoConfig &&
        result?.ai_message?.text &&
        parsed.phone
      ) {
        if (result.ai_message.image_url) {
          whatsapp_dispatch = await sendEvolutionMediaMessage(evoConfig, {
            instanceName: parsed.instanceName || instanceName,
            number: parsed.phone,
            media: result.ai_message.image_url,
            caption: result.ai_message.text,
            fileName: "payment-qr.png",
          }).catch(() => ({ sent: false, detail: "Evolution sendMedia failed" }));
        } else {
          whatsapp_dispatch = await sendEvolutionTextMessage(evoConfig, {
            instanceName: parsed.instanceName || instanceName,
            number: parsed.phone,
            text: result.ai_message.text,
          }).catch(() => ({ sent: false, detail: "Evolution send failed" }));
        }
      }

      res.status(200).json({
        received: true,
        thread_id: thread.id,
        finalized_invoice_id: result?.finalized_invoice?.id || null,
        whatsapp_dispatch,
      });
    }
  );

  // ==========================================================================
  // Public Customer Storefront & Instant AI Order Chat Routes
  // ==========================================================================
  api.get("/public/store/:slug", (req, res) => {
    const tenant = store.getTenantBySlug(req.params.slug);
    if (!tenant || !tenant.is_active) {
      res.status(404).json({ detail: "Storefront not found" });
      return;
    }

    const profile = store.getBusinessProfile(tenant.id);
    const inventory = store
      .getInventory(tenant.id)
      .filter((item) => item.stock_policy !== "discontinue")
      .map((item) => ({
        id: item.id,
        name: item.name,
        unit: item.unit,
        price: item.price,
        stock_qty: item.stock_qty,
        sell_mode: item.sell_mode || "loose",
        pack_sizes: item.pack_sizes || [],
        image_url: item.image_url || null,
      }));
    const combos = store
      .getCombos(tenant.id)
      .filter((c) => c.active)
      .map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        combo_price: c.combo_price,
        components: c.components,
      }));
    const posters = Array.from(store.posters.values())
      .filter((p) => p.tenant_id === tenant.id)
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      )
      .slice(0, 6)
      .map((p) => ({
        id: p.id,
        image_url: p.image_url,
        image_caption: p.image_caption,
        created_at: p.created_at,
      }));

    const waState = store.whatsappByTenant.get(tenant.id);
    const waPhone =
      waState?.business_phone || waState?.cloud_display_phone || null;
    const autoReply = store.getSalesAutoReplyRule(tenant.id);
    const prefs = store.getPreferences(tenant.id);
    const activePaymentMethods = getActivePaymentMethodsList(prefs);

    res.json({
      store_name: profile.business_name || tenant.name || "MerchantHQ Store",
      slug: tenant.slug,
      category: profile.business_category,
      location: profile.location,
      currency: profile.currency,
      working_hours: profile.working_hours,
      delivery_policy: profile.delivery_policy,
      return_refund_policy: profile.return_refund_policy,
      service_level: profile.service_level,
      auto_reply_enabled: autoReply.enabled,
      whatsapp_connected: Boolean(waState?.is_connected),
      whatsapp_mode: waState?.mode || null,
      whatsapp_phone: waPhone,
      wa_link: waPhone ? buildWhatsAppOrderLink(waPhone) : null,
      active_payment_methods: activePaymentMethods,
      catalog: inventory,
      combos,
      posters,
    });
  });

  api.post("/public/store/:slug/chat", async (req, res) => {
    const tenant = store.getTenantBySlug(req.params.slug);
    if (!tenant || !tenant.is_active) {
      res.status(404).json({ detail: "Storefront not found" });
      return;
    }

    const {
      thread_id,
      customer_name,
      phone,
      location,
      text,
      image,
      forward_to_whatsapp,
    } = req.body ?? {};

    const validImage: ImageAttachmentInput | null =
      image &&
      typeof image === "object" &&
      typeof image.data === "string" &&
      image.data.trim() &&
      typeof image.mimeType === "string" &&
      image.mimeType.startsWith("image/")
        ? { data: image.data.trim(), mimeType: image.mimeType.trim() }
        : null;

    const cleanText = typeof text === "string" ? text.trim() : "";
    if (!cleanText && !validImage) {
      res.status(400).json({ detail: "Message text or screenshot is required" });
      return;
    }

    const cleanPhone = typeof phone === "string" ? phone.trim() : "";
    const cleanLocation = typeof location === "string" ? location.trim() : "";
    const cleanName =
      typeof customer_name === "string" && customer_name.trim()
        ? customer_name.trim()
        : "Website Customer";

    const existingThreads = store.getWhatsAppThreads(tenant.id);
    let thread =
      typeof thread_id === "string" && thread_id.trim()
        ? existingThreads.find((t) => t.id === thread_id.trim())
        : undefined;

    if (!thread && cleanPhone) {
      const digits = cleanPhone.replace(/\D/g, "");
      if (digits.length >= 7) {
        thread = existingThreads.find(
          (t) => t.phone.replace(/\D/g, "") === digits
        );
      }
    }

    if (!thread) {
      thread = store.createWhatsAppThread(tenant.id, {
        customer_name: cleanName,
        phone: cleanPhone,
        location: cleanLocation,
        source: "website",
      });
    } else if (cleanPhone || cleanLocation || (customer_name && cleanName !== "Website Customer")) {
      store.updateWhatsAppThread(tenant.id, thread.id, {
        customer_name: cleanName !== "Website Customer" ? cleanName : undefined,
        phone: cleanPhone || undefined,
        location: cleanLocation || undefined,
      });
    }

    const waState = store.whatsappByTenant.get(tenant.id);
    const storeWaPhone =
      waState?.business_phone || waState?.cloud_display_phone || null;
    const waContinueUrl = storeWaPhone
      ? buildWhatsAppOrderLink(
          storeWaPhone,
          thread.draft_items.length > 0
            ? thread.draft_items.map((i) => `${i.qty}${i.unit} ${i.name}`).join(", ")
            : cleanText.slice(0, 80)
        )
      : null;

    const autoReply = store.getSalesAutoReplyRule(tenant.id);
    if (!autoReply.enabled) {
      const imageDataUrl = validImage
        ? `data:${validImage.mimeType};base64,${validImage.data}`
        : undefined;
      store.appendWhatsAppMessage(tenant.id, thread.id, {
        sender: "customer",
        text: cleanText || "Payment screenshot",
        attachment_kind: validImage ? "payment_screenshot" : undefined,
        image_url: imageDataUrl,
      });
      const updated = store
        .getWhatsAppThreads(tenant.id)
        .find((t) => t.id === thread!.id)!;
      res.status(200).json({
        thread_id: updated.id,
        thread: updated,
        auto_reply_enabled: false,
        ai_message: null,
        accepted: [],
        rejected: [],
        finalized_invoice: null,
        paused_notice:
          "AI auto-reply is currently paused by the store owner. Your message is saved in the store inbox.",
        whatsapp_forwarded: false,
        wa_continue_url: waContinueUrl,
      });
      return;
    }

    const result = await processWhatsAppIncomingTurn({
      tenantId: tenant.id,
      threadId: thread.id,
      text: cleanText || "Payment screenshot",
      phoneOverride: cleanPhone || undefined,
      locationOverride: cleanLocation || undefined,
      image: validImage,
    });

    if (!result) {
      res.status(500).json({ detail: "Failed to process customer turn" });
      return;
    }

    let whatsapp_forwarded = false;
    if (
      Boolean(forward_to_whatsapp) &&
      result.thread.phone &&
      result.ai_message?.text &&
      waState?.is_connected &&
      (waState.mode === "cloud_api" || waState.mode === "evolution_qr")
    ) {
      const dispatch = await dispatchTenantWhatsAppMessage({
        tenantId: tenant.id,
        phone: result.thread.phone,
        remoteJid: result.thread.remote_jid,
        text: result.ai_message.text,
      });
      whatsapp_forwarded = dispatch.sent;
    }

    res.status(200).json({
      thread_id: result.thread.id,
      thread: result.thread,
      auto_reply_enabled: true,
      ai_message: result.ai_message,
      accepted: result.accepted,
      rejected: result.rejected,
      finalized_invoice: result.finalized_invoice,
      payment_verification: result.payment_verification ?? null,
      whatsapp_forwarded,
      wa_continue_url: waContinueUrl,
    });
  });

  // ==========================================================================
  // Admin Routes
  // ==========================================================================
  api.get(
    "/admin/check",
    requireAuth,
    requireAdmin,
    (req: AuthedRequest, res) => {
      res.json({
        is_admin: true,
        email: req.tenant!.email,
        name: req.tenant!.name,
      });
    }
  );

  api.get("/admin/stats", requireAuth, requireAdmin, (_req, res) => {
    res.json(store.getAdminStats());
  });

  api.get("/admin/settings/waitlist", requireAuth, requireAdmin, (_req, res) => {
    res.json(store.appSettings);
  });

  api.put(
    "/admin/settings/waitlist",
    requireAuth,
    requireAdmin,
    (req: AuthedRequest, res) => {
      const { waitlist_enabled } = req.body ?? {};
      store.appSettings = {
        waitlist_enabled: Boolean(waitlist_enabled),
        updated_at: new Date().toISOString(),
        updated_by: req.tenant!.email,
      };
      res.json(store.appSettings);
    }
  );

  api.get("/admin/waitlist", requireAuth, requireAdmin, (req, res) => {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(req.query.page_size) || 10, 1), 100);
    const statusFilter = String(req.query.status_filter || "pending");
    const search = String(req.query.search || "").trim().toLowerCase();

    let items = Array.from(store.waitlist.values());
    if (statusFilter === "pending") {
      items = items.filter((w) => !w.is_approved);
    } else if (statusFilter === "approved") {
      items = items.filter((w) => w.is_approved);
    }
    if (search) {
      items = items.filter(
        (w) =>
          w.email.toLowerCase().includes(search) ||
          (w.name && w.name.toLowerCase().includes(search))
      );
    }
    items.sort(
      (a, b) =>
        new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime()
    );

    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const start = (page - 1) * pageSize;

    res.json({
      items: items.slice(start, start + pageSize),
      total,
      page,
      page_size: pageSize,
      total_pages: totalPages,
    });
  });

  api.post(
    "/admin/waitlist/:waitlistId/approve",
    requireAuth,
    requireAdmin,
    (req, res) => {
      const entry = store.waitlist.get(req.params.waitlistId);
      if (!entry) {
        res.status(404).json({ detail: "Waitlist entry not found" });
        return;
      }
      entry.is_approved = true;
      entry.approved_at = new Date().toISOString();
      const tenant = store.tenants.get(entry.tenant_id);
      if (tenant) {
        tenant.is_waitlist_approved = true;
      }
      res.json({
        success: true,
        message: `${entry.email} approved`,
        email_sent: false,
      });
    }
  );

  api.post(
    "/admin/waitlist/:waitlistId/reject",
    requireAuth,
    requireAdmin,
    (req, res) => {
      const entry = store.waitlist.get(req.params.waitlistId);
      if (!entry) {
        res.status(404).json({ detail: "Waitlist entry not found" });
        return;
      }
      entry.is_approved = false;
      entry.approved_at = null;
      const tenant = store.tenants.get(entry.tenant_id);
      if (tenant) {
        tenant.is_waitlist_approved = false;
      }
      res.json({
        success: true,
        message: `${entry.email} access revoked`,
        email_sent: false,
      });
    }
  );

  api.post(
    "/admin/waitlist/bulk-approve",
    requireAuth,
    requireAdmin,
    (req, res) => {
      const userIds: string[] = Array.isArray(req.body?.user_ids)
        ? req.body.user_ids
        : [];
      let successCount = 0;
      for (const id of userIds) {
        const entry = store.waitlist.get(id);
        if (entry) {
          entry.is_approved = true;
          entry.approved_at = new Date().toISOString();
          const tenant = store.tenants.get(entry.tenant_id);
          if (tenant) tenant.is_waitlist_approved = true;
          successCount++;
        }
      }
      res.json({
        success_count: successCount,
        failed_count: userIds.length - successCount,
        message: `Approved ${successCount} users`,
      });
    }
  );

  api.post(
    "/admin/waitlist/bulk-reject",
    requireAuth,
    requireAdmin,
    (req, res) => {
      const userIds: string[] = Array.isArray(req.body?.user_ids)
        ? req.body.user_ids
        : [];
      let successCount = 0;
      for (const id of userIds) {
        const entry = store.waitlist.get(id);
        if (entry) {
          entry.is_approved = false;
          entry.approved_at = null;
          const tenant = store.tenants.get(entry.tenant_id);
          if (tenant) tenant.is_waitlist_approved = false;
          successCount++;
        }
      }
      res.json({
        success_count: successCount,
        failed_count: userIds.length - successCount,
        message: `Revoked ${successCount} users`,
      });
    }
  );

  api.get("/admin/users", requireAuth, requireAdmin, (req, res) => {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(req.query.page_size) || 10, 1), 100);
    const search = String(req.query.search || "").trim().toLowerCase();
    const adminOnly = req.query.admin_only === "true";

    let users = Array.from(store.tenants.values());
    if (adminOnly) {
      users = users.filter((u) => u.is_admin);
    }
    if (search) {
      users = users.filter(
        (u) =>
          u.email.toLowerCase().includes(search) ||
          (u.name && u.name.toLowerCase().includes(search))
      );
    }
    users.sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    const mapped = users.map((u) => {
      const convs = Array.from(store.conversations.values()).filter(
        (c) => c.tenant_id === u.id
      );
      const msgCount = convs.reduce((acc, c) => acc + c.messages.length, 0);
      return {
        id: u.id,
        email: u.email,
        name: u.name,
        is_active: u.is_active,
        is_admin: u.is_admin,
        is_waitlist_approved: u.is_waitlist_approved,
        oauth_provider: u.oauth_provider,
        avatar_url: u.avatar_url,
        subscription_plan: u.subscription_plan,
        created_at: u.created_at,
        conversation_count: convs.length,
        message_count: msgCount,
      };
    });

    const total = mapped.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const start = (page - 1) * pageSize;

    res.json({
      items: mapped.slice(start, start + pageSize),
      total,
      page,
      page_size: pageSize,
      total_pages: totalPages,
    });
  });

  api.patch("/admin/users/:userId", requireAuth, requireAdmin, (req, res) => {
    const user = store.tenants.get(req.params.userId);
    if (!user) {
      res.status(404).json({ detail: "User not found" });
      return;
    }
    const { is_admin, is_active, subscription_plan } = req.body ?? {};
    if (typeof is_admin === "boolean") user.is_admin = is_admin;
    if (typeof is_active === "boolean") user.is_active = is_active;
    if (typeof subscription_plan === "string")
      user.subscription_plan = subscription_plan;

    res.json({
      id: user.id,
      email: user.email,
      name: user.name,
      is_active: user.is_active,
      is_admin: user.is_admin,
      is_waitlist_approved: user.is_waitlist_approved,
      oauth_provider: user.oauth_provider,
      avatar_url: user.avatar_url,
      subscription_plan: user.subscription_plan,
      created_at: user.created_at,
      conversation_count: 0,
      message_count: 0,
    });
  });

  api.post(
    "/admin/users/:userId/make-admin",
    requireAuth,
    requireAdmin,
    (req, res) => {
      const user = store.tenants.get(req.params.userId);
      if (!user) {
        res.status(404).json({ detail: "User not found" });
        return;
      }
      user.is_admin = true;
      res.json({
        success: true,
        message: `${user.email} is now an admin`,
        email_sent: false,
      });
    }
  );

  api.post(
    "/admin/users/:userId/remove-admin",
    requireAuth,
    requireAdmin,
    (req: AuthedRequest, res) => {
      const user = store.tenants.get(req.params.userId);
      if (!user) {
        res.status(404).json({ detail: "User not found" });
        return;
      }
      if (user.id === req.tenant!.id) {
        res.status(400).json({ detail: "Cannot remove your own admin access" });
        return;
      }
      user.is_admin = false;
      res.json({
        success: true,
        message: `${user.email} is no longer an admin`,
        email_sent: false,
      });
    }
  );

  api.post(
    "/admin/users/:userId/toggle-access",
    requireAuth,
    requireAdmin,
    (req, res) => {
      const user = store.tenants.get(req.params.userId);
      if (!user) {
        res.status(404).json({ detail: "User not found" });
        return;
      }
      user.is_waitlist_approved = !user.is_waitlist_approved;
      const wlEntry = Array.from(store.waitlist.values()).find(
        (w) => w.tenant_id === user.id
      );
      if (wlEntry) {
        wlEntry.is_approved = user.is_waitlist_approved;
        wlEntry.approved_at = user.is_waitlist_approved
          ? new Date().toISOString()
          : null;
      }
      res.json({
        success: true,
        message: user.is_waitlist_approved
          ? `Access granted for ${user.email}`
          : `Access revoked for ${user.email}`,
        email_sent: false,
      });
    }
  );

  api.get("/admin/users/emails", requireAuth, requireAdmin, (req, res) => {
    const approvedOnly = req.query.approved_only === "true";
    const users = Array.from(store.tenants.values()).filter((u) =>
      approvedOnly ? u.is_waitlist_approved : true
    );
    res.json(
      users.map((u) => ({
        email: u.email,
        name: u.name || u.email,
      }))
    );
  });

  api.post("/admin/send-email", requireAuth, requireAdmin, (req, res) => {
    const { to_emails, subject, message } = req.body ?? {};
    if (!Array.isArray(to_emails) || !subject || !message) {
      res
        .status(400)
        .json({ detail: "Recipients, subject, and message are required" });
      return;
    }
    const resendKey = process.env.RESEND_API_KEY?.trim();
    if (!resendKey) {
      res.status(503).json({
        detail:
          "Email delivery requires RESEND_API_KEY to be configured on the server.",
      });
      return;
    }
    res.json({
      success_count: to_emails.length,
      failed: [],
      message: `Queued email to ${to_emails.length} recipients`,
    });
  });

  app.use("/api/v1", api);

  // Return JSON 404 for unknown API paths
  app.use("/api", (_req, res) => {
    res.status(404).json({ detail: "API endpoint not found" });
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === "production";
  const distDir = path.resolve(__dirname, "dist");

  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const envOrigin =
    process.env.APP_URL?.trim() && process.env.APP_URL.trim() !== "MY_APP_URL"
      ? process.env.APP_URL.trim().replace(/\/+$/, "")
      : `http://localhost:${port}`;

  const schedulerTimer = setInterval(() => {
    runDueSocialJobs(envOrigin, __dirname).catch(() => undefined);
  }, 30_000);
  schedulerTimer.unref?.();

  const httpServer = http.createServer(app);
  attachLiveVoiceWebSocket(httpServer, {
    generateCampaign: async ({ tenantId, productName, price, offer, imageBase64 }) => {
      const tenantBusinessProfile = store.getBusinessProfile(tenantId);
      const validImage: ImageAttachmentInput | null = imageBase64
        ? { data: imageBase64, mimeType: "image/jpeg" }
        : null;
      const creative = await generateCampaignCreative({
        productName,
        price,
        offer,
        channel: "WhatsApp & Instagram",
        image: validImage,
        businessProfile: tenantBusinessProfile,
      });

      let productImageDataUrl = validImage
        ? `data:${validImage.mimeType};base64,${validImage.data}`
        : null;

      if (!productImageDataUrl) {
        const invMatch = store
          .getInventory(tenantId)
          .find(
            (i) =>
              productName.toLowerCase().includes(i.name.toLowerCase()) ||
              i.name.toLowerCase().includes(productName.toLowerCase())
          );
        if (invMatch?.image_url?.startsWith("data:image/")) {
          productImageDataUrl = invMatch.image_url;
        }
      }

      if (isCloudflareWorkersAiConfigured()) {
        try {
          const enhanced = await enhanceProductPhotoWithCloudflare({
            productName,
            imageBase64: productImageDataUrl || undefined,
            visualNotes: offer || creative.subheadline,
            style: "marketing",
          });
          productImageDataUrl = enhanced.dataUrl;
        } catch {
          // Keep existing photo if Cloudflare enhancement fails
        }
      }

      const created = productImageDataUrl
        ? store.createPoster(tenantId, {
            caption: creative.caption,
            imageUrl: productImageDataUrl,
          })
        : store.createPoster(tenantId, {
            caption: creative.caption,
            svgMarkup: buildCommercialAdPosterSvg({
              productName,
              price,
              headline: creative.headline,
              subheadline: creative.subheadline,
              badge: creative.badge,
              bullets: creative.bullets,
              cta: creative.cta,
              theme: creative.theme,
              productImageDataUrl: null,
            }),
          });

      return {
        posterId: created.id,
        headline: creative.headline,
        caption: creative.caption,
        imageUrl: created.image_url,
      };
    },
  });

  httpServer.listen(port, "0.0.0.0", () => {
    console.log(`MerchantHQ server running at http://0.0.0.0:${port}`);
  });
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectExecution) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}
