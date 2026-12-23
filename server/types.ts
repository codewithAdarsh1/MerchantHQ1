export interface Tenant {
  id: string;
  email: string;
  name: string | null;
  password_hash: string | null;
  is_email_verified: boolean;
  avatar_url: string | null;
  slug: string;
  role: string;
  is_admin: boolean;
  is_active: boolean;
  is_waitlist_approved: boolean;
  subscription_plan: string | null;
  oauth_provider: string | null;
  is_oauth_user: boolean;
  created_at: string;
}

export interface WaitlistEntry {
  id: string;
  tenant_id: string;
  email: string;
  name: string | null;
  is_approved: boolean;
  message: string | null;
  use_case: string | null;
  business_type: string | null;
  submitted_at: string;
  approved_at: string | null;
  oauth_provider: string | null;
  avatar_url: string | null;
}

export interface ChatActionResult {
  id: string;
  type: "poster" | "automation" | "order" | "inventory" | "memory";
  title: string;
  subtitle?: string;
  image_url?: string;
  caption?: string;
  status?: string;
  link_path?: string;
}

export interface ChatMessageRecord {
  id: string;
  conversation_id: string;
  tenant_id: string;
  role: "user" | "assistant";
  content: string;
  image_previews?: string[];
  actions?: ChatActionResult[];
  status: "pending" | "completed" | "failed";
  created_at: string;
}

export interface ConversationRecord {
  id: string;
  tenant_id: string;
  title: string;
  model: string;
  created_at: string;
  last_message_at: string;
  messages: ChatMessageRecord[];
}

export interface PosterRecord {
  id: string;
  tenant_id: string;
  image_url: string;
  image_caption: string | null;
  created_at: string;
  svg_markup?: string;
}

export type OrderFulfillmentStatus =
  | "new"
  | "packed"
  | "dispatched"
  | "delivered"
  | "cancelled";

export interface OrderRecord {
  id: string;
  date: string;
  customer: string;
  amount: number;
  amount_display: string;
  method: string;
  status: string;
  fulfillment_status?: OrderFulfillmentStatus;
  items?: WhatsAppOrderLine[];
  items_summary?: string;
  invoice_id?: string | null;
  phone?: string;
  location?: string;
  subtotal?: number;
  discount_amount?: number;
  discount_code?: string | null;
  payment_verified_ref?: string | null;
  payment_flag?: "amount_mismatch" | "failed" | "expired" | null;
  payment_flag_reason?: string | null;
}

export type PaymentLinkStatus =
  | "pending"
  | "paid"
  | "amount_mismatch"
  | "failed"
  | "expired";

export interface PaymentLinkRecord {
  id: string;
  tenant_id: string;
  order_id: string | null;
  thread_id: string | null;
  customer_name: string;
  customer_phone: string;
  remote_jid?: string | null;
  provider: "esewa" | "khalti";
  amount_npr: number;
  status: PaymentLinkStatus;
  pidx?: string | null;
  gateway_ref_id?: string | null;
  paid_amount_npr?: number | null;
  failure_reason?: string | null;
  whatsapp_reply_sent_at?: string | null;
  whatsapp_delivery_status?: "sent" | "local_only" | "failed" | null;
  created_at: string;
  expires_at: string;
  verified_at?: string | null;
  last_checked_at?: string | null;
}

export interface AutomationRuleRecord {
  id: string;
  tenant_id: string;
  name: string;
  trigger: string;
  action: string;
  channel: "Sales Connector" | "Agent Payments" | "Inventory Config" | "Accounts Agent" | "Marketing Hub";
  enabled: boolean;
  runs_count: number;
  last_run_at: string | null;
  created_at: string;
}

export interface GoogleSheetsState {
  is_connected: boolean;
  refresh_token: string | null;
  token_expires_at: string | null;
  is_token_expired: boolean;
  inventory_workbook_id: string | null;
  inventory_worksheet_name: string | null;
  orders_workbook_id: string | null;
  orders_worksheet_name: string | null;
  last_synced_at: string | null;
}

export type ExpenseCategory =
  | "Inventory Restock"
  | "Delivery & Logistics"
  | "Marketing & Ads"
  | "Packaging"
  | "Rent & Utilities"
  | "Other";

export interface ExpenseRecord {
  id: string;
  tenant_id: string;
  date: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  amount_display: string;
  method: string;
  created_at: string;
}

export interface AccountingSummary {
  gross_revenue_npr: number;
  pending_revenue_npr: number;
  total_expenses_npr: number;
  net_profit_npr: number;
  profit_margin_pct: number;
  estimated_vat_13_pct_npr: number;
  settled_orders_count: number;
  expenses_count: number;
  expense_breakdown: Array<{
    category: ExpenseCategory;
    total_npr: number;
    count: number;
    share_pct: number;
  }>;
}

