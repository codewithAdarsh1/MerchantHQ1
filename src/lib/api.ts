import axios, {
    AxiosError,
    AxiosRequestHeaders,
    AxiosResponse,
    InternalAxiosRequestConfig,
} from "axios";

interface TokenResponse {
    access_token: string;
    refresh_token: string;
    token_type: string;
}

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
    _retry?: boolean;
}

interface FailedRequest {
    resolve: (value: AxiosResponse) => void;
    reject: (reason?: unknown) => void;
    config: RetryableRequestConfig;
}

const API_BASE_URL =
    import.meta.env.VITE_API_BASE_URL || "";

export const api = axios.create({
    baseURL: API_BASE_URL,
    headers: {
        "Content-Type": "application/json",
    },
});

const failedQueue: FailedRequest[] = [];
let isRefreshing = false;

const saveTokens = (tokens: TokenResponse) => {
    localStorage.setItem("access_token", tokens.access_token);
    localStorage.setItem("refresh_token", tokens.refresh_token);
    api.defaults.headers.common.Authorization = `Bearer ${tokens.access_token}`;
};

const processQueue = (error: unknown | null, token?: string) => {
    while (failedQueue.length > 0) {
        const { resolve, reject, config } = failedQueue.shift()!;

        if (error) {
            reject(error);
            continue;
        }

        if (token) {
            config.headers = config.headers ?? ({} as AxiosRequestHeaders);
            config.headers.Authorization = `Bearer ${token}`;
        }

        api(config).then(resolve).catch(reject);
    }
};

