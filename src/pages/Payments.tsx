import {
    useState,
    useEffect,
    useCallback,
    useMemo,
    useRef,
    type ChangeEvent,
    type FormEvent,
} from "react";
import { useSearchParams } from "react-router-dom";
import ChatSidebar from "@/components/ChatSidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from "@/components/ui/dialog";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import {
    Plus,
    Search,
    Download,
    RefreshCw,
    Loader2,
    Trash2,
    Calculator,
    QrCode,
    Upload,
    RotateCcw,
    Banknote,
    CheckCircle2,
    Clock,
    FileText,
    Copy,
    Printer,
    XCircle,
    Link2,
    ShieldCheck,
    AlertTriangle,
} from "lucide-react";
import {
    accountingApi,
    authApi,
    businessProfileApi,
    ordersApi,
    paymentLinksApi,
    paymentsSettingsApi,
    whatsappOrdersApi,
    type AccountingSummary,
    type ExpenseCategory,
    type ExpenseRecord,
    type InventoryItem,
    type OrderFulfillmentStatus,
    type OrderItem,
    type OrdersStats,
    type PaymentGatewayStatus,
    type PaymentLinkItem,
    type PaymentMethodSettings,
    type WhatsAppOrderLine,
} from "@/lib/api";
import {
    formatDisplayAmountWithCurrency,
    formatMoney,
    normalizeCurrency,
} from "@/lib/currency";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

type PageView = "orders" | "accounting" | "payments";
type StatusFilter = "all" | "completed" | "pending";
type FulfillmentFilter = "all" | OrderFulfillmentStatus;

const FULFILLMENT_STAGES: Array<{
    value: OrderFulfillmentStatus;
    label: string;
    tone: string;
}> = [
    {
        value: "new",
        label: "New",
        tone: "border-slate-200 bg-slate-50 text-slate-700",
    },
    {
        value: "packed",
        label: "Packed",
        tone: "border-sky-200 bg-sky-50 text-sky-700",
    },
    {
        value: "dispatched",
        label: "Dispatched",
        tone: "border-amber-200 bg-amber-50 text-amber-800",
    },
    {
        value: "delivered",
        label: "Delivered",
        tone: "border-emerald-200 bg-emerald-50 text-emerald-700",
    },
    {
        value: "cancelled",
        label: "Cancelled",
        tone: "border-rose-200 bg-rose-50 text-rose-700",
    },
];

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
    "Inventory Restock",
    "Delivery & Logistics",
    "Marketing & Ads",
    "Packaging",
    "Rent & Utilities",
    "Other",
];

const DEFAULT_PAYMENT_METHODS: PaymentMethodSettings = {
    cod_enabled: true,
    esewa_enabled: true,
    esewa_account_label: "MerchantHQ Store",
    esewa_qr_image_url: null,
    khalti_enabled: true,
    khalti_account_label: "MerchantHQ Store",
    khalti_qr_image_url: null,
};

function parseViewParam(val: string | null): PageView {
    if (val === "accounting" || val === "payments" || val === "orders") {
        return val;
    }
    return "orders";
}