export type WhatsAppConnectionMode = "evolution_qr" | "cloud_api" | "free_link";

export interface WhatsAppState {
  instance_exists: boolean;
  is_connected: boolean;
  state: "open" | "connecting" | "close" | "not_found";
  mode?: WhatsAppConnectionMode;
  instance_name?: string;
  qrcode?: string | null;
  pairing_code?: string | null;
  webhook_url?: string;
  configured?: boolean;
  business_phone?: string | null;
  cloud_phone_number_id?: string | null;
  cloud_display_phone?: string | null;
  cloud_verified_name?: string | null;
  cloud_encrypted_token?: string | null;
  cloud_verify_token?: string | null;
  cloud_webhook_verified_at?: string | null;
  cloud_last_webhook_at?: string | null;
  cloud_last_reply_at?: string | null;
  cloud_last_error?: string | null;
}

export type SocialPlatform =
  | "facebook_page"
  | "instagram"
  | "telegram"
  | "linkedin";

export interface SocialAccountRecord {
  id: string;
  tenant_id: string;
  platform: SocialPlatform;
  account_name: string;
  handle: string | null;
  external_account_id: string;
  avatar_url: string | null;
  encrypted_access_token: string;
  encrypted_refresh_token: string | null;
  token_expires_at: string | null;
  scopes: string[];
  status: "connected" | "expired" | "error";
  last_error: string | null;
  metadata?: Record<string, string | null>;
  connected_at: string;
  updated_at: string;
}

export interface SocialPostJobRecord {
  id: string;
  tenant_id: string;
  poster_id: string;
  social_account_id: string;
  platform: SocialPlatform;
  account_name: string;
  campaign_title?: string | null;
  caption: string;
  image_png_url: string;
  include_whatsapp_cta: boolean;
  scheduled_for: string | null;
  status: "queued" | "publishing" | "published" | "failed";
  external_post_id: string | null;
  external_permalink: string | null;
  error_message: string | null;
  created_at: string;
  published_at: string | null;
}

export interface AppSettingsState {
  waitlist_enabled: boolean;
  updated_at: string;
  updated_by: string | null;
}

export type StockPolicy =
  | "auto"
  | "keep_more"
  | "keep_steady"
  | "reduce_stock"
  | "discontinue";

export type InventorySellMode = "loose" | "fixed_packs";

export interface InventoryItemRecord {
  id: string;
  name: string;
  unit: string;
  price: number;
  stock_qty: number;
  low_stock_threshold: number;
  sell_mode?: InventorySellMode;
  pack_sizes?: string[];
  chat_request_count: number;
  chat_requested_qty: number;
  missed_request_count: number;
  missed_qty: number;
  stock_policy?: StockPolicy;
  image_url?: string;
  updated_at: string;
}