// Add token to requests
api.interceptors.request.use((config) => {
    const token = localStorage.getItem("access_token");
    if (token) {
        config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
});

api.interceptors.response.use(
    (response) => response,
    async (error: AxiosError) => {
        const originalRequest = (error.config || {}) as RetryableRequestConfig;

        if (
            error.response?.status === 401 &&
            !originalRequest?._retry &&
            !originalRequest.url?.includes("/auth/login") &&
            !originalRequest.url?.includes("/auth/register") &&
            !originalRequest.url?.includes("/auth/refresh")
        ) {
            const refreshToken = localStorage.getItem("refresh_token");

            if (!refreshToken) {
                localStorage.removeItem("access_token");
                localStorage.removeItem("refresh_token");
                delete api.defaults.headers.common.Authorization;
                return Promise.reject(error);
            }

            if (isRefreshing) {
                return new Promise((resolve, reject) => {
                    originalRequest._retry = true;
                    failedQueue.push({
                        resolve,
                        reject,
                        config: originalRequest,
                    });
                });
            }

            originalRequest._retry = true;
            isRefreshing = true;

            try {
                const response = await api.post<TokenResponse>(
                    "/api/v1/auth/refresh",
                    { refresh_token: refreshToken }
                );

                saveTokens(response.data);

                processQueue(null, response.data.access_token);

                originalRequest.headers =
                    originalRequest.headers ?? ({} as AxiosRequestHeaders);
                originalRequest.headers.Authorization = `Bearer ${response.data.access_token}`;

                return api(originalRequest);
            } catch (refreshError) {
                processQueue(refreshError);
                localStorage.removeItem("access_token");
                localStorage.removeItem("refresh_token");
                delete api.defaults.headers.common.Authorization;
                return Promise.reject(refreshError);
            } finally {
                isRefreshing = false;
            }
        }

        return Promise.reject(error);
    }
);

// Auth APIs
export const authApi = {
    register: async (
        email: string,
        password: string,
        name?: string,
        cleanWorkspace?: boolean
    ) => {
        const response = await api.post("/api/v1/auth/register", {
            email,
            password,
            name,
            clean_workspace: Boolean(cleanWorkspace),
        });
        return response.data;
    },

    login: async (email: string, password: string) => {
        const response = await api.post<TokenResponse>("/api/v1/auth/login", {
            email,
            password,
        });
        saveTokens(response.data);
        return response.data;
    },

    googleAuthUrl: async () => {
        const response = await api.get("/api/v1/oauth/google/auth-url");
        return response.data;
    },

    googleTokenExchange: async (code: string) => {
        const response = await api.post<TokenResponse>(
            "/api/v1/oauth/google/token",
            { code }
        );
        saveTokens(response.data);
        return response.data;
    },

    logout: async () => {
        const refreshToken = localStorage.getItem("refresh_token");
        if (refreshToken) {
            await api.post("/api/v1/auth/logout", {
                refresh_token: refreshToken,
            });
        }
        localStorage.removeItem("access_token");
        localStorage.removeItem("refresh_token");
        delete api.defaults.headers.common.Authorization;
    },

    getCurrentUser: async () => {
        const response = await api.get("/api/v1/auth/me");
        return response.data;
    },

    updateProfile: async (name: string) => {
        const response = await api.patch("/api/v1/auth/me", { name });
        return response.data;
    },

    refreshAccessToken: async () => {
        const refreshToken = localStorage.getItem("refresh_token");

        if (!refreshToken) {
            throw new Error("No refresh token available");
        }

        const response = await api.post<TokenResponse>("/api/v1/auth/refresh", {
            refresh_token: refreshToken,
        });

        saveTokens(response.data);
        return response.data;
    },

    // Public endpoint - no auth required
    getWaitlistStatus: async () => {
        const response = await api.get<{ waitlist_enabled: boolean }>(
            "/api/v1/auth/waitlist-status"
        );
        return response.data;
    },
};

export type AutoDiscountMode = "smart_default" | "custom";
export type AutoDiscountType = "percent" | "fixed";
export type AutoDiscountCustomerScope = "all" | "repeat_or_vip";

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

export interface PaymentsSettingsResponse {
    payment_methods: PaymentMethodSettings;
    active_methods: SupportedPaymentMethod[];
}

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

export const preferencesApi = {
    get: async () => {
        const response = await api.get<TenantPreferences>(
            "/api/v1/auth/preferences"
        );
        return response.data;
    },

    update: async (patch: {
        email_alerts_enabled?: boolean;
        concise_ai_replies?: boolean;
        auto_discounts_enabled?: boolean;
        auto_discount_mode?: AutoDiscountMode;
        auto_discount_type?: AutoDiscountType;
        auto_discount_value?: number;
        auto_discount_min_subtotal_npr?: number;
        auto_discount_code?: string;
        auto_discount_label?: string;
        auto_discount_customer_scope?: AutoDiscountCustomerScope;
        payment_methods?: Partial<PaymentMethodSettings>;
    }) => {
        const response = await api.patch<TenantPreferences>(
            "/api/v1/auth/preferences",
            patch
        );
        return response.data;
    },
};

export const paymentsSettingsApi = {
    get: async () => {
        const response = await api.get<PaymentsSettingsResponse>(
            "/api/v1/payments/settings"
        );
        return response.data;
    },

    update: async (patch: Partial<PaymentMethodSettings>) => {
        const response = await api.patch<PaymentsSettingsResponse>(
            "/api/v1/payments/settings",
            patch
        );
        return response.data;
    },
};

export type PaymentLinkStatus =
    | "pending"
    | "paid"
    | "amount_mismatch"
    | "failed"
    | "expired";

export interface PaymentLinkItem {
    id: string;
    order_id: string | null;
    thread_id: string | null;
    customer_name: string;
    customer_phone: string;
    provider: "esewa" | "khalti";
    amount_npr: number;
    status: PaymentLinkStatus;
    gateway_ref_id?: string | null;
    paid_amount_npr?: number | null;
    failure_reason?: string | null;
    whatsapp_delivery_status?: "sent" | "local_only" | "failed" | null;
    created_at: string;
    expires_at: string;
    verified_at?: string | null;
}

export interface PaymentGatewayStatus {
    env: "sandbox" | "live";
    esewa_configured: boolean;
    esewa_sandbox_default: boolean;
    khalti_configured: boolean;
}

export const paymentLinksApi = {
    getGatewayStatus: async () => {
        const response = await api.get<PaymentGatewayStatus>(
            "/api/v1/payments/gateway/status"
        );
        return response.data;
    },

    list: async () => {
        const response = await api.get<{ links: PaymentLinkItem[] }>(
            "/api/v1/payments/links"
        );
        return response.data.links;
    },

    create: async (input: {
        provider: "esewa" | "khalti";
        order_id?: string;
        thread_id?: string;
    }) => {
        const response = await api.post<{
            link: PaymentLinkItem;
            pay_url: string;
        }>("/api/v1/payments/links", input);
        return response.data;
    },

    verify: async (linkId: string) => {
        const response = await api.post<{
            link: PaymentLinkItem;
            outcome: string;
            reason: string;
        }>(`/api/v1/payments/links/${encodeURIComponent(linkId)}/verify`);
        return response.data;
    },
};

// Chat APIs
export interface ChatImagePayload {
    data: string;
    mimeType: string;
}

export interface ChatMessage {
    role: "user" | "assistant" | "system";
    content: string;
    images?: ChatImagePayload[];
}

export interface StreamSnapshot {
    conversation: {
        id: string;
        title: string | null;
        model: string;
        user_id: string;
        created_at: string;
    };
    request_message: {
        id: string;
        conversation_id: string;
        role: string;
        content: string;
        status: string;
        created_at: string;
    };
    response_message: {
        id: string;
        conversation_id: string;
        role: string;
        content: string;
        status: string;
        created_at: string;
    };
}

export interface ConversationListItem {
    id: string;
    title: string;
    created_at: string;
    last_message_at: string;
    last_message_preview: string;
    message_count: number;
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

export interface ConversationDetail {
    id: string;
    title: string;
    created_at: string;
    last_message_at: string;
    messages: Array<{
        id: string;
        role: string;
        content: string;
        image_previews?: string[];
        actions?: ChatActionResult[];
        created_at: string;
        status: string;
    }>;
    message_count: number;
}

export const chatApi = {
    stream: async (
        messages: ChatMessage[],
        conversationId: string | null,
        onChunk: (chunk: string) => void,
        onSnapshot?: (snapshot: StreamSnapshot) => void,
        onToolResult?: (action: ChatActionResult) => void
    ) => {
        const response = await fetch(`${API_BASE_URL}/api/v1/chat/stream`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${localStorage.getItem("access_token")}`,
            },
            body: JSON.stringify({
                messages,
                conversation_id: conversationId,
            }),
        });

        if (!response.ok) {
            let detail = "Failed to stream chat";
            try {
                const errData = (await response.json()) as { detail?: string };
                if (errData?.detail) detail = errData.detail;
            } catch {
                // fallback
            }
            throw new Error(detail);
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error("No reader available");

        // ULTRA-OPTIMIZED: Use Uint8Array decoder for better performance
        const decoder = new TextDecoder();
        let buffer = "";
        let currentEvent = "";

        // ULTRA-OPTIMIZED: Pre-allocate common strings to reduce allocations
        const EVENT_PREFIX = "event: ";
        const DATA_PREFIX = "data: ";
        const SNAPSHOT_EVENT = "snapshot";

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            // ULTRA-OPTIMIZED: Decode immediately and process
            buffer += decoder.decode(value, { stream: true });

            // ULTRA-OPTIMIZED: Fast path for single complete events
            let nlPos = buffer.indexOf("\n\n");

            while (nlPos !== -1) {
                const event = buffer.slice(0, nlPos);
                buffer = buffer.slice(nlPos + 2);

                // Process this complete event
                const lines = event.split("\n");

                for (const line of lines) {
                    if (!line) continue;

                    // ULTRA-OPTIMIZED: Fast prefix checks
                    if (
                        line.charCodeAt(0) === 101 &&
                        line.startsWith(EVENT_PREFIX)
                    ) {
                        // 'e' = 101
                        currentEvent = line.slice(EVENT_PREFIX.length);
                        continue;
                    }

                    if (
                        line.charCodeAt(0) === 100 &&
                        line.startsWith(DATA_PREFIX)
                    ) {
                        // 'd' = 100
                        const data = line.slice(DATA_PREFIX.length);
                        if (!data || data === "[DONE]") continue;

                        try {
                            const parsed = JSON.parse(data);

                            if (currentEvent === SNAPSHOT_EVENT) {
                                if (onSnapshot && parsed.conversation) {
                                    onSnapshot(parsed as StreamSnapshot);
                                }
                                currentEvent = "";
                                continue;
                            }

                            if (currentEvent === "tool_result") {
                                if (onToolResult && parsed.id && parsed.type) {
                                    onToolResult(parsed as ChatActionResult);
                                }
                                currentEvent = "";
                                continue;
                            }

                            if (parsed.delta) {
                                onChunk(parsed.delta);
                                continue;
                            }

                            // Fallback paths (rare)
                            if (parsed.response_message?.content) {
                                onChunk(parsed.response_message.content);
                            } else if (parsed.choices?.[0]?.delta?.content) {
                                onChunk(parsed.choices[0].delta.content);
                            }
                        } catch (e) {
                            // Silently ignore parse errors for incomplete chunks
                        }
                    }
                }

                nlPos = buffer.indexOf("\n\n");
            }
        }
    },

    getConversations: async (limit: number = 20, offset: number = 0) => {
        const response = await api.get<{
            conversations: ConversationListItem[];
            total: number;
            limit: number;
            offset: number;
        }>(`/api/v1/chat/conversations?limit=${limit}&offset=${offset}`);
        return response.data;
    },

    getConversation: async (conversationId: string) => {
        const response = await api.get<ConversationDetail>(
            `/api/v1/chat/conversations/${conversationId}`
        );
        return response.data;
    },
};

// Google Sheets API Types
export type OrderFulfillmentStatus =
    | "new"
    | "packed"
    | "dispatched"
    | "delivered"
    | "cancelled";

export interface OrderItem {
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

export interface OrdersStats {
    total_revenue: number;
    completed_count: number;
    pending_count: number;
}

export interface OrdersDataResponse {
    orders: OrderItem[];
    stats: OrdersStats;
    last_synced_at: string;
    gs_connected?: boolean;
}

export interface GoogleSheetsConnectionStatus {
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

export const ordersApi = {
    list: async () => {
        const response = await api.get<OrdersDataResponse>("/api/v1/orders");
        return response.data;
    },

    create: async (input: {
        customer: string;
        amount: number;
        method: string;
        status?: string;
        fulfillment_status?: OrderFulfillmentStatus;
        phone?: string;
        location?: string;
        items_summary?: string;
        items?: WhatsAppOrderLine[];
    }) => {
        const response = await api.post<OrderItem>("/api/v1/orders", input);
        return response.data;
    },

    update: async (
        orderId: string,
        patch: {
            status?: string;
            fulfillment_status?: OrderFulfillmentStatus;
            method?: string;
            customer?: string;
            phone?: string;
            location?: string;
            items_summary?: string;
        }
    ) => {
        const response = await api.patch<OrderItem>(
            `/api/v1/orders/${orderId}`,
            patch
        );
        return response.data;
    },

    toggle: async (orderId: string) => {
        const response = await api.patch<OrderItem>(
            `/api/v1/orders/${orderId}`
        );
        return response.data;
    },

    remove: async (orderId: string) => {
        const response = await api.delete<{ success: boolean }>(
            `/api/v1/orders/${orderId}`
        );
        return response.data;
    },
};

// Google Sheets & Orders APIs
export const googleSheetsApi = {
    getConnectionStatus: async () => {
        const response = await api.get<GoogleSheetsConnectionStatus>(
            "/api/v1/google-sheets/status"
        );
        return response.data;
    },

    getOrdersData: async () => {
        const response = await api.get<OrdersDataResponse>("/api/v1/orders");
        return response.data;
    },

    createOrder: async (input: {
        customer: string;
        amount: number;
        method: string;
        status?: string;
        fulfillment_status?: OrderFulfillmentStatus;
        phone?: string;
        location?: string;
        items_summary?: string;
        items?: WhatsAppOrderLine[];
    }) => {
        return ordersApi.create(input);
    },

    toggleOrderStatus: async (orderId: string) => {
        return ordersApi.toggle(orderId);
    },
};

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

export interface AccountingSummaryResponse {
    expenses: ExpenseRecord[];
    summary: AccountingSummary;
}

export const accountingApi = {
    getSummary: async () => {
        const response = await api.get<AccountingSummaryResponse>(
            "/api/v1/accounting/summary"
        );
        return response.data;
    },

    createExpense: async (input: {
        description: string;
        amount: number;
        category: ExpenseCategory;
        method: string;
        date?: string;
    }) => {
        const response = await api.post<
            AccountingSummaryResponse & { expense: ExpenseRecord }
        >("/api/v1/accounting/expenses", input);
        return response.data;
    },

    deleteExpense: async (expenseId: string) => {
        const response = await api.delete<
            AccountingSummaryResponse & { success: boolean }
        >(`/api/v1/accounting/expenses/${expenseId}`);
        return response.data;
    },

    downloadCsv: async () => {
        const response = await api.get("/api/v1/accounting/export.csv", {
            responseType: "blob",
        });
        return response.data as Blob;
    },
};

export type WhatsAppConnectionMode = "evolution_qr" | "cloud_api" | "free_link";

export interface WhatsAppConnectionStatus {
    instance_exists: boolean;
    is_connected: boolean;
    state: "open" | "connecting" | "close" | "not_found";
    mode?: WhatsAppConnectionMode;
    instance_name?: string;
    qrcode?: string | null;
    pairingCode?: string | null;
    webhook_url?: string;
    cloud_webhook_url?: string;
    cloud_webhook_public_reachable?: boolean;
    configured?: boolean;
    business_phone?: string | null;
    cloud_phone_number_id?: string | null;
    cloud_display_phone?: string | null;
    cloud_verified_name?: string | null;
    cloud_verify_token?: string | null;
    has_cloud_token?: boolean;
    cloud_webhook_verified_at?: string | null;
    cloud_last_webhook_at?: string | null;
    cloud_last_reply_at?: string | null;
    cloud_last_error?: string | null;
}

export interface WhatsAppCloudDiagnostics {
    ok: boolean;
    phone_number_id?: string;
    display_phone_number?: string;
    verified_name?: string;
    can_send_message?: "AVAILABLE" | "LIMITED" | "BLOCKED" | "UNKNOWN";
    account_mode?: string | null;
    waba_id?: string | null;
    webhook_subscribed?: boolean;
    health_blockers?: Array<{
        entity_type: string;
        entity_id?: string;
        error_code?: number;
        description: string;
        solution?: string;
    }>;
    business_profile?: {
        about?: string;
        vertical?: string;
        description?: string;
        email?: string;
        websites?: string[];
    } | null;
    webhook_url?: string;
    webhook_public_reachable?: boolean;
    webhook_verified_at?: string | null;
    last_webhook_at?: string | null;
    last_reply_at?: string | null;
    last_error?: string | null;
    threads_count?: number;
    inbound_count: number;
    outbound_count: number;
    delivered_count?: number;
    failed_count?: number;
    detail?: string;
}

export const whatsappConnectorApi = {
    getStatus: async () => {
        const response = await api.get<WhatsAppConnectionStatus>(
            "/api/v1/instance_connect"
        );
        return response.data;
    },

    createOrConnect: async (options?: { refresh?: boolean }) => {
        const response = await api.get<WhatsAppConnectionStatus>(
            options?.refresh
                ? "/api/v1/instance_create?refresh=1"
                : "/api/v1/instance_create"
        );
        return response.data;
    },

    requestPairingCode: async (phoneNumber: string) => {
        const response = await api.post<WhatsAppConnectionStatus>(
            "/api/v1/whatsapp/pair-code",
            { phone_number: phoneNumber }
        );
        return response.data;
    },

    saveFreeLink: async (businessPhone: string) => {
        const response = await api.post<WhatsAppConnectionStatus>(
            "/api/v1/whatsapp/free-link",
            { business_phone: businessPhone }
        );
        return response.data;
    },

    connectCloudApi: async (input: {
        phone_number_id: string;
        access_token?: string;
        verify_token?: string;
    }) => {
        const response = await api.post<WhatsAppConnectionStatus>(
            "/api/v1/whatsapp/cloud/connect",
            input
        );
        return response.data;
    },

    getCloudDiagnostics: async () => {
        const response = await api.get<WhatsAppCloudDiagnostics>(
            "/api/v1/whatsapp/cloud/diagnostics"
        );
        return response.data;
    },

    testCloudReply: async (input: {
        to_phone: string;
        message?: string;
        mode?: "text" | "template";
        template_name?: string;
    }) => {
        const response = await api.post<{
            sent: boolean;
            message_id?: string | null;
            detail: string;
            ai_reply: string;
            thread_id: string;
            thread?: WhatsAppOrderThread;
            state: WhatsAppConnectionStatus;
        }>("/api/v1/whatsapp/cloud/test-reply", input);
        return response.data;
    },

    disconnect: async () => {
        const response = await api.post<{
            success: boolean;
            message: string;
            instance_name: string;
        }>("/api/v1/disconnect");
        return response.data;
    },
};

export interface AutomationRule {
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

export const automationsApi = {
    list: async () => {
        const response = await api.get<{ automations: AutomationRule[] }>(
            "/api/v1/automations"
        );
        return response.data.automations;
    },

    create: async (input: {
        name: string;
        trigger: string;
        action: string;
        channel: AutomationRule["channel"];
        enabled?: boolean;
    }) => {
        const response = await api.post<AutomationRule>(
            "/api/v1/automations",
            input
        );
        return response.data;
    },

    toggle: async (automationId: string, enabled?: boolean) => {
        const response = await api.patch<AutomationRule>(
            `/api/v1/automations/${automationId}`,
            typeof enabled === "boolean" ? { enabled } : {}
        );
        return response.data;
    },

    remove: async (automationId: string) => {
        await api.delete(`/api/v1/automations/${automationId}`);
    },
};

export type StockPolicy =
    | "auto"
    | "keep_more"
    | "keep_steady"
    | "reduce_stock"
    | "discontinue";

export type InventorySellMode = "loose" | "fixed_packs";

export interface InventoryItem {
    id: string;
    name: string;
    unit: string;
    price: number;
    stock_qty: number;
    low_stock_threshold: number;
    sell_mode?: InventorySellMode;
    pack_sizes?: string[];
    image_url?: string;
    chat_request_count: number;
    chat_requested_qty: number;
    missed_request_count: number;
    missed_qty: number;
    stock_policy?: StockPolicy;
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
    customer_name: string;
    phone: string;
    location: string;
    status: "active" | "awaiting_details" | "completed";
    draft_items: WhatsAppOrderLine[];
    rejected_items: WhatsAppRejectedLine[];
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
    payment_status?: "Paid" | "Pending" | "COD";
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
    decision_tag:
        | "keep_more"
        | "keep_steady"
        | "reduce_or_drop"
        | "discontinued";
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
    action_type:
        | "restock"
        | "create_campaign"
        | "create_automation"
        | "mark_drop";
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

export interface WhatsAppWorkspaceResponse {
    owner_email: string;
    store_slug?: string;
    business_profile?: BusinessProfile;
    service_level_insight?: ServiceLevelInsight;
    service_level_presets?: Record<ServiceLevelTier, ServiceLevelPreset>;
    saved_customers?: SavedCustomerRecord[];
    auto_reply_enabled?: boolean;
    auto_reply_rule_id?: string | null;
    whatsapp_connected?: boolean;
    whatsapp_mode?: string | null;
    whatsapp_phone?: string | null;
    auto_discounts_enabled?: boolean;
    discount_preferences?: TenantPreferences;
    payment_methods?: PaymentMethodSettings;
    inventory: InventoryItem[];
    combos?: ComboBundleRecord[];
    suggestions: StockDemandSuggestion[];
    threads: WhatsAppOrderThread[];
    invoices: InvoiceRecord[];
    intelligence: BusinessIntelligenceSnapshot;
    customer_profiles?: Record<string, CustomerPurchaseProfile>;
    eligible_offers?: Record<string, PersonalizedOffer | null>;
}

export const whatsappOrdersApi = {
    getWorkspace: async () => {
        const response = await api.get<WhatsAppWorkspaceResponse>(
            "/api/v1/whatsapp/workspace"
        );
        return response.data;
    },

    updateOwnerEmail: async (email: string) => {
        const response = await api.patch<{ owner_email: string }>(
            "/api/v1/whatsapp/owner-email",
            { email }
        );
        return response.data;
    },

    upsertInventoryItem: async (input: {
        id?: string;
        name: string;
        unit: string;
        price: number;
        stock_qty: number;
        low_stock_threshold?: number;
        sell_mode?: InventorySellMode;
        pack_sizes?: string[];
        image_url?: string;
    }) => {
        const response = await api.post<{
            item: InventoryItem;
            suggestions: StockDemandSuggestion[];
            intelligence: BusinessIntelligenceSnapshot;
        }>("/api/v1/whatsapp/inventory", input);
        return response.data;
    },

    enhanceProductPhoto: async (input: {
        itemId?: string;
        productName: string;
        imageBase64?: string;
    }) => {
        const response = await api.post<{
            ok: boolean;
            configured: boolean;
            image_url: string;
            provider: string;
            model: string;
            mode: "img2img" | "flux";
            item: InventoryItem | null;
        }>("/api/v1/inventory/enhance-photo", input);
        return response.data;
    },

    deleteInventoryItem: async (itemId: string) => {
        const response = await api.delete<{
            success: boolean;
            suggestions: StockDemandSuggestion[];
            intelligence: BusinessIntelligenceSnapshot;
        }>(`/api/v1/whatsapp/inventory/${itemId}`);
        return response.data;
    },

    adjustStock: async (
        itemId: string,
        input: {
            delta?: number;
            stock_qty?: number;
            price?: number;
            low_stock_threshold?: number;
            stock_policy?: StockPolicy;
            sell_mode?: InventorySellMode;
            pack_sizes?: string[];
            image_url?: string;
        }
    ) => {
        const response = await api.patch<{
            item: InventoryItem;
            suggestions: StockDemandSuggestion[];
            intelligence: BusinessIntelligenceSnapshot;
        }>(`/api/v1/whatsapp/inventory/${itemId}`, input);
        return response.data;
    },

    createThread: async (input: {
        customer_name: string;
        phone?: string;
        location?: string;
    }) => {
        const response = await api.post<WhatsAppOrderThread>(
            "/api/v1/whatsapp/threads",
            input
        );
        return response.data;
    },

    updateThreadDetails: async (
        threadId: string,
        input: {
            customer_name?: string;
            phone?: string;
            location?: string;
        }
    ) => {
        const response = await api.patch<WhatsAppOrderThread>(
            `/api/v1/whatsapp/threads/${threadId}`,
            input
        );
        return response.data;
    },

    deleteThread: async (threadId: string) => {
        const response = await api.delete<{ success: boolean }>(
            `/api/v1/whatsapp/threads/${threadId}`
        );
        return response.data;
    },

    updateThreadCart: async (
        threadId: string,
        input: {
            item_id?: string;
            delta?: number;
            qty?: number;
            clear?: boolean;
            reopen?: boolean;
        }
    ) => {
        const response = await api.put<{
            thread: WhatsAppOrderThread;
            customer_profile?: CustomerPurchaseProfile;
            eligible_offer?: PersonalizedOffer | null;
            inventory: InventoryItem[];
            suggestions: StockDemandSuggestion[];
            intelligence?: BusinessIntelligenceSnapshot;
        }>(`/api/v1/whatsapp/threads/${threadId}/cart`, input);
        return response.data;
    },

    confirmBundle: async (
        threadId: string,
        input: {
            items: WhatsAppOrderLine[];
            dish_name?: string;
        }
    ) => {
        const response = await api.post<{
            thread: WhatsAppOrderThread;
            added: WhatsAppOrderLine[];
            ai_message?: WhatsAppChatMessage | null;
            customer_profile?: CustomerPurchaseProfile;
            eligible_offer?: PersonalizedOffer | null;
            inventory: InventoryItem[];
            suggestions: StockDemandSuggestion[];
            intelligence?: BusinessIntelligenceSnapshot;
        }>(`/api/v1/whatsapp/threads/${threadId}/bundle`, input);
        return response.data;
    },

    manageOffer: async (
        threadId: string,
        input: {
            action: "apply" | "remove" | "dismiss" | "send";
            offer?: PersonalizedOffer;
        }
    ) => {
        const response = await api.post<{
            thread: WhatsAppOrderThread;
            customer_profile?: CustomerPurchaseProfile;
            eligible_offer?: PersonalizedOffer | null;
            inventory: InventoryItem[];
            suggestions: StockDemandSuggestion[];
        }>(`/api/v1/whatsapp/threads/${threadId}/offer`, input);
        return response.data;
    },

    finalizeThread: async (
        threadId: string,
        input?: {
            payment_method?: string;
            request_qr?: boolean;
            payment_verified?: boolean;
            payment_reference?: string;
        }
    ) => {
        const response = await api.post<{
            thread: WhatsAppOrderThread;
            qr_message?: WhatsAppChatMessage;
            order?: OrderItem;
            invoice?: InvoiceRecord;
            inventory: InventoryItem[];
            suggestions: StockDemandSuggestion[];
            intelligence?: BusinessIntelligenceSnapshot;
        }>(`/api/v1/whatsapp/threads/${threadId}/finalize`, input || {});
        return response.data;
    },

    suggestReply: async (threadId: string) => {
        const response = await api.post<{ draft_reply: string }>(
            `/api/v1/whatsapp/threads/${threadId}/suggest-reply`
        );
        return response.data;
    },

    sendMessage: async (
        threadId: string,
        input: {
            text: string;
            sender: "customer" | "owner";
            phone?: string;
            location?: string;
            image?: { data: string; mimeType: string };
            template_name?: string;
            qr_provider?: "eSewa" | "Khalti";
        }
    ) => {
        const response = await api.post<{
            thread: WhatsAppOrderThread;
            accepted?: WhatsAppOrderLine[];
            rejected?: WhatsAppRejectedLine[];
            customer_profile?: CustomerPurchaseProfile;
            active_offer?: PersonalizedOffer | null;
            finalized_invoice?: InvoiceRecord | null;
            payment_verification?: PaymentVerificationResult | null;
            whatsapp_dispatch?: {
                sent: boolean;
                messageId?: string;
                detail?: string;
            };
            suggestions: StockDemandSuggestion[];
            inventory: InventoryItem[];
            intelligence?: BusinessIntelligenceSnapshot;
        }>(`/api/v1/whatsapp/threads/${threadId}/message`, input);
        return response.data;
    },

    listCombos: async () => {
        const response = await api.get<{ combos: ComboBundleRecord[] }>(
            "/api/v1/whatsapp/combos"
        );
        return response.data;
    },

    createCombo: async (input: {
        id?: string;
        name: string;
        description?: string;
        components: Array<{ item_id: string; qty: number }>;
        combo_price?: number;
    }) => {
        const response = await api.post<{
            combo: ComboBundleRecord;
            combos: ComboBundleRecord[];
        }>("/api/v1/whatsapp/combos", input);
        return response.data;
    },

    toggleCombo: async (comboId: string, active?: boolean) => {
        const response = await api.patch<{
            combo: ComboBundleRecord;
            combos: ComboBundleRecord[];
        }>(
            `/api/v1/whatsapp/combos/${comboId}`,
            typeof active === "boolean" ? { active } : {}
        );
        return response.data;
    },

    deleteCombo: async (comboId: string) => {
        const response = await api.delete<{
            success: boolean;
            combos: ComboBundleRecord[];
        }>(`/api/v1/whatsapp/combos/${comboId}`);
        return response.data;
    },
};

export const businessIntelApi = {
    getSnapshot: async () => {
        const response = await api.get<BusinessIntelligenceSnapshot>(
            "/api/v1/business-intelligence"
        );
        return response.data;
    },

    addMemory: async (input: {
        fact: string;
        category?: BusinessMemoryCategory;
    }) => {
        const response = await api.post<{
            memory: BusinessMemoryRecord;
            memories: BusinessMemoryRecord[];
        }>("/api/v1/business-memory", input);
        return response.data;
    },

    deleteMemory: async (memoryId: string) => {
        const response = await api.delete<{
            success: boolean;
            memories: BusinessMemoryRecord[];
        }>(`/api/v1/business-memory/${memoryId}`);
        return response.data;
    },
};

// Waitlist Types
export interface WaitlistStatus {
    is_on_waitlist: boolean;
    is_approved: boolean;
    position: number | null;
    message: string | null;
    use_case: string | null;
    business_type: string | null;
    submitted_at: string | null;
    approved_at: string | null;
}

export interface WaitlistSubmitRequest {
    message?: string;
    use_case?: string;
    business_type?: string;
}

export interface WaitlistSubmitResponse {
    success: boolean;
    message: string;
    waitlist_status: WaitlistStatus;
}

export interface WaitlistAccessResponse {
    has_access: boolean;
    is_approved: boolean;
}

// Waitlist APIs
export const waitlistApi = {
    getStatus: async () => {
        const response = await api.get<WaitlistStatus>(
            "/api/v1/waitlist/status"
        );
        return response.data;
    },

    submit: async (data: WaitlistSubmitRequest) => {
        const response = await api.post<WaitlistSubmitResponse>(
            "/api/v1/waitlist/submit",
            data
        );
        return response.data;
    },

    checkAccess: async () => {
        const response = await api.get<WaitlistAccessResponse>(
            "/api/v1/waitlist/check-access"
        );
        return response.data;
    },
};

// ============================================================================
// Admin Types
// ============================================================================

export interface DashboardStats {
    total_users: number;
    approved_users: number;
    pending_waitlist: number;
    total_conversations: number;
    total_messages: number;
    users_today: number;
    users_this_week: number;
    users_this_month: number;
}

export interface WaitlistUser {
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

export interface WaitlistListResponse {
    items: WaitlistUser[];
    total: number;
    page: number;
    page_size: number;
    total_pages: number;
}

export interface AdminUser {
    id: string;
    email: string;
    name: string | null;
    is_active: boolean;
    is_admin: boolean;
    is_waitlist_approved: boolean;
    oauth_provider: string | null;
    avatar_url: string | null;
    subscription_plan: string | null;
    created_at: string;
    conversation_count: number;
    message_count: number;
}

export interface UserListResponse {
    items: AdminUser[];
    total: number;
    page: number;
    page_size: number;
    total_pages: number;
}

export interface ApproveResponse {
    success: boolean;
    message: string;
    email_sent: boolean;
}

export interface AdminCheckResponse {
    is_admin: boolean;
    email: string;
    name: string | null;
}

// ============================================================================
// Admin APIs
// ============================================================================

export const adminApi = {
    checkAccess: async () => {
        const response = await api.get<AdminCheckResponse>(
            "/api/v1/admin/check"
        );
        return response.data;
    },

    getStats: async () => {
        const response = await api.get<DashboardStats>("/api/v1/admin/stats");
        return response.data;
    },

    getWaitlist: async (params?: {
        page?: number;
        page_size?: number;
        status_filter?: "pending" | "approved" | "all";
        search?: string;
    }) => {
        const response = await api.get<WaitlistListResponse>(
            "/api/v1/admin/waitlist",
            { params }
        );
        return response.data;
    },

    approveUser: async (waitlistId: string, sendEmail: boolean = true) => {
        const response = await api.post<ApproveResponse>(
            `/api/v1/admin/waitlist/${waitlistId}/approve`,
            { send_email: sendEmail }
        );
        return response.data;
    },

    rejectUser: async (waitlistId: string) => {
        const response = await api.post<ApproveResponse>(
            `/api/v1/admin/waitlist/${waitlistId}/reject`
        );
        return response.data;
    },

    getUsers: async (params?: {
        page?: number;
        page_size?: number;
        search?: string;
        admin_only?: boolean;
    }) => {
        const response = await api.get<UserListResponse>(
            "/api/v1/admin/users",
            { params }
        );
        return response.data;
    },

    updateUser: async (
        userId: string,
        data: {
            is_admin?: boolean;
            is_active?: boolean;
            subscription_plan?: string;
        }
    ) => {
        const response = await api.patch<AdminUser>(
            `/api/v1/admin/users/${userId}`,
            data
        );
        return response.data;
    },

    makeAdmin: async (userId: string) => {
        const response = await api.post<ApproveResponse>(
            `/api/v1/admin/users/${userId}/make-admin`
        );
        return response.data;
    },

    removeAdmin: async (userId: string) => {
        const response = await api.post<ApproveResponse>(
            `/api/v1/admin/users/${userId}/remove-admin`
        );
        return response.data;
    },

    // Waitlist Settings
    getWaitlistSettings: async () => {
        const response = await api.get<{
            waitlist_enabled: boolean;
            updated_at: string;
            updated_by: string | null;
        }>("/api/v1/admin/settings/waitlist");
        return response.data;
    },

    updateWaitlistSettings: async (waitlistEnabled: boolean) => {
        const response = await api.put<{
            waitlist_enabled: boolean;
            updated_at: string;
            updated_by: string | null;
        }>("/api/v1/admin/settings/waitlist", {
            waitlist_enabled: waitlistEnabled,
        });
        return response.data;
    },

    // Bulk Actions
    bulkApproveUsers: async (userIds: string[], sendEmail: boolean = true) => {
        const response = await api.post<{
            success_count: number;
            failed_count: number;
            message: string;
        }>("/api/v1/admin/waitlist/bulk-approve", {
            user_ids: userIds,
            send_email: sendEmail,
        });
        return response.data;
    },

    bulkRejectUsers: async (userIds: string[]) => {
        const response = await api.post<{
            success_count: number;
            failed_count: number;
            message: string;
        }>("/api/v1/admin/waitlist/bulk-reject", {
            user_ids: userIds,
            send_email: false,
        });
        return response.data;
    },

    // Email Composer
    sendEmail: async (toEmails: string[], subject: string, message: string) => {
        const response = await api.post<{
            success_count: number;
            failed: string[];
            message: string;
        }>("/api/v1/admin/send-email", {
            to_emails: toEmails,
            subject,
            message,
        });
        return response.data;
    },

    getUserEmails: async (approvedOnly: boolean = false) => {
        const response = await api.get<Array<{ email: string; name: string }>>(
            "/api/v1/admin/users/emails",
            { params: { approved_only: approvedOnly } }
        );
        return response.data;
    },

    // Toggle User Access (approve/revoke for any user)
    toggleUserAccess: async (userId: string) => {
        const response = await api.post<{
            success: boolean;
            message: string;
            email_sent: boolean;
        }>(`/api/v1/admin/users/${userId}/toggle-access`);
        return response.data;
    },
};

export type SocialPlatform =
    | "facebook_page"
    | "instagram"
    | "telegram"
    | "linkedin";

export interface SocialAccount {
    id: string;
    platform: SocialPlatform;
    account_name: string;
    handle: string | null;
    external_account_id: string;
    avatar_url: string | null;
    scopes: string[];
    status: "connected" | "expired" | "error";
    last_error: string | null;
    token_expires_at: string | null;
    connected_at: string;
    updated_at: string;
}

export interface SocialAccountsResponse {
    accounts: SocialAccount[];
    availability: {
        meta_oauth_configured: boolean;
        linkedin_oauth_configured: boolean;
        telegram_ready: boolean;
        whatsapp_cloud_webhook_configured: boolean;
        whatsapp_evolution_configured: boolean;
    };
    whatsapp_business_phone: string | null;
    whatsapp_connected?: boolean;
    whatsapp_mode?: string | null;
    store_slug?: string;
    storefront_url?: string;
    callback_urls: {
        meta: string;
        linkedin: string;
        whatsapp_cloud_webhook: string;
    };
}

export interface SocialPostJob {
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

export const socialApi = {
    listAccounts: async () => {
        const response = await api.get<SocialAccountsResponse>(
            "/api/v1/social/accounts"
        );
        return response.data;
    },

    getMetaAuthUrl: async () => {
        const response = await api.get<{
            configured: boolean;
            auth_url: string | null;
            redirect_uri: string;
        }>("/api/v1/social/meta/auth-url");
        return response.data;
    },

    getLinkedInAuthUrl: async () => {
        const response = await api.get<{
            configured: boolean;
            auth_url: string | null;
            redirect_uri: string;
        }>("/api/v1/social/linkedin/auth-url");
        return response.data;
    },

    connectTelegram: async (input: {
        bot_token: string;
        channel_id: string;
    }) => {
        const response = await api.post<{ account: SocialAccount }>(
            "/api/v1/social/telegram/connect",
            input
        );
        return response.data.account;
    },

    disconnectAccount: async (accountId: string) => {
        const response = await api.delete<{ success: boolean }>(
            `/api/v1/social/accounts/${accountId}`
        );
        return response.data;
    },

    listJobs: async () => {
        const response = await api.get<{ jobs: SocialPostJob[] }>(
            "/api/v1/social/jobs"
        );
        return response.data.jobs;
    },

    publishCampaign: async (input: {
        poster_id: string;
        account_ids: string[];
        caption: string;
        campaign_title?: string;
        include_whatsapp_cta?: boolean;
        whatsapp_phone?: string;
        whatsapp_phones?: string[];
        scheduled_for?: string | null;
    }) => {
        const response = await api.post<{
            jobs: SocialPostJob[];
            published_count: number;
            queued_count: number;
            failed_count: number;
            whatsapp_sent_count?: number;
            whatsapp_failed_count?: number;
            whatsapp_results?: Array<{
                phone: string;
                sent: boolean;
                detail?: string;
            }>;
        }>("/api/v1/social/publish", input);
        return response.data;
    },

    retryJob: async (jobId: string) => {
        const response = await api.post<{ job: SocialPostJob }>(
            `/api/v1/social/jobs/${jobId}/retry`
        );
        return response.data.job;
    },

    deleteJob: async (jobId: string) => {
        const response = await api.delete<{ success: boolean }>(
            `/api/v1/social/jobs/${jobId}`
        );
        return response.data;
    },
};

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
    sell_mode?: "loose" | "fixed_packs";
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

export interface ServiceLevelPreset {
    tier: ServiceLevelTier;
    label: string;
    shortLabel: string;
    coverage_scope: DeliveryCoverageScope;
    delivery_eta_local: string;
    delivery_eta_outstation: string;
    default_free_delivery_min_npr: number | null;
    default_cities: string[];
    summary: string;
    delivery_policy_template: string;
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

export interface ServiceLevelInsight {
    current_tier: ServiceLevelTier;
    current_label: string;
    score: number;
    saved_customer_locations_count: number;
    out_of_area_cities_requested: string[];
    next_recommended_tier: ServiceLevelTier | null;
    next_tier_label: string | null;
    upgrade_reasons: string[];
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

export interface BusinessCategoryMeta {
    id: BusinessCategory;
    label: string;
    shortLabel: string;
    description: string;
    defaultUnit: string;
    sampleDeliveryRule: string;
    defaultHours: string;
}

export interface CurrencyOption {
    code: string;
    label: string;
    symbol: string;
}

export interface WebsiteAnalysisResult {
    website_url: string;
    suggested_business_name: string | null;
    suggested_category: BusinessCategory;
    summary: string;
    brand_tone: string;
    working_hours: string | null;
    delivery_policy: string | null;
    return_refund_policy: string | null;
    offerings: ExtractedOffering[];
    source_method: string;
}

export const businessProfileApi = {
    get: async () => {
        const response = await api.get<{
            profile: BusinessProfile;
            categories: BusinessCategoryMeta[];
            currencies: CurrencyOption[];
            service_level_insight?: ServiceLevelInsight;
            service_level_presets?: Record<ServiceLevelTier, ServiceLevelPreset>;
        }>("/api/v1/business-profile");
        return response.data;
    },

    update: async (
        patch: Partial<Omit<BusinessProfile, "service_level">> & {
            service_level?: Partial<ServiceLevelConfig>;
        }
    ) => {
        const response = await api.patch<{
            profile: BusinessProfile;
            service_level_insight?: ServiceLevelInsight;
        }>("/api/v1/business-profile", patch);
        return response.data.profile;
    },

    upgradeServiceLevel: async (input: {
        tier?: ServiceLevelTier;
        add_cities?: string[];
        delivery_eta_local?: string;
        delivery_eta_outstation?: string;
        free_delivery_min_npr?: number | null;
        pickup_enabled?: boolean;
        auto_save_customer_location?: boolean;
        sync_delivery_policy?: boolean;
    }) => {
        const response = await api.post<{
            profile: BusinessProfile;
            service_level_insight: ServiceLevelInsight;
            saved_customers: SavedCustomerRecord[];
        }>("/api/v1/business-profile/upgrade-service-level", input);
        return response.data;
    },

    analyzeWebsite: async (url: string, extraNotes?: string) => {
        const response = await api.post<{
            analysis: WebsiteAnalysisResult;
            profile: BusinessProfile;
        }>("/api/v1/business-profile/analyze-website", {
            url,
            extra_notes: extraNotes,
        });
        return response.data;
    },

    applyWorkspaceMode: async (input: {
        mode: WorkspaceInitMode;
        category?: BusinessCategory;
        offerings?: ExtractedOffering[];
        complete_onboarding?: boolean;
    }) => {
        const response = await api.post<{
            profile: BusinessProfile;
            inventory: InventoryItem[];
            combos: ComboBundleRecord[];
        }>("/api/v1/business-profile/apply-workspace-mode", input);
        return response.data;
    },
};

export interface PublicStorefrontCatalogItem {
    id: string;
    name: string;
    unit: string;
    price: number;
    stock_qty: number;
    sell_mode: "loose" | "fixed_packs";
    pack_sizes: string[];
    image_url: string | null;
}

export interface PublicStorefrontData {
    store_name: string;
    slug: string;
    category: BusinessCategory;
    location: string;
    currency: string;
    working_hours: string | null;
    delivery_policy: string | null;
    return_refund_policy: string | null;
    service_level?: ServiceLevelConfig;
    auto_reply_enabled: boolean;
    whatsapp_connected: boolean;
    whatsapp_mode: string | null;
    whatsapp_phone: string | null;
    wa_link: string | null;
    active_payment_methods: string[];
    catalog: PublicStorefrontCatalogItem[];
    combos: Array<{
        id: string;
        name: string;
        description: string;
        combo_price: number;
        components: ComboBundleComponent[];
    }>;
    posters: Array<{
        id: string;
        image_url: string;
        image_caption: string | null;
        created_at: string;
    }>;
}

export interface PublicStoreChatResponse {
    thread_id: string;
    thread: WhatsAppOrderThread;
    auto_reply_enabled: boolean;
    ai_message: WhatsAppChatMessage | null;
    accepted: WhatsAppOrderLine[];
    rejected: WhatsAppRejectedLine[];
    finalized_invoice: InvoiceRecord | null;
    payment_verification?: PaymentVerificationResult | null;
    paused_notice?: string;
    whatsapp_forwarded: boolean;
    wa_continue_url: string | null;
}

export const publicStoreApi = {
    getStore: async (slug: string) => {
        const response = await api.get<PublicStorefrontData>(
            `/api/v1/public/store/${encodeURIComponent(slug)}`
        );
        return response.data;
    },

    sendChatMessage: async (
        slug: string,
        input: {
            thread_id?: string;
            customer_name?: string;
            phone?: string;
            location?: string;
            text: string;
            image?: { data: string; mimeType: string } | null;
            forward_to_whatsapp?: boolean;
        }
    ) => {
        const response = await api.post<PublicStoreChatResponse>(
            `/api/v1/public/store/${encodeURIComponent(slug)}/chat`,
            input
        );
        return response.data;
    },
};

export interface AddItemDraft {
    name?: string;
    price?: number;
    unit?: string;
    stock_qty?: number;
    low_stock_threshold?: number;
    sell_mode?: "loose" | "fixed_packs";
    pack_sizes?: string[];
    image_url?: string;
}

export type AddItemMissingField = "name" | "price" | "unit" | "stock_qty";

export interface VoiceCommandResponse {
    ok: boolean;
    intent:
        | "navigate"
        | "query_stock"
        | "query_price"
        | "query_low_stock"
        | "query_sales"
        | "query_pending"
        | "adjust_stock"
        | "add_item"
        | "fill_item_field"
        | "confirm_save_item"
        | "cancel_draft"
        | "record_expense"
        | "create_order"
        | "camera_vision"
        | "unknown";
    language: "en" | "ne";
    spokenText: string;
    title: string;
    detail: string;
    navigateTo?: string;
    draftAction?: "open" | "patch" | "confirm_save" | "cancel";
    addItemDraft?: AddItemDraft;
    missingFields?: AddItemMissingField[];
    undo?: {
        type: "adjust_stock";
        itemId: string;
        delta: number;
        itemName: string;
    };
    data?: Record<string, unknown>;
}

export interface VoiceStatusResponse {
    provider: "elevenlabs" | "openai" | "browser";
    elevenlabs: boolean;
}

export const voiceApi = {
    getStatus: async () => {
        const response = await api.get<VoiceStatusResponse>("/api/v1/voice/status");
        return response.data;
    },
    runCommand: async (
        text: string,
        lang: "en" | "ne",
        activeItemDraft?: AddItemDraft | null
    ) => {
        const response = await api.post<VoiceCommandResponse>(
            "/api/v1/voice/command",
            {
                text,
                lang,
                ...(activeItemDraft ? { activeItemDraft } : {}),
            }
        );
        return response.data;
    },
    analyzeCamera: async (input: {
        imageBase64: string;
        text?: string;
        lang: "en" | "ne";
    }) => {
        const response = await api.post<VoiceCommandResponse>(
            "/api/v1/voice/vision",
            input
        );
        return response.data;
    },
};