export default function Payments() {
    const [searchParams, setSearchParams] = useSearchParams();
    const { toast } = useToast();

    const [pageView, setPageView] = useState<PageView>(() =>
        parseViewParam(searchParams.get("view"))
    );

    const [tenantId, setTenantId] = useState<string>("");
    const [currency, setCurrency] = useState<string>("NPR");
    const [isLoading, setIsLoading] = useState(true);
    const [isRefreshing, setIsRefreshing] = useState(false);

    // Orders Ledger state
    const [orders, setOrders] = useState<OrderItem[]>([]);
    const [stats, setStats] = useState<OrdersStats>({
        total_revenue: 0,
        completed_count: 0,
        pending_count: 0,
    });
    const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState("");
    const initialStatus = searchParams.get("status");
    const [statusFilter, setStatusFilter] = useState<StatusFilter>(
        initialStatus === "completed" || initialStatus === "pending"
            ? initialStatus
            : "all"
    );
    const [fulfillmentFilter, setFulfillmentFilter] =
        useState<FulfillmentFilter>("all");
    const [methodFilter, setMethodFilter] = useState<string>("all");

    const [togglingId, setTogglingId] = useState<string | null>(null);
    const [updatingFulfillmentId, setUpdatingFulfillmentId] = useState<
        string | null
    >(null);
    const [activeOrderInvoice, setActiveOrderInvoice] =
        useState<OrderItem | null>(null);
    const [deleteTargetOrder, setDeleteTargetOrder] =
        useState<OrderItem | null>(null);
    const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null);
    const [exportingOrdersCsv, setExportingOrdersCsv] = useState(false);

    // Record Order modal state
    const [recordOpen, setRecordOpen] = useState(false);
    const [customerName, setCustomerName] = useState("");
    const [orderPhone, setOrderPhone] = useState("");
    const [orderLocation, setOrderLocation] = useState("");
    const [orderItemsSummary, setOrderItemsSummary] = useState("");
    const [orderAmount, setOrderAmount] = useState("");
    const [paymentMethod, setPaymentMethod] = useState("eSewa");
    const [orderStatus, setOrderStatus] = useState("Completed");
    const [orderFulfillment, setOrderFulfillment] =
        useState<OrderFulfillmentStatus>("new");
    const [catalogItems, setCatalogItems] = useState<InventoryItem[]>([]);
    const [pickerItemId, setPickerItemId] = useState("");
    const [pickerQty, setPickerQty] = useState("1");
    const [pickedLines, setPickedLines] = useState<WhatsAppOrderLine[]>([]);
    const [submittingOrder, setSubmittingOrder] = useState(false);

    // Bookkeeping & P&L state
    const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
    const [accountingSummary, setAccountingSummary] =
        useState<AccountingSummary>({
            gross_revenue_npr: 0,
            pending_revenue_npr: 0,
            total_expenses_npr: 0,
            net_profit_npr: 0,
            profit_margin_pct: 0,
            estimated_vat_13_pct_npr: 0,
            settled_orders_count: 0,
            expenses_count: 0,
            expense_breakdown: [],
        });
    const [expenseSearch, setExpenseSearch] = useState("");
    const [expenseCategoryFilter, setExpenseCategoryFilter] =
        useState<string>("all");
    const [expenseOpen, setExpenseOpen] = useState(false);
    const [expDescription, setExpDescription] = useState("");
    const [expAmount, setExpAmount] = useState("");
    const [expCategory, setExpCategory] =
        useState<ExpenseCategory>("Inventory Restock");
    const [expMethod, setExpMethod] = useState("eSewa");
    const [submittingExpense, setSubmittingExpense] = useState(false);
    const [deletingExpenseId, setDeletingExpenseId] = useState<string | null>(
        null
    );
    const [exportingPnlCsv, setExportingPnlCsv] = useState(false);

    // WhatsApp Payment Settings (COD / eSewa / Khalti + QRs)
    const [paymentDraft, setPaymentDraft] = useState<PaymentMethodSettings>(
        DEFAULT_PAYMENT_METHODS
    );
    const [savingPaymentSettings, setSavingPaymentSettings] = useState(false);
    const [qrCacheBust, setQrCacheBust] = useState<number>(() => Date.now());
    const esewaFileRef = useRef<HTMLInputElement>(null);
    const khaltiFileRef = useRef<HTMLInputElement>(null);

    // Server-verified payment links & gateway readiness (booleans only)
    const [gatewayStatus, setGatewayStatus] =
        useState<PaymentGatewayStatus | null>(null);
    const [paymentLinks, setPaymentLinks] = useState<PaymentLinkItem[]>([]);
    const [creatingLinkOrderId, setCreatingLinkOrderId] = useState<
        string | null
    >(null);
    const [verifyingLinkId, setVerifyingLinkId] = useState<string | null>(null);

    const handleViewChange = (next: PageView) => {
        setPageView(next);
        const nextParams = new URLSearchParams(searchParams);
        if (next === "orders") {
            nextParams.delete("view");
        } else {
            nextParams.set("view", next);
        }
        setSearchParams(nextParams, { replace: true });
    };

    useEffect(() => {
        const viewParam = searchParams.get("view");
        setPageView(parseViewParam(viewParam));
        const statusParam = searchParams.get("status");
        if (statusParam === "completed" || statusParam === "pending") {
            setStatusFilter(statusParam);
            setPageView("orders");
        }
        if (searchParams.get("action") === "new-expense") {
            setPageView("accounting");
            setExpenseOpen(true);
            const next = new URLSearchParams(searchParams);
            next.delete("action");
            next.set("view", "accounting");
            setSearchParams(next, { replace: true });
        }
    }, [searchParams, setSearchParams]);

    const fetchAllData = useCallback(
        async (showRefresh = false) => {
            try {
                if (showRefresh) setIsRefreshing(true);
                const [
                    meRes,
                    profileRes,
                    ordersRes,
                    accRes,
                    settingsRes,
                    gwRes,
                    linksRes,
                ] = await Promise.allSettled([
                    authApi.getCurrentUser(),
                    businessProfileApi.get(),
                    ordersApi.list(),
                    accountingApi.getSummary(),
                    paymentsSettingsApi.get(),
                    paymentLinksApi.getGatewayStatus(),
                    paymentLinksApi.list(),
                ]);

                if (meRes.status === "fulfilled" && meRes.value?.id) {
                    setTenantId(String(meRes.value.id));
                }
                if (profileRes.status === "fulfilled") {
                    setCurrency(
                        normalizeCurrency(profileRes.value.profile.currency)
                    );
                }
                if (ordersRes.status === "fulfilled") {
                    setOrders(ordersRes.value.orders);
                    setStats(ordersRes.value.stats);
                    setLastSyncedAt(ordersRes.value.last_synced_at);
                } else {
                    toast({
                        title: "Could not load orders",
                        variant: "destructive",
                    });
                }
                if (accRes.status === "fulfilled") {
                    setExpenses(accRes.value.expenses);
                    setAccountingSummary(accRes.value.summary);
                }
                if (settingsRes.status === "fulfilled") {
                    setPaymentDraft(settingsRes.value.payment_methods);
                }
                if (gwRes.status === "fulfilled") {
                    setGatewayStatus(gwRes.value);
                }
                if (linksRes.status === "fulfilled") {
                    setPaymentLinks(linksRes.value);
                }
            } finally {
                setIsLoading(false);
                setIsRefreshing(false);
            }
        },
        [toast]
    );

    useEffect(() => {
        fetchAllData();
    }, [fetchAllData]);

    useEffect(() => {
        const handleWorkspaceUpdated = () => {
            businessProfileApi
                .get()
                .then((bp) => setCurrency(normalizeCurrency(bp.profile.currency)))
                .catch(() => {});
        };
        window.addEventListener("merchanthq:workspace-updated", handleWorkspaceUpdated);
        return () =>
            window.removeEventListener("merchanthq:workspace-updated", handleWorkspaceUpdated);
    }, []);

    useEffect(() => {
        if (!recordOpen || catalogItems.length > 0) return;
        whatsappOrdersApi
            .getWorkspace()
            .then((ws) => {
                const available = ws.inventory.filter(
                    (i) => i.stock_policy !== "discontinue"
                );
                setCatalogItems(available);
                if (available.length > 0) {
                    setPickerItemId((prev) => prev || available[0].id);
                }
            })
            .catch(() => {});
    }, [recordOpen, catalogItems.length]);

    const filteredOrders = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return orders.filter((order) => {
            const normalizedStatus = order.status.toLowerCase();
            if (statusFilter !== "all" && normalizedStatus !== statusFilter) {
                return false;
            }
            if (
                methodFilter !== "all" &&
                order.method.toLowerCase() !== methodFilter.toLowerCase()
            ) {
                return false;
            }
            const stage = order.fulfillment_status || "new";
            if (fulfillmentFilter !== "all" && stage !== fulfillmentFilter) {
                return false;
            }
            if (!q) return true;
            return (
                order.id.toLowerCase().includes(q) ||
                order.customer.toLowerCase().includes(q) ||
                order.method.toLowerCase().includes(q) ||
                (order.phone || "").toLowerCase().includes(q) ||
                (order.location || "").toLowerCase().includes(q) ||
                (order.items_summary || "").toLowerCase().includes(q) ||
                (order.invoice_id || "").toLowerCase().includes(q)
            );
        });
    }, [orders, searchQuery, statusFilter, methodFilter, fulfillmentFilter]);

    const filteredExpenses = useMemo(() => {
        const q = expenseSearch.trim().toLowerCase();
        return expenses.filter((exp) => {
            if (
                expenseCategoryFilter !== "all" &&
                exp.category !== expenseCategoryFilter
            ) {
                return false;
            }
            if (!q) return true;
            return (
                exp.description.toLowerCase().includes(q) ||
                exp.category.toLowerCase().includes(q) ||
                exp.method.toLowerCase().includes(q)
            );
        });
    }, [expenses, expenseSearch, expenseCategoryFilter]);

    const filteredExpensesTotal = useMemo(
        () => filteredExpenses.reduce((sum, exp) => sum + exp.amount, 0),
        [filteredExpenses]
    );

    const handleAddCatalogLineToOrder = () => {
        const sku = catalogItems.find((i) => i.id === pickerItemId);
        const qty = Number(pickerQty);
        if (!sku || !Number.isFinite(qty) || qty <= 0) return;
        const cleanQty = Math.round(qty * 1000) / 1000;
        setPickedLines((prev) => {
            const existing = prev.find((l) => l.item_id === sku.id);
            const next = existing
                ? prev.map((l) =>
                      l.item_id === sku.id
                          ? {
                                ...l,
                                qty: Math.round((l.qty + cleanQty) * 1000) / 1000,
                                line_total: Math.round(
                                    (l.qty + cleanQty) * sku.price
                                ),
                            }
                          : l
                  )
                : [
                      ...prev,
                      {
                          item_id: sku.id,
                          name: sku.name,
                          unit: sku.unit,
                          qty: cleanQty,
                          unit_price: sku.price,
                          line_total: Math.round(cleanQty * sku.price),
                      },
                  ];
            const totalNpr = next.reduce((sum, l) => sum + l.line_total, 0);
            setOrderAmount(String(totalNpr));
            setOrderItemsSummary(
                next.map((l) => `${l.qty}${l.unit} ${l.name}`).join(", ")
            );
            return next;
        });
        setPickerQty("1");
    };

    const handleRemovePickedLine = (itemId: string) => {
        setPickedLines((prev) => {
            const next = prev.filter((l) => l.item_id !== itemId);
            if (next.length > 0) {
                setOrderAmount(
                    String(next.reduce((sum, l) => sum + l.line_total, 0))
                );
                setOrderItemsSummary(
                    next.map((l) => `${l.qty}${l.unit} ${l.name}`).join(", ")
                );
            } else {
                setOrderAmount("");
                setOrderItemsSummary("");
            }
            return next;
        });
    };

    const handleRecordOrder = async (e: FormEvent) => {
        e.preventDefault();
        const numericAmount = Number(orderAmount);
        if (
            !customerName.trim() ||
            !Number.isFinite(numericAmount) ||
            numericAmount <= 0
        ) {
            toast({
                title: "Check order details",
                description: `Enter a customer name and a valid ${currency} amount.`,
                variant: "destructive",
            });
            return;
        }
        setSubmittingOrder(true);
        try {
            await ordersApi.create({
                customer: customerName.trim(),
                amount: numericAmount,
                method: paymentMethod,
                status: orderStatus,
                fulfillment_status: orderFulfillment,
                phone: orderPhone.trim() || undefined,
                location: orderLocation.trim() || undefined,
                items_summary: orderItemsSummary.trim() || undefined,
                items: pickedLines.length > 0 ? pickedLines : undefined,
            });
            toast({
                title: "Order recorded",
                description: `${customerName.trim()} — ${formatMoney(numericAmount, currency)}`,
            });
            setCustomerName("");
            setOrderPhone("");
            setOrderLocation("");
            setOrderItemsSummary("");
            setOrderAmount("");
            setOrderFulfillment("new");
            setPickedLines([]);
            setRecordOpen(false);
            await fetchAllData();
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
        } catch {
            toast({
                title: "Could not save order",
                description: "Please try again.",
                variant: "destructive",
            });
        } finally {
            setSubmittingOrder(false);
        }
    };

    const handleToggleStatus = async (orderId: string) => {
        setTogglingId(orderId);
        try {
            const updated = await ordersApi.toggle(orderId);
            setActiveOrderInvoice((prev) =>
                prev && prev.id === orderId ? updated : prev
            );
            await fetchAllData();
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: `Order ${updated.id} marked ${updated.status}`,
            });
        } catch {
            toast({
                title: "Update failed",
                description: "Could not change order status.",
                variant: "destructive",
            });
        } finally {
            setTogglingId(null);
        }
    };

    const handleUpdateFulfillment = async (
        orderId: string,
        stage: OrderFulfillmentStatus
    ) => {
        setUpdatingFulfillmentId(orderId);
        try {
            const updated = await ordersApi.update(orderId, {
                fulfillment_status: stage,
            });
            setOrders((prev) =>
                prev.map((o) => (o.id === orderId ? updated : o))
            );
            setActiveOrderInvoice((prev) =>
                prev && prev.id === orderId ? updated : prev
            );
            toast({
                title: `Order ${orderId} marked ${stage}`,
            });
        } catch {
            toast({
                title: "Could not update fulfillment stage",
                variant: "destructive",
            });
        } finally {
            setUpdatingFulfillmentId(null);
        }
    };

    const handleConfirmDeleteOrder = async () => {
        if (!deleteTargetOrder) return;
        const target = deleteTargetOrder;
        setDeletingOrderId(target.id);
        try {
            await ordersApi.remove(target.id);
            setDeleteTargetOrder(null);
            if (activeOrderInvoice?.id === target.id) {
                setActiveOrderInvoice(null);
            }
            await fetchAllData();
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: `Order ${target.id} removed`,
            });
        } catch {
            toast({
                title: "Could not delete order",
                variant: "destructive",
            });
        } finally {
            setDeletingOrderId(null);
        }
    };

    const handleCopyOrderInvoice = async (order: OrderItem) => {
        const linesText =
            order.items && order.items.length > 0
                ? order.items
                      .map(
                          (i) =>
                              `• ${i.qty}${i.unit} ${i.name} — ${formatMoney(i.line_total, currency)}`
                      )
                      .join("\n")
                : order.items_summary || "Manual order entry";
        const discountLine =
            order.discount_amount && order.discount_amount > 0
                ? `\nSubtotal: ${formatMoney(order.subtotal ?? order.amount + order.discount_amount, currency)}\nDiscount${order.discount_code ? ` (${order.discount_code})` : ""}: -${formatMoney(order.discount_amount, currency)}`
                : "";
        const text = `Invoice ${order.invoice_id || order.id}\nCustomer: ${order.customer}${order.phone ? ` (${order.phone})` : ""}${order.location ? `\nDelivery: ${order.location}` : ""}\n${linesText}${discountLine}\nTotal: ${formatDisplayAmountWithCurrency(order.amount_display, order.amount, currency)} (${order.method} · ${order.status})`;
        try {
            await navigator.clipboard.writeText(text);
            toast({ title: `Invoice ${order.invoice_id || order.id} copied` });
        } catch {
            toast({
                title: "Could not copy invoice",
                variant: "destructive",
            });
        }
    };

    const handleExportOrdersCsv = () => {
        if (exportingOrdersCsv) return;
        setExportingOrdersCsv(true);
        try {
            const headers = [
                "Order ID",
                "Invoice ID",
                "Date",
                "Customer",
                "Phone",
                "Location",
                "Items",
                "Method",
                `Total ${currency}`,
                "Status",
                "Fulfillment",
            ];
            const rows = filteredOrders.map((o) => [
                o.id,
                o.invoice_id || "",
                o.date,
                o.customer,
                o.phone || "",
                o.location || "",
                o.items_summary || "",
                o.method,
                String(o.amount),
                o.status,
                o.fulfillment_status || "new",
            ]);
            const csv = [headers, ...rows]
                .map((row) =>
                    row
                        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
                        .join(",")
                )
                .join("\n");
            const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `merchanthq-orders-${new Date().toISOString().slice(0, 10)}.csv`;
            link.click();
            URL.revokeObjectURL(url);
            toast({
                title: "Orders CSV downloaded",
                description: `Exported ${filteredOrders.length} orders.`,
            });
        } finally {
            setExportingOrdersCsv(false);
        }
    };

    const handleRecordExpense = async (e: FormEvent) => {
        e.preventDefault();
        const numericAmount = Number(expAmount);
        if (
            !expDescription.trim() ||
            !Number.isFinite(numericAmount) ||
            numericAmount <= 0
        ) {
            toast({
                title: "Check expense details",
                description: `Enter a description and positive ${currency} amount.`,
                variant: "destructive",
            });
            return;
        }
        setSubmittingExpense(true);
        try {
            await accountingApi.createExpense({
                description: expDescription.trim(),
                category: expCategory,
                amount: numericAmount,
                method: expMethod,
            });
            toast({
                title: "Expense recorded",
                description: `${expDescription.trim()} — ${formatMoney(numericAmount, currency)}`,
            });
            setExpDescription("");
            setExpAmount("");
            setExpenseOpen(false);
            await fetchAllData();
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
        } catch {
            toast({
                title: "Could not save expense",
                variant: "destructive",
            });
        } finally {
            setSubmittingExpense(false);
        }
    };

    const handleDeleteExpense = async (expenseId: string) => {
        setDeletingExpenseId(expenseId);
        try {
            await accountingApi.deleteExpense(expenseId);
            await fetchAllData();
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({ title: "Expense entry removed" });
        } catch {
            toast({
                title: "Delete failed",
                description: "Could not delete this expense entry.",
                variant: "destructive",
            });
        } finally {
            setDeletingExpenseId(null);
        }
    };

    const handleExportBookkeepingCsv = async () => {
        if (exportingPnlCsv) return;
        setExportingPnlCsv(true);
        try {
            const blob = await accountingApi.downloadCsv();
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `merchanthq-bookkeeping-${new Date().toISOString().slice(0, 10)}.csv`;
            link.click();
            URL.revokeObjectURL(url);
            toast({
                title: "P&L statement downloaded",
                description:
                    "Includes revenue, operating expenses, VAT estimate, and net profit.",
            });
        } catch {
            toast({
                title: "Export failed",
                description: "Could not download P&L CSV.",
                variant: "destructive",
            });
        } finally {
            setExportingPnlCsv(false);
        }
    };

    const handleTogglePaymentMethod = (
        key: "cod_enabled" | "esewa_enabled" | "khalti_enabled",
        checked: boolean
    ) => {
        const next = { ...paymentDraft, [key]: checked };
        if (!next.cod_enabled && !next.esewa_enabled && !next.khalti_enabled) {
            toast({
                title: "At least one method required",
                description:
                    "Keep Cash on Delivery, eSewa, or Khalti active for WhatsApp orders.",
                variant: "destructive",
            });
            return;
        }
        setPaymentDraft(next);
    };

    const handleQrUpload = (
        provider: "esewa" | "khalti",
        e: ChangeEvent<HTMLInputElement>
    ) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > 1_500_000) {
            toast({
                title: "QR image too large",
                description: "Please upload an image under 1.5 MB.",
                variant: "destructive",
            });
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            const result = typeof reader.result === "string" ? reader.result : "";
            if (!result.startsWith("data:image/")) return;
            setPaymentDraft((prev) =>
                provider === "esewa"
                    ? { ...prev, esewa_qr_image_url: result }
                    : { ...prev, khalti_qr_image_url: result }
            );
        };
        reader.readAsDataURL(file);
        e.target.value = "";
    };

    const handleSavePaymentSettings = async () => {
        if (savingPaymentSettings) return;
        if (
            !paymentDraft.cod_enabled &&
            !paymentDraft.esewa_enabled &&
            !paymentDraft.khalti_enabled
        ) {
            toast({
                title: "Enable at least one payment method",
                variant: "destructive",
            });
            return;
        }
        setSavingPaymentSettings(true);
        try {
            const updated = await paymentsSettingsApi.update({
                cod_enabled: paymentDraft.cod_enabled,
                esewa_enabled: paymentDraft.esewa_enabled,
                esewa_account_label: paymentDraft.esewa_account_label,
                esewa_qr_image_url: paymentDraft.esewa_qr_image_url,
                khalti_enabled: paymentDraft.khalti_enabled,
                khalti_account_label: paymentDraft.khalti_account_label,
                khalti_qr_image_url: paymentDraft.khalti_qr_image_url,
            });
            setPaymentDraft(updated.payment_methods);
            setQrCacheBust(Date.now());
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: "WhatsApp payment settings saved",
                description: `Active options: ${updated.active_methods.join(", ")}`,
            });
        } catch {
            toast({
                title: "Could not save payment settings",
                description: "Please check your inputs and try again.",
                variant: "destructive",
            });
        } finally {
            setSavingPaymentSettings(false);
        }
    };

    const latestLinkByOrderId = useMemo(() => {
        const map = new Map<string, PaymentLinkItem>();
        for (const link of paymentLinks) {
            if (!link.order_id || map.has(link.order_id)) continue;
            map.set(link.order_id, link);
        }
        return map;
    }, [paymentLinks]);

    const handleCreateOrderPaymentLink = async (
        order: OrderItem,
        provider: "esewa" | "khalti"
    ) => {
        if (creatingLinkOrderId) return;
        setCreatingLinkOrderId(order.id);
        try {
            const { link, pay_url } = await paymentLinksApi.create({
                provider,
                order_id: order.id,
            });
            setPaymentLinks((prev) => [link, ...prev]);
            try {
                await navigator.clipboard.writeText(pay_url);
            } catch {
                // Ignore clipboard errors
            }
            toast({
                title: `${provider === "khalti" ? "Khalti" : "eSewa"} pay link copied`,
                description:
                    "Send this link to the customer. Payment auto-confirms even if paid from another phone.",
            });
        } catch (err) {
            toast({
                title: "Could not create payment link",
                description:
                    err instanceof Error ? err.message : "Please try again.",
                variant: "destructive",
            });
        } finally {
            setCreatingLinkOrderId(null);
        }
    };

    const handleVerifyPaymentLink = async (linkId: string) => {
        if (verifyingLinkId) return;
        setVerifyingLinkId(linkId);
        try {
            const res = await paymentLinksApi.verify(linkId);
            await fetchAllData();
            toast({
                title:
                    res.outcome === "paid" || res.outcome === "already_paid"
                        ? "Payment verified"
                        : res.outcome === "amount_mismatch"
                          ? "Amount mismatch flagged"
                          : "Payment status checked",
                description: res.reason,
                variant:
                    res.outcome === "amount_mismatch" ? "destructive" : "default",
            });
        } catch {
            toast({
                title: "Could not check payment status",
                variant: "destructive",
            });
        } finally {
            setVerifyingLinkId(null);
        }
    };

    const formatDate = (dateStr: string) => {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        return d.toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
        });
    };

    const esewaPreviewSrc =
        paymentDraft.esewa_qr_image_url ||
        (tenantId
            ? `/api/v1/payments/qr/${tenantId}/esewa?v=${qrCacheBust}`
            : "");
    const khaltiPreviewSrc =
        paymentDraft.khalti_qr_image_url ||
        (tenantId
            ? `/api/v1/payments/qr/${tenantId}/khalti?v=${qrCacheBust}`
            : "");

    return (
        <div className="flex h-screen w-full bg-background">
            <ChatSidebar currentPath="/chat/payments" />

            <main className="flex-1 overflow-y-auto px-4 py-4 pt-16 pb-24 md:p-8 md:pb-8 print:hidden">
                <div className="max-w-5xl mx-auto space-y-5">
                    {/* Calm Header + Single-Row Tabs */}
                    <div className="flex flex-col gap-3">
                        <div className="flex items-center justify-between gap-3">
                            <h1 className="text-2xl font-bold tracking-tight text-foreground">
                                Bills
                            </h1>

                            <div className="flex items-center gap-2 shrink-0">
                                {pageView === "orders" && (
                                    <>
                                        <Button
                                            variant="outline"
                                            size="icon"
                                            onClick={handleExportOrdersCsv}
                                            disabled={exportingOrdersCsv}
                                            aria-label="Export CSV"
                                            title="Export CSV"
                                            className="bg-card border-border h-9 w-9"
                                        >
                                            {exportingOrdersCsv ? (
                                                <Loader2 className="w-4 h-4 animate-spin" />
                                            ) : (
                                                <Download className="w-4 h-4 text-muted-foreground" />
                                            )}
                                        </Button>
                                        <Button
                                            size="sm"
                                            onClick={() => setRecordOpen(true)}
                                            className="whitespace-nowrap h-9 px-3.5"
                                        >
                                            <Plus className="w-4 h-4 mr-1" />
                                            New Bill
                                        </Button>
                                    </>
                                )}

                                {pageView === "accounting" && (
                                    <>
                                        <Button
                                            variant="outline"
                                            size="icon"
                                            onClick={handleExportBookkeepingCsv}
                                            disabled={exportingPnlCsv}
                                            aria-label="Export P&L CSV"
                                            title="Export P&L CSV"
                                            className="bg-card border-border h-9 w-9"
                                        >
                                            {exportingPnlCsv ? (
                                                <Loader2 className="w-4 h-4 animate-spin" />
                                            ) : (
                                                <Calculator className="w-4 h-4 text-muted-foreground" />
                                            )}
                                        </Button>
                                        <Button
                                            size="sm"
                                            onClick={() => setExpenseOpen(true)}
                                            className="whitespace-nowrap h-9 px-3.5"
                                        >
                                            <Plus className="w-4 h-4 mr-1" />
                                            Add Expense
                                        </Button>
                                    </>
                                )}

                                {pageView === "payments" && (
                                    <Button
                                        size="sm"
                                        onClick={handleSavePaymentSettings}
                                        disabled={savingPaymentSettings}
                                        className="whitespace-nowrap h-9 px-3.5"
                                    >
                                        {savingPaymentSettings ? (
                                            <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                                        ) : (
                                            <CheckCircle2 className="w-4 h-4 mr-1" />
                                        )}
                                        {savingPaymentSettings ? "Saving..." : "Save QR"}
                                    </Button>
                                )}
                            </div>
                        </div>

                        <div
                            role="tablist"
                            aria-label="Bills sections"
                            className="grid grid-cols-3 sm:inline-flex sm:w-fit items-center gap-1 p-1 bg-secondary rounded-xl"
                        >
                            {(
                                [
                                    { id: "orders", label: "Orders" },
                                    { id: "accounting", label: "Profit & Loss" },
                                    { id: "payments", label: "QR Setup" },
                                ] as const
                            ).map((tab) => (
                                <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={pageView === tab.id}
                                    onClick={() => handleViewChange(tab.id)}
                                    className={cn(
                                        "px-3 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap",
                                        pageView === tab.id
                                            ? "bg-card text-foreground shadow-sm"
                                            : "text-muted-foreground hover:text-foreground"
                                    )}
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {isLoading ? (
                        <div className="flex items-center justify-center py-24 text-muted-foreground gap-2">
                            <Loader2 className="w-5 h-5 animate-spin text-primary" />
                            <span>Loading bills...</span>
                        </div>
                    ) : pageView === "orders" ? (
                        <div className="space-y-5">
                            {/* Simple 3-Number Summary */}
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                                <div className="rounded-xl bg-card border border-border p-4">
                                    <p className="text-xs font-medium text-muted-foreground">
                                        Sales Collected
                                    </p>
                                    <p className="text-xl sm:text-2xl font-bold text-foreground mt-1.5 font-mono tabular-nums">
                                        {formatMoney(stats.total_revenue, currency)}
                                    </p>
                                </div>
                                <div className="rounded-xl bg-card border border-border p-4">
                                    <p className="text-xs font-medium text-muted-foreground">
                                        Paid Bills
                                    </p>
                                    <p className="text-xl sm:text-2xl font-bold text-primary mt-1.5 font-mono tabular-nums">
                                        {stats.completed_count}
                                    </p>
                                </div>
                                <div className="col-span-2 sm:col-span-1 rounded-xl bg-card border border-border p-4">
                                    <p className="text-xs font-medium text-muted-foreground">
                                        Pending / Udhaaro
                                    </p>
                                    <p className="text-xl sm:text-2xl font-bold text-amber-700 mt-1.5 font-mono tabular-nums">
                                        {formatMoney(
                                            accountingSummary.pending_revenue_npr,
                                            currency
                                        )}
                                    </p>
                                    <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                                        {stats.pending_count} awaiting payment
                                    </p>
                                </div>
                            </div>

                            {/* Orders Ledger Table */}
                            <div className="rounded-xl bg-white border border-slate-200/80 overflow-hidden">
                                <div className="p-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                                            {(
                                                [
                                                    { key: "all", label: "All" },
                                                    {
                                                        key: "completed",
                                                        label: "Completed",
                                                    },
                                                    {
                                                        key: "pending",
                                                        label: "Pending",
                                                    },
                                                ] as const
                                            ).map((f) => (
                                                <button
                                                    key={f.key}
                                                    type="button"
                                                    onClick={() =>
                                                        setStatusFilter(f.key)
                                                    }
                                                    className={cn(
                                                        "px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap",
                                                        statusFilter === f.key
                                                            ? "bg-white text-slate-900 shadow-sm"
                                                            : "text-slate-600 hover:text-slate-900"
                                                    )}
                                                >
                                                    {f.label}
                                                </button>
                                            ))}
                                        </div>

                                        <Select
                                            value={fulfillmentFilter}
                                            onValueChange={(v) =>
                                                setFulfillmentFilter(
                                                    v as FulfillmentFilter
                                                )
                                            }
                                        >
                                            <SelectTrigger
                                                aria-label="Filter by fulfillment stage"
                                                className="h-8 flex-1 sm:flex-none sm:w-36 text-xs bg-slate-50 border-slate-200"
                                            >
                                                <SelectValue placeholder="All stages" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="all">
                                                    All stages
                                                </SelectItem>
                                                {FULFILLMENT_STAGES.map((s) => (
                                                    <SelectItem
                                                        key={s.value}
                                                        value={s.value}
                                                    >
                                                        {s.label}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>

                                        <Select
                                            value={methodFilter}
                                            onValueChange={setMethodFilter}
                                        >
                                            <SelectTrigger
                                                aria-label="Filter by payment method"
                                                className="h-8 flex-1 sm:flex-none sm:w-36 text-xs bg-slate-50 border-slate-200"
                                            >
                                                <SelectValue placeholder="All methods" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="all">
                                                    All methods
                                                </SelectItem>
                                                <SelectItem value="COD">
                                                    COD
                                                </SelectItem>
                                                <SelectItem value="eSewa">
                                                    eSewa
                                                </SelectItem>
                                                <SelectItem value="Khalti">
                                                    Khalti
                                                </SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>

                                    <div className="relative w-full lg:w-64">
                                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                                        <Input
                                            value={searchQuery}
                                            onChange={(e) =>
                                                setSearchQuery(e.target.value)
                                            }
                                            placeholder="Search ID, customer, item..."
                                            aria-label="Search orders"
                                            className="pl-8 h-8 text-xs bg-slate-50 border-slate-200"
                                        />
                                    </div>
                                </div>

                                {/* Mobile Card List (390px zero-overflow layout) */}
                                <div className="md:hidden divide-y divide-slate-100">
                                    {filteredOrders.length === 0 ? (
                                        <div className="py-10 px-4 text-center text-sm text-slate-500">
                                            No orders match the current filters.
                                        </div>
                                    ) : (
                                        filteredOrders.map((order) => {
                                            const isCompleted =
                                                order.status.toLowerCase() ===
                                                "completed";
                                            const isCancelled =
                                                order.status.toLowerCase() ===
                                                "cancelled";
                                            const stageValue: OrderFulfillmentStatus =
                                                order.fulfillment_status ||
                                                "new";
                                            const stageMeta =
                                                FULFILLMENT_STAGES.find(
                                                    (s) =>
                                                        s.value === stageValue
                                                ) || FULFILLMENT_STAGES[0];
                                            const latestLink =
                                                latestLinkByOrderId.get(
                                                    order.id
                                                );
                                            const preferredProvider:
                                                | "esewa"
                                                | "khalti" =
                                                order.method
                                                    .toLowerCase()
                                                    .includes("khalti")
                                                    ? "khalti"
                                                    : "esewa";

                                            return (
                                                <div
                                                    key={order.id}
                                                    className="p-4 space-y-3"
                                                >
                                                    <div className="flex items-start justify-between gap-3">
                                                        <div className="min-w-0">
                                                            <p className="font-semibold text-sm text-slate-900 truncate">
                                                                {order.customer}
                                                            </p>
                                                            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                                                {order.method} ·{" "}
                                                                {formatDate(
                                                                    order.date
                                                                )}
                                                                {order.phone
                                                                    ? ` · ${order.phone}`
                                                                    : ""}
                                                            </p>
                                                            {order.items_summary && (
                                                                <p className="text-xs text-slate-600 mt-1 line-clamp-2">
                                                                    {
                                                                        order.items_summary
                                                                    }
                                                                </p>
                                                            )}
                                                        </div>
                                                        <div className="text-right shrink-0">
                                                            <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                                                                {formatDisplayAmountWithCurrency(
                                                                    order.amount_display,
                                                                    order.amount,
                                                                    currency
                                                                )}
                                                            </p>
                                                            <button
                                                                type="button"
                                                                disabled={
                                                                    togglingId ===
                                                                        order.id ||
                                                                    isCancelled
                                                                }
                                                                onClick={() =>
                                                                    handleToggleStatus(
                                                                        order.id
                                                                    )
                                                                }
                                                                className={cn(
                                                                    "mt-1 inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md border",
                                                                    isCompleted
                                                                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                                                        : isCancelled
                                                                          ? "border-rose-200 bg-rose-50 text-rose-700"
                                                                          : "border-amber-200 bg-amber-50 text-amber-800"
                                                                )}
                                                            >
                                                                {isCompleted
                                                                    ? "Paid"
                                                                    : isCancelled
                                                                      ? "Cancelled"
                                                                      : "Pending"}
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {order.payment_flag ===
                                                        "amount_mismatch" && (
                                                        <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 flex items-start gap-2 text-xs text-rose-800">
                                                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                                            <span>
                                                                {order.payment_flag_reason ||
                                                                    "Amount mismatch — please verify manually before confirming."}
                                                            </span>
                                                        </div>
                                                    )}

                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <Select
                                                            value={stageValue}
                                                            disabled={
                                                                updatingFulfillmentId ===
                                                                order.id
                                                            }
                                                            onValueChange={(
                                                                val
                                                            ) =>
                                                                handleUpdateFulfillment(
                                                                    order.id,
                                                                    val as OrderFulfillmentStatus
                                                                )
                                                            }
                                                        >
                                                            <SelectTrigger
                                                                aria-label={`Fulfillment stage for ${order.id}`}
                                                                className={cn(
                                                                    "h-8 flex-1 min-w-[110px] text-xs font-medium",
                                                                    stageMeta.tone
                                                                )}
                                                            >
                                                                <SelectValue />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                {FULFILLMENT_STAGES.map(
                                                                    (st) => (
                                                                        <SelectItem
                                                                            key={
                                                                                st.value
                                                                            }
                                                                            value={
                                                                                st.value
                                                                            }
                                                                        >
                                                                            {
                                                                                st.label
                                                                            }
                                                                        </SelectItem>
                                                                    )
                                                                )}
                                                            </SelectContent>
                                                        </Select>

                                                        {!isCompleted &&
                                                            !isCancelled &&
                                                            (latestLink &&
                                                            latestLink.status ===
                                                                "pending" ? (
                                                                <Button
                                                                    type="button"
                                                                    variant="outline"
                                                                    size="sm"
                                                                    disabled={
                                                                        verifyingLinkId ===
                                                                        latestLink.id
                                                                    }
                                                                    onClick={() =>
                                                                        void handleVerifyPaymentLink(
                                                                            latestLink.id
                                                                        )
                                                                    }
                                                                    className="h-8 text-xs gap-1 px-2.5 bg-white"
                                                                >
                                                                    <RefreshCw
                                                                        className={cn(
                                                                            "w-3 h-3",
                                                                            verifyingLinkId ===
                                                                                latestLink.id &&
                                                                                "animate-spin"
                                                                        )}
                                                                    />
                                                                    Check
                                                                </Button>
                                                            ) : (
                                                                <Button
                                                                    type="button"
                                                                    variant="outline"
                                                                    size="sm"
                                                                    disabled={
                                                                        creatingLinkOrderId ===
                                                                        order.id
                                                                    }
                                                                    onClick={() =>
                                                                        void handleCreateOrderPaymentLink(
                                                                            order,
                                                                            preferredProvider
                                                                        )
                                                                    }
                                                                    className="h-8 text-xs gap-1 px-2.5 bg-white"
                                                                >
                                                                    <Link2 className="w-3 h-3 text-emerald-700" />
                                                                    Pay link
                                                                </Button>
                                                            ))}

                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="icon"
                                                            onClick={() =>
                                                                setActiveOrderInvoice(
                                                                    order
                                                                )
                                                            }
                                                            aria-label={`View invoice for ${order.id}`}
                                                            className="h-8 w-8 text-slate-600"
                                                        >
                                                            <FileText className="w-4 h-4" />
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="icon"
                                                            onClick={() =>
                                                                setDeleteTargetOrder(
                                                                    order
                                                                )
                                                            }
                                                            aria-label={`Delete order ${order.id}`}
                                                            className="h-8 w-8 text-slate-400 hover:text-rose-600"
                                                        >
                                                            <Trash2 className="w-4 h-4" />
                                                        </Button>
                                                    </div>
                                                </div>
                                            );
                                        })
                                    )}
                                </div>

                                <div className="hidden md:block overflow-x-auto">
                                    <Table>
                                        <TableHeader>
                                            <TableRow className="bg-slate-50/60">
                                                <TableHead>Order</TableHead>
                                                <TableHead>Customer</TableHead>
                                                <TableHead>Items</TableHead>
                                                <TableHead>Method</TableHead>
                                                <TableHead>Stage</TableHead>
                                                <TableHead className="text-right">
                                                    Status
                                                </TableHead>
                                                <TableHead className="text-right">
                                                    Amount
                                                </TableHead>
                                                <TableHead className="text-right">
                                                    Actions
                                                </TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {filteredOrders.length === 0 ? (
                                                <TableRow>
                                                    <TableCell
                                                        colSpan={8}
                                                        className="py-12 text-center text-sm text-slate-500"
                                                    >
                                                        No orders match the current filters.
                                                    </TableCell>
                                                </TableRow>
                                            ) : (
                                                filteredOrders.map((order) => {
                                                    const isCompleted =
                                                        order.status.toLowerCase() ===
                                                        "completed";
                                                    const isCancelled =
                                                        order.status.toLowerCase() ===
                                                        "cancelled";
                                                    const stageValue: OrderFulfillmentStatus =
                                                        order.fulfillment_status ||
                                                        "new";
                                                    const stageMeta =
                                                        FULFILLMENT_STAGES.find(
                                                            (s) =>
                                                                s.value ===
                                                                stageValue
                                                        ) ||
                                                        FULFILLMENT_STAGES[0];

                                                    return (
                                                        <TableRow key={order.id}>
                                                            <TableCell className="whitespace-nowrap">
                                                                <p className="font-mono text-xs font-medium text-slate-700 whitespace-nowrap">
                                                                    {order.id}
                                                                </p>
                                                                <p className="text-[11px] text-slate-400 whitespace-nowrap">
                                                                    {order.invoice_id
                                                                        ? `${order.invoice_id} · `
                                                                        : ""}
                                                                    {formatDate(
                                                                        order.date
                                                                    )}
                                                                </p>
                                                            </TableCell>
                                                            <TableCell>
                                                                <p className="font-medium text-sm text-slate-900">
                                                                    {order.customer}
                                                                </p>
                                                                {(order.phone ||
                                                                    order.location) && (
                                                                    <p className="text-xs text-slate-500 truncate max-w-[200px]">
                                                                        {[
                                                                            order.phone,
                                                                            order.location,
                                                                        ]
                                                                            .filter(
                                                                                Boolean
                                                                            )
                                                                            .join(
                                                                                " · "
                                                                            )}
                                                                    </p>
                                                                )}
                                                            </TableCell>
                                                            <TableCell className="text-xs text-slate-600 max-w-[220px] truncate">
                                                                {order.items_summary ||
                                                                    "—"}
                                                            </TableCell>
                                                            <TableCell className="text-xs font-medium text-slate-700 whitespace-nowrap">
                                                                {order.method}
                                                            </TableCell>
                                                            <TableCell>
                                                                <Select
                                                                    value={
                                                                        stageValue
                                                                    }
                                                                    disabled={
                                                                        updatingFulfillmentId ===
                                                                        order.id
                                                                    }
                                                                    onValueChange={(
                                                                        val
                                                                    ) =>
                                                                        handleUpdateFulfillment(
                                                                            order.id,
                                                                            val as OrderFulfillmentStatus
                                                                        )
                                                                    }
                                                                >
                                                                    <SelectTrigger
                                                                        aria-label={`Fulfillment stage for ${order.id}`}
                                                                        className={cn(
                                                                            "h-7 w-28 text-xs font-medium",
                                                                            stageMeta.tone
                                                                        )}
                                                                    >
                                                                        <SelectValue />
                                                                    </SelectTrigger>
                                                                    <SelectContent>
                                                                        {FULFILLMENT_STAGES.map(
                                                                            (
                                                                                st
                                                                            ) => (
                                                                                <SelectItem
                                                                                    key={
                                                                                        st.value
                                                                                    }
                                                                                    value={
                                                                                        st.value
                                                                                    }
                                                                                >
                                                                                    {
                                                                                        st.label
                                                                                    }
                                                                                </SelectItem>
                                                                            )
                                                                        )}
                                                                    </SelectContent>
                                                                </Select>
                                                            </TableCell>
                                                            <TableCell className="text-right">
                                                                <button
                                                                    type="button"
                                                                    disabled={
                                                                        togglingId ===
                                                                        order.id ||
                                                                        isCancelled
                                                                    }
                                                                    onClick={() =>
                                                                        handleToggleStatus(
                                                                            order.id
                                                                        )
                                                                    }
                                                                    aria-label={`Toggle status for ${order.id}`}
                                                                    className={cn(
                                                                        "inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md border transition-colors whitespace-nowrap disabled:opacity-60",
                                                                        isCompleted
                                                                            ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                                                            : isCancelled
                                                                              ? "border-rose-200 bg-rose-50 text-rose-700"
                                                                              : "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
                                                                    )}
                                                                >
                                                                    {togglingId ===
                                                                    order.id ? (
                                                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                                    ) : isCompleted ? (
                                                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                                                    ) : isCancelled ? (
                                                                        <XCircle className="w-3.5 h-3.5" />
                                                                    ) : (
                                                                        <Clock className="w-3.5 h-3.5" />
                                                                    )}
                                                                    {order.status}
                                                                </button>
                                                            </TableCell>
                                                            <TableCell className="text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                                                                <div>
                                                                    {formatDisplayAmountWithCurrency(
                                                                        order.amount_display,
                                                                        order.amount,
                                                                        currency
                                                                    )}
                                                                </div>
                                                                {order.payment_flag ===
                                                                    "amount_mismatch" && (
                                                                    <p className="text-[10px] font-sans font-medium text-rose-700 mt-0.5 inline-flex items-center gap-1">
                                                                        <AlertTriangle className="w-3 h-3" />
                                                                        Mismatch
                                                                    </p>
                                                                )}
                                                            </TableCell>
                                                            <TableCell className="text-right">
                                                                <div className="inline-flex items-center gap-1">
                                                                    {!isCompleted &&
                                                                        !isCancelled &&
                                                                        (() => {
                                                                            const latestLink =
                                                                                latestLinkByOrderId.get(
                                                                                    order.id
                                                                                );
                                                                            const preferredProvider:
                                                                                | "esewa"
                                                                                | "khalti" =
                                                                                order.method
                                                                                    .toLowerCase()
                                                                                    .includes(
                                                                                        "khalti"
                                                                                    )
                                                                                    ? "khalti"
                                                                                    : "esewa";
                                                                            if (
                                                                                latestLink &&
                                                                                latestLink.status ===
                                                                                    "pending"
                                                                            ) {
                                                                                return (
                                                                                    <Button
                                                                                        type="button"
                                                                                        variant="outline"
                                                                                        size="sm"
                                                                                        disabled={
                                                                                            verifyingLinkId ===
                                                                                            latestLink.id
                                                                                        }
                                                                                        onClick={() =>
                                                                                            void handleVerifyPaymentLink(
                                                                                                latestLink.id
                                                                                            )
                                                                                        }
                                                                                        className="h-7 px-2 text-[11px] gap-1"
                                                                                    >
                                                                                        <RefreshCw
                                                                                            className={cn(
                                                                                                "w-3 h-3",
                                                                                                verifyingLinkId ===
                                                                                                    latestLink.id &&
                                                                                                    "animate-spin"
                                                                                            )}
                                                                                        />
                                                                                        Check
                                                                                    </Button>
                                                                                );
                                                                            }
                                                                            return (
                                                                                <Button
                                                                                    type="button"
                                                                                    variant="outline"
                                                                                    size="sm"
                                                                                    disabled={
                                                                                        creatingLinkOrderId ===
                                                                                        order.id
                                                                                    }
                                                                                    onClick={() =>
                                                                                        void handleCreateOrderPaymentLink(
                                                                                            order,
                                                                                            preferredProvider
                                                                                        )
                                                                                    }
                                                                                    className="h-7 px-2 text-[11px] gap-1"
                                                                                >
                                                                                    <Link2 className="w-3 h-3 text-emerald-700" />
                                                                                    Pay link
                                                                                </Button>
                                                                            );
                                                                        })()}
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="icon"
                                                                        onClick={() =>
                                                                            setActiveOrderInvoice(
                                                                                order
                                                                            )
                                                                        }
                                                                        aria-label={`View invoice for ${order.id}`}
                                                                        title="View Invoice"
                                                                        className="h-8 w-8 text-slate-500 hover:text-emerald-700"
                                                                    >
                                                                        <FileText className="w-4 h-4" />
                                                                    </Button>
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="icon"
                                                                        onClick={() =>
                                                                            setDeleteTargetOrder(
                                                                                order
                                                                            )
                                                                        }
                                                                        aria-label={`Delete order ${order.id}`}
                                                                        title="Delete Order"
                                                                        className="h-8 w-8 text-slate-400 hover:text-rose-600"
                                                                    >
                                                                        <Trash2 className="w-4 h-4" />
                                                                    </Button>
                                                                </div>
                                                            </TableCell>
                                                        </TableRow>
                                                    );
                                                })
                                            )}
                                        </TableBody>
                                    </Table>
                                </div>
                            </div>
                        </div>
                    ) : pageView === "accounting" ? (
                        <div className="space-y-6">
                            {/* Bookkeeping P&L KPI Summary */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div className="rounded-xl bg-white border border-slate-200/80 p-5">
                                    <p className="text-xs font-medium text-slate-500">
                                        Settled Gross Revenue
                                    </p>
                                    <p className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">
                                        {formatMoney(
                                            accountingSummary.gross_revenue_npr,
                                            currency
                                        )}
                                    </p>
                                    <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
                                        {accountingSummary.settled_orders_count}{" "}
                                        settled orders ·{" "}
                                        {formatMoney(
                                            accountingSummary.pending_revenue_npr,
                                            currency
                                        )}{" "}
                                        pending
                                    </p>
                                </div>

                                <div className="rounded-xl bg-white border border-slate-200/80 p-5">
                                    <p className="text-xs font-medium text-slate-500">
                                        Operating Expenses
                                    </p>
                                    <p className="text-2xl font-bold text-rose-700 mt-2 font-mono tabular-nums">
                                        {formatMoney(
                                            accountingSummary.total_expenses_npr,
                                            currency
                                        )}
                                    </p>
                                    <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
                                        {accountingSummary.expenses_count}{" "}
                                        recorded entries
                                    </p>
                                </div>

                                <div className="rounded-xl bg-white border border-slate-200/80 p-5">
                                    <p className="text-xs font-medium text-slate-500">
                                        Net Profit
                                    </p>
                                    <p
                                        className={cn(
                                            "text-2xl font-bold mt-2 font-mono tabular-nums",
                                            accountingSummary.net_profit_npr >= 0
                                                ? "text-emerald-700"
                                                : "text-rose-700"
                                        )}
                                    >
                                        {formatMoney(
                                            accountingSummary.net_profit_npr,
                                            currency
                                        )}
                                    </p>
                                    <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
                                        {accountingSummary.profit_margin_pct}%
                                        margin · Est. 13% VAT{" "}
                                        {formatMoney(
                                            accountingSummary.estimated_vat_13_pct_npr,
                                            currency
                                        )}
                                    </p>
                                </div>
                            </div>

                            {/* Category Expense Breakdown */}
                            {accountingSummary.expense_breakdown.length > 0 && (
                                <div className="rounded-xl bg-white border border-slate-200/80 p-5">
                                    <h2 className="text-sm font-semibold text-slate-900 mb-3">
                                        Expense Breakdown by Category
                                    </h2>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                        {accountingSummary.expense_breakdown.map(
                                            (cat) => {
                                                const sharePct =
                                                    accountingSummary.total_expenses_npr >
                                                    0
                                                        ? Math.round(
                                                              (cat.total_npr /
                                                                  accountingSummary.total_expenses_npr) *
                                                                  100
                                                          )
                                                        : 0;
                                                return (
                                                    <div
                                                        key={cat.category}
                                                        className="rounded-lg border border-slate-200/70 bg-slate-50/70 px-3.5 py-2.5 flex items-center justify-between gap-2"
                                                    >
                                                        <div>
                                                            <p className="text-xs font-medium text-slate-900">
                                                                {cat.category}
                                                            </p>
                                                            <p className="text-[11px] text-slate-500 tabular-nums">
                                                                {cat.count}{" "}
                                                                {cat.count === 1
                                                                    ? "entry"
                                                                    : "entries"}{" "}
                                                                · {sharePct}%
                                                            </p>
                                                        </div>
                                                        <span className="text-xs font-semibold font-mono tabular-nums text-slate-900">
                                                            {formatMoney(
                                                                cat.total_npr,
                                                                currency
                                                            )}
                                                        </span>
                                                    </div>
                                                );
                                            }
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* Operating Expenses Ledger */}
                            <div className="rounded-xl bg-white border border-slate-200/80 overflow-hidden">
                                <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                                    <div>
                                        <h2 className="text-sm font-semibold text-slate-900">
                                            Operating Expenses Ledger
                                        </h2>
                                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                            {filteredExpenses.length}{" "}
                                            {filteredExpenses.length === 1
                                                ? "entry"
                                                : "entries"}{" "}
                                            · Subtotal{" "}
                                            {formatMoney(
                                                filteredExpensesTotal,
                                                currency
                                            )}
                                        </p>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Select
                                            value={expenseCategoryFilter}
                                            onValueChange={
                                                setExpenseCategoryFilter
                                            }
                                        >
                                            <SelectTrigger
                                                aria-label="Filter expenses by category"
                                                className="h-8 w-44 text-xs bg-slate-50 border-slate-200"
                                            >
                                                <SelectValue placeholder="All Categories" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="all">
                                                    All Categories
                                                </SelectItem>
                                                {EXPENSE_CATEGORIES.map((c) => (
                                                    <SelectItem key={c} value={c}>
                                                        {c}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <div className="relative w-full sm:w-52">
                                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                                            <Input
                                                value={expenseSearch}
                                                onChange={(e) =>
                                                    setExpenseSearch(
                                                        e.target.value
                                                    )
                                                }
                                                placeholder="Search expenses..."
                                                aria-label="Search expenses"
                                                className="pl-8 h-8 text-xs bg-slate-50 border-slate-200"
                                            />
                                        </div>
                                    </div>
                                </div>

                                {/* Mobile Expenses Card List */}
                                <div className="md:hidden divide-y divide-slate-100">
                                    {filteredExpenses.length === 0 ? (
                                        <div className="py-10 px-4 text-center text-sm text-slate-500">
                                            {expenses.length === 0
                                                ? "No expenses recorded yet."
                                                : "No expenses match this filter."}
                                        </div>
                                    ) : (
                                        filteredExpenses.map((exp) => (
                                            <div
                                                key={exp.id}
                                                className="p-4 flex items-center justify-between gap-3"
                                            >
                                                <div className="min-w-0">
                                                    <p className="font-medium text-sm text-slate-900 truncate">
                                                        {exp.description}
                                                    </p>
                                                    <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                                        {exp.category} ·{" "}
                                                        {exp.method} ·{" "}
                                                        {formatDate(exp.date)}
                                                    </p>
                                                </div>
                                                <div className="flex items-center gap-1.5 shrink-0">
                                                    <span className="font-mono text-sm font-semibold text-rose-700 tabular-nums">
                                                        {formatMoney(
                                                            exp.amount,
                                                            currency
                                                        )}
                                                    </span>
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        disabled={
                                                            deletingExpenseId ===
                                                            exp.id
                                                        }
                                                        onClick={() =>
                                                            handleDeleteExpense(
                                                                exp.id
                                                            )
                                                        }
                                                        aria-label={`Delete expense ${exp.description}`}
                                                        className="h-8 w-8 text-slate-400 hover:text-rose-600"
                                                    >
                                                        {deletingExpenseId ===
                                                        exp.id ? (
                                                            <Loader2 className="w-4 h-4 animate-spin" />
                                                        ) : (
                                                            <Trash2 className="w-4 h-4" />
                                                        )}
                                                    </Button>
                                                </div>
                                            </div>
                                        ))
                                    )}
                                </div>

                                <div className="hidden md:block overflow-x-auto">
                                <Table>
                                    <TableHeader>
                                        <TableRow className="bg-slate-50/60">
                                            <TableHead>Entry</TableHead>
                                            <TableHead>Description</TableHead>
                                            <TableHead>Category</TableHead>
                                            <TableHead>Date</TableHead>
                                            <TableHead>Method</TableHead>
                                            <TableHead className="text-right">
                                                Amount
                                            </TableHead>
                                            <TableHead className="text-right">
                                                Actions
                                            </TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {filteredExpenses.length === 0 ? (
                                            <TableRow>
                                                <TableCell
                                                    colSpan={7}
                                                    className="py-12 text-center text-sm text-slate-500"
                                                >
                                                    {expenses.length === 0
                                                        ? "No expenses recorded yet. Click Record Expense to track restock, delivery, or utility costs."
                                                        : "No expenses match this filter."}
                                                </TableCell>
                                            </TableRow>
                                        ) : (
                                            filteredExpenses.map((exp) => (
                                                <TableRow key={exp.id}>
                                                    <TableCell className="font-mono text-xs font-medium text-slate-600">
                                                        {exp.id}
                                                    </TableCell>
                                                    <TableCell className="font-medium text-slate-900">
                                                        {exp.description}
                                                    </TableCell>
                                                    <TableCell className="text-xs text-slate-600">
                                                        {exp.category}
                                                    </TableCell>
                                                    <TableCell className="text-xs text-slate-500">
                                                        {formatDate(exp.date)}
                                                    </TableCell>
                                                    <TableCell className="text-xs text-slate-600">
                                                        {exp.method}
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono tabular-nums font-medium text-rose-700">
                                                        {formatMoney(exp.amount, currency)}
                                                    </TableCell>
                                                    <TableCell className="text-right">
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            disabled={
                                                                deletingExpenseId ===
                                                                exp.id
                                                            }
                                                            onClick={() =>
                                                                handleDeleteExpense(
                                                                    exp.id
                                                                )
                                                            }
                                                            aria-label={`Delete expense ${exp.description}`}
                                                            className="h-8 w-8 text-slate-400 hover:text-rose-600"
                                                        >
                                                            {deletingExpenseId ===
                                                            exp.id ? (
                                                                <Loader2 className="w-4 h-4 animate-spin" />
                                                            ) : (
                                                                <Trash2 className="w-4 h-4" />
                                                            )}
                                                        </Button>
                                                    </TableCell>
                                                </TableRow>
                                            ))
                                        )}
                                    </TableBody>
                                </Table>
                                </div>
                            </div>
                        </div>
                    ) : (
                        /* Tab 3: WhatsApp Checkout Payment Methods (COD / eSewa QR / Khalti QR) */
                        <section className="rounded-xl bg-white border border-slate-200/80 p-5 space-y-5">
                            <div>
                                <h2 className="text-base font-semibold text-slate-900">
                                    WhatsApp Checkout Payment Methods
                                </h2>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    Toggle which payment options customers can use inside WhatsApp. When they choose eSewa or Khalti, AI sends your QR and verifies their payment screenshot before issuing an invoice.
                                </p>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                {/* Cash on Delivery */}
                                <div className="rounded-xl border border-slate-200/80 p-4 flex flex-col justify-between gap-3 bg-slate-50/40">
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                                <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center">
                                                    <Banknote className="w-4 h-4 text-emerald-700" />
                                                </div>
                                                <div>
                                                    <p className="text-sm font-semibold text-slate-900">
                                                        Cash on Delivery (COD)
                                                    </p>
                                                    <p className="text-[11px] text-slate-500">
                                                        {paymentDraft.cod_enabled
                                                            ? "Active in WhatsApp"
                                                            : "Disabled"}
                                                    </p>
                                                </div>
                                            </div>
                                            <Switch
                                                checked={paymentDraft.cod_enabled}
                                                onCheckedChange={(checked) =>
                                                    handleTogglePaymentMethod(
                                                        "cod_enabled",
                                                        checked
                                                    )
                                                }
                                                aria-label="Enable Cash on Delivery"
                                            />
                                        </div>
                                        <p className="text-xs text-slate-500 leading-relaxed">
                                            Customers confirm delivery phone and address in WhatsApp and pay in cash upon delivery.
                                        </p>
                                    </div>
                                    <p className="text-[11px] text-slate-400">
                                        No QR code required for Cash on Delivery.
                                    </p>
                                </div>

                                {/* eSewa */}
                                <div className="rounded-xl border border-slate-200/80 p-4 space-y-3 bg-slate-50/40">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center">
                                                <QrCode className="w-4 h-4 text-emerald-700" />
                                            </div>
                                            <div>
                                                <p className="text-sm font-semibold text-slate-900">
                                                    eSewa QR
                                                </p>
                                                <p className="text-[11px] text-slate-500">
                                                    {paymentDraft.esewa_enabled
                                                        ? "Active in WhatsApp"
                                                        : "Disabled"}
                                                </p>
                                            </div>
                                        </div>
                                        <Switch
                                            checked={paymentDraft.esewa_enabled}
                                            onCheckedChange={(checked) =>
                                                handleTogglePaymentMethod(
                                                    "esewa_enabled",
                                                    checked
                                                )
                                            }
                                            aria-label="Enable eSewa QR"
                                        />
                                    </div>

                                    <div className="space-y-1">
                                        <Label
                                            htmlFor="esewa-account-label"
                                            className="text-xs"
                                        >
                                            eSewa Account / ID Label
                                        </Label>
                                        <Input
                                            id="esewa-account-label"
                                            value={
                                                paymentDraft.esewa_account_label
                                            }
                                            onChange={(e) =>
                                                setPaymentDraft((prev) => ({
                                                    ...prev,
                                                    esewa_account_label:
                                                        e.target.value,
                                                }))
                                            }
                                            placeholder="e.g., Store Name / 98XXXXXXXX"
                                            className="h-8 text-xs bg-white"
                                        />
                                    </div>

                                    <div className="flex items-center gap-3 pt-1">
                                        <div className="w-16 h-16 rounded-lg border border-slate-200 bg-white p-1 flex items-center justify-center shrink-0 overflow-hidden">
                                            {esewaPreviewSrc ? (
                                                <img
                                                    src={esewaPreviewSrc}
                                                    alt="eSewa Merchant QR preview"
                                                    className="w-full h-full object-contain"
                                                />
                                            ) : (
                                                <QrCode className="w-6 h-6 text-slate-300" />
                                            )}
                                        </div>
                                        <div className="space-y-1.5 min-w-0">
                                            <input
                                                ref={esewaFileRef}
                                                type="file"
                                                accept="image/*"
                                                onChange={(e) =>
                                                    handleQrUpload("esewa", e)
                                                }
                                                className="hidden"
                                                aria-label="Upload eSewa QR image"
                                            />
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() =>
                                                    esewaFileRef.current?.click()
                                                }
                                                className="h-7 text-xs bg-white whitespace-nowrap"
                                            >
                                                <Upload className="w-3 h-3 mr-1.5" />
                                                Upload eSewa QR
                                            </Button>
                                            {paymentDraft.esewa_qr_image_url && (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setPaymentDraft(
                                                            (prev) => ({
                                                                ...prev,
                                                                esewa_qr_image_url:
                                                                    null,
                                                            })
                                                        )
                                                    }
                                                    className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800"
                                                >
                                                    <RotateCcw className="w-3 h-3" />
                                                    Use default QR
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                {/* Khalti */}
                                <div className="rounded-xl border border-slate-200/80 p-4 space-y-3 bg-slate-50/40">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <div className="w-8 h-8 rounded-lg bg-purple-50 border border-purple-200/70 flex items-center justify-center">
                                                <QrCode className="w-4 h-4 text-purple-700" />
                                            </div>
                                            <div>
                                                <p className="text-sm font-semibold text-slate-900">
                                                    Khalti QR
                                                </p>
                                                <p className="text-[11px] text-slate-500">
                                                    {paymentDraft.khalti_enabled
                                                        ? "Active in WhatsApp"
                                                        : "Disabled"}
                                                </p>
                                            </div>
                                        </div>
                                        <Switch
                                            checked={paymentDraft.khalti_enabled}
                                            onCheckedChange={(checked) =>
                                                handleTogglePaymentMethod(
                                                    "khalti_enabled",
                                                    checked
                                                )
                                            }
                                            aria-label="Enable Khalti QR"
                                        />
                                    </div>

                                    <div className="space-y-1">
                                        <Label
                                            htmlFor="khalti-account-label"
                                            className="text-xs"
                                        >
                                            Khalti Account / ID Label
                                        </Label>
                                        <Input
                                            id="khalti-account-label"
                                            value={
                                                paymentDraft.khalti_account_label
                                            }
                                            onChange={(e) =>
                                                setPaymentDraft((prev) => ({
                                                    ...prev,
                                                    khalti_account_label:
                                                        e.target.value,
                                                }))
                                            }
                                            placeholder="e.g., Store Name / Khalti ID"
                                            className="h-8 text-xs bg-white"
                                        />
                                    </div>

                                    <div className="flex items-center gap-3 pt-1">
                                        <div className="w-16 h-16 rounded-lg border border-slate-200 bg-white p-1 flex items-center justify-center shrink-0 overflow-hidden">
                                            {khaltiPreviewSrc ? (
                                                <img
                                                    src={khaltiPreviewSrc}
                                                    alt="Khalti Merchant QR preview"
                                                    className="w-full h-full object-contain"
                                                />
                                            ) : (
                                                <QrCode className="w-6 h-6 text-slate-300" />
                                            )}
                                        </div>
                                        <div className="space-y-1.5 min-w-0">
                                            <input
                                                ref={khaltiFileRef}
                                                type="file"
                                                accept="image/*"
                                                onChange={(e) =>
                                                    handleQrUpload("khalti", e)
                                                }
                                                className="hidden"
                                                aria-label="Upload Khalti QR image"
                                            />
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() =>
                                                    khaltiFileRef.current?.click()
                                                }
                                                className="h-7 text-xs bg-white whitespace-nowrap"
                                            >
                                                <Upload className="w-3 h-3 mr-1.5" />
                                                Upload Khalti QR
                                            </Button>
                                            {paymentDraft.khalti_qr_image_url && (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setPaymentDraft(
                                                            (prev) => ({
                                                                ...prev,
                                                                khalti_qr_image_url:
                                                                    null,
                                                            })
                                                        )
                                                    }
                                                    className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800"
                                                >
                                                    <RotateCcw className="w-3 h-3" />
                                                    Use default QR
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Boolean-only Server Payment Verification Status (no secret key inputs) */}
                            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 space-y-3">
                                <div className="flex items-start gap-2.5">
                                    <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                                    <div className="min-w-0">
                                        <p className="text-sm font-semibold text-slate-900">
                                            Auto-verify gateways (
                                            {gatewayStatus?.env === "live"
                                                ? "Live"
                                                : "Sandbox"}
                                            )
                                        </p>
                                        <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                                            Unique payment links verify directly
                                            with eSewa or Khalti and auto-reply
                                            to the original WhatsApp chat — even
                                            if paid from a different phone
                                            number. Secret keys stay strictly on
                                            the server.
                                        </p>
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2 text-xs">
                                        <span className="font-medium text-slate-800">
                                            eSewa ePay v2
                                        </span>
                                        <span
                                            className={cn(
                                                "font-medium",
                                                gatewayStatus?.esewa_configured
                                                    ? "text-emerald-700"
                                                    : "text-amber-700"
                                            )}
                                        >
                                            {gatewayStatus?.esewa_configured
                                                ? gatewayStatus.esewa_sandbox_default
                                                    ? "Test ready"
                                                    : "Ready"
                                                : "Not configured"}
                                        </span>
                                    </div>
                                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2 text-xs">
                                        <span className="font-medium text-slate-800">
                                            Khalti ePayment v2
                                        </span>
                                        <span
                                            className={cn(
                                                "font-medium",
                                                gatewayStatus?.khalti_configured
                                                    ? "text-emerald-700"
                                                    : "text-amber-700"
                                            )}
                                        >
                                            {gatewayStatus?.khalti_configured
                                                ? "Ready"
                                                : "Server key missing"}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </section>
                    )}
                </div>
            </main>

            {/* Record Order Modal */}
            <Dialog open={recordOpen} onOpenChange={setRecordOpen}>
                <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Record Order</DialogTitle>
                        <DialogDescription>
                            Add an order directly to your Orders Ledger.
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleRecordOrder} className="space-y-4">
                        <div className="space-y-1.5">
                            <Label htmlFor="order-customer-name">
                                Customer Name
                            </Label>
                            <Input
                                id="order-customer-name"
                                value={customerName}
                                onChange={(e) =>
                                    setCustomerName(e.target.value)
                                }
                                placeholder="e.g., Sita Rai"
                                required
                            />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                                <Label htmlFor="order-phone">
                                    Phone (optional)
                                </Label>
                                <Input
                                    id="order-phone"
                                    value={orderPhone}
                                    onChange={(e) =>
                                        setOrderPhone(e.target.value)
                                    }
                                    placeholder="+977 98..."
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="order-location">
                                    Location (optional)
                                </Label>
                                <Input
                                    id="order-location"
                                    value={orderLocation}
                                    onChange={(e) =>
                                        setOrderLocation(e.target.value)
                                    }
                                    placeholder="e.g., Patan, Lalitpur"
                                />
                            </div>
                        </div>

                        {catalogItems.length > 0 && (
                            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3 space-y-2">
                                <Label className="text-xs text-slate-600">
                                    Quick Pick from Inventory (optional)
                                </Label>
                                <div className="flex items-center gap-2">
                                    <Select
                                        value={pickerItemId}
                                        onValueChange={setPickerItemId}
                                    >
                                        <SelectTrigger className="h-8 flex-1 text-xs bg-white">
                                            <SelectValue placeholder="Choose product..." />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {catalogItems.map((sku) => (
                                                <SelectItem
                                                    key={sku.id}
                                                    value={sku.id}
                                                >
                                                    {sku.name} ·{" "}
                                                    {formatMoney(sku.price, currency)}/
                                                    {sku.unit}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <Input
                                        type="number"
                                        min="0.1"
                                        step="any"
                                        value={pickerQty}
                                        onChange={(e) =>
                                            setPickerQty(e.target.value)
                                        }
                                        aria-label="Catalog item quantity"
                                        className="h-8 w-20 text-xs bg-white font-mono"
                                    />
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={handleAddCatalogLineToOrder}
                                        className="h-8 px-2.5 text-xs bg-white shrink-0"
                                    >
                                        <Plus className="w-3.5 h-3.5 mr-1" />
                                        Add
                                    </Button>
                                </div>
                                {pickedLines.length > 0 && (
                                    <div className="space-y-1 pt-1">
                                        {pickedLines.map((line) => (
                                            <div
                                                key={line.item_id}
                                                className="flex items-center justify-between text-xs bg-white border border-slate-200/80 rounded px-2.5 py-1"
                                            >
                                                <span className="text-slate-700">
                                                    {line.qty}
                                                    {line.unit} {line.name}
                                                </span>
                                                <div className="flex items-center gap-2">
                                                    <span className="font-mono tabular-nums font-medium text-slate-900">
                                                        {formatMoney(
                                                            line.line_total,
                                                            currency
                                                        )}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            handleRemovePickedLine(
                                                                line.item_id
                                                            )
                                                        }
                                                        aria-label={`Remove ${line.name}`}
                                                        className="text-slate-400 hover:text-rose-600 text-xs"
                                                    >
                                                        Remove
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="space-y-1.5">
                            <Label htmlFor="order-items-summary">
                                Items Summary (optional)
                            </Label>
                            <Input
                                id="order-items-summary"
                                value={orderItemsSummary}
                                onChange={(e) =>
                                    setOrderItemsSummary(e.target.value)
                                }
                                placeholder="e.g., 5kg Rice, 1L Cooking Oil"
                            />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                                <Label htmlFor="order-amount">
                                    Amount ({currency})
                                </Label>
                                <Input
                                    id="order-amount"
                                    type="number"
                                    min="1"
                                    value={orderAmount}
                                    onChange={(e) =>
                                        setOrderAmount(e.target.value)
                                    }
                                    placeholder="e.g., 1800"
                                    required
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label>Fulfillment Stage</Label>
                                <Select
                                    value={orderFulfillment}
                                    onValueChange={(v) =>
                                        setOrderFulfillment(
                                            v as OrderFulfillmentStatus
                                        )
                                    }
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {FULFILLMENT_STAGES.map((st) => (
                                            <SelectItem
                                                key={st.value}
                                                value={st.value}
                                            >
                                                {st.label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                                <Label>Payment Method</Label>
                                <Select
                                    value={paymentMethod}
                                    onValueChange={setPaymentMethod}
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="eSewa">
                                            eSewa
                                        </SelectItem>
                                        <SelectItem value="Khalti">
                                            Khalti
                                        </SelectItem>
                                        <SelectItem value="COD">COD</SelectItem>
                                        <SelectItem value="Bank Transfer">
                                            Bank Transfer
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-1.5">
                                <Label>Payment Status</Label>
                                <Select
                                    value={orderStatus}
                                    onValueChange={setOrderStatus}
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="Completed">
                                            Completed
                                        </SelectItem>
                                        <SelectItem value="Pending">
                                            Pending
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>

                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setRecordOpen(false)}
                            >
                                Cancel
                            </Button>
                            <Button type="submit" disabled={submittingOrder}>
                                {submittingOrder && (
                                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                                )}
                                Save Order
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            {/* Delete Order Confirmation Modal */}
            <Dialog
                open={Boolean(deleteTargetOrder)}
                onOpenChange={(open) => {
                    if (!open && !deletingOrderId) setDeleteTargetOrder(null);
                }}
            >
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Delete order?</DialogTitle>
                        <DialogDescription>
                            Remove order{" "}
                            <span className="font-mono font-medium text-slate-900">
                                {deleteTargetOrder?.id}
                            </span>{" "}
                            ({deleteTargetOrder?.customer}) from your ledger. This cannot be undone.
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            disabled={Boolean(deletingOrderId)}
                            onClick={() => setDeleteTargetOrder(null)}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            variant="destructive"
                            disabled={Boolean(deletingOrderId)}
                            onClick={handleConfirmDeleteOrder}
                        >
                            {deletingOrderId && (
                                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                            )}
                            Delete Order
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Order Invoice Modal */}
            <Dialog
                open={Boolean(activeOrderInvoice)}
                onOpenChange={(open) => {
                    if (!open) setActiveOrderInvoice(null);
                }}
            >
                <DialogContent className="sm:max-w-lg">
                    {activeOrderInvoice && (
                        <>
                            <DialogHeader>
                                <div className="flex items-center justify-between gap-2 pr-6">
                                    <div>
                                        <DialogTitle>
                                            Invoice{" "}
                                            {activeOrderInvoice.invoice_id ||
                                                activeOrderInvoice.id}
                                        </DialogTitle>
                                        <DialogDescription>
                                            {activeOrderInvoice.id} ·{" "}
                                            {activeOrderInvoice.method} ·{" "}
                                            {formatDate(activeOrderInvoice.date)}
                                        </DialogDescription>
                                    </div>
                                    <span
                                        className={cn(
                                            "inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md border",
                                            activeOrderInvoice.status.toLowerCase() ===
                                                "completed"
                                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                                : "border-amber-200 bg-amber-50 text-amber-800"
                                        )}
                                    >
                                        {activeOrderInvoice.status.toLowerCase() ===
                                        "completed" ? (
                                            <CheckCircle2 className="w-3.5 h-3.5" />
                                        ) : (
                                            <Clock className="w-3.5 h-3.5" />
                                        )}
                                        {activeOrderInvoice.status.toLowerCase() ===
                                        "completed"
                                            ? "Paid"
                                            : "Pending"}
                                    </span>
                                </div>
                            </DialogHeader>

                            <div className="space-y-4 text-sm">
                                <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-1 text-xs text-slate-600">
                                    <p className="font-semibold text-sm text-slate-900">
                                        {activeOrderInvoice.customer}
                                    </p>
                                    {activeOrderInvoice.phone && (
                                        <p>Phone: {activeOrderInvoice.phone}</p>
                                    )}
                                    {activeOrderInvoice.location && (
                                        <p>
                                            Delivery:{" "}
                                            {activeOrderInvoice.location}
                                        </p>
                                    )}
                                </div>

                                {activeOrderInvoice.items &&
                                activeOrderInvoice.items.length > 0 ? (
                                    <div className="border border-slate-200/80 rounded-lg overflow-hidden">
                                        <table className="w-full text-xs">
                                            <thead className="bg-slate-50 text-slate-500">
                                                <tr>
                                                    <th className="text-left p-2.5 font-medium">
                                                        Item
                                                    </th>
                                                    <th className="text-right p-2.5 font-medium">
                                                        Qty
                                                    </th>
                                                    <th className="text-right p-2.5 font-medium">
                                                        Rate
                                                    </th>
                                                    <th className="text-right p-2.5 font-medium">
                                                        Total
                                                    </th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                                {activeOrderInvoice.items.map(
                                                    (item, idx) => (
                                                        <tr
                                                            key={`${item.item_id}-${idx}`}
                                                        >
                                                            <td className="p-2.5 font-medium text-slate-900">
                                                                {item.name}
                                                            </td>
                                                            <td className="p-2.5 text-right font-mono tabular-nums">
                                                                {item.qty}{" "}
                                                                {item.unit}
                                                            </td>
                                                            <td className="p-2.5 text-right font-mono tabular-nums">
                                                                {formatMoney(
                                                                    item.unit_price,
                                                                    currency
                                                                )}
                                                            </td>
                                                            <td className="p-2.5 text-right font-mono tabular-nums font-medium">
                                                                {formatMoney(
                                                                    item.line_total,
                                                                    currency
                                                                )}
                                                            </td>
                                                        </tr>
                                                    )
                                                )}
                                            </tbody>
                                        </table>
                                    </div>
                                ) : (
                                    <div className="rounded-lg border border-slate-200/80 p-3.5 space-y-1">
                                        <p className="text-xs font-medium text-slate-500">
                                            Order Items
                                        </p>
                                        <p className="text-sm text-slate-900">
                                            {activeOrderInvoice.items_summary ||
                                                "Manual order entry"}
                                        </p>
                                    </div>
                                )}

                                <div className="pt-2 border-t border-slate-200 space-y-1.5">
                                    {activeOrderInvoice.discount_amount &&
                                    activeOrderInvoice.discount_amount > 0 ? (
                                        <>
                                            <div className="flex items-center justify-between text-xs text-slate-500">
                                                <span>Subtotal</span>
                                                <span className="font-mono tabular-nums">
                                                    {formatMoney(
                                                        activeOrderInvoice.subtotal ??
                                                            activeOrderInvoice.amount +
                                                                activeOrderInvoice.discount_amount,
                                                        currency
                                                    )}
                                                </span>
                                            </div>
                                            <div className="flex items-center justify-between text-xs text-emerald-700 font-medium">
                                                <span>
                                                    Discount
                                                    {activeOrderInvoice.discount_code
                                                        ? ` (${activeOrderInvoice.discount_code})`
                                                        : ""}
                                                </span>
                                                <span className="font-mono tabular-nums">
                                                    -
                                                    {formatMoney(
                                                        activeOrderInvoice.discount_amount,
                                                        currency
                                                    )}
                                                </span>
                                            </div>
                                        </>
                                    ) : null}
                                    <div className="flex items-center justify-between pt-1">
                                        <span className="text-sm font-semibold text-slate-700">
                                            Total ({activeOrderInvoice.method})
                                        </span>
                                        <span className="text-lg font-bold font-mono tabular-nums text-slate-900">
                                            {formatDisplayAmountWithCurrency(
                                                activeOrderInvoice.amount_display,
                                                activeOrderInvoice.amount,
                                                currency
                                            )}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            <DialogFooter className="gap-2 flex-wrap print:hidden">
                                <Button
                                    type="button"
                                    variant="outline"
                                    disabled={
                                        togglingId === activeOrderInvoice.id
                                    }
                                    onClick={() =>
                                        handleToggleStatus(
                                            activeOrderInvoice.id
                                        )
                                    }
                                >
                                    {togglingId === activeOrderInvoice.id && (
                                        <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                                    )}
                                    {activeOrderInvoice.status.toLowerCase() ===
                                    "completed"
                                        ? "Mark Pending"
                                        : "Mark Paid"}
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() =>
                                        handleCopyOrderInvoice(
                                            activeOrderInvoice
                                        )
                                    }
                                    className="gap-1.5"
                                >
                                    <Copy className="w-4 h-4" />
                                    Copy Text
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => window.print()}
                                    className="gap-1.5"
                                >
                                    <Printer className="w-4 h-4" />
                                    Print
                                </Button>
                                <Button
                                    type="button"
                                    onClick={() => setActiveOrderInvoice(null)}
                                >
                                    Close
                                </Button>
                            </DialogFooter>
                        </>
                    )}
                </DialogContent>
            </Dialog>

            {/* Record Operating Expense Modal */}
            <Dialog open={expenseOpen} onOpenChange={setExpenseOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Record Operating Expense</DialogTitle>
                    </DialogHeader>
                    <form onSubmit={handleRecordExpense} className="space-y-4">
                        <div className="space-y-1.5">
                            <Label htmlFor="exp-desc">Description</Label>
                            <Input
                                id="exp-desc"
                                value={expDescription}
                                onChange={(e) =>
                                    setExpDescription(e.target.value)
                                }
                                placeholder="e.g., Wholesale rice batch / Rider delivery"
                                required
                            />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                                <Label>Category</Label>
                                <Select
                                    value={expCategory}
                                    onValueChange={(v) =>
                                        setExpCategory(v as ExpenseCategory)
                                    }
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {EXPENSE_CATEGORIES.map((c) => (
                                            <SelectItem key={c} value={c}>
                                                {c}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-1.5">
                                <Label>Paid Via</Label>
                                <Select
                                    value={expMethod}
                                    onValueChange={setExpMethod}
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="eSewa">
                                            eSewa
                                        </SelectItem>
                                        <SelectItem value="Khalti">
                                            Khalti
                                        </SelectItem>
                                        <SelectItem value="Cash">Cash</SelectItem>
                                        <SelectItem value="Bank Transfer">
                                            Bank Transfer
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="exp-amt">Amount ({currency})</Label>
                            <Input
                                id="exp-amt"
                                type="number"
                                min="1"
                                value={expAmount}
                                onChange={(e) => setExpAmount(e.target.value)}
                                placeholder="e.g., 2400"
                                required
                            />
                        </div>
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setExpenseOpen(false)}
                            >
                                Cancel
                            </Button>
                            <Button type="submit" disabled={submittingExpense}>
                                {submittingExpense && (
                                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                                )}
                                Save Expense
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    );
}
