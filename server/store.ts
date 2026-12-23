import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { hashPassword, verifyPassword } from "./auth.ts";
import { buildCommercialAdPosterSvg } from "./poster-builder.ts";
import { buildBusinessIntelligenceSnapshot } from "./business-intelligence.ts";
import { computeAccountingSummary, EXPENSE_CATEGORIES } from "./accounting.ts";
import { computeCartPricing } from "./commerce-engine.ts";
import {
  computeStockSuggestions,
  normalizePackSizesInput,
  roundCurrency,
  roundQty,
  validatePackQuantityAgainstSku,
} from "./whatsapp-orders.ts";
import type {
  AccountingSummary,
  AppSettingsState,
  AutomationRuleRecord,
  BusinessCategory,
  BusinessIntelligenceSnapshot,
  BusinessMemoryCategory,
  BusinessMemoryRecord,
  BusinessProfile,
  ComboBundleComponent,
  ComboBundleRecord,
  ConversationRecord,
  DemandEventRecord,
  ExpenseCategory,
  ExpenseRecord,
  ExtractedOffering,
  GoogleSheetsState,
  InventoryItemRecord,
  InventorySellMode,
  InvoiceRecord,
  OrderFulfillmentStatus,
  OrderRecord,
  PaymentLinkRecord,
  PaymentLinkStatus,
  PaymentMethodSettings,
  PersonalizedOffer,
  PosterRecord,
  SavedCustomerRecord,
  ServiceLevelConfig,
  SocialAccountRecord,
  SocialPlatform,
  SocialPostJobRecord,
  StockDemandSuggestion,
  StockPolicy,
  Tenant,
  TenantPreferences,
  ThreadPaymentStatus,
  WaitlistEntry,
  WhatsAppChatMessage,
  WhatsAppOrderLine,
  WhatsAppOrderThread,
  WhatsAppState,
  WorkspaceInitMode,
} from "./types.ts";
import { getDefaultPaymentMethodSettings } from "./payment-qr.ts";
import {
  buildCategoryStarterCatalog,
  buildDefaultBusinessProfile,
  normalizeCurrencyCode,
} from "./business-templates.ts";
import {
  buildServiceLevelInsight,
  normalizeCustomerPhoneKey,
  normalizeLocationText,
  normalizeServiceLevelConfig,
  resolveSavedLocationForCustomer,
} from "./service-level.ts";

function slugifyEmail(email: string, existingSlugs: Set<string>): string {
  const localPart = email.split("@")[0] || "user";
  const baseSlug = localPart.toLowerCase().replace(/[^a-z0-9-]/g, "") || "user";
  let slug = baseSlug;
  let counter = 1;
  while (existingSlugs.has(slug)) {
    slug = `${baseSlug}-${counter}`;
    counter += 1;
  }
  return slug;
}

export class AppStore {
  tenants = new Map<string, Tenant>();
  waitlist = new Map<string, WaitlistEntry>();
  conversations = new Map<string, ConversationRecord>();
  posters = new Map<string, PosterRecord>();
  ordersByTenant = new Map<string, OrderRecord[]>();
  expensesByTenant = new Map<string, ExpenseRecord[]>();
  googleSheetsByTenant = new Map<string, GoogleSheetsState>();
  whatsappByTenant = new Map<string, WhatsAppState>();
  automationsByTenant = new Map<string, AutomationRuleRecord[]>();
  inventoryByTenant = new Map<string, InventoryItemRecord[]>();
  combosByTenant = new Map<string, ComboBundleRecord[]>();
  whatsappThreadsByTenant = new Map<string, WhatsAppOrderThread[]>();
  invoicesByTenant = new Map<string, InvoiceRecord[]>();
  ownerInvoiceEmailByTenant = new Map<string, string>();
  demandEventsByTenant = new Map<string, DemandEventRecord[]>();
  businessMemoryByTenant = new Map<string, BusinessMemoryRecord[]>();
  preferencesByTenant = new Map<string, TenantPreferences>();
  socialAccountsByTenant = new Map<string, SocialAccountRecord[]>();
  socialPostJobsByTenant = new Map<string, SocialPostJobRecord[]>();
  businessProfileByTenant = new Map<string, BusinessProfile>();
  savedCustomersByTenant = new Map<string, SavedCustomerRecord[]>();
  paymentLinksByTenant = new Map<string, PaymentLinkRecord[]>();
  revokedRefreshTokens = new Set<string>();
  appSettings: AppSettingsState = {
    waitlist_enabled: false,
    updated_at: new Date().toISOString(),
    updated_by: "system",
  };
  private readonly persistPath: string | null;

  constructor(options?: { persistPath?: string | null }) {
    if (options && "persistPath" in options) {
      this.persistPath = options.persistPath ?? null;
    } else if (process.env.MERCHANTHQ_DATA_FILE?.trim()) {
      this.persistPath = path.resolve(process.env.MERCHANTHQ_DATA_FILE.trim());
    } else if (
      process.env.NODE_TEST_CONTEXT ||
      process.env.MERCHANTHQ_DISABLE_PERSISTENCE === "1"
    ) {
      this.persistPath = null;
    } else {
      this.persistPath = path.resolve(
        process.cwd(),
        "data",
        "merchanthq-store.json"
      );
    }

    if (!this.loadFromDisk()) {
      this.seedInitialData();
      this.saveToDisk();
    }
  }

  private loadFromDisk(): boolean {
    if (!this.persistPath || !fs.existsSync(this.persistPath)) {
      return false;
    }
    try {
      const raw = fs.readFileSync(this.persistPath, "utf8");
      if (!raw.trim()) return false;
      const snap = JSON.parse(raw) as Record<string, unknown>;
      const toMap = <T>(entries: unknown): Map<string, T> => {
        if (!Array.isArray(entries)) return new Map<string, T>();
        return new Map<string, T>(entries as Array<[string, T]>);
      };

      this.tenants = toMap<Tenant>(snap.tenants);
      this.waitlist = toMap<WaitlistEntry>(snap.waitlist);
      this.conversations = toMap<ConversationRecord>(snap.conversations);
      this.posters = toMap<PosterRecord>(snap.posters);
      this.ordersByTenant = toMap<OrderRecord[]>(snap.ordersByTenant);
      this.expensesByTenant = toMap<ExpenseRecord[]>(snap.expensesByTenant);
      this.googleSheetsByTenant = toMap<GoogleSheetsState>(
        snap.googleSheetsByTenant
      );
      this.whatsappByTenant = toMap<WhatsAppState>(snap.whatsappByTenant);
      this.automationsByTenant = toMap<AutomationRuleRecord[]>(
        snap.automationsByTenant
      );
      this.inventoryByTenant = toMap<InventoryItemRecord[]>(
        snap.inventoryByTenant
      );
      this.combosByTenant = toMap<ComboBundleRecord[]>(snap.combosByTenant);
      this.whatsappThreadsByTenant = toMap<WhatsAppOrderThread[]>(
        snap.whatsappThreadsByTenant
      );
      this.invoicesByTenant = toMap<InvoiceRecord[]>(snap.invoicesByTenant);
      this.ownerInvoiceEmailByTenant = toMap<string>(
        snap.ownerInvoiceEmailByTenant
      );
      this.demandEventsByTenant = toMap<DemandEventRecord[]>(
        snap.demandEventsByTenant
      );
      this.businessMemoryByTenant = toMap<BusinessMemoryRecord[]>(
        snap.businessMemoryByTenant
      );
      this.preferencesByTenant = toMap<TenantPreferences>(
        snap.preferencesByTenant
      );
      this.socialAccountsByTenant = toMap<SocialAccountRecord[]>(
        snap.socialAccountsByTenant
      );
      this.socialPostJobsByTenant = toMap<SocialPostJobRecord[]>(
        snap.socialPostJobsByTenant
      );
      this.businessProfileByTenant = toMap<BusinessProfile>(
        snap.businessProfileByTenant
      );
      this.savedCustomersByTenant = toMap<SavedCustomerRecord[]>(
        snap.savedCustomersByTenant
      );
      this.paymentLinksByTenant = toMap<PaymentLinkRecord[]>(
        snap.paymentLinksByTenant
      );
      this.revokedRefreshTokens = new Set<string>(
        Array.isArray(snap.revokedRefreshTokens)
          ? (snap.revokedRefreshTokens as string[])
          : []
      );
      if (snap.appSettings && typeof snap.appSettings === "object") {
        this.appSettings = snap.appSettings as AppSettingsState;
      }
      // Safely backfill sell_mode / pack_sizes and fulfillment_status on existing persisted snapshots
      for (const [, items] of this.inventoryByTenant.entries()) {
        for (const item of items) {
          if (item.sell_mode === undefined) {
            const unitLower = (item.unit || "").trim().toLowerCase();
            if (/cooking\s*oil/i.test(item.name) || unitLower === "l" || unitLower === "ltr") {
              item.sell_mode = "fixed_packs";
              if (!item.pack_sizes || item.pack_sizes.length === 0) {
                item.pack_sizes = ["500ml", "1L"];
              }
            } else if (/^(pack|jar|bottle|box|pc|pcs|piece|pieces)$/i.test(unitLower)) {
              item.sell_mode = "fixed_packs";
            } else {
              item.sell_mode = "loose";
            }
          }
        }
      }
      for (const [, orders] of this.ordersByTenant.entries()) {
        for (const order of orders) {
          if (order.fulfillment_status === undefined) {
            order.fulfillment_status =
              order.status.toLowerCase() === "completed" ? "delivered" : "new";
          }
        }
      }
      return this.tenants.size > 0;
    } catch (err) {
      console.warn(
        "Failed to load persisted store snapshot, re-seeding:",
        err instanceof Error ? err.message : err
      );
      return false;
    }
  }

