import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import ChatSidebar from "@/components/ChatSidebar";
import WhatsAppConnectDialog from "@/components/WhatsAppConnectDialog";
import ServiceLevelDialog from "@/components/whatsapp/ServiceLevelDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import OrderChatStream, {
    type ComposerMode,
} from "@/components/whatsapp/OrderChatStream";
import {
    automationsApi,
    businessProfileApi,
    paymentLinksApi,
    whatsappConnectorApi,
    whatsappOrdersApi,
    type BusinessProfile,
    type PaymentMethodSettings,
    type SavedCustomerRecord,
    type ServiceLevelInsight,
    type ServiceLevelPreset,
    type ServiceLevelTier,
    type WhatsAppConnectionStatus,
    type WhatsAppOrderThread,
} from "@/lib/api";
import { normalizeCurrency } from "@/lib/currency";
import { stripWhatsAppFormatting } from "@/lib/whatsapp-format";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
    Bot,
    Copy,
    ExternalLink,
    Plus,
    Loader2,
    Search,
    RefreshCw,
    Truck,
    X,
    QrCode,
} from "lucide-react";

type ThreadStatusFilter = "all" | "active" | "completed";
type MobileDeskPane = "chats" | "conversation";

function formatRelativeTime(iso: string): string {
    const ms = new Date(iso).getTime();
    if (!Number.isFinite(ms)) return "";
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return "just now";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 7) return `${diffDay}d ago`;
    return new Date(iso).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
    });
}