export interface WhatsAppOrderLine {
  item_id: string;
  name: string;
  unit: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

export interface WhatsAppRejectedLine {
  requested_name: string;
  requested_qty: number;
  unit: string;
  reason: string;
  rejection_type?: "out_of_stock" | "pack_size" | "uncataloged" | "discontinued";
  available_packs?: string[];
}

export interface CustomerPurchaseProfile {
  tier: "new" | "repeat" | "vip";
  orders_count: number;
  total_spent_npr: number;
  avg_order_npr: number;
  top_items: Array<{
    item_id: string | null;
    name: string;
    unit: string;
    total_qty: number;
    order_count: number;
    last_ordered_at: string;
  }>;
}

export interface SmartProductRecommendation {
  item_id: string;
  name: string;
  unit: string;
  unit_price: number;
  discounted_price?: number;
  stock_qty: number;
  suggested_qty: number;
  reason_tag:
    | "recipe_match"
    | "history_favorite"
    | "frequently_bought"
    | "smart_swap"
    | "clearance_deal";
  reason_text: string;
}

export interface RecipeBundleSuggestion {
  dish_name: string;
  available_items: WhatsAppOrderLine[];
  missing_ingredients: Array<{
    name: string;
    reason: string;
  }>;
  bundle_total: number;
}

export interface ComboBundleComponent {
  item_id: string;
  name: string;
  unit: string;
  qty: number;
}

export interface ComboBundleRecord {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  components: ComboBundleComponent[];
  combo_price: number;
  active: boolean;
  created_at: string;
}

export interface PersonalizedOffer {
  id: string;
  code: string;
  title: string;
  description: string;
  discount_type: "percent" | "fixed" | "free_delivery";
  discount_value: number;
  min_subtotal_npr: number;
  estimated_savings_npr: number;
  target_item_id?: string;
  applied?: boolean;
}

export type SupportedPaymentMethod = "COD" | "eSewa" | "Khalti";

export interface PaymentMethodSettings {
  cod_enabled: boolean;
  esewa_enabled: boolean;
  esewa_account_label: string;
  esewa_qr_image_url: string | null;
  khalti_enabled: boolean;
  khalti_account_label: string;
  khalti_qr_image_url: string | null;
}

export type ThreadPaymentStatus =
  | "unselected"
  | "awaiting_screenshot"
  | "verified"
  | "cod"
  | "rejected";

export interface PaymentVerificationResult {
  verified: boolean;
  method: string;
  detected_amount_npr: number | null;
  reference_id: string | null;
  confidence: "high" | "medium" | "low";
  reason: string;
}

export type WhatsAppAttachmentKind =
  | "payment_qr"
  | "payment_screenshot"
  | "product_image"
  | "invoice";

export type WhatsAppDeliveryStatus =
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "local_only";

export interface WhatsAppChatMessage {
  id: string;
  sender: "customer" | "ai" | "owner";
  text: string;
  external_message_id?: string;
  delivery_status?: WhatsAppDeliveryStatus;
  delivery_error?: string;
  accepted_items?: WhatsAppOrderLine[];
  rejected_items?: WhatsAppRejectedLine[];
  suggested_bundle?: RecipeBundleSuggestion;
  recommended_items?: SmartProductRecommendation[];
  personalized_offer?: PersonalizedOffer;
  order_total_npr?: number;
  invoice_id?: string;
  attachment_kind?: WhatsAppAttachmentKind;
  image_url?: string;
  payment_method?: string;
  payment_verification?: PaymentVerificationResult;
  created_at: string;
}

export interface WhatsAppOrderThread {
  id: string;
  tenant_id: string;
  source?: "whatsapp" | "website";
  remote_jid?: string;
  customer_name: string;
  phone: string;
  location: string;
  status: "active" | "awaiting_details" | "completed";
  draft_items: WhatsAppOrderLine[];
  rejected_items: WhatsAppRejectedLine[];
  pending_bundle?: RecipeBundleSuggestion | null;
  applied_offer?: PersonalizedOffer | null;
  dismissed_offer_codes?: string[];
  last_offer_shown_at?: string | null;
  selected_payment_method?: string | null;
  payment_status?: ThreadPaymentStatus;
  verified_payment_ref?: string | null;
  messages: WhatsAppChatMessage[];
  invoice_id: string | null;
  order_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface InvoiceRecord {
  id: string;
  order_id: string;
  thread_id: string;
  tenant_id: string;
  owner_email: string;
  store_name: string;
  customer_name: string;
  customer_phone: string;
  delivery_location: string;
  items: WhatsAppOrderLine[];
  unavailable_notes: WhatsAppRejectedLine[];
  subtotal: number;
  discount_amount?: number;
  discount_code?: string | null;
  discount_label?: string | null;
  total: number;
  total_display: string;
  payment_method: string;
  payment_status?: "Paid" | "Pending" | "COD" | "Cancelled";
  payment_reference?: string | null;
  email_status: "sent" | "queued_in_app";
  email_subject: string;
  email_detail: string;
  created_at: string;
}

export interface StockDemandSuggestion {
  item_id: string;
  name: string;
  unit: string;
  current_stock: number;
  chat_request_count: number;
  missed_qty: number;
  recommendation: "keep_more" | "keep_less" | "balanced";
  decision_tag: "keep_more" | "keep_steady" | "reduce_or_drop" | "discontinued";
  stock_policy: StockPolicy;
  headline: string;
  reason: string;
  suggested_target_stock: number;
  weekly_requests: number;
  prev_weekly_requests: number;
  trend_pct: number;
  captured_revenue_npr: number;
  missed_revenue_npr: number;
  capital_tied_npr: number;
}

export interface DemandEventRecord {
  id: string;
  tenant_id: string;
  item_id: string | null;
  item_name: string;
  unit: string;
  qty: number;
  unit_price: number;
  npr_value: number;
  outcome: "accepted" | "missed" | "ordered";
  customer_name: string;
  location: string;
  channel: "whatsapp" | "manual";
  created_at: string;
}

export type BusinessMemoryCategory =
  | "demand_pattern"
  | "inventory_rule"
  | "customer_insight"
  | "growth_goal";

export interface BusinessMemoryRecord {
  id: string;
  tenant_id: string;
  category: BusinessMemoryCategory;
  fact: string;
  source: "ai_learned" | "owner_note";
  created_at: string;
}

export interface GrowthOpportunity {
  id: string;
  priority: "high" | "medium";
  category:
    | "recover_lost_sales"
    | "increase_marketing"
    | "free_dead_capital"
    | "bundle_upsell"
    | "geo_expansion"
    | "payment_collection";
  title: string;
  impact_npr: number;
  impact_label: string;
  evidence: string;
  recommended_action: string;
  action_type: "restock" | "create_campaign" | "create_automation" | "mark_drop";
  target_item_id?: string;
  target_item_name?: string;
  suggested_qty?: number;
  unit?: string;
}

export interface BusinessIntelligenceSnapshot {
  generated_at: string;
  period_summary: {
    this_week_revenue_npr: number;
    last_week_revenue_npr: number;
    revenue_growth_pct: number;
    total_captured_npr: number;
    total_missed_npr: number;
    conversion_rate_pct: number;
    slow_capital_npr: number;
    active_customers_count: number;
  };
  weekly_series: Array<{
    label: string;
    captured_npr: number;
    missed_npr: number;
    inquiries: number;
  }>;
  top_locations: Array<{
    location: string;
    inquiries: number;
    revenue_npr: number;
  }>;
  co_ordered_pairs: Array<{
    items: string[];
    count: number;
  }>;
  payment_mix: Array<{
    method: string;
    count: number;
    total_npr: number;
  }>;
  sku_scorecards: StockDemandSuggestion[];
  keep_list: StockDemandSuggestion[];
  drop_or_reduce_list: StockDemandSuggestion[];
  opportunities: GrowthOpportunity[];
  memories: BusinessMemoryRecord[];
}

export type AutoDiscountMode = "smart_default" | "custom";
export type AutoDiscountType = "percent" | "fixed";
export type AutoDiscountCustomerScope = "all" | "repeat_or_vip";

export interface TenantPreferences {
  email_alerts_enabled: boolean;
  concise_ai_replies: boolean;
  auto_discounts_enabled?: boolean;
  auto_discount_mode?: AutoDiscountMode;
  auto_discount_type?: AutoDiscountType;
  auto_discount_value?: number;
  auto_discount_min_subtotal_npr?: number;
  auto_discount_code?: string;
  auto_discount_label?: string;
  auto_discount_customer_scope?: AutoDiscountCustomerScope;
  payment_methods?: PaymentMethodSettings;
  updated_at: string;
}

export type BusinessCategory =
  | "grocery_mart"
  | "apparel_fashion"
  | "cafe_restaurant"
  | "electronics"
  | "beauty_salon"
  | "services"
  | "general_retail"
  | "other";

export type AiReplyTone =
  | "warm_friendly"
  | "professional_concise"
  | "energetic_sales"
  | "editorial_boutique";

export type OnboardingStatus = "pending" | "skipped" | "completed";
export type WorkspaceInitMode = "website_import" | "category_template" | "blank";

export interface ExtractedOffering {
  name: string;
  unit: string;
  price: number;
  description?: string;
  sell_mode?: InventorySellMode;
}

export type ServiceLevelTier = "standard" | "express" | "priority_nationwide";
export type DeliveryCoverageScope = "local_only" | "metro_valley" | "nationwide";

export interface ServiceLevelConfig {
  tier: ServiceLevelTier;
  coverage_scope: DeliveryCoverageScope;
  service_cities: string[];
  delivery_eta_local: string;
  delivery_eta_outstation: string;
  free_delivery_min_npr: number | null;
  pickup_enabled: boolean;
  auto_save_customer_location: boolean;
}

export interface SavedCustomerRecord {
  id: string;
  tenant_id: string;
  phone_key: string;
  phone: string;
  remote_jid?: string | null;
  customer_name: string;
  saved_location: string;
  location_note?: string | null;
  location_updated_at: string;
  orders_count: number;
  created_at: string;
  updated_at: string;
}

export interface BusinessProfile {
  business_name: string;
  owner_name?: string | null;
  business_phone?: string | null;
  preferred_language?: "en" | "ne";
  esewa_id?: string | null;
  khalti_id?: string | null;
  accepts_cod?: boolean;
  business_category: BusinessCategory;
  custom_category_label: string | null;
  location: string;
  currency: string;
  website_url: string | null;
  website_summary: string | null;
  brand_tone: string | null;
  ai_reply_tone: AiReplyTone;
  working_hours: string | null;
  delivery_policy: string | null;
  return_refund_policy: string | null;
  service_level?: ServiceLevelConfig;
  extracted_offerings: ExtractedOffering[];
  last_website_analyzed_at: string | null;
  onboarding_status: OnboardingStatus;
  onboarding_step: number;
  workspace_init_mode: WorkspaceInitMode | null;
  updated_at: string;
}