  saveToDisk() {
    if (!this.persistPath) return;
    try {
      const dir = path.dirname(this.persistPath);
      fs.mkdirSync(dir, { recursive: true });
      const payload = {
        tenants: Array.from(this.tenants.entries()),
        waitlist: Array.from(this.waitlist.entries()),
        conversations: Array.from(this.conversations.entries()),
        posters: Array.from(this.posters.entries()),
        ordersByTenant: Array.from(this.ordersByTenant.entries()),
        expensesByTenant: Array.from(this.expensesByTenant.entries()),
        googleSheetsByTenant: Array.from(this.googleSheetsByTenant.entries()),
        whatsappByTenant: Array.from(this.whatsappByTenant.entries()),
        automationsByTenant: Array.from(this.automationsByTenant.entries()),
        inventoryByTenant: Array.from(this.inventoryByTenant.entries()),
        combosByTenant: Array.from(this.combosByTenant.entries()),
        whatsappThreadsByTenant: Array.from(
          this.whatsappThreadsByTenant.entries()
        ),
        invoicesByTenant: Array.from(this.invoicesByTenant.entries()),
        ownerInvoiceEmailByTenant: Array.from(
          this.ownerInvoiceEmailByTenant.entries()
        ),
        demandEventsByTenant: Array.from(this.demandEventsByTenant.entries()),
        businessMemoryByTenant: Array.from(
          this.businessMemoryByTenant.entries()
        ),
        preferencesByTenant: Array.from(this.preferencesByTenant.entries()),
        socialAccountsByTenant: Array.from(
          this.socialAccountsByTenant.entries()
        ),
        socialPostJobsByTenant: Array.from(
          this.socialPostJobsByTenant.entries()
        ),
        businessProfileByTenant: Array.from(
          this.businessProfileByTenant.entries()
        ),
        savedCustomersByTenant: Array.from(
          this.savedCustomersByTenant.entries()
        ),
        paymentLinksByTenant: Array.from(
          this.paymentLinksByTenant.entries()
        ),
        revokedRefreshTokens: Array.from(this.revokedRefreshTokens.values()),
        appSettings: this.appSettings,
      };
      const tmpPath = `${this.persistPath}.${crypto.randomUUID().slice(0, 8)}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), "utf8");
      fs.renameSync(tmpPath, this.persistPath);
    } catch (err) {
      console.error("Failed to save persisted store snapshot:", err);
    }
  }

  private seedInitialData() {
    const now = new Date();
    const daysAgo = (days: number) =>
      new Date(now.getTime() - days * 86400_000).toISOString();

    const adminId = "11111111-1111-4111-8111-111111111111";
    const user2Id = "22222222-2222-4222-8222-222222222222";
    const user3Id = "33333333-3333-4333-8333-333333333333";

    const adminTenant: Tenant = {
      id: adminId,
      email: "demo@merchanthq.app",
      name: "Sita Shrestha (MerchantHQ Demo Store)",
      password_hash: hashPassword("MerchantDemo123!"),
      is_email_verified: true,
      avatar_url: null,
      slug: "demo",
      role: "admin",
      is_admin: true,
      is_active: true,
      is_waitlist_approved: true,
      subscription_plan: "business",
      oauth_provider: null,
      is_oauth_user: false,
      created_at: daysAgo(14),
    };

    const merchant2: Tenant = {
      id: user2Id,
      email: "bilal.traders@example.com",
      name: "Bilal Ahmed",
      password_hash: hashPassword("TraderPass123!"),
      is_email_verified: true,
      avatar_url: null,
      slug: "bilal-traders",
      role: "user",
      is_admin: false,
      is_active: true,
      is_waitlist_approved: false,
      subscription_plan: "starter",
      oauth_provider: null,
      is_oauth_user: false,
      created_at: daysAgo(2),
    };

    const merchant3: Tenant = {
      id: user3Id,
      email: "sana.boutique@example.com",
      name: "Sana Tariq",
      password_hash: hashPassword("BoutiquePass123!"),
      is_email_verified: true,
      avatar_url: null,
      slug: "sana-boutique",
      role: "user",
      is_admin: false,
      is_active: true,
      is_waitlist_approved: true,
      subscription_plan: "business",
      oauth_provider: "google",
      is_oauth_user: true,
      created_at: daysAgo(0),
    };

    this.tenants.set(adminId, adminTenant);
    this.tenants.set(user2Id, merchant2);
    this.tenants.set(user3Id, merchant3);

    this.waitlist.set("wl-1", {
      id: "wl-1",
      tenant_id: user2Id,
      email: merchant2.email,
      name: merchant2.name,
      is_approved: false,
      message:
        "Looking to automate 150+ daily WhatsApp orders for our electronics shop in New Road, Kathmandu.",
      use_case: "WhatsApp Sales & Inventory Sync",
      business_type: "Electronics Retail",
      submitted_at: daysAgo(2),
      approved_at: null,
      oauth_provider: null,
      avatar_url: null,
    });

    this.waitlist.set("wl-2", {
      id: "wl-2",
      tenant_id: user3Id,
      email: merchant3.email,
      name: merchant3.name,
      is_approved: true,
      message:
        "Need eSewa and Khalti payment tracking and festive campaign posters for our apparel store.",
      use_case: "Marketing Posters & Payment Tracking",
      business_type: "Apparel Boutique",
      submitted_at: daysAgo(5),
      approved_at: daysAgo(4),
      oauth_provider: "google",
      avatar_url: null,
    });

    this.businessProfileByTenant.set(
      adminId,
      buildDefaultBusinessProfile({
        businessName: adminTenant.name,
        category: "grocery_mart",
        currency: "NPR",
        location: "Kathmandu, Nepal",
        onboardingStatus: "completed",
      })
    );
    this.businessProfileByTenant.set(
      user2Id,
      buildDefaultBusinessProfile({
        businessName: "Bilal Traders Electronics",
        category: "electronics",
        currency: "NPR",
        location: "New Road, Kathmandu",
        onboardingStatus: "completed",
      })
    );
    this.businessProfileByTenant.set(
      user3Id,
      buildDefaultBusinessProfile({
        businessName: "Sana Apparel Boutique",
        category: "apparel_fashion",
        currency: "NPR",
        location: "Lalitpur, Nepal",
        onboardingStatus: "completed",
      })
    );

    this.seedTenantWorkspace(adminId);
    this.seedTenantWorkspace(user3Id);

    const convId = "conv-demo-001";
    this.conversations.set(convId, {
      id: convId,
      tenant_id: adminId,
      title: "Weekly Sales & Inventory Summary",
      model: "gemini-4-hydrogen",
      created_at: daysAgo(1),
      last_message_at: daysAgo(1),
      messages: [
        {
          id: "msg-demo-1",
          conversation_id: convId,
          tenant_id: adminId,
          role: "user",
          content:
            "Give me a quick overview of our recent orders and pending payments.",
          status: "completed",
          created_at: daysAgo(1),
        },
        {
          id: "msg-demo-2",
          conversation_id: convId,
          tenant_id: adminId,
          role: "assistant",
          content:
            "### Weekly Orders & Payment Summary\n\nHere is a snapshot from your connected ledger:\n\n- **Completed Revenue**: NPR 35,100 across 3 settled orders (eSewa, Khalti, Bank Transfer)\n- **Pending Verification**: NPR 11,750 across 2 orders (COD & Khalti)\n- **Top Action**: Follow up on `ORD-1043` (Ramesh Adhikari) and `ORD-1045` (Bikash Shrestha) via WhatsApp.",
          status: "completed",
          created_at: daysAgo(1),
        },
      ],
    });
  }

  seedTenantWorkspace(tenantId: string) {
    const nowIso = new Date().toISOString();

    if (!this.ordersByTenant.has(tenantId)) {
      const prefix = tenantId.slice(0, 6);
      this.ordersByTenant.set(tenantId, [
        {
          id: "ORD-1041",
          date: new Date(Date.now() - 86400_000 * 1).toISOString(),
          customer: "Aarav Shrestha",
          amount: 12500,
          amount_display: "NPR 12,500",
          method: "eSewa",
          status: "Completed",
          fulfillment_status: "delivered",
          phone: "+977 9841-110421",
          location: "Patan, Lalitpur",
          items_summary: "50kg Rice, 15L Cooking Oil, 5pack Fresh Paneer",
          items: [
            { item_id: `sku-${prefix}-rice`, name: "Rice", unit: "kg", qty: 50, unit_price: 140, line_total: 7000 },
            { item_id: `sku-${prefix}-oil`, name: "Cooking Oil", unit: "L", qty: 15, unit_price: 280, line_total: 4200 },
            { item_id: `sku-${prefix}-paneer`, name: "Fresh Paneer", unit: "pack", qty: 5, unit_price: 260, line_total: 1300 },
          ],
        },
        {
          id: "ORD-1042",
          date: new Date(Date.now() - 86400_000 * 1).toISOString(),
          customer: "Prakriti Gurung",
          amount: 8400,
          amount_display: "NPR 8,400",
          method: "Khalti",
          status: "Completed",
          fulfillment_status: "delivered",
          phone: "+977 9849-882104",
          location: "Koteshwor, Kathmandu",
          items_summary: "20L Cooking Oil, 20kg Rice",
          items: [
            { item_id: `sku-${prefix}-oil`, name: "Cooking Oil", unit: "L", qty: 20, unit_price: 280, line_total: 5600 },
            { item_id: `sku-${prefix}-rice`, name: "Rice", unit: "kg", qty: 20, unit_price: 140, line_total: 2800 },
          ],
        },
        {
          id: "ORD-1043",
          date: new Date(Date.now() - 86400_000 * 2).toISOString(),
          customer: "Ramesh Adhikari",
          amount: 6750,
          amount_display: "NPR 6,750",
          method: "COD",
          status: "Pending",
          fulfillment_status: "new",
          phone: "+977 9851-304112",
          location: "Baneshwor, Kathmandu",
          items_summary: "25kg Rice, 10L Cooking Oil, 1pack Milk Powder",
          items: [
            { item_id: `sku-${prefix}-rice`, name: "Rice", unit: "kg", qty: 25, unit_price: 140, line_total: 3500 },
            { item_id: `sku-${prefix}-oil`, name: "Cooking Oil", unit: "L", qty: 10, unit_price: 280, line_total: 2800 },
            { item_id: `sku-${prefix}-milk-powder`, name: "Milk Powder", unit: "pack", qty: 1, unit_price: 450, line_total: 450 },
          ],
        },
        {
          id: "ORD-1044",
          date: new Date(Date.now() - 86400_000 * 3).toISOString(),
          customer: "Sita Thapa",
          amount: 14200,
          amount_display: "NPR 14,200",
          method: "Bank Transfer",
          status: "Completed",
          fulfillment_status: "delivered",
          phone: "+977 9841-669201",
          location: "Koteshwor, Kathmandu",
          items_summary: "40kg Rice, 20L Cooking Oil, 10pack Butter (Amul), 5kg Capsicum (Bell Pepper)",
          items: [
            { item_id: `sku-${prefix}-rice`, name: "Rice", unit: "kg", qty: 40, unit_price: 140, line_total: 5600 },
            { item_id: `sku-${prefix}-oil`, name: "Cooking Oil", unit: "L", qty: 20, unit_price: 280, line_total: 5600 },
            { item_id: `sku-${prefix}-butter`, name: "Butter (Amul)", unit: "pack", qty: 10, unit_price: 220, line_total: 2200 },
            { item_id: `sku-${prefix}-capsicum`, name: "Capsicum (Bell Pepper)", unit: "kg", qty: 5, unit_price: 160, line_total: 800 },
          ],
        },
        {
          id: "ORD-1045",
          date: new Date(Date.now() - 86400_000 * 4).toISOString(),
          customer: "Bikash Shrestha",
          amount: 5000,
          amount_display: "NPR 5,000",
          method: "Khalti",
          status: "Pending",
          fulfillment_status: "new",
          phone: "+977 9803-774512",
          location: "Baneshwor, Kathmandu",
          items_summary: "10kg Rice, 10L Cooking Oil, 5kg Capsicum (Bell Pepper)",
          items: [
            { item_id: `sku-${prefix}-rice`, name: "Rice", unit: "kg", qty: 10, unit_price: 140, line_total: 1400 },
            { item_id: `sku-${prefix}-oil`, name: "Cooking Oil", unit: "L", qty: 10, unit_price: 280, line_total: 2800 },
            { item_id: `sku-${prefix}-capsicum`, name: "Capsicum (Bell Pepper)", unit: "kg", qty: 5, unit_price: 160, line_total: 800 },
          ],
        },
      ]);
    }

    if (!this.googleSheetsByTenant.has(tenantId)) {
      this.googleSheetsByTenant.set(tenantId, {
        is_connected: true,
        refresh_token: null,
        token_expires_at: new Date(Date.now() + 86400_000 * 30).toISOString(),
        is_token_expired: false,
        inventory_workbook_id: "sheet-merchanthq-store-01",
        inventory_worksheet_name: "Inventory Stock",
        orders_workbook_id: "sheet-merchanthq-store-01",
        orders_worksheet_name: "Customer Orders",
        last_synced_at: nowIso,
      });
    }

    if (!this.expensesByTenant.has(tenantId)) {
      this.expensesByTenant.set(tenantId, [
        {
          id: `EXP-201`,
          tenant_id: tenantId,
          date: new Date(Date.now() - 86400_000 * 1).toISOString(),
          category: "Inventory Restock",
          description: "Wholesale Basmati Rice & Cooking Oil batch",
          amount: 11200,
          amount_display: "NPR 11,200",
          method: "Bank Transfer",
          created_at: new Date(Date.now() - 86400_000 * 1).toISOString(),
        },
        {
          id: `EXP-202`,
          tenant_id: tenantId,
          date: new Date(Date.now() - 86400_000 * 2).toISOString(),
          category: "Delivery & Logistics",
          description: "Kathmandu Valley rider dispatch & fuel",
          amount: 2400,
          amount_display: "NPR 2,400",
          method: "eSewa",
          created_at: new Date(Date.now() - 86400_000 * 2).toISOString(),
        },
        {
          id: `EXP-203`,
          tenant_id: tenantId,
          date: new Date(Date.now() - 86400_000 * 3).toISOString(),
          category: "Packaging",
          description: "Kraft delivery bags & invoice thermal rolls",
          amount: 950,
          amount_display: "NPR 950",
          method: "Cash",
          created_at: new Date(Date.now() - 86400_000 * 3).toISOString(),
        },
      ]);
    }

    if (!this.whatsappByTenant.has(tenantId)) {
      this.whatsappByTenant.set(tenantId, {
        instance_exists: false,
        is_connected: false,
        state: "not_found",
      });
    }

    if (!this.automationsByTenant.has(tenantId)) {
      this.automationsByTenant.set(tenantId, [
        {
          id: `auto-${tenantId.slice(0, 8)}-1`,
          tenant_id: tenantId,
          name: "WhatsApp Order Auto-Reply",
          trigger: "New customer message on WhatsApp",
          action: "Reply with catalog price & confirm COD/eSewa order",
          channel: "Sales Connector",
          enabled: true,
          runs_count: 142,
          last_run_at: new Date(Date.now() - 3600_000 * 2).toISOString(),
          created_at: new Date(Date.now() - 86400_000 * 6).toISOString(),
        },
        {
          id: `auto-${tenantId.slice(0, 8)}-2`,
          tenant_id: tenantId,
          name: "Google Sheets Inventory & Order Sync",
          trigger: "Order recorded or status updated",
          action: "Append row to Customer Orders & adjust SKU stock",
          channel: "Inventory Config",
          enabled: true,
          runs_count: 89,
          last_run_at: new Date(Date.now() - 3600_000 * 4).toISOString(),
          created_at: new Date(Date.now() - 86400_000 * 5).toISOString(),
        },
        {
          id: `auto-${tenantId.slice(0, 8)}-3`,
          tenant_id: tenantId,
          name: "Payment Verification Alerts",
          trigger: "Pending eSewa / Khalti order > 24h",
          action: "Send payment reminder & flag in Agent Payments",
          channel: "Agent Payments",
          enabled: true,
          runs_count: 24,
          last_run_at: new Date(Date.now() - 86400_000).toISOString(),
          created_at: new Date(Date.now() - 86400_000 * 4).toISOString(),
        },
        {
          id: `auto-${tenantId.slice(0, 8)}-4`,
          tenant_id: tenantId,
          name: "Daily Bookkeeping & P&L Summary",
          trigger: "Every night at 11:00 PM NPT",
          action: "Reconcile settled revenue, operating expenses & VAT estimate",
          channel: "Accounts Agent",
          enabled: true,
          runs_count: 14,
          last_run_at: new Date(Date.now() - 86400_000).toISOString(),
          created_at: new Date(Date.now() - 86400_000 * 3).toISOString(),
        },
      ]);
    }

    const existingPosters = Array.from(this.posters.values()).filter(
      (p) => p.tenant_id === tenantId
    );
    if (existingPosters.length === 0) {
      const p1Id = `poster-${tenantId.slice(0, 8)}-1`;
      const p2Id = `poster-${tenantId.slice(0, 8)}-2`;
      const p3Id = `poster-${tenantId.slice(0, 8)}-3`;

      this.posters.set(p1Id, {
        id: p1Id,
        tenant_id: tenantId,
        image_url: "/src/assets/images/poster_aloe_gel_1796379345021.jpg",
        image_caption:
          "Summer glow starts here! Soothe, hydrate, and repair with our Aloe Vera Gel (120g) for NPR 950. Order on WhatsApp today! #AloeVeraGel #Skincare",
        created_at: new Date(Date.now() - 86400_000 * 1).toISOString(),
      });

      this.posters.set(p2Id, {
        id: p2Id,
        tenant_id: tenantId,
        image_url: "/src/assets/images/poster_avocado_mask_1796379344818.jpg",
        image_caption:
          "Nourish dry, damaged hair with our Avocado Hair Mask for NPR 1,400. Deep hydration & natural shine from root to tip! #AvocadoHairMask #HairCare",
        created_at: new Date(Date.now() - 86400_000 * 3).toISOString(),
      });

      this.posters.set(p3Id, {
        id: p3Id,
        tenant_id: tenantId,
        image_url: "/src/assets/images/poster_vitamin_serum_1796379345415.jpg",
        image_caption:
          "Unlock your glow! Grab our Vitamin C Face Serum for NPR 1,800 — brightening, anti-dark spots, and daily radiance. Limited stock! #VitaminCSerum #Glow",
        created_at: new Date(Date.now() - 86400_000 * 5).toISOString(),
      });
    }

    if (!this.inventoryByTenant.has(tenantId)) {
      this.inventoryByTenant.set(tenantId, [
        {
          id: `sku-${tenantId.slice(0, 6)}-rice`,
          name: "Rice",
          unit: "kg",
          price: 140,
          stock_qty: 24,
          low_stock_threshold: 8,
          sell_mode: "loose",
          chat_request_count: 6,
          chat_requested_qty: 14,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-tomato`,
          name: "Tomato",
          unit: "kg",
          price: 90,
          stock_qty: 0,
          low_stock_threshold: 10,
          sell_mode: "loose",
          chat_request_count: 5,
          chat_requested_qty: 11,
          missed_request_count: 4,
          missed_qty: 9,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-oil`,
          name: "Cooking Oil",
          unit: "L",
          price: 280,
          stock_qty: 12,
          low_stock_threshold: 5,
          sell_mode: "fixed_packs",
          pack_sizes: ["500ml", "1L"],
          chat_request_count: 3,
          chat_requested_qty: 6,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-dal`,
          name: "Lentils (Dal)",
          unit: "kg",
          price: 195,
          stock_qty: 4,
          low_stock_threshold: 6,
          sell_mode: "loose",
          chat_request_count: 4,
          chat_requested_qty: 9,
          missed_request_count: 1,
          missed_qty: 2,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-sugar`,
          name: "Sugar",
          unit: "kg",
          price: 115,
          stock_qty: 18,
          low_stock_threshold: 6,
          sell_mode: "loose",
          chat_request_count: 2,
          chat_requested_qty: 4,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-tea`,
          name: "Green Tea Pack",
          unit: "pack",
          price: 340,
          stock_qty: 28,
          low_stock_threshold: 5,
          sell_mode: "fixed_packs",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-paneer`,
          name: "Fresh Paneer",
          unit: "pack",
          price: 260,
          stock_qty: 12,
          low_stock_threshold: 4,
          sell_mode: "fixed_packs",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-curd`,
          name: "Curd / Yogurt (Dahi)",
          unit: "pack",
          price: 130,
          stock_qty: 12,
          low_stock_threshold: 4,
          sell_mode: "fixed_packs",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-tikka-masala`,
          name: "Tikka & Garam Masala Spice Pack",
          unit: "pack",
          price: 110,
          stock_qty: 14,
          low_stock_threshold: 4,
          sell_mode: "fixed_packs",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-ginger-garlic`,
          name: "Ginger Garlic Paste",
          unit: "jar",
          price: 145,
          stock_qty: 12,
          low_stock_threshold: 4,
          sell_mode: "fixed_packs",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-capsicum`,
          name: "Capsicum (Bell Pepper)",
          unit: "kg",
          price: 160,
          stock_qty: 9,
          low_stock_threshold: 4,
          sell_mode: "loose",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-onion`,
          name: "Onion",
          unit: "kg",
          price: 85,
          stock_qty: 14,
          low_stock_threshold: 4,
          sell_mode: "loose",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-butter`,
          name: "Butter (Amul)",
          unit: "pack",
          price: 220,
          stock_qty: 12,
          low_stock_threshold: 4,
          sell_mode: "fixed_packs",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-turmeric-chili`,
          name: "Turmeric & Chili Powder",
          unit: "pack",
          price: 95,
          stock_qty: 14,
          low_stock_threshold: 4,
          sell_mode: "fixed_packs",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-milk-powder`,
          name: "Milk Powder",
          unit: "pack",
          price: 450,
          stock_qty: 10,
          low_stock_threshold: 3,
          sell_mode: "fixed_packs",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-ctc-tea`,
          name: "Tea Leaves (CTC)",
          unit: "pack",
          price: 185,
          stock_qty: 12,
          low_stock_threshold: 4,
          sell_mode: "fixed_packs",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-good-day`,
          name: "Good Day Biscuit",
          unit: "pack",
          price: 35,
          stock_qty: 24,
          low_stock_threshold: 6,
          sell_mode: "fixed_packs",
          chat_request_count: 2,
          chat_requested_qty: 4,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
        {
          id: `sku-${tenantId.slice(0, 6)}-parle-g`,
          name: "Parle-G Biscuit",
          unit: "pack",
          price: 20,
          stock_qty: 30,
          low_stock_threshold: 6,
          sell_mode: "fixed_packs",
          chat_request_count: 2,
          chat_requested_qty: 5,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        },
      ]);
    }

    if (!this.combosByTenant.has(tenantId)) {
      const inv = this.inventoryByTenant.get(tenantId) || [];
      const tea = inv.find((i) => i.name === "Tea Leaves (CTC)");
      const goodDay = inv.find((i) => i.name === "Good Day Biscuit");
      const parleG = inv.find((i) => i.name === "Parle-G Biscuit");
      const initialCombos: ComboBundleRecord[] = [];
      if (tea && goodDay && parleG) {
        initialCombos.push({
          id: `combo-${tenantId.slice(0, 6)}-chai-snacks`,
          tenant_id: tenantId,
          name: "Chiya & Biscuits Snack Combo",
          description: "Optional tea-time bundle — all 3 items also sell individually.",
          components: [
            { item_id: tea.id, name: tea.name, unit: tea.unit, qty: 1 },
            { item_id: goodDay.id, name: goodDay.name, unit: goodDay.unit, qty: 1 },
            { item_id: parleG.id, name: parleG.name, unit: parleG.unit, qty: 1 },
          ],
          combo_price: 220,
          active: true,
          created_at: nowIso,
        });
      }
      this.combosByTenant.set(tenantId, initialCombos);
    }

    const ownerEmail =
      this.ownerInvoiceEmailByTenant.get(tenantId) ||
      this.tenants.get(tenantId)?.email ||
      "owner@merchanthq.app";
    if (!this.ownerInvoiceEmailByTenant.has(tenantId)) {
      this.ownerInvoiceEmailByTenant.set(tenantId, ownerEmail);
    }

    if (!this.whatsappThreadsByTenant.has(tenantId)) {
      const t1Id = `wa-thread-${tenantId.slice(0, 6)}-1`;
      const t2Id = `wa-thread-${tenantId.slice(0, 6)}-2`;
      const inv1Id = `INV-9001`;
      const seedHourAgo = new Date(Date.now() - 3600_000).toISOString();

      this.whatsappThreadsByTenant.set(tenantId, [
        {
          id: t1Id,
          tenant_id: tenantId,
          customer_name: "Suman Karki",
          phone: "+977 9841-220190",
          location: "Baneshwor, Kathmandu",
          status: "active",
          draft_items: [],
          rejected_items: [],
          invoice_id: null,
          order_id: null,
          created_at: seedHourAgo,
          updated_at: nowIso,
          messages: [
            {
              id: `wmsg-${t1Id}-1`,
              sender: "ai",
              text: "Namaste Suman! Welcome to MerchantHQ Store. Tell me the items and quantities you need (e.g., \"I need rice 1kg and 2kg tomato\"), and reply \"done\" when ready.",
              created_at: seedHourAgo,
            },
          ],
        },
        {
          id: t2Id,
          tenant_id: tenantId,
          customer_name: "Nabin Magar",
          phone: "+977 9813-448921",
          location: "Patan, Lalitpur",
          status: "completed",
          draft_items: [
            {
              item_id: `sku-${tenantId.slice(0, 6)}-rice`,
              name: "Rice",
              unit: "kg",
              qty: 3,
              unit_price: 140,
              line_total: 420,
            },
            {
              item_id: `sku-${tenantId.slice(0, 6)}-oil`,
              name: "Cooking Oil",
              unit: "L",
              qty: 2,
              unit_price: 280,
              line_total: 560,
            },
          ],
          rejected_items: [
            {
              requested_name: "Tomato",
              requested_qty: 2,
              unit: "kg",
              reason: "Currently out of stock (0 available)",
            },
          ],
          invoice_id: inv1Id,
          order_id: "ORD-1041",
          created_at: new Date(Date.now() - 86400_000).toISOString(),
          updated_at: new Date(Date.now() - 86400_000).toISOString(),
          messages: [
            {
              id: `wmsg-${t2Id}-1`,
              sender: "customer",
              text: "Hi, I need 3kg rice, 2L cooking oil and 2kg tomato",
              created_at: new Date(Date.now() - 86400_000).toISOString(),
            },
            {
              id: `wmsg-${t2Id}-2`,
              sender: "ai",
              text: "Accepted: 3kg Rice (NPR 420), 2L Cooking Oil (NPR 560).\n\nUnavailable: 2kg Tomato (Currently out of stock).\n\nCurrent order total: NPR 980. Reply \"done\" to confirm.",
              accepted_items: [
                {
                  item_id: `sku-${tenantId.slice(0, 6)}-rice`,
                  name: "Rice",
                  unit: "kg",
                  qty: 3,
                  unit_price: 140,
                  line_total: 420,
                },
                {
                  item_id: `sku-${tenantId.slice(0, 6)}-oil`,
                  name: "Cooking Oil",
                  unit: "L",
                  qty: 2,
                  unit_price: 280,
                  line_total: 560,
                },
              ],
              rejected_items: [
                {
                  requested_name: "Tomato",
                  requested_qty: 2,
                  unit: "kg",
                  reason: "Currently out of stock (0 available)",
                },
              ],
              created_at: new Date(Date.now() - 86400_000).toISOString(),
            },
            {
              id: `wmsg-${t2Id}-3`,
              sender: "customer",
              text: "done",
              created_at: new Date(Date.now() - 86350_000).toISOString(),
            },
            {
              id: `wmsg-${t2Id}-4`,
              sender: "ai",
              text: `Order confirmed! Invoice ${inv1Id} (Total NPR 980) for +977 9813-448921 · Patan, Lalitpur has been sent to the owner (${ownerEmail}).`,
              invoice_id: inv1Id,
              created_at: new Date(Date.now() - 86340_000).toISOString(),
            },
          ],
        },
      ]);

      if (!this.invoicesByTenant.has(tenantId)) {
        this.invoicesByTenant.set(tenantId, [
          {
            id: inv1Id,
            order_id: "ORD-1041",
            thread_id: t2Id,
            tenant_id: tenantId,
            owner_email: ownerEmail,
            store_name: this.tenants.get(tenantId)?.name || "MerchantHQ Store",
            customer_name: "Nabin Magar",
            customer_phone: "+977 9813-448921",
            delivery_location: "Patan, Lalitpur",
            items: [
              {
                item_id: `sku-${tenantId.slice(0, 6)}-rice`,
                name: "Rice",
                unit: "kg",
                qty: 3,
                unit_price: 140,
                line_total: 420,
              },
              {
                item_id: `sku-${tenantId.slice(0, 6)}-oil`,
                name: "Cooking Oil",
                unit: "L",
                qty: 2,
                unit_price: 280,
                line_total: 560,
              },
            ],
            unavailable_notes: [
              {
                requested_name: "Tomato",
                requested_qty: 2,
                unit: "kg",
                reason: "Currently out of stock (0 available)",
              },
            ],
            subtotal: 980,
            total: 980,
            total_display: "NPR 980",
            payment_method: "COD",
            email_status: "queued_in_app",
            email_subject: `Invoice ${inv1Id} — Nabin Magar (NPR 980)`,
            email_detail: `Saved to Owner Invoice Inbox for ${ownerEmail}`,
            created_at: new Date(Date.now() - 86340_000).toISOString(),
          },
        ]);
      }
    }

    if (!this.demandEventsByTenant.has(tenantId)) {
      const daysBackIso = (d: number) =>
        new Date(Date.now() - d * 86400_000).toISOString();
      const inv = this.inventoryByTenant.get(tenantId) || [];
      const findId = (name: string) =>
        inv.find((i) => i.name === name)?.id || null;

      this.demandEventsByTenant.set(tenantId, [
        // 3 weeks ago
        {
          id: `de-${tenantId.slice(0, 5)}-1`,
          tenant_id: tenantId,
          item_id: findId("Rice"),
          item_name: "Rice",
          unit: "kg",
          qty: 10,
          unit_price: 140,
          npr_value: 1400,
          outcome: "ordered",
          customer_name: "Hari Basnet",
          location: "Baneshwor, Kathmandu",
          channel: "whatsapp",
          created_at: daysBackIso(24),
        },
        {
          id: `de-${tenantId.slice(0, 5)}-2`,
          tenant_id: tenantId,
          item_id: findId("Sugar"),
          item_name: "Sugar",
          unit: "kg",
          qty: 5,
          unit_price: 115,
          npr_value: 575,
          outcome: "ordered",
          customer_name: "Hari Basnet",
          location: "Baneshwor, Kathmandu",
          channel: "whatsapp",
          created_at: daysBackIso(23),
        },
        // 2 weeks ago
        {
          id: `de-${tenantId.slice(0, 5)}-3`,
          tenant_id: tenantId,
          item_id: findId("Cooking Oil"),
          item_name: "Cooking Oil",
          unit: "L",
          qty: 8,
          unit_price: 280,
          npr_value: 2240,
          outcome: "ordered",
          customer_name: "Prakriti Gurung",
          location: "Koteshwor, Kathmandu",
          channel: "whatsapp",
          created_at: daysBackIso(16),
        },
        {
          id: `de-${tenantId.slice(0, 5)}-4`,
          tenant_id: tenantId,
          item_id: findId("Tomato"),
          item_name: "Tomato",
          unit: "kg",
          qty: 3,
          unit_price: 90,
          npr_value: 270,
          outcome: "missed",
          customer_name: "Ramesh Adhikari",
          location: "Baneshwor, Kathmandu",
          channel: "whatsapp",
          created_at: daysBackIso(15),
        },
        // Last week
        {
          id: `de-${tenantId.slice(0, 5)}-5`,
          tenant_id: tenantId,
          item_id: findId("Rice"),
          item_name: "Rice",
          unit: "kg",
          qty: 18,
          unit_price: 140,
          npr_value: 2520,
          outcome: "accepted",
          customer_name: "Aarav Shrestha",
          location: "Patan, Lalitpur",
          channel: "whatsapp",
          created_at: daysBackIso(9),
        },
        {
          id: `de-${tenantId.slice(0, 5)}-6`,
          tenant_id: tenantId,
          item_id: findId("Lentils (Dal)"),
          item_name: "Lentils (Dal)",
          unit: "kg",
          qty: 6,
          unit_price: 195,
          npr_value: 1170,
          outcome: "accepted",
          customer_name: "Sita Thapa",
          location: "Koteshwor, Kathmandu",
          channel: "whatsapp",
          created_at: daysBackIso(8),
        },
        {
          id: `de-${tenantId.slice(0, 5)}-7`,
          tenant_id: tenantId,
          item_id: findId("Tomato"),
          item_name: "Tomato",
          unit: "kg",
          qty: 3,
          unit_price: 90,
          npr_value: 270,
          outcome: "missed",
          customer_name: "Bikash Shrestha",
          location: "Baneshwor, Kathmandu",
          channel: "whatsapp",
          created_at: daysBackIso(8),
        },
        // This week
        {
          id: `de-${tenantId.slice(0, 5)}-8`,
          tenant_id: tenantId,
          item_id: findId("Rice"),
          item_name: "Rice",
          unit: "kg",
          qty: 12,
          unit_price: 140,
          npr_value: 1680,
          outcome: "ordered",
          customer_name: "Nabin Magar",
          location: "Patan, Lalitpur",
          channel: "whatsapp",
          created_at: daysBackIso(2),
        },
        {
          id: `de-${tenantId.slice(0, 5)}-9`,
          tenant_id: tenantId,
          item_id: findId("Cooking Oil"),
          item_name: "Cooking Oil",
          unit: "L",
          qty: 6,
          unit_price: 280,
          npr_value: 1680,
          outcome: "ordered",
          customer_name: "Nabin Magar",
          location: "Patan, Lalitpur",
          channel: "whatsapp",
          created_at: daysBackIso(2),
        },
        {
          id: `de-${tenantId.slice(0, 5)}-10`,
          tenant_id: tenantId,
          item_id: findId("Tomato"),
          item_name: "Tomato",
          unit: "kg",
          qty: 3,
          unit_price: 90,
          npr_value: 270,
          outcome: "missed",
          customer_name: "Nabin Magar",
          location: "Patan, Lalitpur",
          channel: "whatsapp",
          created_at: daysBackIso(1),
        },
        {
          id: `de-${tenantId.slice(0, 5)}-11`,
          tenant_id: tenantId,
          item_id: findId("Lentils (Dal)"),
          item_name: "Lentils (Dal)",
          unit: "kg",
          qty: 2,
          unit_price: 195,
          npr_value: 390,
          outcome: "missed",
          customer_name: "Sita Thapa",
          location: "Baneshwor, Kathmandu",
          channel: "whatsapp",
          created_at: daysBackIso(1),
        },
      ]);
    }

    if (!this.businessMemoryByTenant.has(tenantId)) {
      const daysBackIso = (d: number) =>
        new Date(Date.now() - d * 86400_000).toISOString();
      this.businessMemoryByTenant.set(tenantId, [
        {
          id: `mem-${tenantId.slice(0, 5)}-1`,
          tenant_id: tenantId,
          category: "demand_pattern",
          fact: "Baneshwor and Patan customers frequently request Rice + Cooking Oil + Tomato together in evening WhatsApp chats.",
          source: "ai_learned",
          created_at: daysBackIso(3),
        },
        {
          id: `mem-${tenantId.slice(0, 5)}-2`,
          tenant_id: tenantId,
          category: "inventory_rule",
          fact: "Green Tea Pack has had 0 organic WhatsApp requests over 3 weeks while tying up NPR 9,520 in stock; avoid reordering until cleared.",
          source: "ai_learned",
          created_at: daysBackIso(2),
        },
        {
          id: `mem-${tenantId.slice(0, 5)}-3`,
          tenant_id: tenantId,
          category: "growth_goal",
          fact: "Store accepts eSewa, Khalti, Fonepay, Bank Transfer, and COD across Kathmandu Valley with owner invoice alerts.",
          source: "owner_note",
          created_at: daysBackIso(5),
        },
      ]);
    }
  }

  createPoster(
    tenantId: string,
    input: {
      caption: string;
      svgMarkup?: string;
      imageUrl?: string;
    }
  ): PosterRecord {
    const id = `poster-${crypto.randomUUID().slice(0, 12)}`;
    const record: PosterRecord = {
      id,
      tenant_id: tenantId,
      image_url: input.imageUrl || `/api/v1/posters/${id}/image`,
      image_caption: input.caption,
      created_at: new Date().toISOString(),
      svg_markup: input.svgMarkup,
    };
    this.posters.set(id, record);
    this.saveToDisk();
    return record;
  }

  createSvgPoster(
    tenantId: string,
    params: Parameters<typeof buildCommercialAdPosterSvg>[0] & {
      caption: string;
    }
  ): PosterRecord {
    const svgMarkup = buildCommercialAdPosterSvg(params);
    return this.createPoster(tenantId, {
      caption: params.caption,
      svgMarkup,
    });
  }

  deletePoster(tenantId: string, posterId: string): boolean {
    const poster = this.posters.get(posterId);
    if (!poster || poster.tenant_id !== tenantId) {
      return false;
    }
    this.posters.delete(posterId);
    this.saveToDisk();
    return true;
  }

  addOrder(
    tenantId: string,
    input: {
      customer: string;
      amount: number;
      method: string;
      status?: string;
      fulfillment_status?: OrderFulfillmentStatus;
      items?: WhatsAppOrderLine[];
      items_summary?: string;
      invoice_id?: string | null;
      phone?: string;
      location?: string;
      subtotal?: number;
      discount_amount?: number;
      discount_code?: string | null;
    }
  ): OrderRecord {
    const existing = this.ordersByTenant.get(tenantId) || [];
    const nextNum = 1041 + existing.length + Math.floor(Math.random() * 10);
    const amountNum = Math.max(0, Math.round(Number(input.amount) || 0));
    const status =
      input.status && input.status.toLowerCase() === "completed"
        ? "Completed"
        : "Pending";
    const validStages: OrderFulfillmentStatus[] = [
      "new",
      "packed",
      "dispatched",
      "delivered",
    ];
    const fulfillment_status: OrderFulfillmentStatus =
      input.fulfillment_status && validStages.includes(input.fulfillment_status)
        ? input.fulfillment_status
        : status === "Completed"
        ? "delivered"
        : "new";
    const computedSummary =
      input.items_summary?.trim() ||
      (Array.isArray(input.items) && input.items.length > 0
        ? input.items.map((i) => `${i.qty}${i.unit} ${i.name}`).join(", ")
        : undefined);
    const currencyCode = normalizeCurrencyCode(
      this.getBusinessProfile(tenantId).currency
    );
    const order: OrderRecord = {
      id: `ORD-${nextNum}-${crypto.randomUUID().slice(0, 3).toUpperCase()}`.slice(
        0,
        12
      ),
      date: new Date().toISOString(),
      customer: input.customer.trim(),
      amount: amountNum,
      amount_display: `${currencyCode} ${amountNum.toLocaleString()}`,
      method: input.method.trim() || "COD",
      status,
      fulfillment_status,
      ...(input.items ? { items: input.items.map((i) => ({ ...i })) } : {}),
      ...(computedSummary ? { items_summary: computedSummary } : {}),
      ...(input.invoice_id !== undefined ? { invoice_id: input.invoice_id } : {}),
      ...(input.phone ? { phone: input.phone } : {}),
      ...(input.location ? { location: input.location } : {}),
      ...(typeof input.subtotal === "number" ? { subtotal: input.subtotal } : {}),
      ...(typeof input.discount_amount === "number" && input.discount_amount > 0
        ? { discount_amount: input.discount_amount }
        : {}),
      ...(input.discount_code ? { discount_code: input.discount_code } : {}),
    };
    this.ordersByTenant.set(tenantId, [order, ...existing]);
    const gs = this.googleSheetsByTenant.get(tenantId);
    if (gs) {
      gs.last_synced_at = new Date().toISOString();
    }
    this.saveToDisk();
    return order;
  }

  toggleOrderStatus(tenantId: string, orderId: string): OrderRecord | null {
    const orders = this.ordersByTenant.get(tenantId) || [];
    const target = orders.find((o) => o.id === orderId);
    if (!target) return null;
    target.status =
      target.status.toLowerCase() === "completed" ? "Pending" : "Completed";
    this.saveToDisk();
    return target;
  }

  updateOrder(
    tenantId: string,
    orderId: string,
    patch: {
      status?: string;
      fulfillment_status?: OrderFulfillmentStatus;
      method?: string;
      phone?: string;
      location?: string;
      items_summary?: string;
      payment_verified_ref?: string | null;
      payment_flag?: "amount_mismatch" | "failed" | "expired" | null;
      payment_flag_reason?: string | null;
    }
  ): OrderRecord | null {
    const orders = this.ordersByTenant.get(tenantId) || [];
    const target = orders.find((o) => o.id === orderId);
    if (!target) return null;
    if (typeof patch.status === "string" && patch.status.trim()) {
      const normalized = patch.status.trim().toLowerCase();
      target.status =
        normalized === "completed"
          ? "Completed"
          : normalized === "cancelled"
            ? "Cancelled"
            : "Pending";
    }
    const validStages: OrderFulfillmentStatus[] = [
      "new",
      "packed",
      "dispatched",
      "delivered",
      "cancelled",
    ];
    if (
      patch.fulfillment_status &&
      validStages.includes(patch.fulfillment_status)
    ) {
      target.fulfillment_status = patch.fulfillment_status;
      if (patch.fulfillment_status === "cancelled") {
        target.status = "Cancelled";
      }
    }
    if (typeof patch.method === "string" && patch.method.trim()) {
      target.method = patch.method.trim();
    }
    if (typeof patch.phone === "string") {
      target.phone = patch.phone.trim();
    }
    if (typeof patch.location === "string") {
      target.location = patch.location.trim();
    }
    if (typeof patch.items_summary === "string") {
      target.items_summary = patch.items_summary.trim();
    }
    if (patch.payment_verified_ref !== undefined) {
      target.payment_verified_ref = patch.payment_verified_ref;
    }
    if (patch.payment_flag !== undefined) {
      target.payment_flag = patch.payment_flag;
    }
    if (patch.payment_flag_reason !== undefined) {
      target.payment_flag_reason = patch.payment_flag_reason;
    }
    this.saveToDisk();
    return target;
  }

  deleteOrder(tenantId: string, orderId: string): boolean {
    const existing = this.ordersByTenant.get(tenantId) || [];
    const next = existing.filter((o) => o.id !== orderId);
    if (next.length === existing.length) return false;
    this.ordersByTenant.set(tenantId, next);
    this.saveToDisk();
    return true;
  }

  getExpenses(tenantId: string): ExpenseRecord[] {
    return this.expensesByTenant.get(tenantId) || [];
  }

  addExpense(
    tenantId: string,
    input: {
      description: string;
      amount: number;
      category?: string;
      method?: string;
      date?: string;
    }
  ): ExpenseRecord {
    const existing = this.expensesByTenant.get(tenantId) || [];
    const amountNum = Math.max(1, Math.round(Number(input.amount) || 0));
    const category = EXPENSE_CATEGORIES.includes(
      input.category as ExpenseCategory
    )
      ? (input.category as ExpenseCategory)
      : "Other";
    const dateIso =
      input.date && !Number.isNaN(new Date(input.date).getTime())
        ? new Date(input.date).toISOString()
        : new Date().toISOString();
    const currencyCode = normalizeCurrencyCode(
      this.getBusinessProfile(tenantId).currency
    );
    const expense: ExpenseRecord = {
      id: `EXP-${201 + existing.length + Math.floor(Math.random() * 10)}`,
      tenant_id: tenantId,
      date: dateIso,
      category,
      description: input.description.trim(),
      amount: amountNum,
      amount_display: `${currencyCode} ${amountNum.toLocaleString()}`,
      method: input.method?.trim() || "Cash",
      created_at: new Date().toISOString(),
    };
    this.expensesByTenant.set(tenantId, [expense, ...existing]);
    this.saveToDisk();
    return expense;
  }

  deleteExpense(tenantId: string, expenseId: string): boolean {
    const existing = this.expensesByTenant.get(tenantId) || [];
    const next = existing.filter((e) => e.id !== expenseId);
    if (next.length === existing.length) return false;
    this.expensesByTenant.set(tenantId, next);
    this.saveToDisk();
    return true;
  }

  getAccountingSummary(tenantId: string): AccountingSummary {
    return computeAccountingSummary(
      this.ordersByTenant.get(tenantId) || [],
      this.getExpenses(tenantId)
    );
  }

  private normalizePaymentMethods(
    raw?: Partial<PaymentMethodSettings> | null
  ): PaymentMethodSettings {
    const defaults = getDefaultPaymentMethodSettings();
    let codEnabled =
      typeof raw?.cod_enabled === "boolean"
        ? raw.cod_enabled
        : defaults.cod_enabled;
    const esewaEnabled =
      typeof raw?.esewa_enabled === "boolean"
        ? raw.esewa_enabled
        : defaults.esewa_enabled;
    const khaltiEnabled =
      typeof raw?.khalti_enabled === "boolean"
        ? raw.khalti_enabled
        : defaults.khalti_enabled;

    if (!codEnabled && !esewaEnabled && !khaltiEnabled) {
      codEnabled = true;
    }

    const cleanQr = (val: unknown): string | null => {
      if (typeof val !== "string") return null;
      const trimmed = val.trim();
      if (!trimmed || trimmed.length > 2_500_000) return null;
      return trimmed;
    };

    const cleanLabel = (val: unknown, fallback: string): string => {
      if (typeof val !== "string") return fallback;
      const trimmed = val.trim().slice(0, 80);
      return trimmed || fallback;
    };

    return {
      cod_enabled: codEnabled,
      esewa_enabled: esewaEnabled,
      esewa_account_label: cleanLabel(
        raw?.esewa_account_label,
        defaults.esewa_account_label
      ),
      esewa_qr_image_url: cleanQr(raw?.esewa_qr_image_url),
      khalti_enabled: khaltiEnabled,
      khalti_account_label: cleanLabel(
        raw?.khalti_account_label,
        defaults.khalti_account_label
      ),
      khalti_qr_image_url: cleanQr(raw?.khalti_qr_image_url),
    };
  }

  private normalizePreferences(
    raw?: Partial<TenantPreferences> | null
  ): TenantPreferences {
    const mode = raw?.auto_discount_mode === "custom" ? "custom" : "smart_default";
    const discountType = raw?.auto_discount_type === "fixed" ? "fixed" : "percent";
    const rawValue = Number(raw?.auto_discount_value);
    const defaultVal = discountType === "percent" ? 10 : 100;
    const discountValue = Number.isFinite(rawValue)
      ? discountType === "percent"
        ? Math.min(90, Math.max(1, Math.round(rawValue)))
        : Math.max(1, Math.round(rawValue))
      : defaultVal;
    const rawMin = Number(raw?.auto_discount_min_subtotal_npr);
    const minSubtotal = Number.isFinite(rawMin) ? Math.max(0, Math.round(rawMin)) : 500;
    const cleanedCode =
      typeof raw?.auto_discount_code === "string"
        ? raw.auto_discount_code
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9_-]/g, "")
            .slice(0, 18)
        : "";
    const discountCode = cleanedCode || "STORE10";
    const discountLabel =
      typeof raw?.auto_discount_label === "string"
        ? raw.auto_discount_label.trim().slice(0, 60)
        : "";
    const customerScope =
      raw?.auto_discount_customer_scope === "repeat_or_vip"
        ? "repeat_or_vip"
        : "all";

    return {
      email_alerts_enabled: raw?.email_alerts_enabled !== false,
      concise_ai_replies: raw?.concise_ai_replies !== false,
      auto_discounts_enabled: raw?.auto_discounts_enabled !== false,
      auto_discount_mode: mode,
      auto_discount_type: discountType,
      auto_discount_value: discountValue,
      auto_discount_min_subtotal_npr: minSubtotal,
      auto_discount_code: discountCode,
      auto_discount_label: discountLabel,
      auto_discount_customer_scope: customerScope,
      payment_methods: this.normalizePaymentMethods(raw?.payment_methods),
      updated_at: raw?.updated_at || new Date().toISOString(),
    };
  }

  getPreferences(tenantId: string): TenantPreferences {
    const existing = this.preferencesByTenant.get(tenantId);
    return this.normalizePreferences(existing);
  }

  updatePreferences(
    tenantId: string,
    patch: {
      email_alerts_enabled?: boolean;
      concise_ai_replies?: boolean;
      auto_discounts_enabled?: boolean;
      auto_discount_mode?: "smart_default" | "custom";
      auto_discount_type?: "percent" | "fixed";
      auto_discount_value?: number;
      auto_discount_min_subtotal_npr?: number;
      auto_discount_code?: string;
      auto_discount_label?: string;
      auto_discount_customer_scope?: "all" | "repeat_or_vip";
      payment_methods?: Partial<PaymentMethodSettings>;
    }
  ): TenantPreferences {
    const current = this.getPreferences(tenantId);
    const hasCustomFieldsInPatch =
      patch.auto_discount_type !== undefined ||
      patch.auto_discount_value !== undefined ||
      patch.auto_discount_min_subtotal_npr !== undefined ||
      patch.auto_discount_code !== undefined ||
      patch.auto_discount_label !== undefined ||
      patch.auto_discount_customer_scope !== undefined;
    const nextMode =
      patch.auto_discount_mode !== undefined
        ? patch.auto_discount_mode
        : hasCustomFieldsInPatch
          ? "custom"
          : current.auto_discount_mode;

    const mergedPaymentMethods = patch.payment_methods
      ? {
          ...(current.payment_methods || getDefaultPaymentMethodSettings()),
          ...patch.payment_methods,
        }
      : current.payment_methods;

    const next = this.normalizePreferences({
      ...current,
      email_alerts_enabled:
        typeof patch.email_alerts_enabled === "boolean"
          ? patch.email_alerts_enabled
          : current.email_alerts_enabled,
      concise_ai_replies:
        typeof patch.concise_ai_replies === "boolean"
          ? patch.concise_ai_replies
          : current.concise_ai_replies,
      auto_discounts_enabled:
        typeof patch.auto_discounts_enabled === "boolean"
          ? patch.auto_discounts_enabled
          : current.auto_discounts_enabled,
      auto_discount_mode: nextMode,
      auto_discount_type:
        patch.auto_discount_type !== undefined
          ? patch.auto_discount_type
          : current.auto_discount_type,
      auto_discount_value:
        patch.auto_discount_value !== undefined
          ? patch.auto_discount_value
          : current.auto_discount_value,
      auto_discount_min_subtotal_npr:
        patch.auto_discount_min_subtotal_npr !== undefined
          ? patch.auto_discount_min_subtotal_npr
          : current.auto_discount_min_subtotal_npr,
      auto_discount_code:
        patch.auto_discount_code !== undefined
          ? patch.auto_discount_code
          : current.auto_discount_code,
      auto_discount_label:
        patch.auto_discount_label !== undefined
          ? patch.auto_discount_label
          : current.auto_discount_label,
      auto_discount_customer_scope:
        patch.auto_discount_customer_scope !== undefined
          ? patch.auto_discount_customer_scope
          : current.auto_discount_customer_scope,
      payment_methods: mergedPaymentMethods,
      updated_at: new Date().toISOString(),
    });
    this.preferencesByTenant.set(tenantId, next);
    this.saveToDisk();
    return next;
  }

  getBusinessProfile(tenantId: string): BusinessProfile {
    const existing = this.businessProfileByTenant.get(tenantId);
    if (existing) {
      if (!existing.service_level) {
        existing.service_level = normalizeServiceLevelConfig(undefined, existing);
      }
      return existing;
    }
    const tenant = this.tenants.get(tenantId);
    const hasSeededInv = (this.inventoryByTenant.get(tenantId) || []).length > 0;
    const created = buildDefaultBusinessProfile({
      businessName: tenant?.name || tenant?.email?.split("@")[0] || "My Business",
      category: hasSeededInv ? "grocery_mart" : "general_retail",
      currency: "NPR",
      location: hasSeededInv ? "Kathmandu, Nepal" : "",
      onboardingStatus: hasSeededInv ? "completed" : "pending",
    });
    this.businessProfileByTenant.set(tenantId, created);
    return created;
  }

  updateBusinessProfile(
    tenantId: string,
    patch: Partial<
      Pick<
        BusinessProfile,
        | "business_name"
        | "owner_name"
        | "business_phone"
        | "preferred_language"
        | "esewa_id"
        | "khalti_id"
        | "accepts_cod"
        | "business_category"
        | "custom_category_label"
        | "location"
        | "currency"
        | "website_url"
        | "website_summary"
        | "brand_tone"
        | "ai_reply_tone"
        | "working_hours"
        | "delivery_policy"
        | "return_refund_policy"
        | "extracted_offerings"
        | "last_website_analyzed_at"
        | "onboarding_status"
        | "onboarding_step"
        | "workspace_init_mode"
      >
    > & { service_level?: Partial<ServiceLevelConfig> }
  ): BusinessProfile {
    const current = this.getBusinessProfile(tenantId);
    const mergedServiceLevel =
      patch.service_level !== undefined
        ? normalizeServiceLevelConfig(
            {
              ...(current.service_level || {}),
              ...patch.service_level,
            },
            {
              ...current,
              ...(patch.location !== undefined ? { location: patch.location.trim() } : {}),
            }
          )
        : normalizeServiceLevelConfig(current.service_level, current);

    const next: BusinessProfile = {
      ...current,
      ...(patch.business_name !== undefined
        ? { business_name: patch.business_name.trim() || current.business_name }
        : {}),
      ...(patch.owner_name !== undefined
        ? { owner_name: patch.owner_name?.trim() || null }
        : {}),
      ...(patch.business_phone !== undefined
        ? { business_phone: patch.business_phone?.trim() || null }
        : {}),
      ...(patch.preferred_language === "en" || patch.preferred_language === "ne"
        ? { preferred_language: patch.preferred_language }
        : {}),
      ...(patch.esewa_id !== undefined
        ? { esewa_id: patch.esewa_id?.trim() || null }
        : {}),
      ...(patch.khalti_id !== undefined
        ? { khalti_id: patch.khalti_id?.trim() || null }
        : {}),
      ...(typeof patch.accepts_cod === "boolean"
        ? { accepts_cod: patch.accepts_cod }
        : {}),
      ...(patch.business_category !== undefined
        ? { business_category: patch.business_category }
        : {}),
      ...(patch.custom_category_label !== undefined
        ? { custom_category_label: patch.custom_category_label?.trim() || null }
        : {}),
      ...(patch.location !== undefined
        ? { location: patch.location.trim() }
        : {}),
      ...(patch.currency !== undefined
        ? { currency: normalizeCurrencyCode(patch.currency) }
        : {}),
      ...(patch.website_url !== undefined
        ? { website_url: patch.website_url?.trim() || null }
        : {}),
      ...(patch.website_summary !== undefined
        ? { website_summary: patch.website_summary?.trim() || null }
        : {}),
      ...(patch.brand_tone !== undefined
        ? { brand_tone: patch.brand_tone?.trim() || null }
        : {}),
      ...(patch.ai_reply_tone !== undefined
        ? { ai_reply_tone: patch.ai_reply_tone }
        : {}),
      ...(patch.working_hours !== undefined
        ? { working_hours: patch.working_hours?.trim() || null }
        : {}),
      ...(patch.delivery_policy !== undefined
        ? { delivery_policy: patch.delivery_policy?.trim() || null }
        : {}),
      ...(patch.return_refund_policy !== undefined
        ? { return_refund_policy: patch.return_refund_policy?.trim() || null }
        : {}),
      ...(Array.isArray(patch.extracted_offerings)
        ? { extracted_offerings: patch.extracted_offerings }
        : {}),
      ...(patch.last_website_analyzed_at !== undefined
        ? { last_website_analyzed_at: patch.last_website_analyzed_at }
        : {}),
      ...(patch.onboarding_status !== undefined
        ? { onboarding_status: patch.onboarding_status }
        : {}),
      ...(typeof patch.onboarding_step === "number" && Number.isFinite(patch.onboarding_step)
        ? { onboarding_step: Math.min(5, Math.max(1, Math.round(patch.onboarding_step))) }
        : {}),
      ...(patch.workspace_init_mode !== undefined
        ? { workspace_init_mode: patch.workspace_init_mode }
        : {}),
      service_level: mergedServiceLevel,
      updated_at: new Date().toISOString(),
    };

    if (patch.business_name && patch.business_name.trim()) {
      const tenant = this.tenants.get(tenantId);
      if (tenant) {
        tenant.name = patch.business_name.trim();
      }
    }

    this.businessProfileByTenant.set(tenantId, next);
    this.saveToDisk();
    return next;
  }

  getSavedCustomers(tenantId: string): SavedCustomerRecord[] {
    return this.savedCustomersByTenant.get(tenantId) || [];
  }

  getSavedCustomerByContact(
    tenantId: string,
    opts: { phone?: string | null; remoteJid?: string | null }
  ): SavedCustomerRecord | null {
    const key = normalizeCustomerPhoneKey(opts.phone, opts.remoteJid);
    if (!key) return null;
    const list = this.savedCustomersByTenant.get(tenantId) || [];
    return (
      list.find(
        (c) =>
          c.phone_key === key ||
          (opts.remoteJid && c.remote_jid && c.remote_jid === opts.remoteJid)
      ) || null
    );
  }

  resolveSavedLocationForContact(
    tenantId: string,
    opts: { phone?: string | null; remoteJid?: string | null }
  ): { location: string; source: "customer_book" | "thread" | "order" } | null {
    return resolveSavedLocationForCustomer({
      phone: opts.phone,
      remoteJid: opts.remoteJid,
      savedCustomers: this.getSavedCustomers(tenantId),
      threads: this.getWhatsAppThreads(tenantId),
      orders: this.ordersByTenant.get(tenantId) || [],
    });
  }

  upsertSavedCustomerLocation(
    tenantId: string,
    input: {
      phone?: string | null;
      remote_jid?: string | null;
      customer_name?: string | null;
      location: string;
      location_note?: string | null;
      incrementOrder?: boolean;
    }
  ): SavedCustomerRecord | null {
    const normalizedLoc = normalizeLocationText(input.location || "");
    const key = normalizeCustomerPhoneKey(input.phone, input.remote_jid);
    if (!key || !normalizedLoc) return null;

    const list = [...(this.savedCustomersByTenant.get(tenantId) || [])];
    const nowIso = new Date().toISOString();
    const idx = list.findIndex(
      (c) =>
        c.phone_key === key ||
        (input.remote_jid && c.remote_jid && c.remote_jid === input.remote_jid)
    );

    let record: SavedCustomerRecord;
    if (idx >= 0) {
      const prev = list[idx];
      record = {
        ...prev,
        phone: input.phone?.trim() || prev.phone,
        remote_jid: input.remote_jid?.trim() || prev.remote_jid || null,
        customer_name:
          input.customer_name?.trim() && input.customer_name.trim() !== "WhatsApp Customer"
            ? input.customer_name.trim()
            : prev.customer_name,
        saved_location: normalizedLoc,
        location_note:
          input.location_note !== undefined
            ? input.location_note
            : prev.location_note || null,
        location_updated_at: nowIso,
        orders_count: prev.orders_count + (input.incrementOrder ? 1 : 0),
        updated_at: nowIso,
      };
      list[idx] = record;
    } else {
      record = {
        id: `sc-${crypto.randomUUID().slice(0, 8)}`,
        tenant_id: tenantId,
        phone_key: key,
        phone: input.phone?.trim() || key,
        remote_jid: input.remote_jid?.trim() || null,
        customer_name: input.customer_name?.trim() || "WhatsApp Customer",
        saved_location: normalizedLoc,
        location_note: input.location_note ?? null,
        location_updated_at: nowIso,
        orders_count: input.incrementOrder ? 1 : 0,
        created_at: nowIso,
        updated_at: nowIso,
      };
      list.unshift(record);
    }

    this.savedCustomersByTenant.set(tenantId, list);

    // Sync any matching active threads whose location is empty so memory is consistent
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    for (const t of threads) {
      const tKey = normalizeCustomerPhoneKey(t.phone, t.remote_jid);
      if (tKey === key && !t.location.trim()) {
        t.location = normalizedLoc;
      }
    }

    this.saveToDisk();
    return record;
  }

  getServiceLevelInsight(tenantId: string) {
    const profile = this.getBusinessProfile(tenantId);
    return buildServiceLevelInsight({
      profile,
      savedCustomers: this.getSavedCustomers(tenantId),
      threads: this.getWhatsAppThreads(tenantId),
      demandEvents: this.getDemandEvents(tenantId),
    });
  }

  initCleanWorkspace(tenantId: string) {
    if (!this.ordersByTenant.has(tenantId)) this.ordersByTenant.set(tenantId, []);
    if (!this.expensesByTenant.has(tenantId)) this.expensesByTenant.set(tenantId, []);
    if (!this.inventoryByTenant.has(tenantId)) this.inventoryByTenant.set(tenantId, []);
    if (!this.combosByTenant.has(tenantId)) this.combosByTenant.set(tenantId, []);
    if (!this.whatsappThreadsByTenant.has(tenantId)) this.whatsappThreadsByTenant.set(tenantId, []);
    if (!this.invoicesByTenant.has(tenantId)) this.invoicesByTenant.set(tenantId, []);
    if (!this.demandEventsByTenant.has(tenantId)) this.demandEventsByTenant.set(tenantId, []);
    if (!this.businessMemoryByTenant.has(tenantId)) this.businessMemoryByTenant.set(tenantId, []);
    if (!this.savedCustomersByTenant.has(tenantId)) this.savedCustomersByTenant.set(tenantId, []);
    if (!this.whatsappByTenant.has(tenantId)) {
      this.whatsappByTenant.set(tenantId, {
        instance_exists: false,
        is_connected: false,
        state: "not_found",
      });
    }
    if (!this.automationsByTenant.has(tenantId)) {
      this.automationsByTenant.set(tenantId, [
        {
          id: `auto-${tenantId.slice(0, 8)}-1`,
          tenant_id: tenantId,
          name: "WhatsApp Customer AI Reply",
          trigger: "New customer message on WhatsApp",
          action: "Reply with live catalog, pricing & hours using your brand tone",
          channel: "Sales Connector",
          enabled: true,
          runs_count: 0,
          last_run_at: null,
          created_at: new Date().toISOString(),
        },
        {
          id: `auto-${tenantId.slice(0, 8)}-2`,
          tenant_id: tenantId,
          name: "Order & Bookkeeping Sync",
          trigger: "New order recorded or confirmed",
          action: "Update revenue ledger and adjust product availability",
          channel: "Accounts Agent",
          enabled: true,
          runs_count: 0,
          last_run_at: null,
          created_at: new Date().toISOString(),
        },
      ]);
    }
    const ownerEmail =
      this.ownerInvoiceEmailByTenant.get(tenantId) ||
      this.tenants.get(tenantId)?.email ||
      "owner@merchanthq.app";
    if (!this.ownerInvoiceEmailByTenant.has(tenantId)) {
      this.ownerInvoiceEmailByTenant.set(tenantId, ownerEmail);
    }
  }

  applyWorkspaceMode(
    tenantId: string,
    params: {
      mode: WorkspaceInitMode;
      category?: BusinessCategory;
      offerings?: ExtractedOffering[];
      completeOnboarding?: boolean;
    }
  ): {
    profile: BusinessProfile;
    inventory: InventoryItemRecord[];
    combos: ComboBundleRecord[];
  } {
    const profile = this.getBusinessProfile(tenantId);
    const category = params.category || profile.business_category || "general_retail";
    const nowIso = new Date().toISOString();

    let nextInventory: InventoryItemRecord[] = [];
    let nextCombos: ComboBundleRecord[] = [];

    if (params.mode === "website_import") {
      const sourceOfferings =
        params.offerings && params.offerings.length > 0
          ? params.offerings
          : profile.extracted_offerings;
      nextInventory = sourceOfferings
        .filter((o) => o.name && o.name.trim())
        .map((o, idx) => ({
          id: `sku-${tenantId.slice(0, 6)}-web-${idx + 1}-${crypto.randomUUID().slice(0, 4)}`,
          name: o.name.trim(),
          unit: (o.unit || "unit").trim(),
          price: Math.max(0, Number(o.price) || 0),
          stock_qty: 20,
          low_stock_threshold: 5,
          sell_mode: o.sell_mode === "loose" ? "loose" : "fixed_packs",
          chat_request_count: 0,
          chat_requested_qty: 0,
          missed_request_count: 0,
          missed_qty: 0,
          updated_at: nowIso,
        }));
    } else if (params.mode === "category_template") {
      const kit = buildCategoryStarterCatalog(category, profile.currency);
      nextInventory = kit.items.map((item, idx) => ({
        id: `sku-${tenantId.slice(0, 6)}-${category.slice(0, 4)}-${idx + 1}`,
        name: item.name,
        unit: item.unit,
        price: item.price,
        stock_qty: item.stock_qty,
        low_stock_threshold: item.low_stock_threshold,
        sell_mode: item.sell_mode,
        ...(item.pack_sizes ? { pack_sizes: item.pack_sizes } : {}),
        chat_request_count: 0,
        chat_requested_qty: 0,
        missed_request_count: 0,
        missed_qty: 0,
        updated_at: nowIso,
      }));
      if (kit.combo) {
        const components: ComboBundleComponent[] = [];
        for (const compName of kit.combo.componentNames) {
          const match = nextInventory.find((i) => i.name === compName);
          if (match) {
            components.push({
              item_id: match.id,
              name: match.name,
              unit: match.unit,
              qty: 1,
            });
          }
        }
        if (components.length >= 2) {
          nextCombos.push({
            id: `combo-${tenantId.slice(0, 6)}-${crypto.randomUUID().slice(0, 6)}`,
            tenant_id: tenantId,
            name: kit.combo.name,
            description: kit.combo.description,
            components,
            combo_price: kit.combo.combo_price,
            active: true,
            created_at: nowIso,
          });
        }
      }
    }

    // Replace workspace catalog cleanly without leaving irrelevant grocery seed records behind
    this.inventoryByTenant.set(tenantId, nextInventory);
    this.combosByTenant.set(tenantId, nextCombos);
    this.ordersByTenant.set(tenantId, []);
    this.expensesByTenant.set(tenantId, []);
    this.invoicesByTenant.set(tenantId, []);
    this.demandEventsByTenant.set(tenantId, []);

    const sampleCustomerThread: WhatsAppOrderThread[] =
      nextInventory.length > 0
        ? [
            {
              id: `wa-thread-${tenantId.slice(0, 6)}-welcome`,
              tenant_id: tenantId,
              customer_name: "Sample Customer Preview",
              phone: "",
              location: profile.location || "",
              status: "active",
              draft_items: [],
              rejected_items: [],
              invoice_id: null,
              order_id: null,
              created_at: nowIso,
              updated_at: nowIso,
              messages: [
                {
                  id: `wmsg-${crypto.randomUUID().slice(0, 8)}`,
                  sender: "ai",
                  text: `Hello! Welcome to ${profile.business_name}. Ask about any of our ${nextInventory.length} offerings or tell us what you'd like to order today.`,
                  created_at: nowIso,
                },
              ],
            },
          ]
        : [];
    this.whatsappThreadsByTenant.set(tenantId, sampleCustomerThread);

    const updatedProfile = this.updateBusinessProfile(tenantId, {
      business_category: category,
      workspace_init_mode: params.mode,
      ...(params.completeOnboarding ? { onboarding_status: "completed", onboarding_step: 4 } : {}),
    });

    this.saveToDisk();
    return {
      profile: updatedProfile,
      inventory: nextInventory,
      combos: nextCombos,
    };
  }

  listAutomations(tenantId: string): AutomationRuleRecord[] {
    return this.automationsByTenant.get(tenantId) || [];
  }

  createAutomation(
    tenantId: string,
    input: {
      name: string;
      trigger: string;
      action: string;
      channel?: AutomationRuleRecord["channel"];
      enabled?: boolean;
    }
  ): AutomationRuleRecord {
    const list = this.automationsByTenant.get(tenantId) || [];
    const rule: AutomationRuleRecord = {
      id: `auto-${crypto.randomUUID().slice(0, 10)}`,
      tenant_id: tenantId,
      name: input.name.trim(),
      trigger: input.trigger.trim(),
      action: input.action.trim(),
      channel: input.channel || "Sales Connector",
      enabled: input.enabled !== false,
      runs_count: 0,
      last_run_at: null,
      created_at: new Date().toISOString(),
    };
    this.automationsByTenant.set(tenantId, [rule, ...list]);
    this.saveToDisk();
    return rule;
  }

  toggleAutomation(
    tenantId: string,
    automationIdOrName: string,
    explicitEnabled?: boolean
  ): AutomationRuleRecord | null {
    const list = this.automationsByTenant.get(tenantId) || [];
    const lower = automationIdOrName.trim().toLowerCase();
    const target = list.find(
      (a) =>
        a.id === automationIdOrName ||
        a.name.toLowerCase() === lower ||
        a.name.toLowerCase().includes(lower)
    );
    if (!target) return null;
    target.enabled =
      typeof explicitEnabled === "boolean" ? explicitEnabled : !target.enabled;
    this.saveToDisk();
    return target;
  }

  deleteAutomation(tenantId: string, automationId: string): boolean {
    const list = this.automationsByTenant.get(tenantId) || [];
    const next = list.filter((a) => a.id !== automationId);
    if (next.length === list.length) return false;
    this.automationsByTenant.set(tenantId, next);
    this.saveToDisk();
    return true;
  }

  getSalesAutoReplyRule(tenantId: string): {
    ruleId: string | null;
    enabled: boolean;
  } {
    const autos = this.listAutomations(tenantId);
    const waRule = autos.find((a) => a.channel === "Sales Connector");
    return {
      ruleId: waRule?.id || null,
      enabled: waRule ? waRule.enabled : true,
    };
  }

  getOwnerInvoiceEmail(tenantId: string): string {
    return (
      this.ownerInvoiceEmailByTenant.get(tenantId) ||
      this.tenants.get(tenantId)?.email ||
      "owner@merchanthq.app"
    );
  }

  setOwnerInvoiceEmail(tenantId: string, email: string): string {
    const cleaned = email.trim().toLowerCase();
    this.ownerInvoiceEmailByTenant.set(tenantId, cleaned);
    this.saveToDisk();
    return cleaned;
  }

  getInventory(tenantId: string): InventoryItemRecord[] {
    return this.inventoryByTenant.get(tenantId) || [];
  }

  upsertInventoryItem(
    tenantId: string,
    input: {
      id?: string;
      name: string;
      unit?: string;
      price: number;
      stock_qty: number;
      low_stock_threshold?: number;
      sell_mode?: InventorySellMode;
      pack_sizes?: string[];
      image_url?: string;
    }
  ): InventoryItemRecord {
    const list = this.inventoryByTenant.get(tenantId) || [];
    const normalized = input.name.trim().toLowerCase();
    const existing =
      (input.id ? list.find((i) => i.id === input.id) : undefined) ||
      list.find((i) => i.name.trim().toLowerCase() === normalized);
    const nowIso = new Date().toISOString();
    const cleanedPacks =
      input.pack_sizes !== undefined
        ? normalizePackSizesInput(input.pack_sizes)
        : undefined;

    if (existing) {
      if (input.name.trim()) existing.name = input.name.trim();
      existing.price = Math.max(1, Math.round(Number(input.price) || existing.price));
      existing.stock_qty = Math.max(0, roundQty(Number(input.stock_qty) || 0));
      if (input.unit?.trim()) existing.unit = input.unit.trim();
      if (typeof input.low_stock_threshold === "number") {
        existing.low_stock_threshold = Math.max(0, roundQty(input.low_stock_threshold));
      }
      if (input.sell_mode === "loose" || input.sell_mode === "fixed_packs") {
        existing.sell_mode = input.sell_mode;
      }
      if (cleanedPacks !== undefined) {
        existing.pack_sizes = cleanedPacks;
      } else if (existing.sell_mode === "loose") {
        existing.pack_sizes = [];
      }
      if (typeof input.image_url === "string" && input.image_url.trim()) {
        existing.image_url = input.image_url.trim();
      }
      existing.updated_at = nowIso;
      this.saveToDisk();
      return existing;
    }

    const unitStr = input.unit?.trim() || "kg";
    const resolvedSellMode: InventorySellMode =
      input.sell_mode === "loose" || input.sell_mode === "fixed_packs"
        ? input.sell_mode
        : (cleanedPacks && cleanedPacks.length > 0) ||
          /^(pack|jar|bottle|box|pc|pcs|piece|pieces)$/i.test(unitStr)
        ? "fixed_packs"
        : "loose";

    const created: InventoryItemRecord = {
      id: `sku-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim(),
      unit: unitStr,
      price: Math.max(1, Math.round(Number(input.price) || 100)),
      stock_qty: Math.max(0, roundQty(Number(input.stock_qty) || 0)),
      low_stock_threshold: Math.max(0, roundQty(input.low_stock_threshold ?? 8)),
      sell_mode: resolvedSellMode,
      ...(cleanedPacks && cleanedPacks.length > 0
        ? { pack_sizes: cleanedPacks }
        : {}),
      ...(typeof input.image_url === "string" && input.image_url.trim()
        ? { image_url: input.image_url.trim() }
        : {}),
      chat_request_count: 0,
      chat_requested_qty: 0,
      missed_request_count: 0,
      missed_qty: 0,
      updated_at: nowIso,
    };
    this.inventoryByTenant.set(tenantId, [created, ...list]);
    this.saveToDisk();
    return created;
  }

  deleteInventoryItem(tenantId: string, itemId: string): boolean {
    const list = this.inventoryByTenant.get(tenantId) || [];
    const next = list.filter((i) => i.id !== itemId);
    if (next.length === list.length) return false;
    this.inventoryByTenant.set(tenantId, next);
    this.saveToDisk();
    return true;
  }

  adjustInventoryStock(
    tenantId: string,
    itemId: string,
    input: {
      delta?: number;
      stock_qty?: number;
      price?: number;
      stock_policy?: StockPolicy;
      sell_mode?: InventorySellMode;
      pack_sizes?: string[];
      low_stock_threshold?: number;
      image_url?: string;
    }
  ): InventoryItemRecord | null {
    const list = this.inventoryByTenant.get(tenantId) || [];
    const item = list.find((i) => i.id === itemId);
    if (!item) return null;
    if (typeof input.stock_qty === "number" && Number.isFinite(input.stock_qty)) {
      item.stock_qty = Math.max(0, roundQty(input.stock_qty));
    } else if (typeof input.delta === "number" && Number.isFinite(input.delta)) {
      item.stock_qty = Math.max(0, roundQty(item.stock_qty + input.delta));
    }
    if (typeof input.price === "number" && Number.isFinite(input.price) && input.price > 0) {
      item.price = Math.round(input.price);
    }
    if (
      typeof input.low_stock_threshold === "number" &&
      Number.isFinite(input.low_stock_threshold)
    ) {
      item.low_stock_threshold = Math.max(0, roundQty(input.low_stock_threshold));
    }
    if (input.stock_policy) {
      item.stock_policy = input.stock_policy;
    }
    if (input.sell_mode === "loose" || input.sell_mode === "fixed_packs") {
      item.sell_mode = input.sell_mode;
      if (input.sell_mode === "loose" && input.pack_sizes === undefined) {
        item.pack_sizes = [];
      }
    }
    if (typeof input.image_url === "string" && input.image_url.trim()) {
      item.image_url = input.image_url.trim();
    }
    if (input.pack_sizes !== undefined) {
      item.pack_sizes = normalizePackSizesInput(input.pack_sizes);
    }
    item.updated_at = new Date().toISOString();
    this.saveToDisk();
    return item;
  }

  getCombos(tenantId: string): ComboBundleRecord[] {
    return this.combosByTenant.get(tenantId) || [];
  }

  upsertCombo(
    tenantId: string,
    input: {
      id?: string;
      name: string;
      description?: string;
      components: Array<{ item_id: string; qty: number }>;
      combo_price?: number;
    }
  ): ComboBundleRecord | null {
    const inventory = this.getInventory(tenantId);
    const resolvedComponents: ComboBundleComponent[] = [];
    let regularTotal = 0;

    for (const c of input.components) {
      const inv = inventory.find((i) => i.id === c.item_id);
      if (!inv) continue;
      const qty = Math.max(0.1, roundQty(Number(c.qty) || 1));
      resolvedComponents.push({
        item_id: inv.id,
        name: inv.name,
        unit: inv.unit,
        qty,
      });
      regularTotal += roundCurrency(qty * inv.price);
    }

    if (resolvedComponents.length < 2) return null;

    const list = this.combosByTenant.get(tenantId) || [];
    const cleanPrice =
      typeof input.combo_price === "number" &&
      Number.isFinite(input.combo_price) &&
      input.combo_price > 0
        ? Math.round(input.combo_price)
        : Math.round(regularTotal);

    const existing = input.id ? list.find((c) => c.id === input.id) : undefined;
    if (existing) {
      existing.name = input.name.trim();
      existing.description =
        input.description?.trim() || existing.description;
      existing.components = resolvedComponents;
      existing.combo_price = cleanPrice;
      this.saveToDisk();
      return existing;
    }

    const created: ComboBundleRecord = {
      id: `combo-${crypto.randomUUID().slice(0, 8)}`,
      tenant_id: tenantId,
      name: input.name.trim(),
      description:
        input.description?.trim() ||
        "Optional bundle — all component items remain independently sellable.",
      components: resolvedComponents,
      combo_price: cleanPrice,
      active: true,
      created_at: new Date().toISOString(),
    };
    this.combosByTenant.set(tenantId, [created, ...list]);
    this.saveToDisk();
    return created;
  }

  toggleCombo(
    tenantId: string,
    comboId: string,
    active?: boolean
  ): ComboBundleRecord | null {
    const list = this.combosByTenant.get(tenantId) || [];
    const combo = list.find((c) => c.id === comboId);
    if (!combo) return null;
    combo.active = typeof active === "boolean" ? active : !combo.active;
    this.saveToDisk();
    return combo;
  }

  deleteCombo(tenantId: string, comboId: string): boolean {
    const list = this.combosByTenant.get(tenantId) || [];
    const next = list.filter((c) => c.id !== comboId);
    if (next.length === list.length) return false;
    this.combosByTenant.set(tenantId, next);
    this.saveToDisk();
    return true;
  }

  getDemandEvents(tenantId: string): DemandEventRecord[] {
    return this.demandEventsByTenant.get(tenantId) || [];
  }

  recordDemandEvent(
    tenantId: string,
    event: Omit<DemandEventRecord, "id" | "tenant_id" | "created_at">
  ): DemandEventRecord {
    const list = this.demandEventsByTenant.get(tenantId) || [];
    const created: DemandEventRecord = {
      ...event,
      id: `de-${crypto.randomUUID().slice(0, 8)}`,
      tenant_id: tenantId,
      created_at: new Date().toISOString(),
    };
    this.demandEventsByTenant.set(tenantId, [...list, created]);
    this.saveToDisk();
    return created;
  }

  getBusinessMemories(tenantId: string): BusinessMemoryRecord[] {
    return this.businessMemoryByTenant.get(tenantId) || [];
  }

  addBusinessMemory(
    tenantId: string,
    input: {
      fact: string;
      category?: BusinessMemoryCategory;
      source?: "ai_learned" | "owner_note";
    }
  ): BusinessMemoryRecord {
    const list = this.businessMemoryByTenant.get(tenantId) || [];
    const cleaned = input.fact.trim();
    const existing = list.find(
      (m) => m.fact.toLowerCase() === cleaned.toLowerCase()
    );
    if (existing) return existing;

    const created: BusinessMemoryRecord = {
      id: `mem-${crypto.randomUUID().slice(0, 8)}`,
      tenant_id: tenantId,
      category: input.category || "customer_insight",
      fact: cleaned,
      source: input.source || "ai_learned",
      created_at: new Date().toISOString(),
    };
    this.businessMemoryByTenant.set(tenantId, [created, ...list].slice(0, 25));
    this.saveToDisk();
    return created;
  }

  deleteBusinessMemory(tenantId: string, memoryId: string): boolean {
    const list = this.businessMemoryByTenant.get(tenantId) || [];
    const next = list.filter((m) => m.id !== memoryId);
    if (next.length === list.length) return false;
    this.businessMemoryByTenant.set(tenantId, next);
    this.saveToDisk();
    return true;
  }

  getStockSuggestions(tenantId: string): StockDemandSuggestion[] {
    const currencyCode = normalizeCurrencyCode(
      this.getBusinessProfile(tenantId).currency
    );
    return computeStockSuggestions(
      this.getInventory(tenantId),
      this.getDemandEvents(tenantId),
      currencyCode
    );
  }

  getBusinessIntelligence(tenantId: string): BusinessIntelligenceSnapshot {
    const currencyCode = normalizeCurrencyCode(
      this.getBusinessProfile(tenantId).currency
    );
    return buildBusinessIntelligenceSnapshot({
      inventory: this.getInventory(tenantId),
      demandEvents: this.getDemandEvents(tenantId),
      orders: this.ordersByTenant.get(tenantId) || [],
      threads: this.getWhatsAppThreads(tenantId),
      memories: this.getBusinessMemories(tenantId),
      currency: currencyCode,
    });
  }

  getWhatsAppThreads(tenantId: string): WhatsAppOrderThread[] {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    return [...threads].sort(
      (a, b) =>
        new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
    );
  }

  createWhatsAppThread(
    tenantId: string,
    input: {
      customer_name: string;
      phone?: string;
      location?: string;
      source?: "whatsapp" | "website";
      remote_jid?: string;
    }
  ): WhatsAppOrderThread {
    const list = this.whatsappThreadsByTenant.get(tenantId) || [];
    const nowIso = new Date().toISOString();
    const customerName = input.customer_name.trim() || "WhatsApp Customer";
    const profile = this.getBusinessProfile(tenantId);
    const serviceLevel = normalizeServiceLevelConfig(profile.service_level, profile);
    const explicitLoc = normalizeLocationText(input.location || "");
    const resolvedSaved =
      !explicitLoc && serviceLevel.auto_save_customer_location
        ? this.resolveSavedLocationForContact(tenantId, {
            phone: input.phone,
            remoteJid: input.remote_jid,
          })
        : null;
    const initialLocation = explicitLoc || resolvedSaved?.location || "";

    const thread: WhatsAppOrderThread = {
      id: `wa-thread-${crypto.randomUUID().slice(0, 8)}`,
      tenant_id: tenantId,
      source: input.source || "whatsapp",
      ...(input.remote_jid?.trim() ? { remote_jid: input.remote_jid.trim() } : {}),
      customer_name: customerName,
      phone: input.phone?.trim() || "",
      location: initialLocation,
      status: "active",
      draft_items: [],
      rejected_items: [],
      invoice_id: null,
      order_id: null,
      created_at: nowIso,
      updated_at: nowIso,
      messages: [
        {
          id: `wmsg-${crypto.randomUUID().slice(0, 8)}`,
          sender: "ai",
          text: `Namaste ${customerName}! Tell me which items and quantities you need (for example: "I need rice 1kg and 2kg tomato"), and reply "done" when ready to place the order.`,
          created_at: nowIso,
        },
      ],
    };
    this.whatsappThreadsByTenant.set(tenantId, [thread, ...list]);
    if (explicitLoc && serviceLevel.auto_save_customer_location) {
      this.upsertSavedCustomerLocation(tenantId, {
        phone: thread.phone,
        remote_jid: thread.remote_jid,
        customer_name: thread.customer_name,
        location: explicitLoc,
      });
    } else {
      this.saveToDisk();
    }
    return thread;
  }

  updateWhatsAppThread(
    tenantId: string,
    threadId: string,
    patch: {
      customer_name?: string;
      phone?: string;
      location?: string;
      remote_jid?: string;
      payment_status?: ThreadPaymentStatus;
      selected_payment_method?: string | null;
      verified_payment_ref?: string | null;
    }
  ): WhatsAppOrderThread | null {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    const thread = threads.find((t) => t.id === threadId);
    if (!thread) return null;
    if (typeof patch.customer_name === "string" && patch.customer_name.trim()) {
      thread.customer_name = patch.customer_name.trim();
    }
    if (typeof patch.phone === "string") {
      thread.phone = patch.phone.trim();
    }
    let updatedLoc = "";
    if (typeof patch.location === "string") {
      updatedLoc = normalizeLocationText(patch.location);
      thread.location = updatedLoc;
    }
    if (typeof patch.remote_jid === "string" && patch.remote_jid.trim()) {
      thread.remote_jid = patch.remote_jid.trim();
    }
    if (patch.payment_status !== undefined) {
      thread.payment_status = patch.payment_status;
    }
    if (patch.selected_payment_method !== undefined) {
      thread.selected_payment_method = patch.selected_payment_method;
    }
    if (patch.verified_payment_ref !== undefined) {
      thread.verified_payment_ref = patch.verified_payment_ref;
    }
    thread.updated_at = new Date().toISOString();

    const profile = this.getBusinessProfile(tenantId);
    const serviceLevel = normalizeServiceLevelConfig(profile.service_level, profile);
    if (updatedLoc && serviceLevel.auto_save_customer_location) {
      this.upsertSavedCustomerLocation(tenantId, {
        phone: thread.phone,
        remote_jid: thread.remote_jid,
        customer_name: thread.customer_name,
        location: updatedLoc,
      });
    } else {
      this.saveToDisk();
    }
    return thread;
  }

  deleteWhatsAppThread(tenantId: string, threadId: string): boolean {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    const next = threads.filter((t) => t.id !== threadId);
    if (next.length === threads.length) return false;
    this.whatsappThreadsByTenant.set(tenantId, next);
    this.saveToDisk();
    return true;
  }

  updateWhatsAppThreadCart(
    tenantId: string,
    threadId: string,
    input: {
      item_id?: string;
      delta?: number;
      qty?: number;
      clear?: boolean;
      reopen?: boolean;
    }
  ):
    | { ok: true; thread: WhatsAppOrderThread }
    | { ok: false; error: string; status: number } {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    const thread = threads.find((t) => t.id === threadId);
    if (!thread) {
      return { ok: false, error: "WhatsApp thread not found", status: 404 };
    }

    if (input.reopen) {
      thread.status = "active";
      thread.draft_items = [];
      thread.rejected_items = [];
      thread.pending_bundle = null;
      thread.applied_offer = null;
      thread.invoice_id = null;
      thread.order_id = null;
      thread.updated_at = new Date().toISOString();
      this.saveToDisk();
      return { ok: true, thread };
    }

    if (thread.status === "completed") {
      return {
        ok: false,
        error: "Order is already invoiced. Start a new order draft first.",
        status: 400,
      };
    }

    if (input.clear) {
      thread.draft_items = [];
      thread.rejected_items = [];
      thread.pending_bundle = null;
      thread.status = "active";
      thread.updated_at = new Date().toISOString();
      this.saveToDisk();
      return { ok: true, thread };
    }

    if (!input.item_id) {
      return { ok: false, error: "Item ID is required", status: 400 };
    }

    const inventory = this.getInventory(tenantId);
    const invItem = inventory.find((i) => i.id === input.item_id);
    if (!invItem) {
      // Allow removing an item even if SKU was deleted from catalog
      const hasExisting = thread.draft_items.some(
        (d) => d.item_id === input.item_id
      );
      if (hasExisting && (input.qty === 0 || (input.delta ?? 0) < 0)) {
        thread.draft_items = thread.draft_items.filter(
          (d) => d.item_id !== input.item_id
        );
        thread.updated_at = new Date().toISOString();
        this.saveToDisk();
        return { ok: true, thread };
      }
      return { ok: false, error: "Inventory SKU not found", status: 404 };
    }

    if (invItem.stock_policy === "discontinue") {
      return {
        ok: false,
        error: `${invItem.name} is marked discontinued`,
        status: 400,
      };
    }

    const currentLine = thread.draft_items.find((d) => d.item_id === invItem.id);
    const currentQty = currentLine?.qty ?? 0;
    const rawTargetQty =
      typeof input.qty === "number" && Number.isFinite(input.qty)
        ? roundQty(input.qty)
        : roundQty(currentQty + (Number(input.delta) || 0));

    if (rawTargetQty <= 0) {
      thread.draft_items = thread.draft_items.filter(
        (d) => d.item_id !== invItem.id
      );
      thread.updated_at = new Date().toISOString();
      this.saveToDisk();
      return { ok: true, thread };
    }

    if (invItem.stock_qty <= 0) {
      return {
        ok: false,
        error: `${invItem.name} is currently out of stock (0 ${invItem.unit} left)`,
        status: 400,
      };
    }

    if (rawTargetQty > invItem.stock_qty) {
      return {
        ok: false,
        error: `Only ${invItem.stock_qty} ${invItem.unit} of ${invItem.name} available in stock`,
        status: 400,
      };
    }

    const currencyCode = normalizeCurrencyCode(
      this.getBusinessProfile(tenantId).currency
    );
    const packCheck = validatePackQuantityAgainstSku(
      rawTargetQty,
      invItem,
      undefined,
      currencyCode
    );
    if (!packCheck.valid) {
      return {
        ok: false,
        error: packCheck.reason || `${invItem.name} is sold in fixed sealed packets only`,
        status: 400,
      };
    }

    if (currentLine) {
      currentLine.qty = rawTargetQty;
      currentLine.unit_price = invItem.price;
      currentLine.line_total = roundCurrency(rawTargetQty * invItem.price);
    } else {
      thread.draft_items.push({
        item_id: invItem.id,
        name: invItem.name,
        unit: invItem.unit,
        qty: rawTargetQty,
        unit_price: invItem.price,
        line_total: roundCurrency(rawTargetQty * invItem.price),
      });
    }

    thread.updated_at = new Date().toISOString();
    this.saveToDisk();
    return { ok: true, thread };
  }

  appendWhatsAppMessage(
    tenantId: string,
    threadId: string,
    msg: Omit<WhatsAppChatMessage, "id" | "created_at">
  ): WhatsAppChatMessage | null {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    const thread = threads.find((t) => t.id === threadId);
    if (!thread) return null;
    const created: WhatsAppChatMessage = {
      ...msg,
      id: `wmsg-${crypto.randomUUID().slice(0, 8)}`,
      created_at: new Date().toISOString(),
    };
    thread.messages.push(created);
    thread.updated_at = created.created_at;
    this.saveToDisk();
    return created;
  }

  updateWhatsAppMessageDelivery(
    tenantId: string,
    params: {
      localMessageId?: string;
      externalMessageId?: string;
      status: "sent" | "delivered" | "read" | "failed" | "local_only";
      error?: string;
    }
  ): WhatsAppChatMessage | null {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    for (const thread of threads) {
      for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
        const msg = thread.messages[i];
        const matchLocal =
          params.localMessageId && msg.id === params.localMessageId;
        const matchExternal =
          params.externalMessageId &&
          msg.external_message_id === params.externalMessageId;
        if (matchLocal || matchExternal) {
          if (params.externalMessageId) {
            msg.external_message_id = params.externalMessageId;
          }
          msg.delivery_status = params.status;
          msg.delivery_error = params.error || undefined;
          this.saveToDisk();
          return msg;
        }
      }
    }
    return null;
  }

  resetThreadDraftForNewOrder(
    tenantId: string,
    threadId: string
  ): WhatsAppOrderThread | null {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    const thread = threads.find((t) => t.id === threadId);
    if (!thread) return null;
    thread.status = "active";
    thread.draft_items = [];
    thread.rejected_items = [];
    thread.pending_bundle = null;
    thread.applied_offer = null;
    thread.selected_payment_method = null;
    thread.payment_status = "unselected";
    thread.verified_payment_ref = null;
    thread.invoice_id = null;
    thread.order_id = null;
    thread.updated_at = new Date().toISOString();
    this.saveToDisk();
    return thread;
  }

  setThreadPaymentState(
    tenantId: string,
    threadId: string,
    patch: {
      selected_payment_method?: string | null;
      payment_status?: ThreadPaymentStatus;
      verified_payment_ref?: string | null;
      status?: "active" | "awaiting_details" | "completed";
    }
  ): WhatsAppOrderThread | null {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    const thread = threads.find((t) => t.id === threadId);
    if (!thread) return null;
    if (patch.selected_payment_method !== undefined) {
      thread.selected_payment_method = patch.selected_payment_method;
    }
    if (patch.payment_status !== undefined) {
      thread.payment_status = patch.payment_status;
    }
    if (patch.verified_payment_ref !== undefined) {
      thread.verified_payment_ref = patch.verified_payment_ref;
    }
    if (patch.status !== undefined) {
      thread.status = patch.status;
    }
    thread.updated_at = new Date().toISOString();
    this.saveToDisk();
    return thread;
  }

  applyOfferToThread(
    tenantId: string,
    threadId: string,
    offer: PersonalizedOffer | null
  ): WhatsAppOrderThread | null {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    const thread = threads.find((t) => t.id === threadId);
    if (!thread) return null;
    if (offer) {
      const pricing = computeCartPricing({
        draftItems: thread.draft_items,
        appliedOffer: offer,
      });
      thread.applied_offer = {
        ...offer,
        estimated_savings_npr: pricing.discountAmount,
        applied: true,
      };
      thread.dismissed_offer_codes = (thread.dismissed_offer_codes || []).filter(
        (c) => c !== offer.code
      );
    } else {
      thread.applied_offer = null;
    }
    thread.updated_at = new Date().toISOString();
    this.saveToDisk();
    return thread;
  }

  dismissOfferOnThread(
    tenantId: string,
    threadId: string,
    offerCode: string
  ): WhatsAppOrderThread | null {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    const thread = threads.find((t) => t.id === threadId);
    if (!thread) return null;
    const prev = thread.dismissed_offer_codes || [];
    if (!prev.includes(offerCode)) {
      thread.dismissed_offer_codes = [...prev, offerCode];
    }
    if (thread.applied_offer?.code === offerCode) {
      thread.applied_offer = null;
    }
    thread.updated_at = new Date().toISOString();
    this.saveToDisk();
    return thread;
  }

  confirmBundleInThread(
    tenantId: string,
    threadId: string,
    lines: WhatsAppOrderLine[]
  ): {
    thread: WhatsAppOrderThread;
    added: WhatsAppOrderLine[];
  } | null {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    const thread = threads.find((t) => t.id === threadId);
    if (!thread) return null;

    if (thread.status === "completed") {
      this.resetThreadDraftForNewOrder(tenantId, threadId);
    }

    const inventory = this.getInventory(tenantId);
    const added: WhatsAppOrderLine[] = [];

    for (const line of lines) {
      const inv = inventory.find((i) => i.id === line.item_id);
      if (!inv || inv.stock_qty <= 0 || inv.stock_policy === "discontinue") {
        continue;
      }
      const existing = thread.draft_items.find((d) => d.item_id === inv.id);
      const alreadyQty = existing?.qty ?? 0;
      const availableToAdd = Math.max(0, roundQty(inv.stock_qty - alreadyQty));
      const addQty = roundQty(Math.min(Math.max(0.1, line.qty), availableToAdd));
      if (addQty <= 0) continue;

      inv.chat_request_count += 1;
      inv.chat_requested_qty = roundQty(inv.chat_requested_qty + addQty);
      inv.updated_at = new Date().toISOString();

      if (existing) {
        existing.qty = roundQty(existing.qty + addQty);
        existing.unit_price = inv.price;
        existing.line_total = roundCurrency(existing.qty * inv.price);
      } else {
        thread.draft_items.push({
          item_id: inv.id,
          name: inv.name,
          unit: inv.unit,
          qty: addQty,
          unit_price: inv.price,
          line_total: roundCurrency(addQty * inv.price),
        });
      }

      added.push({
        item_id: inv.id,
        name: inv.name,
        unit: inv.unit,
        qty: addQty,
        unit_price: inv.price,
        line_total: roundCurrency(addQty * inv.price),
      });
    }

    thread.pending_bundle = null;
    thread.updated_at = new Date().toISOString();
    this.saveToDisk();
    return { thread, added };
  }

  finalizeWhatsAppOrderThread(
    tenantId: string,
    threadId: string,
    emailOutcome?: { sent: boolean; detail: string },
    paymentMethod: string = "COD",
    opts?: {
      paymentVerified?: boolean;
      paymentReference?: string | null;
    }
  ): { order: OrderRecord; invoice: InvoiceRecord } | null {
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    const thread = threads.find((t) => t.id === threadId);
    if (!thread || thread.draft_items.length === 0) return null;

    const method = paymentMethod.trim() || "COD";
    const paymentVerified = Boolean(opts?.paymentVerified);
    const paymentReference = opts?.paymentReference || thread.verified_payment_ref || null;
    const isCod = method.toUpperCase() === "COD";

    const inventory = this.getInventory(tenantId);
    for (const line of thread.draft_items) {
      const inv = inventory.find((i) => i.id === line.item_id);
      if (inv) {
        inv.stock_qty = Math.max(0, roundQty(inv.stock_qty - line.qty));
        inv.updated_at = new Date().toISOString();
      }
    }

    const pricing = computeCartPricing({
      draftItems: thread.draft_items,
      appliedOffer: thread.applied_offer,
    });
    const existingInvoices = this.invoicesByTenant.get(tenantId) || [];
    const invoiceNum = 9001 + existingInvoices.length;
    const invoiceId = `INV-${invoiceNum}`;
    const order = this.addOrder(tenantId, {
      customer: `${thread.customer_name} (${thread.phone || "WhatsApp"})`,
      amount: pricing.total,
      method,
      status: paymentVerified ? "Completed" : "Pending",
      items: thread.draft_items.map((i) => ({ ...i })),
      items_summary: thread.draft_items
        .map((i) => `${i.qty}${i.unit} ${i.name}`)
        .join(", "),
      invoice_id: invoiceId,
      phone: thread.phone,
      location: thread.location,
      subtotal: pricing.subtotal,
      discount_amount: pricing.discountAmount,
      discount_code:
        pricing.discountAmount > 0 ? thread.applied_offer?.code || null : null,
    });

    const ownerEmail = this.getOwnerInvoiceEmail(tenantId);
    const storeName =
      this.tenants.get(tenantId)?.name || "MerchantHQ Store";

    const invoice: InvoiceRecord = {
      id: invoiceId,
      order_id: order.id,
      thread_id: thread.id,
      tenant_id: tenantId,
      owner_email: ownerEmail,
      store_name: storeName,
      customer_name: thread.customer_name,
      customer_phone: thread.phone,
      delivery_location: thread.location,
      items: thread.draft_items.map((i) => ({ ...i })),
      unavailable_notes: thread.rejected_items.map((r) => ({ ...r })),
      subtotal: pricing.subtotal,
      discount_amount: pricing.discountAmount > 0 ? pricing.discountAmount : undefined,
      discount_code:
        pricing.discountAmount > 0 ? thread.applied_offer?.code || null : null,
      discount_label:
        pricing.discountAmount > 0 ? thread.applied_offer?.title || null : null,
      total: pricing.total,
      total_display: `${normalizeCurrencyCode(this.getBusinessProfile(tenantId).currency)} ${pricing.total.toLocaleString()}`,
      payment_method: method,
      payment_status: paymentVerified ? "Paid" : isCod ? "COD" : "Pending",
      payment_reference: paymentReference,
      email_status: emailOutcome?.sent ? "sent" : "queued_in_app",
      email_subject: `Invoice ${invoiceId} — ${thread.customer_name} (${order.amount_display})`,
      email_detail:
        emailOutcome?.detail ||
        `Invoice delivered to Owner Email Inbox (${ownerEmail})`,
      created_at: new Date().toISOString(),
    };

    this.invoicesByTenant.set(tenantId, [invoice, ...existingInvoices]);
    thread.status = "completed";
    thread.pending_bundle = null;
    thread.selected_payment_method = method;
    thread.payment_status = paymentVerified
      ? "verified"
      : isCod
        ? "cod"
        : thread.payment_status || "unselected";
    thread.verified_payment_ref = paymentReference;
    thread.invoice_id = invoice.id;
    thread.order_id = order.id;
    thread.updated_at = invoice.created_at;

    // Increment WhatsApp automation run count if present
    const autos = this.automationsByTenant.get(tenantId) || [];
    const waAuto = autos.find((a) => a.channel === "Sales Connector" && a.enabled);
    if (waAuto) {
      waAuto.runs_count += 1;
      waAuto.last_run_at = invoice.created_at;
    }

    // Record ordered line events for longitudinal velocity & revenue tracking
    for (const line of thread.draft_items) {
      this.recordDemandEvent(tenantId, {
        item_id: line.item_id,
        item_name: line.name,
        unit: line.unit,
        qty: line.qty,
        unit_price: line.unit_price,
        npr_value: line.line_total,
        outcome: "ordered",
        customer_name: thread.customer_name,
        location: thread.location,
        channel: "whatsapp",
      });
    }

    const profile = this.getBusinessProfile(tenantId);
    const serviceLevel = normalizeServiceLevelConfig(profile.service_level, profile);
    if (thread.location.trim() && serviceLevel.auto_save_customer_location) {
      this.upsertSavedCustomerLocation(tenantId, {
        phone: thread.phone,
        remote_jid: thread.remote_jid,
        customer_name: thread.customer_name,
        location: thread.location,
        incrementOrder: true,
      });
    } else {
      this.saveToDisk();
    }
    return { order, invoice };
  }

  getInvoices(tenantId: string): InvoiceRecord[] {
    return this.invoicesByTenant.get(tenantId) || [];
  }

  updateConfirmedInvoicePaymentMethod(
    tenantId: string,
    threadId: string,
    method: string
  ): InvoiceRecord | null {
    const cleanMethod = method.trim();
    if (!cleanMethod) return null;
    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    const thread = threads.find((t) => t.id === threadId);
    const invoices = this.invoicesByTenant.get(tenantId) || [];
    const invoice =
      (thread?.invoice_id
        ? invoices.find((inv) => inv.id === thread.invoice_id)
        : undefined) || invoices.find((inv) => inv.thread_id === threadId);
    if (!invoice) return null;
    invoice.payment_method = cleanMethod;
    const orders = this.ordersByTenant.get(tenantId) || [];
    const order = orders.find((o) => o.id === invoice.order_id);
    if (order) {
      order.method = cleanMethod;
    }
    this.saveToDisk();
    return invoice;
  }

  findOrderForWhatsAppCustomer(
    tenantId: string,
    opts: {
      orderIdOrInvoiceId?: string | null;
      phone?: string | null;
      threadOrderId?: string | null;
      threadInvoiceId?: string | null;
    }
  ): { order: OrderRecord; invoice: InvoiceRecord | null } | null {
    const orders = this.ordersByTenant.get(tenantId) || [];
    const invoices = this.invoicesByTenant.get(tenantId) || [];
    const lookupCode = opts.orderIdOrInvoiceId?.trim().toUpperCase();

    let order: OrderRecord | undefined;
    if (lookupCode) {
      order = orders.find(
        (o) =>
          o.id.toUpperCase() === lookupCode ||
          (o.invoice_id && o.invoice_id.toUpperCase() === lookupCode)
      );
      if (!order) {
        const invByCode = invoices.find((i) => i.id.toUpperCase() === lookupCode);
        if (invByCode) {
          order = orders.find((o) => o.id === invByCode.order_id);
        }
      }
    }

    if (!order && opts.threadOrderId) {
      order = orders.find((o) => o.id === opts.threadOrderId);
    }
    if (!order && opts.threadInvoiceId) {
      order = orders.find((o) => o.invoice_id === opts.threadInvoiceId);
    }
    if (!order && opts.phone) {
      const cleanDigits = opts.phone.replace(/\D/g, "");
      if (cleanDigits.length >= 6) {
        order = orders.find((o) => {
          const orderDigits = (o.phone || o.customer || "").replace(/\D/g, "");
          return orderDigits.endsWith(cleanDigits.slice(-10)) || cleanDigits.endsWith(orderDigits.slice(-10));
        });
      }
    }

    if (!order) return null;
    const invoice =
      invoices.find(
        (i) => i.order_id === order!.id || (order!.invoice_id && i.id === order!.invoice_id)
      ) || null;
    return { order, invoice };
  }

  cancelOrderFromWhatsApp(
    tenantId: string,
    opts: {
      orderIdOrInvoiceId?: string | null;
      phone?: string | null;
      threadId?: string | null;
      threadOrderId?: string | null;
      threadInvoiceId?: string | null;
    }
  ): {
    ok: boolean;
    reason?: "not_found" | "already_cancelled" | "already_delivered";
    order?: OrderRecord;
    invoice?: InvoiceRecord | null;
    restored_items?: WhatsAppOrderLine[];
  } {
    const match = this.findOrderForWhatsAppCustomer(tenantId, opts);
    if (!match) {
      return { ok: false, reason: "not_found" };
    }
    const { order, invoice } = match;
    if (
      order.status.toLowerCase() === "cancelled" ||
      order.fulfillment_status === "cancelled"
    ) {
      return { ok: false, reason: "already_cancelled", order, invoice };
    }
    if (order.fulfillment_status === "delivered") {
      return { ok: false, reason: "already_delivered", order, invoice };
    }

    order.status = "Cancelled";
    order.fulfillment_status = "cancelled";
    if (invoice) {
      invoice.payment_status = "Cancelled";
    }

    const restored_items: WhatsAppOrderLine[] = [];
    const inventory = this.getInventory(tenantId);
    if (Array.isArray(order.items)) {
      for (const line of order.items) {
        const inv = inventory.find((i) => i.id === line.item_id);
        if (inv) {
          inv.stock_qty = roundQty(inv.stock_qty + line.qty);
          inv.updated_at = new Date().toISOString();
          restored_items.push({ ...line });
        }
      }
    }

    const threads = this.whatsappThreadsByTenant.get(tenantId) || [];
    for (const t of threads) {
      if (
        (opts.threadId && t.id === opts.threadId) ||
        t.order_id === order.id ||
        (invoice && t.invoice_id === invoice.id)
      ) {
        t.status = "active";
        t.order_id = null;
        t.invoice_id = null;
        t.draft_items = [];
        t.payment_status = "unselected";
        t.updated_at = new Date().toISOString();
      }
    }

    this.saveToDisk();
    return { ok: true, order, invoice, restored_items };
  }

  getCustomerAndOrderAnalytics(tenantId: string) {
    const orders = this.ordersByTenant.get(tenantId) || [];
    const activeOrders = orders.filter(
      (o) =>
        o.status.toLowerCase() !== "cancelled" &&
        o.fulfillment_status !== "cancelled"
    );
    const pendingOrders = activeOrders.filter(
      (o) => o.status.toLowerCase() !== "completed"
    );
    const completedOrders = activeOrders.filter(
      (o) => o.status.toLowerCase() === "completed"
    );

    const byCustomer = new Map<
      string,
      { customer: string; orders_count: number; total_npr: number; pending_npr: number; last_order_at: string }
    >();
    const byProduct = new Map<
      string,
      { name: string; unit: string; qty_sold: number; revenue_npr: number; orders_count: number }
    >();

    const pipeline: Record<string, number> = {
      new: 0,
      packed: 0,
      dispatched: 0,
      delivered: 0,
      cancelled: 0,
    };

    for (const o of orders) {
      const stage = o.fulfillment_status || (o.status === "Completed" ? "delivered" : "new");
      pipeline[stage] = (pipeline[stage] || 0) + 1;
      if (o.status.toLowerCase() === "cancelled" || o.fulfillment_status === "cancelled") {
        continue;
      }

      const custKey = o.customer.split("(")[0].trim().toLowerCase() || o.customer.toLowerCase();
      const existingCust = byCustomer.get(custKey) || {
        customer: o.customer,
        orders_count: 0,
        total_npr: 0,
        pending_npr: 0,
        last_order_at: o.date,
      };
      existingCust.orders_count += 1;
      existingCust.total_npr += Number(o.amount) || 0;
      if (o.status.toLowerCase() !== "completed") {
        existingCust.pending_npr += Number(o.amount) || 0;
      }
      if (o.date > existingCust.last_order_at) {
        existingCust.last_order_at = o.date;
      }
      byCustomer.set(custKey, existingCust);

      if (Array.isArray(o.items)) {
        for (const line of o.items) {
          const itemKey = line.name.toLowerCase();
          const curItem = byProduct.get(itemKey) || {
            name: line.name,
            unit: line.unit,
            qty_sold: 0,
            revenue_npr: 0,
            orders_count: 0,
          };
          curItem.qty_sold = roundQty(curItem.qty_sold + line.qty);
          curItem.revenue_npr += Number(line.line_total) || 0;
          curItem.orders_count += 1;
          byProduct.set(itemKey, curItem);
        }
      }
    }

    const totalPendingNpr = pendingOrders.reduce((s, o) => s + (Number(o.amount) || 0), 0);
    const totalSettledNpr = completedOrders.reduce((s, o) => s + (Number(o.amount) || 0), 0);

    return {
      total_orders: orders.length,
      settled_orders_count: completedOrders.length,
      settled_revenue_npr: totalSettledNpr,
      pending_orders_count: pendingOrders.length,
      total_pending_npr: totalPendingNpr,
      pending_orders: pendingOrders.slice(0, 12).map((o) => ({
        id: o.id,
        customer: o.customer,
        amount: o.amount,
        method: o.method,
        fulfillment_status: o.fulfillment_status || "new",
        date: o.date,
      })),
      top_customers: Array.from(byCustomer.values())
        .sort((a, b) => b.total_npr - a.total_npr)
        .slice(0, 10),
      best_selling_products: Array.from(byProduct.values())
        .sort((a, b) => b.revenue_npr - a.revenue_npr)
        .slice(0, 10),
      fulfillment_pipeline: pipeline,
    };
  }

  getSocialAccounts(tenantId: string): SocialAccountRecord[] {
    return this.socialAccountsByTenant.get(tenantId) || [];
  }

  upsertSocialAccount(
    tenantId: string,
    input: {
      platform: SocialPlatform;
      account_name: string;
      handle?: string | null;
      external_account_id: string;
      avatar_url?: string | null;
      encrypted_access_token: string;
      encrypted_refresh_token?: string | null;
      token_expires_at?: string | null;
      scopes: string[];
      metadata?: Record<string, string | null>;
    }
  ): SocialAccountRecord {
    const existingList = [...(this.socialAccountsByTenant.get(tenantId) || [])];
    const now = new Date().toISOString();
    const matchIndex = existingList.findIndex(
      (a) =>
        a.platform === input.platform &&
        a.external_account_id === input.external_account_id
    );

    if (matchIndex >= 0) {
      const updated: SocialAccountRecord = {
        ...existingList[matchIndex],
        account_name: input.account_name,
        handle: input.handle ?? existingList[matchIndex].handle,
        avatar_url: input.avatar_url ?? existingList[matchIndex].avatar_url,
        encrypted_access_token: input.encrypted_access_token,
        encrypted_refresh_token:
          input.encrypted_refresh_token ??
          existingList[matchIndex].encrypted_refresh_token,
        token_expires_at: input.token_expires_at ?? null,
        scopes: input.scopes,
        status: "connected",
        last_error: null,
        metadata: input.metadata ?? existingList[matchIndex].metadata,
        updated_at: now,
      };
      existingList[matchIndex] = updated;
      this.socialAccountsByTenant.set(tenantId, existingList);
      this.saveToDisk();
      return updated;
    }

    const created: SocialAccountRecord = {
      id: `soc-${crypto.randomUUID().slice(0, 12)}`,
      tenant_id: tenantId,
      platform: input.platform,
      account_name: input.account_name,
      handle: input.handle ?? null,
      external_account_id: input.external_account_id,
      avatar_url: input.avatar_url ?? null,
      encrypted_access_token: input.encrypted_access_token,
      encrypted_refresh_token: input.encrypted_refresh_token ?? null,
      token_expires_at: input.token_expires_at ?? null,
      scopes: input.scopes,
      status: "connected",
      last_error: null,
      metadata: input.metadata,
      connected_at: now,
      updated_at: now,
    };
    this.socialAccountsByTenant.set(tenantId, [created, ...existingList]);
    this.saveToDisk();
    return created;
  }

  disconnectSocialAccount(tenantId: string, accountId: string): boolean {
    const list = this.socialAccountsByTenant.get(tenantId) || [];
    const next = list.filter((a) => a.id !== accountId);
    if (next.length === list.length) return false;
    this.socialAccountsByTenant.set(tenantId, next);
    this.saveToDisk();
    return true;
  }

  getSocialPostJobs(tenantId: string): SocialPostJobRecord[] {
    const list = this.socialPostJobsByTenant.get(tenantId) || [];
    return [...list].sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }

  createSocialPostJob(
    tenantId: string,
    input: {
      poster_id: string;
      social_account_id: string;
      platform: SocialPlatform;
      account_name: string;
      campaign_title?: string | null;
      caption: string;
      image_png_url: string;
      include_whatsapp_cta: boolean;
      scheduled_for: string | null;
      status?: SocialPostJobRecord["status"];
    }
  ): SocialPostJobRecord {
    const job: SocialPostJobRecord = {
      id: `job-${crypto.randomUUID().slice(0, 12)}`,
      tenant_id: tenantId,
      poster_id: input.poster_id,
      social_account_id: input.social_account_id,
      platform: input.platform,
      account_name: input.account_name,
      campaign_title: input.campaign_title ?? null,
      caption: input.caption,
      image_png_url: input.image_png_url,
      include_whatsapp_cta: input.include_whatsapp_cta,
      scheduled_for: input.scheduled_for,
      status: input.status ?? "queued",
      external_post_id: null,
      external_permalink: null,
      error_message: null,
      created_at: new Date().toISOString(),
      published_at: null,
    };
    const existing = this.socialPostJobsByTenant.get(tenantId) || [];
    this.socialPostJobsByTenant.set(tenantId, [job, ...existing]);
    this.saveToDisk();
    return job;
  }

  updateSocialPostJob(
    tenantId: string,
    jobId: string,
    patch: Partial<SocialPostJobRecord>
  ): SocialPostJobRecord | null {
    const list = [...(this.socialPostJobsByTenant.get(tenantId) || [])];
    const idx = list.findIndex((j) => j.id === jobId);
    if (idx < 0) return null;
    const updated: SocialPostJobRecord = { ...list[idx], ...patch };
    list[idx] = updated;
    this.socialPostJobsByTenant.set(tenantId, list);
    this.saveToDisk();
    return updated;
  }

  deleteSocialPostJob(tenantId: string, jobId: string): boolean {
    const list = this.socialPostJobsByTenant.get(tenantId) || [];
    const next = list.filter((j) => j.id !== jobId);
    if (next.length === list.length) return false;
    this.socialPostJobsByTenant.set(tenantId, next);
    this.saveToDisk();
    return true;
  }

  getDueScheduledSocialJobs(nowIso = new Date().toISOString()): SocialPostJobRecord[] {
    const nowMs = new Date(nowIso).getTime();
    const due: SocialPostJobRecord[] = [];
    for (const jobs of this.socialPostJobsByTenant.values()) {
      for (const job of jobs) {
        if (
          job.status === "queued" &&
          job.scheduled_for &&
          new Date(job.scheduled_for).getTime() <= nowMs
        ) {
          due.push(job);
        }
      }
    }
    return due;
  }

  registerTenant(input: {
    email: string;
    password: string;
    name?: string | null;
    clean_workspace?: boolean;
  }): Tenant {
    const normalizedEmail = input.email.trim().toLowerCase();
    for (const t of this.tenants.values()) {
      if (t.email.toLowerCase() === normalizedEmail) {
        throw new Error("EMAIL_EXISTS");
      }
    }

    const existingSlugs = new Set(
      Array.from(this.tenants.values()).map((t) => t.slug)
    );
    const id = crypto.randomUUID();
    const cleanName = input.name?.trim() || null;
    const tenant: Tenant = {
      id,
      email: normalizedEmail,
      name: cleanName,
      password_hash: hashPassword(input.password),
      is_email_verified: false,
      avatar_url: null,
      slug: slugifyEmail(normalizedEmail, existingSlugs),
      role: "admin",
      is_admin: false,
      is_active: true,
      is_waitlist_approved: !this.appSettings.waitlist_enabled,
      subscription_plan: "free",
      oauth_provider: null,
      is_oauth_user: false,
      created_at: new Date().toISOString(),
    };

    this.tenants.set(id, tenant);
    this.businessProfileByTenant.set(
      id,
      buildDefaultBusinessProfile({
        businessName: cleanName || normalizedEmail.split("@")[0] || "My Business",
        category: "general_retail",
        currency: "NPR",
        location: "",
        onboardingStatus: "pending",
      })
    );
    if (input.clean_workspace) {
      this.initCleanWorkspace(id);
    } else {
      this.seedTenantWorkspace(id);
    }
    this.saveToDisk();
    return tenant;
  }

  getTenantBySlug(slug: string): Tenant | null {
    const clean = slug.trim().toLowerCase();
    if (!clean) return null;
    for (const t of this.tenants.values()) {
      if (t.slug.toLowerCase() === clean) {
        return t;
      }
    }
    return null;
  }

  authenticateTenant(email: string, password: string): Tenant | null {
    const normalizedEmail = email.trim().toLowerCase();
    for (const t of this.tenants.values()) {
      if (t.email.toLowerCase() === normalizedEmail) {
        if (!t.password_hash) return null;
        if (!verifyPassword(password, t.password_hash)) return null;
        return t;
      }
    }
    return null;
  }

  getOrdersResponse(tenantId: string) {
    const orders = this.ordersByTenant.get(tenantId) || [];
    const total_revenue = orders
      .filter((o) => o.status.toLowerCase() === "completed")
      .reduce((acc, o) => acc + o.amount, 0);
    const completed_count = orders.filter(
      (o) => o.status.toLowerCase() === "completed"
    ).length;
    const pending_count = orders.filter(
      (o) => o.status.toLowerCase() === "pending"
    ).length;
    const gs = this.googleSheetsByTenant.get(tenantId);

    return {
      orders,
      stats: {
        total_revenue,
        completed_count,
        pending_count,
      },
      last_synced_at: gs?.last_synced_at || new Date().toISOString(),
    };
  }

  getConversationsForTenant(tenantId: string, limit = 20, offset = 0) {
    const all = Array.from(this.conversations.values())
      .filter((c) => c.tenant_id === tenantId)
      .sort(
        (a, b) =>
          new Date(b.last_message_at).getTime() -
          new Date(a.last_message_at).getTime()
      );
    const slice = all.slice(offset, offset + limit).map((conv) => {
      const lastMsg = conv.messages[conv.messages.length - 1];
      return {
        id: conv.id,
        title: conv.title || "New Conversation",
        created_at: conv.created_at,
        last_message_at: conv.last_message_at,
        last_message_preview: lastMsg ? lastMsg.content.slice(0, 100) : "",
        message_count: conv.messages.length,
      };
    });

    return {
      conversations: slice,
      total: all.length,
      limit,
      offset,
    };
  }

  getWaitlistStatusForTenant(tenantId: string) {
    const entry = Array.from(this.waitlist.values()).find(
      (w) => w.tenant_id === tenantId
    );
    if (!entry) {
      return {
        is_on_waitlist: false,
        is_approved: false,
        position: null,
        message: null,
        use_case: null,
        business_type: null,
        submitted_at: null,
        approved_at: null,
      };
    }

    let position: number | null = null;
    if (!entry.is_approved) {
      const ahead = Array.from(this.waitlist.values()).filter(
        (w) =>
          !w.is_approved &&
          new Date(w.submitted_at).getTime() <
            new Date(entry.submitted_at).getTime()
      ).length;
      position = ahead + 1;
    }

    return {
      is_on_waitlist: true,
      is_approved: entry.is_approved,
      position,
      message: entry.message,
      use_case: entry.use_case,
      business_type: entry.business_type,
      submitted_at: entry.submitted_at,
      approved_at: entry.approved_at,
    };
  }

  submitWaitlistForTenant(
    tenant: Tenant,
    data: { message?: string; use_case?: string; business_type?: string }
  ) {
    let entry = Array.from(this.waitlist.values()).find(
      (w) => w.tenant_id === tenant.id
    );
    if (entry) {
      if (entry.is_approved) {
        return {
          success: true,
          message: "You're already approved! You can access all features.",
          waitlist_status: this.getWaitlistStatusForTenant(tenant.id),
        };
      }
      if (data.message !== undefined) entry.message = data.message;
      if (data.use_case !== undefined) entry.use_case = data.use_case;
      if (data.business_type !== undefined)
        entry.business_type = data.business_type;
      this.saveToDisk();
      return {
        success: true,
        message: "Your waitlist entry has been updated!",
        waitlist_status: this.getWaitlistStatusForTenant(tenant.id),
      };
    }

    const id = crypto.randomUUID();
    entry = {
      id,
      tenant_id: tenant.id,
      email: tenant.email,
      name: tenant.name,
      is_approved: false,
      message: data.message ?? null,
      use_case: data.use_case ?? null,
      business_type: data.business_type ?? null,
      submitted_at: new Date().toISOString(),
      approved_at: null,
      oauth_provider: tenant.oauth_provider,
      avatar_url: tenant.avatar_url,
    };
    this.waitlist.set(id, entry);
    this.saveToDisk();

    return {
      success: true,
      message:
        "You've been added to the waitlist! We'll notify you when you're approved.",
      waitlist_status: this.getWaitlistStatusForTenant(tenant.id),
    };
  }

  getAdminStats() {
    const allTenants = Array.from(this.tenants.values());
    const now = Date.now();
    const dayMs = 86400_000;
    let totalMessages = 0;
    for (const c of this.conversations.values()) {
      totalMessages += c.messages.length;
    }

    return {
      total_users: allTenants.length,
      approved_users: allTenants.filter((t) => t.is_waitlist_approved).length,
      pending_waitlist: Array.from(this.waitlist.values()).filter(
        (w) => !w.is_approved
      ).length,
      total_conversations: this.conversations.size,
      total_messages: totalMessages,
      users_today: allTenants.filter(
        (t) => now - new Date(t.created_at).getTime() <= dayMs
      ).length,
      users_this_week: allTenants.filter(
        (t) => now - new Date(t.created_at).getTime() <= dayMs * 7
      ).length,
      users_this_month: allTenants.filter(
        (t) => now - new Date(t.created_at).getTime() <= dayMs * 30
      ).length,
    };
  }

  createPaymentLink(input: {
    tenant_id: string;
    order_id?: string | null;
    thread_id?: string | null;
    customer_name: string;
    customer_phone: string;
    remote_jid?: string | null;
    provider: "esewa" | "khalti";
    amount_npr: number;
    ttl_minutes?: number;
  }): PaymentLinkRecord {
    const now = Date.now();
    const ttlMs = (input.ttl_minutes ?? 30) * 60_000;
    const shortId = crypto.randomBytes(8).toString("hex");
    const link: PaymentLinkRecord = {
      id: `pay-${shortId}`,
      tenant_id: input.tenant_id,
      order_id: input.order_id ?? null,
      thread_id: input.thread_id ?? null,
      customer_name: input.customer_name.trim() || "Customer",
      customer_phone: input.customer_phone.trim(),
      remote_jid: input.remote_jid ?? null,
      provider: input.provider,
      amount_npr: roundCurrency(input.amount_npr),
      status: "pending",
      pidx: null,
      gateway_ref_id: null,
      paid_amount_npr: null,
      failure_reason: null,
      whatsapp_reply_sent_at: null,
      whatsapp_delivery_status: null,
      created_at: new Date(now).toISOString(),
      expires_at: new Date(now + ttlMs).toISOString(),
      verified_at: null,
      last_checked_at: null,
    };
    const existing = this.paymentLinksByTenant.get(input.tenant_id) || [];
    this.paymentLinksByTenant.set(input.tenant_id, [link, ...existing]);
    this.saveToDisk();
    return link;
  }

  listPaymentLinksForTenant(tenantId: string): PaymentLinkRecord[] {
    return [...(this.paymentLinksByTenant.get(tenantId) || [])].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }

  getPaymentLinkById(linkId: string): PaymentLinkRecord | null {
    const clean = linkId.trim();
    if (!clean) return null;
    for (const links of this.paymentLinksByTenant.values()) {
      const found = links.find((l) => l.id === clean);
      if (found) return found;
    }
    return null;
  }

  getPaymentLinkByPidx(pidx: string): PaymentLinkRecord | null {
    const clean = pidx.trim();
    if (!clean) return null;
    for (const links of this.paymentLinksByTenant.values()) {
      const found = links.find((l) => l.pidx === clean);
      if (found) return found;
    }
    return null;
  }

  listPendingPaymentLinks(maxAgeMinutes = 35): PaymentLinkRecord[] {
    const cutoff = Date.now() - maxAgeMinutes * 60_000;
    const out: PaymentLinkRecord[] = [];
    for (const links of this.paymentLinksByTenant.values()) {
      for (const link of links) {
        if (link.status !== "pending") continue;
        const createdMs = new Date(link.created_at).getTime();
        if (Number.isFinite(createdMs) && createdMs >= cutoff) {
          out.push(link);
        }
      }
    }
    return out;
  }

  updatePaymentLink(
    linkId: string,
    patch: Partial<{
      status: PaymentLinkStatus;
      pidx: string | null;
      gateway_ref_id: string | null;
      paid_amount_npr: number | null;
      failure_reason: string | null;
      whatsapp_reply_sent_at: string | null;
      whatsapp_delivery_status: "sent" | "local_only" | "failed" | null;
      verified_at: string | null;
      last_checked_at: string | null;
    }>
  ): PaymentLinkRecord | null {
    const target = this.getPaymentLinkById(linkId);
    if (!target) return null;
    Object.assign(target, patch);
    this.saveToDisk();
    return target;
  }
}

export const store = new AppStore();