export default function WhatsAppOrders() {
    const [searchParams, setSearchParams] = useSearchParams();
    const { toast } = useToast();
    const [mobilePane, setMobilePane] = useState<MobileDeskPane>("chats");
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const [threads, setThreads] = useState<WhatsAppOrderThread[]>([]);
    const [currency, setCurrency] = useState("NPR");
    const [storeSlug, setStoreSlug] = useState<string>("");
    const [autoReplyEnabled, setAutoReplyEnabled] = useState(true);
    const [autoReplyRuleId, setAutoReplyRuleId] = useState<string | null>(null);
    const [togglingAutoReply, setTogglingAutoReply] = useState(false);
    const [waStatus, setWaStatus] = useState<WhatsAppConnectionStatus | null>(
        null
    );
    const [waDialogOpen, setWaDialogOpen] = useState(false);
    const [waDialogInitialTab, setWaDialogInitialTab] = useState<
        "free_link" | "cloud_api" | "evolution_qr"
    >("evolution_qr");
    const [dismissWaPrompt, setDismissWaPrompt] = useState(false);

    const [selectedThreadId, setSelectedThreadId] = useState<string | null>(
        null
    );
    const [threadSearch, setThreadSearch] = useState("");
    const [threadFilter, setThreadFilter] = useState<ThreadStatusFilter>("all");
    const [livePoll, setLivePoll] = useState(true);
    const [copiedPhone, setCopiedPhone] = useState(false);

    const [paymentMethods, setPaymentMethods] =
        useState<PaymentMethodSettings | null>(null);
    const [businessProfile, setBusinessProfile] =
        useState<BusinessProfile | null>(null);
    const [serviceLevelInsight, setServiceLevelInsight] =
        useState<ServiceLevelInsight | null>(null);
    const [serviceLevelPresets, setServiceLevelPresets] = useState<Record<
        ServiceLevelTier,
        ServiceLevelPreset
    > | null>(null);
    const [savedCustomers, setSavedCustomers] = useState<SavedCustomerRecord[]>(
        []
    );
    const [serviceDialogOpen, setServiceDialogOpen] = useState(false);

    // Chat composer
    const [composerMode, setComposerMode] = useState<ComposerMode>("owner");
    const [messageText, setMessageText] = useState("");
    const [sendingMessage, setSendingMessage] = useState(false);
    const [suggestingReply, setSuggestingReply] = useState(false);
    const messagesEndRef = useRef<HTMLDivElement>(null);

    // New Chat modal
    const [newChatOpen, setNewChatOpen] = useState(false);
    const [newCustomerName, setNewCustomerName] = useState("");
    const [newCustomerPhone, setNewCustomerPhone] = useState("");
    const [newCustomerLocation, setNewCustomerLocation] = useState("");
    const [creatingThread, setCreatingThread] = useState(false);

    const loadWorkspace = useCallback(
        async (silent = false) => {
            try {
                if (!silent) setRefreshing(true);
                const [data, waRes, bpRes] = await Promise.all([
                    whatsappOrdersApi.getWorkspace(),
                    whatsappConnectorApi.getStatus().catch(() => null),
                    businessProfileApi.get().catch(() => null),
                ]);
                setThreads(data.threads);
                if (data.store_slug) setStoreSlug(data.store_slug);
                if (data.business_profile) {
                    setBusinessProfile(data.business_profile);
                } else if (bpRes?.profile) {
                    setBusinessProfile(bpRes.profile);
                }
                if (data.service_level_insight) {
                    setServiceLevelInsight(data.service_level_insight);
                } else if (bpRes?.service_level_insight) {
                    setServiceLevelInsight(bpRes.service_level_insight);
                }
                if (data.service_level_presets) {
                    setServiceLevelPresets(data.service_level_presets);
                } else if (bpRes?.service_level_presets) {
                    setServiceLevelPresets(bpRes.service_level_presets);
                }
                if (Array.isArray(data.saved_customers)) {
                    setSavedCustomers(data.saved_customers);
                }
                if (typeof data.auto_reply_enabled === "boolean") {
                    setAutoReplyEnabled(data.auto_reply_enabled);
                }
                setAutoReplyRuleId(data.auto_reply_rule_id ?? null);
                setPaymentMethods(
                    data.payment_methods ??
                        data.discount_preferences?.payment_methods ??
                        null
                );
                if (waRes) setWaStatus(waRes);
                if (bpRes) setCurrency(normalizeCurrency(bpRes.profile.currency));
                setSelectedThreadId((prev) => {
                    if (prev && data.threads.some((t) => t.id === prev))
                        return prev;
                    return data.threads[0]?.id ?? null;
                });
            } catch {
                if (!silent) {
                    toast({
                        title: "Could not load WhatsApp chats",
                        description: "Please refresh and try again.",
                        variant: "destructive",
                    });
                }
            } finally {
                setLoading(false);
                setRefreshing(false);
            }
        },
        [toast]
    );

    useEffect(() => {
        loadWorkspace();
        const handleUpdated = () => {
            businessProfileApi
                .get()
                .then((bp) => setCurrency(normalizeCurrency(bp.profile.currency)))
                .catch(() => {});
        };
        window.addEventListener("merchanthq:workspace-updated", handleUpdated);
        return () =>
            window.removeEventListener("merchanthq:workspace-updated", handleUpdated);
    }, [loadWorkspace]);

    useEffect(() => {
        if (searchParams.get("action") === "new-chat") {
            setNewChatOpen(true);
            const next = new URLSearchParams(searchParams);
            next.delete("action");
            setSearchParams(next, { replace: true });
        }
    }, [searchParams, setSearchParams]);

    useEffect(() => {
        if (!livePoll || sendingMessage) return;
        const id = window.setInterval(() => {
            void loadWorkspace(true);
        }, 8000);
        return () => window.clearInterval(id);
    }, [livePoll, sendingMessage, loadWorkspace]);

    const selectedThread = useMemo(
        () =>
            threads.find((t) => t.id === selectedThreadId) || threads[0] || null,
        [threads, selectedThreadId]
    );

    const selectedSavedCustomer = useMemo(() => {
        if (!selectedThread) return null;
        const phoneDigits = (selectedThread.phone || "").replace(/\D/g, "").slice(-10);
        return (
            savedCustomers.find((c) => {
                if (phoneDigits && c.phone_key.replace(/\D/g, "").slice(-10) === phoneDigits) {
                    return true;
                }
                return (
                    c.customer_name.trim().toLowerCase() ===
                    selectedThread.customer_name.trim().toLowerCase()
                );
            }) || null
        );
    }, [savedCustomers, selectedThread]);

    const threadCounts = useMemo(() => {
        let active = 0;
        let completed = 0;
        for (const t of threads) {
            if (t.status === "completed") completed += 1;
            else active += 1;
        }
        return { all: threads.length, active, completed };
    }, [threads]);

    const filteredThreads = useMemo(() => {
        const q = threadSearch.trim().toLowerCase();
        return threads.filter((t) => {
            if (threadFilter === "active" && t.status === "completed") {
                return false;
            }
            if (threadFilter === "completed" && t.status !== "completed") {
                return false;
            }
            if (!q) return true;
            return (
                t.customer_name.toLowerCase().includes(q) ||
                (t.phone || "").toLowerCase().includes(q) ||
                (t.location || "").toLowerCase().includes(q)
            );
        });
    }, [threads, threadSearch, threadFilter]);

    const handleSendMessage = async (
        overrideText?: string,
        image?: { data: string; mimeType: string },
        templateName?: string,
        qrProvider?: "eSewa" | "Khalti"
    ) => {
        if (!selectedThread || sendingMessage) return;
        const textToSend = (overrideText ?? messageText).trim();
        if (!textToSend && !image && !templateName && !qrProvider) return;

        setSendingMessage(true);
        try {
            const res = await whatsappOrdersApi.sendMessage(selectedThread.id, {
                sender: qrProvider ? "owner" : composerMode,
                text:
                    textToSend ||
                    (qrProvider
                        ? `Scan this ${qrProvider} QR code to pay.`
                        : "Sent payment screenshot"),
                image,
                ...(templateName ? { template_name: templateName } : {}),
                ...(qrProvider ? { qr_provider: qrProvider } : {}),
            });
            setThreads((prev) =>
                prev.map((t) => (t.id === res.thread.id ? res.thread : t))
            );
            if (!templateName && !qrProvider) setMessageText("");
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            void loadWorkspace(true);

            if (res.whatsapp_dispatch) {
                if (res.whatsapp_dispatch.sent) {
                    toast({
                        title: templateName
                            ? `Template '${templateName}' sent to WhatsApp`
                            : qrProvider
                              ? `${qrProvider} QR sent to WhatsApp`
                              : composerMode === "customer"
                                ? "AI reply sent to WhatsApp"
                                : "Sent to WhatsApp",
                        description: `Delivered to ${selectedThread.phone}.`,
                    });
                } else if (
                    composerMode === "owner" ||
                    Boolean(qrProvider) ||
                    Boolean(waStatus?.is_connected)
                ) {
                    toast({
                        title: "Saved in inbox (not delivered on WhatsApp)",
                        description:
                            res.whatsapp_dispatch.detail ||
                            "Connect WhatsApp Cloud API or Phone QR to deliver messages.",
                        variant: "destructive",
                    });
                }
            }

            if (res.payment_verification) {
                toast({
                    title: res.payment_verification.verified
                        ? `Payment Verified (${res.payment_verification.method})`
                        : "Payment Screenshot Not Verified",
                    description: res.payment_verification.reason,
                    variant: res.payment_verification.verified
                        ? "default"
                        : "destructive",
                });
            } else if (res.finalized_invoice) {
                toast({
                    title: `Order Confirmed (${res.finalized_invoice.id})`,
                    description: `${res.finalized_invoice.total_display} recorded in Orders & Bookkeeping.`,
                });
            }
        } catch (err: unknown) {
            const apiDetail =
                typeof err === "object" &&
                err !== null &&
                "response" in err &&
                typeof (err as { response?: { data?: { detail?: string } } })
                    .response?.data?.detail === "string"
                    ? (err as { response?: { data?: { detail?: string } } })
                          .response?.data?.detail
                    : undefined;
            toast({
                title: "Message failed",
                description:
                    apiDetail || "Could not send message. Please try again.",
                variant: "destructive",
            });
        } finally {
            setSendingMessage(false);
        }
    };

    const handleSuggestReply = async () => {
        if (!selectedThread || suggestingReply || sendingMessage) return;
        setSuggestingReply(true);
        try {
            const res = await whatsappOrdersApi.suggestReply(selectedThread.id);
            if (res.draft_reply) {
                setMessageText(res.draft_reply);
            }
        } catch {
            toast({
                title: "Could not draft AI reply",
                description: "Please try again.",
                variant: "destructive",
            });
        } finally {
            setSuggestingReply(false);
        }
    };

    const handleUpdateThreadLocation = async (
        threadId: string,
        location: string
    ) => {
        try {
            const updated = await whatsappOrdersApi.updateThreadDetails(threadId, {
                location,
            });
            setThreads((prev) =>
                prev.map((t) => (t.id === updated.id ? updated : t))
            );
            void loadWorkspace(true);
            toast({
                title: location ? "Customer location saved" : "Customer location cleared",
                description: location
                    ? `${updated.location} is saved for this customer's current & future orders.`
                    : "Delivery address cleared on this thread.",
            });
        } catch {
            toast({
                title: "Could not save location",
                variant: "destructive",
            });
        }
    };

    const handleSendPaymentLink = async (provider: "esewa" | "khalti") => {
        if (!selectedThread || sendingMessage) return;
        const label = provider === "khalti" ? "Khalti" : "eSewa";
        try {
            const { pay_url } = await paymentLinksApi.create({
                provider,
                thread_id: selectedThread.id,
            });
            const totalNpr = selectedThread.draft_items.reduce(
                (sum, line) => sum + line.line_total,
                0
            );
            await handleSendMessage(
                `Pay *NPR ${totalNpr.toLocaleString()}* securely with *${label}* using this link:\n${pay_url}\n\nPayment confirms automatically here — even if paid from another phone.`
            );
        } catch (err) {
            toast({
                title: `Could not create ${label} link`,
                description:
                    err instanceof Error
                        ? err.message
                        : "Make sure the chat has items in the cart first.",
                variant: "destructive",
            });
        }
    };

    const handleCreateThread = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newCustomerName.trim()) return;
        setCreatingThread(true);
        try {
            const created = await whatsappOrdersApi.createThread({
                customer_name: newCustomerName.trim(),
                phone: newCustomerPhone.trim(),
                location: newCustomerLocation.trim(),
            });
            setThreads((prev) => [created, ...prev]);
            setSelectedThreadId(created.id);
            setMobilePane("conversation");
            setNewCustomerName("");
            setNewCustomerPhone("");
            setNewCustomerLocation("");
            setNewChatOpen(false);
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
        } catch {
            toast({
                title: "Could not start chat",
                description: "Please check customer details.",
                variant: "destructive",
            });
        } finally {
            setCreatingThread(false);
        }
    };

    return (
        <div className="flex h-dvh w-full bg-background overflow-hidden">
            <ChatSidebar
                currentPath="/whatsapp-orders"
                hideMobileChrome={mobilePane === "conversation"}
            />

            <main
                className={cn(
                    "flex-1 flex flex-col h-dvh overflow-hidden lg:p-6 lg:pb-6",
                    mobilePane === "conversation"
                        ? "px-0 pt-0 pb-0"
                        : "px-3 pt-3 pb-[68px]"
                )}
            >
                <div
                    className={cn(
                        "max-w-7xl w-full mx-auto flex-1 flex flex-col min-h-0",
                        mobilePane === "conversation" ? "gap-0 lg:gap-2.5" : "gap-2.5"
                    )}
                >
                    {/* Clean Single-Row Chat Header — hidden on mobile when inside a conversation */}
                    <div
                        className={cn(
                            "flex-col sm:flex-row sm:items-center sm:justify-between gap-2 shrink-0",
                            mobilePane === "conversation"
                                ? "hidden lg:flex"
                                : "flex"
                        )}
                    >
                        <div className="min-w-0 pl-12 lg:pl-0 flex items-center justify-between gap-2">
                            <h1 className="text-xl font-bold tracking-tight text-foreground truncate">
                                WhatsApp Chats
                            </h1>
                        </div>

                        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:pb-0 shrink-0">
                            <button
                                type="button"
                                disabled={togglingAutoReply || !autoReplyRuleId}
                                onClick={async () => {
                                    if (!autoReplyRuleId) return;
                                    const nextState = !autoReplyEnabled;
                                    setTogglingAutoReply(true);
                                    try {
                                        await automationsApi.toggle(
                                            autoReplyRuleId,
                                            nextState
                                        );
                                        setAutoReplyEnabled(nextState);
                                        toast({
                                            title: nextState
                                                ? "AI Reply turned ON"
                                                : "AI Reply paused",
                                        });
                                    } catch {
                                        toast({
                                            title: "Could not update auto-reply",
                                            variant: "destructive",
                                        });
                                    } finally {
                                        setTogglingAutoReply(false);
                                    }
                                }}
                                className={cn(
                                    "inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0",
                                    autoReplyEnabled
                                        ? "border-primary/30 bg-primary/10 text-primary"
                                        : "border-border bg-card text-muted-foreground"
                                )}
                            >
                                <Bot className="w-3.5 h-3.5" />
                                AI {autoReplyEnabled ? "ON" : "OFF"}
                            </button>

                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setWaDialogInitialTab(
                                        waStatus?.mode || "evolution_qr"
                                    );
                                    setWaDialogOpen(true);
                                }}
                                className="bg-card border-border whitespace-nowrap h-8 text-xs shrink-0"
                            >
                                <QrCode className="w-3.5 h-3.5 mr-1 text-primary" />
                                {waStatus?.is_connected ? "Connected" : "Connect"}
                            </Button>

                            {storeSlug && (
                                <Button
                                    variant="outline"
                                    size="icon"
                                    onClick={() => {
                                        const fullUrl = `${window.location.origin}/store/${encodeURIComponent(storeSlug)}`;
                                        void navigator.clipboard
                                            .writeText(fullUrl)
                                            .then(() =>
                                                toast({
                                                    title: "Shop link copied",
                                                    description: fullUrl,
                                                })
                                            );
                                    }}
                                    title="Copy shop link"
                                    aria-label="Copy shop link"
                                    className="bg-card border-border h-8 w-8 shrink-0"
                                >
                                    <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                                </Button>
                            )}

                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setServiceDialogOpen(true)}
                                className={cn(
                                    "bg-card whitespace-nowrap h-8 text-xs shrink-0",
                                    serviceLevelInsight?.out_of_area_cities_requested.length
                                        ? "border-amber-300 text-amber-800 hover:bg-amber-50"
                                        : "border-border text-foreground"
                                )}
                            >
                                <Truck className="w-3.5 h-3.5 mr-1 text-primary" />
                                {serviceLevelPresets?.[
                                    businessProfile?.service_level?.tier ||
                                        serviceLevelInsight?.current_tier ||
                                        "express"
                                ]?.shortLabel || "Delivery"}
                            </Button>
                        </div>
                    </div>

                    {waStatus && !waStatus.is_connected && !dismissWaPrompt && (
                        <div
                            className={cn(
                                "rounded-xl bg-white border border-slate-200/80 px-3.5 py-2.5 flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0",
                                mobilePane === "conversation"
                                    ? "hidden lg:flex"
                                    : "flex"
                            )}
                        >
                            <p className="text-xs text-slate-600">
                                <span className="font-semibold text-slate-900">
                                    WhatsApp Business not linked
                                </span>{" "}
                                · Scan QR with your store phone to receive real customer messages automatically.
                            </p>
                            <div className="flex items-center gap-2 shrink-0">
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                        setWaDialogInitialTab("evolution_qr");
                                        setWaDialogOpen(true);
                                    }}
                                    className="h-8 text-xs bg-white"
                                >
                                    <QrCode className="w-3.5 h-3.5 mr-1.5 text-emerald-700" />
                                    Connect QR
                                </Button>
                                <button
                                    type="button"
                                    onClick={() => setDismissWaPrompt(true)}
                                    aria-label="Dismiss connection notice"
                                    className="p-1 text-slate-400 hover:text-slate-600"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        </div>
                    )}

                    {loading ? (
                        <div className="flex items-center justify-center py-24 text-slate-500 gap-2">
                            <Loader2 className="w-5 h-5 animate-spin text-primary" />
                            <span>Loading WhatsApp chats...</span>
                        </div>
                    ) : (
                        <div className="flex-1 flex flex-col min-h-0 gap-2.5">
                            <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] lg:gap-4 items-stretch flex-1 min-h-0">
                                {/* Left Rail: Customer Chats */}
                                <section
                                    className={cn(
                                        "rounded-xl bg-white border border-slate-200/80 flex flex-col overflow-hidden min-h-0",
                                        mobilePane !== "chats" && "hidden lg:flex"
                                    )}
                                >
                                    <div className="p-3.5 border-b border-slate-100 space-y-2.5 shrink-0">
                                        <div className="flex items-center justify-between gap-1.5 min-w-0">
                                            <h2 className="text-[13px] font-semibold text-slate-900 truncate">
                                                Customer Chats
                                            </h2>
                                            <div className="flex items-center gap-1 shrink-0">
                                                <Button
                                                    type="button"
                                                    size="icon"
                                                    variant="ghost"
                                                    onClick={() =>
                                                        loadWorkspace(false)
                                                    }
                                                    disabled={refreshing}
                                                    aria-label="Refresh chats"
                                                    className="h-7 w-7 text-muted-foreground shrink-0"
                                                >
                                                    <RefreshCw
                                                        className={cn(
                                                            "w-3.5 h-3.5",
                                                            refreshing &&
                                                                "animate-spin"
                                                        )}
                                                    />
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() =>
                                                        setNewChatOpen(true)
                                                    }
                                                    className="h-7 text-xs px-2.5 whitespace-nowrap shrink-0"
                                                >
                                                    <Plus className="w-3.5 h-3.5 mr-1" />
                                                    New
                                                </Button>
                                            </div>
                                        </div>

                                        <div className="relative">
                                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                                            <Input
                                                value={threadSearch}
                                                onChange={(e) =>
                                                    setThreadSearch(e.target.value)
                                                }
                                                placeholder="Search customer or phone..."
                                                aria-label="Search customer chats"
                                                className="pl-8 h-8 text-xs bg-slate-50 border-slate-200"
                                            />
                                        </div>

                                        <div className="flex flex-wrap items-center gap-1">
                                            {(
                                                [
                                                    {
                                                        key: "all",
                                                        label: `All (${threadCounts.all})`,
                                                    },
                                                    {
                                                        key: "active",
                                                        label: `Active (${threadCounts.active})`,
                                                    },
                                                    {
                                                        key: "completed",
                                                        label: `Confirmed (${threadCounts.completed})`,
                                                    },
                                                ] as const
                                            ).map((f) => (
                                                <button
                                                    key={f.key}
                                                    type="button"
                                                    onClick={() =>
                                                        setThreadFilter(f.key)
                                                    }
                                                    className={cn(
                                                        "px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 tabular-nums",
                                                        threadFilter === f.key
                                                            ? "bg-emerald-50 text-emerald-800"
                                                            : "text-slate-500 hover:text-slate-800"
                                                    )}
                                                >
                                                    {f.label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>

                                    <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
                                        {filteredThreads.length === 0 ? (
                                            <div className="p-6 text-center space-y-2">
                                                <p className="text-xs text-slate-500">
                                                    No matching customer chats.
                                                </p>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setThreadFilter("all");
                                                        setThreadSearch("");
                                                    }}
                                                    className="text-xs font-medium text-emerald-700 hover:underline"
                                                >
                                                    Reset filter
                                                </button>
                                            </div>
                                        ) : (
                                            filteredThreads.map((thread) => {
                                                const isSelected =
                                                    selectedThread?.id ===
                                                    thread.id;
                                                const lastMsg =
                                                    thread.messages[
                                                        thread.messages.length - 1
                                                    ];
                                                const isAwaitingShot =
                                                    thread.status !==
                                                        "completed" &&
                                                    thread.payment_status ===
                                                        "awaiting_screenshot";

                                                const rowStatusLabel =
                                                    thread.status === "completed"
                                                        ? "Confirmed"
                                                        : isAwaitingShot
                                                          ? "Awaiting Payment"
                                                          : thread.status ===
                                                              "awaiting_details"
                                                            ? "Needs Info"
                                                            : "AI Active";

                                                const rowStatusTone =
                                                    thread.status === "completed"
                                                        ? "text-emerald-700"
                                                        : isAwaitingShot ||
                                                            thread.status ===
                                                                "awaiting_details"
                                                          ? "text-amber-700"
                                                          : "text-slate-500";

                                                return (
                                                    <button
                                                        key={thread.id}
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedThreadId(
                                                                thread.id
                                                            );
                                                            setMobilePane(
                                                                "conversation"
                                                            );
                                                        }}
                                                        className={cn(
                                                            "w-full text-left p-3.5 transition-colors space-y-1",
                                                            isSelected
                                                                ? "bg-emerald-50/70"
                                                                : "hover:bg-slate-50"
                                                        )}
                                                    >
                                                        <div className="flex items-center justify-between gap-2">
                                                            <div className="flex items-center gap-1.5 min-w-0">
                                                                <span className="font-medium text-sm text-slate-900 truncate">
                                                                    {
                                                                        thread.customer_name
                                                                    }
                                                                </span>
                                                                {thread.source ===
                                                                    "website" && (
                                                                    <span className="text-[10px] font-mono text-slate-500 border border-slate-200 px-1 rounded shrink-0">
                                                                        Web
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="flex items-center gap-1.5 shrink-0">
                                                                <span className="text-[10px] text-slate-400 tabular-nums">
                                                                    {formatRelativeTime(
                                                                        thread.updated_at
                                                                    )}
                                                                </span>
                                                                <span
                                                                    className={cn(
                                                                        "text-[11px] font-medium",
                                                                        rowStatusTone
                                                                    )}
                                                                >
                                                                    {rowStatusLabel}
                                                                </span>
                                                            </div>
                                                        </div>
                                                        <div className="text-xs text-slate-500 truncate">
                                                            {[
                                                                thread.phone,
                                                                thread.location,
                                                            ]
                                                                .filter(Boolean)
                                                                .join(" · ") ||
                                                                "Contact details pending"}
                                                        </div>
                                                        {lastMsg && (
                                                            <p className="text-xs text-slate-400 truncate">
                                                                {stripWhatsAppFormatting(
                                                                    lastMsg.text
                                                                )}
                                                            </p>
                                                        )}
                                                    </button>
                                                );
                                            })
                                        )}
                                    </div>
                                </section>

                                {/* Right Pane: Pure Chat Stream & Manual Reply */}
                                <OrderChatStream
                                    selectedThread={selectedThread}
                                    savedCustomer={selectedSavedCustomer}
                                    currency={currency}
                                    waConnected={Boolean(waStatus?.is_connected)}
                                    waMode={waStatus?.mode ?? null}
                                    paymentMethods={paymentMethods}
                                    mobileVisible={mobilePane === "conversation"}
                                    copiedPhone={copiedPhone}
                                    onBackMobile={() => setMobilePane("chats")}
                                    onCopyPhone={() => {
                                        if (!selectedThread?.phone) return;
                                        navigator.clipboard
                                            .writeText(selectedThread.phone)
                                            .then(() => {
                                                setCopiedPhone(true);
                                                window.setTimeout(
                                                    () => setCopiedPhone(false),
                                                    1500
                                                );
                                            })
                                            .catch(() => {});
                                    }}
                                    onStartNewChat={() => setNewChatOpen(true)}
                                    composerMode={composerMode}
                                    onChangeComposerMode={setComposerMode}
                                    messageText={messageText}
                                    onChangeMessageText={setMessageText}
                                    sendingMessage={sendingMessage}
                                    suggestingReply={suggestingReply}
                                    onSuggestReply={handleSuggestReply}
                                    onSendMessage={handleSendMessage}
                                    onUpdateLocation={handleUpdateThreadLocation}
                                    onSendPaymentLink={handleSendPaymentLink}
                                    messagesEndRef={messagesEndRef}
                                />
                            </div>
                        </div>
                    )}
                </div>
            </main>

            {/* Service Level & Saved Customer Locations Dialog */}
            <ServiceLevelDialog
                open={serviceDialogOpen}
                onOpenChange={setServiceDialogOpen}
                profile={businessProfile}
                insight={serviceLevelInsight}
                presets={serviceLevelPresets}
                savedCustomers={savedCustomers}
                onUpdated={({ profile, insight, savedCustomers: nextSaved }) => {
                    setBusinessProfile(profile);
                    setServiceLevelInsight(insight);
                    setSavedCustomers(nextSaved);
                }}
            />

            {/* WhatsApp Connect Modal */}
            <WhatsAppConnectDialog
                open={waDialogOpen}
                onOpenChange={setWaDialogOpen}
                initialTab={waDialogInitialTab}
                onStatusChange={(connected) => {
                    if (Boolean(waStatus?.is_connected) !== connected) {
                        void loadWorkspace(true);
                    }
                }}
            />

            {/* New Customer Chat Modal */}
            <Dialog open={newChatOpen} onOpenChange={setNewChatOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>New Customer Chat</DialogTitle>
                        <DialogDescription>
                            Start a WhatsApp conversation thread for a customer.
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleCreateThread} className="space-y-4">
                        <div className="space-y-1.5">
                            <Label htmlFor="wa-cust-name">Customer Name</Label>
                            <Input
                                id="wa-cust-name"
                                value={newCustomerName}
                                onChange={(e) =>
                                    setNewCustomerName(e.target.value)
                                }
                                placeholder="e.g., Sita Rai"
                                required
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="wa-cust-phone">
                                Phone Number (optional)
                            </Label>
                            <Input
                                id="wa-cust-phone"
                                value={newCustomerPhone}
                                onChange={(e) =>
                                    setNewCustomerPhone(e.target.value)
                                }
                                placeholder="+977 98..."
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="wa-cust-loc">
                                Delivery Area (optional)
                            </Label>
                            <Input
                                id="wa-cust-loc"
                                value={newCustomerLocation}
                                onChange={(e) =>
                                    setNewCustomerLocation(e.target.value)
                                }
                                placeholder="e.g., Patan, Lalitpur"
                            />
                        </div>
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setNewChatOpen(false)}
                            >
                                Cancel
                            </Button>
                            <Button type="submit" disabled={creatingThread}>
                                {creatingThread && (
                                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                                )}
                                Start Chat
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    );
}
