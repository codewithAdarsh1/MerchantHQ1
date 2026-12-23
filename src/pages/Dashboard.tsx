import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import ChatSidebar from "@/components/ChatSidebar";
import WhatsAppConnectDialog from "@/components/WhatsAppConnectDialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
    accountingApi,
    businessProfileApi,
    ordersApi,
    whatsappConnectorApi,
    whatsappOrdersApi,
    type AccountingSummary,
    type BusinessIntelligenceSnapshot,
    type BusinessProfile,
    type InventoryItem,
    type OrderItem,
} from "@/lib/api";
import {
    buildActionableRecommendations,
    buildTimeframeChartData,
    computeDashboardMetrics,
    selectTopRecommendations,
    type ActionableRecommendation,
    type TimeframeWindow,
} from "@/lib/growth-recommendations";
import { useAppLanguage } from "@/lib/i18n";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
    ArrowRight,
    ArrowUpRight,
    ChevronDown,
    CreditCard,
    Loader2,
    MessageSquare,
    Mic,
    Package,
    PackagePlus,
    Receipt,
    RefreshCw,
} from "lucide-react";
import {
    Bar,
    BarChart,
    CartesianGrid,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from "recharts";

const VOICE_QUICK_SAMPLES = {
    en: ["How much rice is left?", "Low stock items", "Today's sales"],
    ne: ["चामल कति बाँकी छ?", "कुन सामान सकिन लागेको छ?", "आजको बिक्री कति भयो?"],
};

export default function Dashboard() {
    const navigate = useNavigate();
    const { toast } = useToast();
    const { lang, t } = useAppLanguage();

    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [snapshot, setSnapshot] =
        useState<BusinessIntelligenceSnapshot | null>(null);
    const [orders, setOrders] = useState<OrderItem[]>([]);
    const [inventory, setInventory] = useState<InventoryItem[]>([]);
    const [accountingSummary, setAccountingSummary] =
        useState<AccountingSummary | null>(null);
    const [whatsappConnected, setWhatsappConnected] = useState<boolean | null>(
        null
    );
    const [businessProfile, setBusinessProfile] =
        useState<BusinessProfile | null>(null);
    const [whatsappDialogOpen, setWhatsappDialogOpen] = useState(false);
    const [chartsExpanded, setChartsExpanded] = useState(false);
    const [timeframe, setTimeframe] = useState<TimeframeWindow>("4w");
    const [executingId, setExecutingId] = useState<string | null>(null);

    const currency = businessProfile?.currency || "NPR";
    const ownerFirstName =
        businessProfile?.business_name?.split(" ")[0] || t("Shop Owner", "साहुजी");

    const loadDashboard = useCallback(async (isRefresh = false) => {
        try {
            if (isRefresh) setRefreshing(true);
            setError(null);
            const [workspaceRes, ordersRes, accRes, waStatusRes, profileRes] =
                await Promise.allSettled([
                    whatsappOrdersApi.getWorkspace(),
                    ordersApi.list(),
                    accountingApi.getSummary(),
                    whatsappConnectorApi.getStatus(),
                    businessProfileApi.get(),
                ]);

            if (workspaceRes.status !== "fulfilled") throw workspaceRes.reason;
            if (ordersRes.status !== "fulfilled") throw ordersRes.reason;

            setSnapshot(workspaceRes.value.intelligence);
            setInventory(workspaceRes.value.inventory);
            setOrders(ordersRes.value.orders);
            if (accRes.status === "fulfilled") {
                setAccountingSummary(accRes.value.summary);
            }
            if (waStatusRes.status === "fulfilled") {
                setWhatsappConnected(Boolean(waStatusRes.value.is_connected));
            }
            if (profileRes.status === "fulfilled") {
                setBusinessProfile(profileRes.value.profile);
            }
        } catch (err) {
            console.error("Failed to load dashboard:", err);
            setError(
                t(
                    "Could not load your shop right now. Please try again.",
                    "पसलको जानकारी लोड भएन। फेरि प्रयास गर्नुहोस्।"
                )
            );
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [t]);

    useEffect(() => {
        loadDashboard();
        const handler = () => loadDashboard(true);
        window.addEventListener("merchanthq:workspace-updated", handler);
        return () =>
            window.removeEventListener("merchanthq:workspace-updated", handler);
    }, [loadDashboard]);

    const metrics = useMemo(
        () =>
            computeDashboardMetrics({
                snapshot,
                orders,
                inventory,
                timeframe,
            }),
        [snapshot, orders, inventory, timeframe]
    );

    const topTasks = useMemo(() => {
        const all = buildActionableRecommendations({
            snapshot,
            inventory,
            orders,
            currency,
        });
        return selectTopRecommendations(all, 3);
    }, [snapshot, inventory, orders, currency]);

    const chartSeries = useMemo(
        () => buildTimeframeChartData(snapshot, timeframe),
        [snapshot, timeframe]
    );

    const triggerVoice = (command?: string) => {
        window.dispatchEvent(
            new CustomEvent("merchanthq:open-voice", {
                detail: command ? { command } : { autoListen: true },
            })
        );
    };

    const handleTask = async (rec: ActionableRecommendation) => {
        if (rec.actionType === "restock" && rec.targetItemId) {
            const qty = rec.suggestedQty || 20;
            setExecutingId(rec.id);
            try {
                const res = await whatsappOrdersApi.adjustStock(
                    rec.targetItemId,
                    { delta: qty, stock_policy: "keep_more" }
                );
                setInventory((prev) =>
                    prev.map((item) =>
                        item.id === res.item.id ? res.item : item
                    )
                );
                if (res.intelligence) setSnapshot(res.intelligence);
                window.dispatchEvent(
                    new CustomEvent("merchanthq:workspace-updated")
                );
                toast({
                    title: t(`Added stock: ${res.item.name}`, `${res.item.name} थपियो`),
                    description: `${res.item.stock_qty} ${res.item.unit} ${t("now in stock", "बाँकी छ")}`,
                });
            } catch {
                toast({
                    title: t("Could not update stock", "स्टक अपडेट भएन"),
                    variant: "destructive",
                });
            } finally {
                setExecutingId(null);
            }
            return;
        }
        if (rec.actionType === "create_campaign") {
            navigate(`/campaigns?product=${encodeURIComponent(rec.targetItemName || "")}`);
            return;
        }
        navigate("/chat/payments?status=pending");
    };

    const openThreadsCount = metrics.pendingOrdersCount;

    return (
        <div className="flex h-screen w-full bg-background">
            <ChatSidebar currentPath="/dashboard" />

            <main className="flex-1 overflow-y-auto px-5 py-6 pt-16 md:px-10 md:py-10 pb-24">
                <div className="max-w-4xl mx-auto space-y-7">
                    {/* Warm, Simple Greeting */}
                    <header className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                            <p className="text-xs font-medium text-muted-foreground">
                                {businessProfile?.location
                                    ? `${businessProfile.location} · ${currency}`
                                    : currency}
                            </p>
                            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground mt-0.5">
                                {t(`Namaste, ${ownerFirstName}`, `नमस्ते, ${ownerFirstName}`)}
                            </h1>
                        </div>

                        <Button
                            variant="outline"
                            size="icon"
                            onClick={() => loadDashboard(true)}
                            disabled={refreshing}
                            aria-label={t("Refresh", "रिफ्रेस")}
                            className="bg-white border-border h-9 w-9 shrink-0"
                        >
                            <RefreshCw
                                className={cn(
                                    "w-4 h-4 text-muted-foreground",
                                    refreshing && "animate-spin"
                                )}
                            />
                        </Button>
                    </header>

                    {error && (
                        <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-3.5 flex items-center justify-between gap-4">
                            <p className="text-sm text-red-700">{error}</p>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => loadDashboard(true)}
                            >
                                {t("Retry", "फेरि प्रयास")}
                            </Button>
                        </div>
                    )}

                    {/* Calm Voice-First Command Bar */}
                    <section
                        aria-label={t("Voice control", "भ्वाइस कन्ट्रोल")}
                        className="rounded-2xl bg-white border border-border p-5 md:p-6 flex flex-col gap-4"
                    >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="min-w-0">
                                <h2 className="text-base font-semibold text-foreground">
                                    {t(
                                        "Run your shop with your voice",
                                        "आवाजले नै पसल चलाउनुहोस्"
                                    )}
                                </h2>
                                <p className="text-sm text-muted-foreground mt-0.5">
                                    {t(
                                        "Tap the mic and speak in English or नेपाली to check stock, add items, or open bills.",
                                        "स्टक हेर्न, सामान थप्न वा बिल खोल्न माइक थिचेर नेपाली वा अंग्रेजीमा बोल्नुहोस्।"
                                    )}
                                </p>
                            </div>

                            <Button
                                type="button"
                                size="lg"
                                onClick={() => triggerVoice()}
                                className="h-11 px-5 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 gap-2 whitespace-nowrap shrink-0 self-start sm:self-auto"
                            >
                                <Mic className="w-4 h-4" />
                                {t("Speak Now", "बोल्नुहोस्")}
                            </Button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            {VOICE_QUICK_SAMPLES[lang].map((sample) => (
                                <button
                                    key={sample}
                                    type="button"
                                    onClick={() => triggerVoice(sample)}
                                    className="px-3 py-1.5 rounded-lg bg-secondary/80 hover:bg-sidebar-accent text-xs font-medium text-foreground transition-colors whitespace-nowrap"
                                >
                                    &ldquo;{sample}&rdquo;
                                </button>
                            ))}
                        </div>
                    </section>

                    {/* 3 Dead-Simple Daily Action Tiles */}
                    <section
                        aria-label={t("Daily tasks", "दैनिक काम")}
                        className="grid grid-cols-1 sm:grid-cols-3 gap-4"
                    >
                        <button
                            type="button"
                            onClick={() => navigate("/inventory")}
                            className="rounded-xl bg-white border border-border p-5 text-left hover:border-primary/40 transition-colors flex flex-col justify-between gap-4 min-h-[112px]"
                        >
                            <Package className="w-5 h-5 text-primary" />
                            <div>
                                <p className="text-base font-semibold text-foreground">
                                    {t("Stock", "सामान (स्टक)")}
                                </p>
                                <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                                    {inventory.length}{" "}
                                    {t("items saved", "सामान दर्ता")}
                                </p>
                            </div>
                        </button>

                        <button
                            type="button"
                            onClick={() => navigate("/chat/payments")}
                            className="rounded-xl bg-white border border-border p-5 text-left hover:border-primary/40 transition-colors flex flex-col justify-between gap-4 min-h-[112px]"
                        >
                            <Receipt className="w-5 h-5 text-primary" />
                            <div>
                                <p className="text-base font-semibold text-foreground">
                                    {t("Bills", "बिल र भुक्तानी")}
                                </p>
                                <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                                    {openThreadsCount}{" "}
                                    {t("waiting payment", "बाँकी भुक्तानी")}
                                </p>
                            </div>
                        </button>

                        <button
                            type="button"
                            onClick={() => navigate("/whatsapp-orders")}
                            className="rounded-xl bg-white border border-border p-5 text-left hover:border-primary/40 transition-colors flex flex-col justify-between gap-4 min-h-[112px]"
                        >
                            <MessageSquare className="w-5 h-5 text-primary" />
                            <div>
                                <p className="text-base font-semibold text-foreground">
                                    {t("WhatsApp", "ह्वाट्सएप अर्डर")}
                                </p>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                    {whatsappConnected
                                        ? t("Connected & replying", "जडित र सक्रिय")
                                        : t("Tap to view orders", "अर्डर हेर्नुहोस्")}
                                </p>
                            </div>
                        </button>
                    </section>

                    {/* 3 Clean Shop Numbers */}
                    {loading ? (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            {[0, 1, 2].map((i) => (
                                <Skeleton key={i} className="h-24 rounded-xl" />
                            ))}
                        </div>
                    ) : (
                        <section
                            aria-label={t("Shop summary", "पसल सारांश")}
                            className="grid grid-cols-1 sm:grid-cols-3 gap-4"
                        >
                            <div className="rounded-xl bg-white border border-border px-5 py-4">
                                <p className="text-xs font-medium text-muted-foreground">
                                    {t("Total Sales", "कुल बिक्री")}
                                </p>
                                <p className="text-2xl font-bold text-foreground mt-1.5 font-mono tabular-nums">
                                    {currency} {metrics.totalRevenueNpr.toLocaleString()}
                                </p>
                            </div>

                            <div className="rounded-xl bg-white border border-border px-5 py-4">
                                <p className="text-xs font-medium text-muted-foreground">
                                    {t("Profit", "नाफा")}
                                </p>
                                <p
                                    className={cn(
                                        "text-2xl font-bold mt-1.5 font-mono tabular-nums",
                                        (accountingSummary?.net_profit_npr ?? 0) >= 0
                                            ? "text-primary"
                                            : "text-red-700"
                                    )}
                                >
                                    {currency}{" "}
                                    {(accountingSummary?.net_profit_npr ?? 0).toLocaleString()}
                                </p>
                            </div>

                            <div className="rounded-xl bg-white border border-border px-5 py-4">
                                <p className="text-xs font-medium text-muted-foreground">
                                    {t("Low Stock", "कम भएको सामान")}
                                </p>
                                <p
                                    className={cn(
                                        "text-2xl font-bold mt-1.5 font-mono tabular-nums",
                                        metrics.lowOrOutSkuCount > 0
                                            ? "text-amber-700"
                                            : "text-primary"
                                    )}
                                >
                                    {metrics.lowOrOutSkuCount}{" "}
                                    <span className="text-sm font-sans font-medium text-muted-foreground">
                                        {t("items", "वटा")}
                                    </span>
                                </p>
                            </div>
                        </section>
                    )}

                    {/* Quiet WhatsApp Setup Prompt — ONLY shown when not connected */}
                    {!loading && whatsappConnected === false && (
                        <div className="rounded-xl bg-sidebar-accent/70 border border-primary/20 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <p className="text-sm text-foreground">
                                {t(
                                    "Connect your WhatsApp number so orders come in automatically.",
                                    "अटोमेटिक अर्डर लिन आफ्नो ह्वाट्सएप नम्बर जोड्नुहोस्।"
                                )}
                            </p>
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setWhatsappDialogOpen(true)}
                                className="bg-white border-primary/30 text-primary hover:bg-white/90 h-8 text-xs whitespace-nowrap shrink-0 self-start sm:self-auto"
                            >
                                {t("Connect WhatsApp", "ह्वाट्सएप जोड्नुहोस्")}
                            </Button>
                        </div>
                    )}

                    {/* Focused Top 3 Tasks (plain human language) */}
                    {!loading && topTasks.length > 0 && (
                        <section
                            aria-labelledby="today-tasks-title"
                            className="rounded-xl bg-white border border-border overflow-hidden"
                        >
                            <div className="px-5 py-4 border-b border-border/70">
                                <h2
                                    id="today-tasks-title"
                                    className="text-sm font-semibold text-foreground"
                                >
                                    {t("Things to do next", "आज गर्नुपर्ने काम")}
                                </h2>
                            </div>
                            <div className="divide-y divide-border/70">
                                {topTasks.map((rec) => {
                                    const busy = executingId === rec.id;
                                    const Icon =
                                        rec.actionType === "restock"
                                            ? PackagePlus
                                            : rec.bucket === "payments"
                                              ? CreditCard
                                              : MessageSquare;
                                    return (
                                        <div
                                            key={rec.id}
                                            className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                                        >
                                            <div className="flex items-start gap-3 min-w-0">
                                                <Icon className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                                                <div className="min-w-0">
                                                    <p className="text-sm font-medium text-foreground">
                                                        {lang === "ne"
                                                            ? rec.actionType === "restock"
                                                                ? `${rec.targetItemName || "सामान"} को स्टक थप्नुहोस् (+${rec.suggestedQty || 20} ${rec.unit || ""})`.trim()
                                                                : rec.bucket === "payments"
                                                                  ? "बाँकी भुक्तानी उठाउनुहोस्"
                                                                  : `${rec.targetItemName || "लोकप्रिय सामान"} को प्रचार गर्नुहोस्`
                                                            : rec.title}
                                                    </p>
                                                    <p className="text-xs text-muted-foreground mt-0.5">
                                                        {lang === "ne"
                                                            ? rec.actionType === "restock"
                                                                ? "सामान कम भएको छ वा ग्राहकले खोजिरहेका छन्।"
                                                                : rec.bucket === "payments"
                                                                  ? "बिल पृष्ठमा गएर पेन्डिङ रकम हेर्नुहोस्।"
                                                                  : "ह्वाट्सएप वा सोसल मिडियाको लागि पोस्ट बनाउनुहोस्।"
                                                            : rec.evidence}
                                                    </p>
                                                </div>
                                            </div>
                                            <Button
                                                size="sm"
                                                variant={rec.actionType === "restock" ? "default" : "outline"}
                                                disabled={busy}
                                                onClick={() => void handleTask(rec)}
                                                className="h-8 text-xs whitespace-nowrap shrink-0 gap-1.5 self-start sm:self-auto"
                                            >
                                                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                                {rec.actionType === "restock"
                                                    ? t(
                                                          `Add +${rec.suggestedQty || 20} ${rec.unit || ""}`.trim(),
                                                          `+${rec.suggestedQty || 20} ${rec.unit || ""} थप्नुहोस्`
                                                      )
                                                    : rec.bucket === "payments"
                                                      ? t("Check Bills", "बिल हेर्नुहोस्")
                                                      : t("Make Post", "पोस्ट बनाउनुहोस्")}
                                                <ArrowRight className="w-3.5 h-3.5" />
                                            </Button>
                                        </div>
                                    );
                                })}
                            </div>
                        </section>
                    )}

                    {/* Collapsible Sales Chart so first screen stays calm */}
                    <section className="rounded-xl bg-white border border-border overflow-hidden">
                        <button
                            type="button"
                            onClick={() => setChartsExpanded((v) => !v)}
                            aria-expanded={chartsExpanded}
                            className="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-secondary/40 transition-colors"
                        >
                            <div>
                                <p className="text-sm font-semibold text-foreground">
                                    {t("Sales Chart & Report", "बिक्री चार्ट र रिपोर्ट")}
                                </p>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                    {t(
                                        "Tap to view weekly sales trends",
                                        "साप्ताहिक बिक्रीको विवरण हेर्न थिच्नुहोस्"
                                    )}
                                </p>
                            </div>
                            <ChevronDown
                                className={cn(
                                    "w-4 h-4 text-muted-foreground transition-transform shrink-0",
                                    chartsExpanded && "rotate-180"
                                )}
                            />
                        </button>

                        {chartsExpanded && (
                            <div className="px-5 pb-5 pt-2 border-t border-border/70 space-y-4">
                                <div className="flex items-center justify-between gap-3">
                                    <div className="inline-flex items-center gap-1 p-1 bg-secondary rounded-lg">
                                        {(
                                            [
                                                { key: "4w", label: t("4 Weeks", "४ हप्ता") },
                                                { key: "2w", label: t("14 Days", "१४ दिन") },
                                                { key: "1w", label: t("This Week", "यो हप्ता") },
                                            ] as Array<{ key: TimeframeWindow; label: string }>
                                        ).map((opt) => (
                                            <button
                                                key={opt.key}
                                                type="button"
                                                onClick={() => setTimeframe(opt.key)}
                                                className={cn(
                                                    "px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap",
                                                    timeframe === opt.key
                                                        ? "bg-white text-foreground shadow-sm"
                                                        : "text-muted-foreground hover:text-foreground"
                                                )}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => navigate("/chat/payments")}
                                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline whitespace-nowrap"
                                    >
                                        {t("Full Report", "पूरा रिपोर्ट")}
                                        <ArrowUpRight className="w-3.5 h-3.5" />
                                    </button>
                                </div>

                                <div className="h-56 w-full">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <BarChart
                                            data={chartSeries}
                                            margin={{ top: 4, right: 4, left: -8, bottom: 0 }}
                                        >
                                            <CartesianGrid
                                                strokeDasharray="3 3"
                                                vertical={false}
                                                stroke="#E2E6DE"
                                            />
                                            <XAxis
                                                dataKey="label"
                                                tick={{ fontSize: 12, fill: "#5C6863" }}
                                                axisLine={false}
                                                tickLine={false}
                                            />
                                            <YAxis
                                                tick={{ fontSize: 11, fill: "#5C6863" }}
                                                axisLine={false}
                                                tickLine={false}
                                                tickFormatter={(v) =>
                                                    v >= 1000 ? `${Math.round(v / 1000)}k` : String(v)
                                                }
                                            />
                                            <Tooltip
                                                formatter={(value: unknown) =>
                                                    `${currency} ${Number(value).toLocaleString()}`
                                                }
                                                contentStyle={{
                                                    borderRadius: "10px",
                                                    border: "1px solid #DDE2D8",
                                                    fontSize: "12px",
                                                }}
                                            />
                                            <Bar
                                                dataKey="captured_npr"
                                                name={t("Sales", "बिक्री")}
                                                fill="#0E6B4D"
                                                radius={[4, 4, 0, 0]}
                                                maxBarSize={36}
                                            />
                                            <Bar
                                                dataKey="missed_npr"
                                                name={t("Missed", "छुटेको")}
                                                fill="#D97706"
                                                radius={[4, 4, 0, 0]}
                                                maxBarSize={36}
                                            />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            </div>
                        )}
                    </section>
                </div>
            </main>

            <WhatsAppConnectDialog
                open={whatsappDialogOpen}
                onOpenChange={setWhatsappDialogOpen}
                onStatusChange={setWhatsappConnected}
            />
        </div>
    );
}
