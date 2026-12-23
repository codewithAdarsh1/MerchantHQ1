import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    whatsappConnectorApi,
    type WhatsAppCloudDiagnostics,
    type WhatsAppConnectionStatus,
} from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import {
    CheckCircle2,
    AlertCircle,
    Loader2,
    QrCode,
    Copy,
    Check,
    RefreshCw,
    ArrowUpRight,
    Unplug,
    Link2,
    ShieldCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface WhatsAppConnectDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onStatusChange?: (connected: boolean) => void;
    initialTab?: ConnectTab;
}

type ConnectTab = "free_link" | "cloud_api" | "evolution_qr";

export default function WhatsAppConnectDialog({
    open,
    onOpenChange,
    onStatusChange,
    initialTab,
}: WhatsAppConnectDialogProps) {
    const navigate = useNavigate();
    const { toast } = useToast();

    const [status, setStatus] = useState<WhatsAppConnectionStatus | null>(null);
    const [activeTab, setActiveTab] = useState<ConnectTab>(
        initialTab || "free_link"
    );
    const [loadingStatus, setLoadingStatus] = useState(false);

    // Free wa.me Store Link state
    const [businessPhone, setBusinessPhone] = useState("");
    const [savingFreeLink, setSavingFreeLink] = useState(false);

    // Official Meta WhatsApp Cloud API state
    const [phoneNumberId, setPhoneNumberId] = useState("");
    const [cloudToken, setCloudToken] = useState("");
    const [verifyToken, setVerifyToken] = useState("");
    const [connectingCloud, setConnectingCloud] = useState(false);
    const [editingCloudCreds, setEditingCloudCreds] = useState(false);
    const [testToPhone, setTestToPhone] = useState("");
    const [testSendMode, setTestSendMode] = useState<"template" | "text">("template");
    const [testingReply, setTestingReply] = useState(false);
    const [testReplyResult, setTestReplyResult] = useState<{
        ok: boolean;
        message: string;
    } | null>(null);
    const [checkingDiagnostics, setCheckingDiagnostics] = useState(false);
    const [diagnostics, setDiagnostics] =
        useState<WhatsAppCloudDiagnostics | null>(null);

    // Evolution / Baileys QR & Phone Pairing state
    const [startingPair, setStartingPair] = useState(false);
    const [requestingCode, setRequestingCode] = useState(false);
    const [pairingPhone, setPairingPhone] = useState("");
    const [disconnecting, setDisconnecting] = useState(false);
    const [qrCode, setQrCode] = useState<string | null>(null);
    const [pairingCode, setPairingCode] = useState<string | null>(null);
    const [setupMessage, setSetupMessage] = useState<string | null>(null);
    const [copiedKey, setCopiedKey] = useState<string | null>(null);

    const pollTimerRef = useRef<number | null>(null);
    const onStatusChangeRef = useRef(onStatusChange);
    onStatusChangeRef.current = onStatusChange;

    const stopPolling = useCallback(() => {
        if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
        }
    }, []);

    const refreshStatus = useCallback(
        async (applyInitialTab = false) => {
            try {
                const data = await whatsappConnectorApi.getStatus();
                setStatus(data);
                if (data.business_phone) {
                    setBusinessPhone(data.business_phone);
                }
                if (data.cloud_phone_number_id) {
                    setPhoneNumberId(data.cloud_phone_number_id);
                }
                if (data.cloud_verify_token) {
                    setVerifyToken(data.cloud_verify_token);
                }
                if (applyInitialTab) {
                    if (initialTab && !data.is_connected) {
                        setActiveTab(initialTab);
                    } else if (data.mode === "cloud_api") {
                        setActiveTab("cloud_api");
                        setEditingCloudCreds(!data.is_connected);
                    } else if (data.mode === "evolution_qr") {
                        setActiveTab("evolution_qr");
                    } else if (data.mode === "free_link") {
                        setActiveTab("free_link");
                    } else if (initialTab) {
                        setActiveTab(initialTab);
                    }
                }

                onStatusChangeRef.current?.(Boolean(data.is_connected));
                if (data.is_connected) {
                    setQrCode(null);
                    setPairingCode(null);
                    setSetupMessage(null);
                    stopPolling();
                } else if (
                    data.mode === "evolution_qr" &&
                    (data.state === "close" || data.state === "not_found")
                ) {
                    setQrCode(null);
                    setPairingCode(null);
                    stopPolling();
                    if (data.cloud_last_error) {
                        setSetupMessage(data.cloud_last_error);
                    }
                } else {
                    if (data.qrcode) {
                        setQrCode(data.qrcode);
                    }
                    if (data.pairingCode) {
                        setPairingCode(data.pairingCode);
                    }
                }
                return data;
            } catch {
                return null;
            }
        },
        [initialTab, stopPolling]
    );

    useEffect(() => {
        if (!open) {
            stopPolling();
            return;
        }
        let cancelled = false;
        setLoadingStatus(true);
        setSetupMessage(null);
        setTestReplyResult(null);
        if (initialTab) {
            setActiveTab(initialTab);
        }
        refreshStatus(true).then((data) => {
            if (cancelled) return;
            if (data?.mode === "cloud_api" && data?.is_connected) {
                whatsappConnectorApi
                    .getCloudDiagnostics()
                    .then((diag) => {
                        if (!cancelled) setDiagnostics(diag);
                    })
                    .catch(() => {});
            }
        }).finally(() => {
            if (!cancelled) setLoadingStatus(false);
        });
        return () => {
            cancelled = true;
            stopPolling();
        };
    }, [open, initialTab, refreshStatus, stopPolling]);

    const copyValue = async (key: string, value: string) => {
        try {
            await navigator.clipboard.writeText(value);
            setCopiedKey(key);
            window.setTimeout(() => setCopiedKey(null), 1800);
        } catch {
            toast({
                title: "Copy failed",
                description: "Select and copy the value manually.",
            });
        }
    };

    const handleSaveFreeLink = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!businessPhone.trim() || savingFreeLink) return;
        setSavingFreeLink(true);
        setSetupMessage(null);
        try {
            const data = await whatsappConnectorApi.saveFreeLink(
                businessPhone.trim()
            );
            setStatus(data);
            onStatusChangeRef.current?.(Boolean(data.is_connected));
            toast({
                title: "WhatsApp order link saved",
                description: `Campaigns and storefront now link to ${data.business_phone}.`,
            });
        } catch (err: unknown) {
            const detail = (
                err as { response?: { data?: { detail?: string } } }
            )?.response?.data?.detail;
            toast({
                title: "Invalid phone number",
                description:
                    detail || "Include country code, e.g. +9779841000000.",
                variant: "destructive",
            });
        } finally {
            setSavingFreeLink(false);
        }
    };

    const handleConnectCloudApi = async (e: React.FormEvent) => {
        e.preventDefault();
        const hasSavedToken = Boolean(
            status?.mode === "cloud_api" &&
                status?.has_cloud_token &&
                status?.cloud_phone_number_id === phoneNumberId.trim()
        );
        if (
            !phoneNumberId.trim() ||
            (!cloudToken.trim() && !hasSavedToken) ||
            connectingCloud
        ) {
            return;
        }
        setConnectingCloud(true);
        setSetupMessage(null);
        try {
            const data = await whatsappConnectorApi.connectCloudApi({
                phone_number_id: phoneNumberId.trim(),
                ...(cloudToken.trim() ? { access_token: cloudToken.trim() } : {}),
                verify_token: verifyToken.trim() || undefined,
            });
            setStatus(data);
            setCloudToken("");
            setEditingCloudCreds(false);
            onStatusChangeRef.current?.(Boolean(data.is_connected));
            toast({
                title: "WhatsApp Cloud API verified",
                description: `${data.cloud_verified_name || "WhatsApp"} (${data.cloud_display_phone}) is connected.`,
            });
        } catch (err: unknown) {
            const detail = (
                err as { response?: { data?: { detail?: string } } }
            )?.response?.data?.detail;
            setSetupMessage(
                detail ||
                    "Could not verify Phone Number ID and Access Token with Meta Graph API."
            );
        } finally {
            setConnectingCloud(false);
        }
    };

    const handleCheckCloudDiagnostics = async () => {
        if (checkingDiagnostics) return;
        setCheckingDiagnostics(true);
        try {
            const diag = await whatsappConnectorApi.getCloudDiagnostics();
            setDiagnostics(diag);
            await refreshStatus(false);
        } catch (err: unknown) {
            const detail = (
                err as { response?: { data?: { detail?: string } } }
            )?.response?.data?.detail;
            setDiagnostics({
                ok: false,
                inbound_count: 0,
                outbound_count: 0,
                detail:
                    detail ||
                    "Could not verify live Meta Graph API connection.",
            });
        } finally {
            setCheckingDiagnostics(false);
        }
    };

    const handleTestCloudReply = async () => {
        if (!testToPhone.trim() || testingReply) return;
        setTestingReply(true);
        setTestReplyResult(null);
        try {
            const resp = await whatsappConnectorApi.testCloudReply({
                to_phone: testToPhone.trim(),
                mode: testSendMode,
                ...(testSendMode === "template"
                    ? { template_name: "hello_world" }
                    : { message: "Hi! What items do you have in stock?" }),
            });
            setStatus(resp.state);
            setTestReplyResult({
                ok: true,
                message: resp.detail,
            });
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
        } catch (err: unknown) {
            const respData = (
                err as {
                    response?: {
                        data?: {
                            detail?: string;
                            state?: WhatsAppConnectionStatus;
                        };
                    };
                }
            )?.response?.data;
            if (respData?.state) setStatus(respData.state);
            setTestReplyResult({
                ok: false,
                message:
                    respData?.detail ||
                    "Meta Cloud API could not deliver the test message.",
            });
        } finally {
            setTestingReply(false);
        }
    };

    const handleStartPairing = async (forceRefresh = false) => {
        setStartingPair(true);
        setSetupMessage(null);
        setQrCode(null);
        setPairingCode(null);
        stopPolling();

        try {
            const data = await whatsappConnectorApi.createOrConnect({
                refresh: forceRefresh,
            });
            setStatus(data);
            onStatusChangeRef.current?.(Boolean(data.is_connected));

            if (data.is_connected) {
                toast({
                    title: "WhatsApp connected",
                    description: "Your WhatsApp Sales Agent is live.",
                });
                return;
            }

            if (data.qrcode || data.pairingCode) {
                if (data.qrcode) setQrCode(data.qrcode);
                if (data.pairingCode) setPairingCode(data.pairingCode);
                pollTimerRef.current = window.setInterval(() => {
                    void refreshStatus();
                }, 3000);
            } else if (data.state === "connecting") {
                setSetupMessage(
                    "WhatsApp Web session is starting — waiting for QR code..."
                );
                pollTimerRef.current = window.setInterval(() => {
                    void refreshStatus();
                }, 2500);
            } else {
                setSetupMessage(
                    data.cloud_last_error ||
                        "WhatsApp Web session did not return a QR code. Click Show QR Code to retry."
                );
            }
        } catch (err: unknown) {
            const respData = (
                err as {
                    response?: {
                        data?: {
                            detail?: string;
                            webhook_url?: string;
                            instance_name?: string;
                            code?: string;
                        };
                    };
                }
            )?.response?.data;

            if (respData?.webhook_url || respData?.instance_name) {
                setStatus((prev) => ({
                    instance_exists: prev?.instance_exists ?? false,
                    is_connected: prev?.is_connected ?? false,
                    state: prev?.state ?? "not_found",
                    mode: prev?.mode,
                    business_phone: prev?.business_phone,
                    instance_name: respData.instance_name ?? prev?.instance_name,
                    webhook_url: respData.webhook_url ?? prev?.webhook_url,
                    configured: true,
                }));
            }
            setSetupMessage(
                respData?.detail ||
                    "Could not generate WhatsApp QR right now. Click Show QR Code to try again."
            );
        } finally {
            setStartingPair(false);
        }
    };

    const handleRequestPairingCode = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!pairingPhone.trim() || requestingCode) return;
        setRequestingCode(true);
        setSetupMessage(null);
        setQrCode(null);
        setPairingCode(null);
        stopPolling();

        try {
            const data = await whatsappConnectorApi.requestPairingCode(
                pairingPhone.trim()
            );
            setStatus(data);
            onStatusChangeRef.current?.(Boolean(data.is_connected));

            if (data.is_connected) {
                toast({
                    title: "WhatsApp connected",
                    description: "Your WhatsApp Sales Agent is live.",
                });
                return;
            }
            if (data.pairingCode) {
                setPairingCode(data.pairingCode);
                if (data.qrcode) setQrCode(data.qrcode);
                pollTimerRef.current = window.setInterval(() => {
                    void refreshStatus();
                }, 3000);
            } else {
                setSetupMessage(
                    data.cloud_last_error ||
                        "Could not get pairing code. Try scanning the QR code instead."
                );
            }
        } catch (err: unknown) {
            const detail = (
                err as { response?: { data?: { detail?: string } } }
            )?.response?.data?.detail;
            setSetupMessage(
                detail ||
                    "Could not generate a WhatsApp pairing code. Check the country code and try again."
            );
        } finally {
            setRequestingCode(false);
        }
    };

    const handleDisconnect = async () => {
        setDisconnecting(true);
        try {
            await whatsappConnectorApi.disconnect();
            setQrCode(null);
            setPairingCode(null);
            setBusinessPhone("");
            setCloudToken("");
            setTestReplyResult(null);
            setEditingCloudCreds(true);
            await refreshStatus(true);
            toast({
                title: "WhatsApp disconnected",
                description: "WhatsApp connection settings cleared.",
            });
        } catch {
            toast({
                title: "Disconnect failed",
                description: "Could not remove the WhatsApp connection.",
                variant: "destructive",
            });
        } finally {
            setDisconnecting(false);
        }
    };

    const isConnected = Boolean(status?.is_connected);
    const activePhoneDigits = (
        status?.business_phone ||
        status?.cloud_display_phone ||
        businessPhone
    ).replace(/\D/g, "");
    const storeWaLink = activePhoneDigits
        ? `https://wa.me/${activePhoneDigits}?text=${encodeURIComponent("Hi! I'd like to place an order.")}`
        : null;

    const statusText = isConnected
        ? status?.mode === "cloud_api"
            ? `Cloud API connected · ${status.cloud_display_phone}`
            : status?.mode === "evolution_qr"
              ? "Phone QR active"
              : `Order link active · ${status?.business_phone}`
        : qrCode
          ? "Scan QR"
          : "Not connected";

    const isMetaTestNumber =
        status?.cloud_verified_name?.toLowerCase().includes("test") ||
        Boolean(status?.cloud_display_phone?.replace(/\D/g, "").startsWith("1555"));

    const isCloudConnected = Boolean(isConnected && status?.mode === "cloud_api");
    const hasSavedCloudToken = Boolean(
        isCloudConnected &&
            status?.has_cloud_token &&
            status?.cloud_phone_number_id === phoneNumberId.trim()
    );

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-xl w-[calc(100vw-2rem)] max-h-[90vh] overflow-y-auto">
                <DialogHeader className="min-w-0 pr-6 space-y-1">
                    <DialogTitle>Connect WhatsApp</DialogTitle>
                    <p
                        className={cn(
                            "text-xs font-medium",
                            isConnected ? "text-emerald-700" : "text-slate-500"
                        )}
                    >
                        {statusText}
                    </p>
                    <DialogDescription>
                        Choose how customers reach you on WhatsApp: a quick order link, automatic AI replies via Meta Cloud API, or phone QR pairing.
                    </DialogDescription>
                </DialogHeader>

                {loadingStatus ? (
                    <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-500">
                        <Loader2 className="w-4 h-4 animate-spin text-primary" />
                        <span>Checking WhatsApp connection...</span>
                    </div>
                ) : (
                    <div className="space-y-4 py-1 min-w-0 w-full">
                        {/* Segmented mode selector */}
                        <div
                            role="tablist"
                            aria-label="WhatsApp connection method"
                            className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg"
                        >
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === "free_link"}
                                onClick={() => {
                                    setActiveTab("free_link");
                                    setSetupMessage(null);
                                }}
                                className={cn(
                                    "px-1.5 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium rounded-md transition-colors whitespace-nowrap",
                                    activeTab === "free_link"
                                        ? "bg-white text-slate-900 shadow-sm"
                                        : "text-slate-600 hover:text-slate-900"
                                )}
                            >
                                <span className="sm:hidden">Order Link</span>
                                <span className="hidden sm:inline">Quick Order Link</span>
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === "cloud_api"}
                                onClick={() => {
                                    setActiveTab("cloud_api");
                                    setSetupMessage(null);
                                }}
                                className={cn(
                                    "px-1.5 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium rounded-md transition-colors whitespace-nowrap",
                                    activeTab === "cloud_api"
                                        ? "bg-white text-slate-900 shadow-sm"
                                        : "text-slate-600 hover:text-slate-900"
                                )}
                            >
                                <span className="sm:hidden">Cloud AI</span>
                                <span className="hidden sm:inline">Auto-Reply (Cloud)</span>
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === "evolution_qr"}
                                onClick={() => {
                                    setActiveTab("evolution_qr");
                                    setSetupMessage(null);
                                }}
                                className={cn(
                                    "px-1.5 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium rounded-md transition-colors whitespace-nowrap",
                                    activeTab === "evolution_qr"
                                        ? "bg-white text-slate-900 shadow-sm"
                                        : "text-slate-600 hover:text-slate-900"
                                )}
                            >
                                <span className="sm:hidden">Phone QR</span>
                                <span className="hidden sm:inline">Phone QR Pair</span>
                            </button>
                        </div>

                        {activeTab === "free_link" && (
                            <form
                                onSubmit={handleSaveFreeLink}
                                className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                            >
                                <div className="space-y-1">
                                    <p className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                        <Link2 className="w-4 h-4 text-emerald-700" />
                                        Instant WhatsApp Order Link
                                    </p>
                                    <p className="text-xs text-slate-600 leading-relaxed">
                                        Save your WhatsApp number once to attach direct &ldquo;Order on WhatsApp&rdquo; buttons to every campaign and your online storefront.
                                    </p>
                                </div>

                                <div className="space-y-1.5">
                                    <Label htmlFor="wa-free-phone">
                                        Store WhatsApp Number (with country code)
                                    </Label>
                                    <div className="flex gap-2">
                                        <Input
                                            id="wa-free-phone"
                                            value={businessPhone}
                                            onChange={(e) =>
                                                setBusinessPhone(e.target.value)
                                            }
                                            placeholder="+9779841000000"
                                            className="bg-white"
                                        />
                                        <Button
                                            type="submit"
                                            disabled={
                                                savingFreeLink ||
                                                !businessPhone.trim()
                                            }
                                            className="shrink-0 whitespace-nowrap"
                                        >
                                            {savingFreeLink && (
                                                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                                            )}
                                            Save Number
                                        </Button>
                                    </div>
                                </div>

                                {storeWaLink && status?.is_connected && (
                                    <div className="rounded-lg border border-emerald-200 bg-white p-3 space-y-2">
                                        <p className="text-xs font-medium text-emerald-800 flex items-center gap-1.5">
                                            <CheckCircle2 className="w-3.5 h-3.5" />
                                            Active Store Order Link
                                        </p>
                                        <div className="flex items-center gap-2">
                                            <code className="min-w-0 flex-1 truncate text-xs font-mono bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-700">
                                                {storeWaLink}
                                            </code>
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="icon"
                                                aria-label="Copy WhatsApp store link"
                                                onClick={() =>
                                                    copyValue(
                                                        "wa_link",
                                                        storeWaLink
                                                    )
                                                }
                                                className="h-8 w-8 shrink-0"
                                            >
                                                {copiedKey === "wa_link" ? (
                                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                                ) : (
                                                    <Copy className="w-3.5 h-3.5" />
                                                )}
                                            </Button>
                                        </div>
                                    </div>
                                )}
                            </form>
                        )}

                        {activeTab === "cloud_api" && (
                            <div className="space-y-3.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="space-y-1">
                                        <p className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                            <ShieldCheck className="w-4 h-4 text-emerald-700" />
                                            Automatic WhatsApp AI Replies
                                        </p>
                                        <p className="text-xs text-slate-600 leading-relaxed">
                                            Connect Meta Cloud API and verify the webhook so AI replies inside WhatsApp automatically.
                                        </p>
                                    </div>
                                    {isCloudConnected && (
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            onClick={() =>
                                                setEditingCloudCreds((v) => !v)
                                            }
                                            className="h-7 px-2 text-xs text-slate-600 shrink-0"
                                        >
                                            {editingCloudCreds
                                                ? "Hide keys"
                                                : "Edit keys"}
                                        </Button>
                                    )}
                                </div>

                                {isCloudConnected && (
                                    <div
                                        className={cn(
                                            "rounded-lg border p-3 space-y-1.5 text-xs",
                                            diagnostics?.can_send_message ===
                                                "BLOCKED"
                                                ? "border-amber-200 bg-amber-50/70 text-amber-950"
                                                : "border-emerald-200 bg-emerald-50/80 text-emerald-900"
                                        )}
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                                            <span className="flex items-center gap-2">
                                                {diagnostics?.can_send_message ===
                                                "BLOCKED" ? (
                                                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                                                ) : (
                                                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                                                )}
                                                <span>
                                                    {diagnostics?.can_send_message ===
                                                    "BLOCKED"
                                                        ? "API keys saved for"
                                                        : "Connected as"}{" "}
                                                    <strong>
                                                        {status?.cloud_verified_name}
                                                    </strong>{" "}
                                                    ({status?.cloud_display_phone})
                                                </span>
                                            </span>
                                            <span
                                                className={cn(
                                                    "font-medium shrink-0",
                                                    status?.cloud_webhook_verified_at &&
                                                        diagnostics?.webhook_subscribed !==
                                                            false
                                                        ? "text-emerald-700"
                                                        : "text-amber-700"
                                                )}
                                            >
                                                {diagnostics?.can_send_message ===
                                                "BLOCKED"
                                                    ? "Blocked by Meta"
                                                    : status?.cloud_webhook_verified_at
                                                      ? "Webhook Verified"
                                                      : "Webhook Pending"}
                                            </span>
                                        </div>
                                        {isMetaTestNumber && (
                                            <p className="text-[11px] text-emerald-800/90 pl-6 leading-relaxed">
                                                <strong>Meta Test Number limit:</strong> Meta only lets test numbers reply to numbers added under{" "}
                                                <strong>
                                                    Meta App → WhatsApp → API Setup → To → Manage phone number list
                                                </strong>
                                                . To reply to <strong>any customer number</strong>, add your own real business number in{" "}
                                                <strong>Meta App → API Setup → Add phone number</strong> and connect its Phone Number ID here.
                                            </p>
                                        )}
                                    </div>
                                )}

                                {status?.cloud_webhook_url &&
                                    status.cloud_webhook_public_reachable === false && (
                                        <div className="rounded-lg border border-amber-200 bg-amber-50/90 p-3 flex items-start gap-2 text-xs text-amber-950">
                                            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                                            <div className="space-y-2">
                                                <div className="space-y-1">
                                                    <p className="font-semibold">
                                                        Preview URL blocks incoming Meta webhooks
                                                    </p>
                                                    <p className="text-amber-900 leading-relaxed">
                                                        This private preview URL (<code className="font-mono text-[11px]">ais-dev-*</code> or localhost) requires login, so Meta cannot send incoming WhatsApp messages here yet. Publish/Share the app to a public HTTPS URL—or connect right now with Phone QR Pair.
                                                    </p>
                                                </div>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() => {
                                                        setActiveTab("evolution_qr");
                                                        setSetupMessage(null);
                                                    }}
                                                    className="h-7 text-xs bg-white border-amber-300 text-amber-950 hover:bg-amber-100/70"
                                                >
                                                    Switch to Phone QR Pair (Works Now)
                                                </Button>
                                            </div>
                                        </div>
                                    )}

                                {(diagnostics?.can_send_message === "BLOCKED" ||
                                    Boolean(status?.cloud_last_error)) && (
                                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 flex items-start gap-2 text-xs text-red-900">
                                        <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                                        <div className="space-y-1.5 min-w-0 flex-1">
                                            <p className="font-semibold">
                                                Meta is blocking real WhatsApp delivery right now
                                            </p>
                                            {diagnostics?.health_blockers &&
                                            diagnostics.health_blockers.length > 0 ? (
                                                <ul className="space-y-1 text-[11px] leading-relaxed list-disc pl-4">
                                                    {diagnostics.health_blockers.map(
                                                        (b, idx) => (
                                                            <li key={`${b.entity_type}-${idx}`}>
                                                                <strong>
                                                                    {b.error_code
                                                                        ? `#${b.error_code}`
                                                                        : b.entity_type}
                                                                    :
                                                                </strong>{" "}
                                                                {b.description}
                                                            </li>
                                                        )
                                                    )}
                                                </ul>
                                            ) : (
                                                <p className="text-[11px] leading-relaxed">
                                                    {status?.cloud_last_error}
                                                </p>
                                            )}
                                            {diagnostics &&
                                                diagnostics.webhook_subscribed === false && (
                                                    <p className="text-[11px] leading-relaxed text-red-800">
                                                        <strong>Webhook not subscribed:</strong> Meta App{" "}
                                                        <code className="font-mono">messages</code>{" "}
                                                        webhook is not active on this WABA, so customer messages to{" "}
                                                        {status?.cloud_display_phone} cannot reach MerchantHQ yet.
                                                    </p>
                                                )}
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                onClick={() => {
                                                    setActiveTab("evolution_qr");
                                                    setSetupMessage(null);
                                                }}
                                                className="h-7 text-xs bg-white border-red-300 text-red-900 hover:bg-red-100/60"
                                            >
                                                Use Phone QR Pair Instead (Works Without Meta Billing)
                                            </Button>
                                        </div>
                                    </div>
                                )}

                                {(!isCloudConnected || editingCloudCreds) && (
                                    <form
                                        onSubmit={handleConnectCloudApi}
                                        className="space-y-3 pt-1"
                                    >
                                        <div className="grid sm:grid-cols-2 gap-3">
                                            <div className="space-y-1.5">
                                                <Label htmlFor="wa-cloud-phone-id">
                                                    Phone Number ID
                                                </Label>
                                                <Input
                                                    id="wa-cloud-phone-id"
                                                    value={phoneNumberId}
                                                    onChange={(e) =>
                                                        setPhoneNumberId(
                                                            e.target.value
                                                        )
                                                    }
                                                    placeholder="e.g. 1532664189931021"
                                                    className="bg-white font-mono text-xs"
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="wa-cloud-token">
                                                    {hasSavedCloudToken
                                                        ? "New Meta Token (optional)"
                                                        : "Meta Access Token"}
                                                </Label>
                                                <Input
                                                    id="wa-cloud-token"
                                                    type="password"
                                                    value={cloudToken}
                                                    onChange={(e) =>
                                                        setCloudToken(
                                                            e.target.value
                                                        )
                                                    }
                                                    placeholder={
                                                        hasSavedCloudToken
                                                            ? "Saved · paste to replace"
                                                            : "EAA..."
                                                    }
                                                    className="bg-white font-mono text-xs"
                                                />
                                            </div>
                                        </div>

                                        {setupMessage && (
                                            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 flex items-start gap-2 text-xs text-amber-900">
                                                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                                                <span>{setupMessage}</span>
                                            </div>
                                        )}

                                        <Button
                                            type="submit"
                                            disabled={
                                                connectingCloud ||
                                                !phoneNumberId.trim() ||
                                                (!cloudToken.trim() &&
                                                    !hasSavedCloudToken)
                                            }
                                            className="w-full"
                                        >
                                            {connectingCloud && (
                                                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                                            )}
                                            {hasSavedCloudToken &&
                                            !cloudToken.trim()
                                                ? "Re-verify Connection"
                                                : "Verify & Connect Cloud API"}
                                        </Button>
                                    </form>
                                )}

                                {/* Required Meta Webhook Setup (Always visible when unverified so users don't miss it) */}
                                {status?.cloud_webhook_url && (
                                    <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5 text-xs">
                                        <div className="flex items-center justify-between gap-2">
                                            <p className="font-semibold text-slate-800">
                                                Meta Webhook Setup (Required for Auto-Reply)
                                            </p>
                                            {status.cloud_last_webhook_at && (
                                                <span className="text-[11px] text-emerald-700 font-medium">
                                                    Events active
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-[11px] text-slate-500">
                                            In{" "}
                                            <a
                                                href="https://developers.facebook.com/apps/"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="text-emerald-700 underline"
                                            >
                                                Meta App → WhatsApp → Configuration
                                            </a>
                                            , paste Callback URL &amp; Verify Token, click{" "}
                                            <strong>Verify and save</strong>, and turn on{" "}
                                            <strong>messages</strong> webhook field.
                                        </p>

                                        <div className="space-y-1">
                                            <span className="text-[11px] font-medium text-slate-600">
                                                Callback URL
                                            </span>
                                            <div className="flex items-center gap-2">
                                                <code className="min-w-0 flex-1 truncate text-[11px] font-mono text-slate-700 bg-slate-50 px-2 py-1 rounded border border-slate-200">
                                                    {status.cloud_webhook_url}
                                                </code>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="icon"
                                                    aria-label="Copy Cloud API webhook URL"
                                                    onClick={() =>
                                                        copyValue(
                                                            "cloud_wh",
                                                            status.cloud_webhook_url!
                                                        )
                                                    }
                                                    className="h-7 w-7 shrink-0"
                                                >
                                                    {copiedKey === "cloud_wh" ? (
                                                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                                                    ) : (
                                                        <Copy className="w-3.5 h-3.5" />
                                                    )}
                                                </Button>
                                            </div>
                                        </div>

                                        <div className="space-y-1">
                                            <span className="text-[11px] font-medium text-slate-600">
                                                Verify Token
                                            </span>
                                            <div className="flex items-center gap-2">
                                                <code className="min-w-0 flex-1 truncate text-[11px] font-mono text-slate-700 bg-slate-50 px-2 py-1 rounded border border-slate-200">
                                                    {verifyToken ||
                                                        status.cloud_verify_token ||
                                                        "merchanthq-verify"}
                                                </code>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="icon"
                                                    aria-label="Copy Verify Token"
                                                    onClick={() =>
                                                        copyValue(
                                                            "cloud_vt",
                                                            verifyToken ||
                                                                status.cloud_verify_token ||
                                                                "merchanthq-verify"
                                                        )
                                                    }
                                                    className="h-7 w-7 shrink-0"
                                                >
                                                    {copiedKey === "cloud_vt" ? (
                                                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                                                    ) : (
                                                        <Copy className="w-3.5 h-3.5" />
                                                    )}
                                                </Button>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {/* Test Outbound Message & Live Diagnostics */}
                                {isCloudConnected && (
                                    <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-3">
                                        <div className="flex items-center justify-between gap-2 flex-wrap">
                                            <Label
                                                htmlFor="wa-test-to-phone"
                                                className="text-xs font-semibold text-slate-800"
                                            >
                                                Test Live Fetch &amp; Post Message
                                            </Label>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                disabled={checkingDiagnostics}
                                                onClick={
                                                    handleCheckCloudDiagnostics
                                                }
                                                className="h-7 px-2 text-xs text-emerald-700 hover:text-emerald-800"
                                            >
                                                {checkingDiagnostics ? (
                                                    <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                                                ) : (
                                                    <RefreshCw className="w-3.5 h-3.5 mr-1" />
                                                )}
                                                Verify Fetch &amp; Webhook
                                            </Button>
                                        </div>

                                        {diagnostics && (
                                            <div
                                                className={cn(
                                                    "rounded-md border px-2.5 py-2 text-[11px] space-y-1",
                                                    !diagnostics.ok ||
                                                        diagnostics.can_send_message ===
                                                            "BLOCKED"
                                                        ? "border-red-200 bg-red-50 text-red-900"
                                                        : "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                                                )}
                                            >
                                                {diagnostics.ok ? (
                                                    <>
                                                        <p className="font-medium">
                                                            {diagnostics.can_send_message === "BLOCKED"
                                                                ? "Meta API reachable, but outbound delivery is BLOCKED"
                                                                : "Meta Graph API reachable"}{" "}
                                                            · {diagnostics.verified_name} (
                                                            {diagnostics.display_phone_number})
                                                        </p>
                                                        <p className="text-slate-700 tabular-nums">
                                                            Fetched in inbox:{" "}
                                                            {diagnostics.inbound_count} inbound ·{" "}
                                                            {diagnostics.outbound_count} outbound (
                                                            {diagnostics.delivered_count ?? 0} sent,{" "}
                                                            {diagnostics.failed_count ?? 0} failed)
                                                        </p>
                                                        <p className="text-slate-600">
                                                            Webhook:{" "}
                                                            {diagnostics.webhook_subscribed
                                                                ? "App subscribed to messages"
                                                                : "App NOT subscribed on Meta WABA"}
                                                            {" · "}
                                                            {diagnostics.last_webhook_at
                                                                ? `Last event: ${new Date(diagnostics.last_webhook_at).toLocaleString()}`
                                                                : "0 webhook events received"}
                                                        </p>
                                                    </>
                                                ) : (
                                                    <p>{diagnostics.detail}</p>
                                                )}
                                            </div>
                                        )}

                                        <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setTestSendMode("template")
                                                }
                                                className={cn(
                                                    "px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap",
                                                    testSendMode === "template"
                                                        ? "bg-white text-slate-900 shadow-sm"
                                                        : "text-slate-600"
                                                )}
                                            >
                                                hello_world Template (Anytime)
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setTestSendMode("text")
                                                }
                                                className={cn(
                                                    "px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap",
                                                    testSendMode === "text"
                                                        ? "bg-white text-slate-900 shadow-sm"
                                                        : "text-slate-600"
                                                )}
                                            >
                                                AI Stock Reply (24h Window)
                                            </button>
                                        </div>

                                        <p className="text-[11px] text-slate-500">
                                            Enter{" "}
                                            <strong>
                                                recipient WhatsApp number
                                            </strong>{" "}
                                            (not {status?.cloud_display_phone})
                                            to post a live message via Meta Cloud API.
                                        </p>
                                        <div className="flex flex-col sm:flex-row gap-2">
                                            <Input
                                                id="wa-test-to-phone"
                                                value={testToPhone}
                                                onChange={(e) =>
                                                    setTestToPhone(
                                                        e.target.value
                                                    )
                                                }
                                                placeholder="+9779847260325"
                                                className="h-8 text-xs bg-slate-50 font-mono"
                                            />
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                disabled={
                                                    testingReply ||
                                                    !testToPhone.trim()
                                                }
                                                onClick={handleTestCloudReply}
                                                className="h-8 text-xs shrink-0 whitespace-nowrap"
                                            >
                                                {testingReply && (
                                                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                                )}
                                                {testSendMode === "template"
                                                    ? "Send Template"
                                                    : "Send Test Reply"}
                                            </Button>
                                        </div>
                                        {testReplyResult && (
                                            <p
                                                className={cn(
                                                    "text-[11px] leading-relaxed",
                                                    testReplyResult.ok
                                                        ? "text-emerald-700 font-medium"
                                                        : "text-red-600"
                                                )}
                                            >
                                                {testReplyResult.message}
                                            </p>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}

                        {activeTab === "evolution_qr" && (
                            <div className="space-y-3">
                                {isConnected &&
                                status?.mode === "evolution_qr" ? (
                                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 flex items-start gap-3">
                                        <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                                        <div className="text-sm space-y-1 min-w-0">
                                            <p className="font-semibold text-emerald-900">
                                                WhatsApp QR Sync is active
                                                {status?.business_phone
                                                    ? ` · ${status.business_phone}`
                                                    : ""}
                                            </p>
                                            <p className="text-xs text-emerald-800 leading-relaxed">
                                                AI auto-replies directly to any incoming WhatsApp customer message, tracks stock, and creates orders automatically.
                                            </p>
                                        </div>
                                    </div>
                                ) : qrCode || pairingCode ? (
                                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 flex flex-col items-center text-center space-y-3">
                                        {pairingCode && (
                                            <div className="w-full rounded-lg border border-emerald-200 bg-white px-4 py-3 space-y-1">
                                                <p className="text-[11px] font-medium text-emerald-800 uppercase tracking-wide">
                                                    8-Digit WhatsApp Pairing Code
                                                </p>
                                                <div className="flex items-center justify-center gap-2">
                                                    <code className="text-xl font-bold font-mono tracking-[0.2em] text-slate-900">
                                                        {pairingCode}
                                                    </code>
                                                    <Button
                                                        type="button"
                                                        variant="outline"
                                                        size="icon"
                                                        aria-label="Copy pairing code"
                                                        onClick={() =>
                                                            copyValue(
                                                                "wa_pair_code",
                                                                pairingCode
                                                            )
                                                        }
                                                        className="h-7 w-7 shrink-0"
                                                    >
                                                        {copiedKey ===
                                                        "wa_pair_code" ? (
                                                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                                                        ) : (
                                                            <Copy className="w-3.5 h-3.5" />
                                                        )}
                                                    </Button>
                                                </div>
                                                <p className="text-[11px] text-slate-500">
                                                    Open WhatsApp → Settings → Linked Devices → Link a Device → Link with phone number instead.
                                                </p>
                                            </div>
                                        )}

                                        {qrCode && (
                                            <>
                                                <div className="p-3 bg-white rounded-xl border border-slate-200">
                                                    <img
                                                        src={`data:image/png;base64,${qrCode}`}
                                                        alt="WhatsApp Link QR Code"
                                                        className="w-48 h-48 object-contain"
                                                    />
                                                </div>
                                                <div className="space-y-1">
                                                    <p className="text-sm font-semibold text-slate-900">
                                                        Scan with WhatsApp on your phone
                                                    </p>
                                                    <p className="text-xs text-slate-500">
                                                        Open WhatsApp → Settings → Linked Devices → Link a Device.
                                                    </p>
                                                </div>
                                            </>
                                        )}

                                        <div className="flex flex-wrap items-center justify-center gap-2">
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                onClick={() =>
                                                    handleStartPairing(true)
                                                }
                                                disabled={startingPair}
                                                className="gap-1.5 text-xs"
                                            >
                                                {startingPair ? (
                                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                ) : (
                                                    <RefreshCw className="w-3.5 h-3.5" />
                                                )}
                                                {qrCode
                                                    ? "Refresh QR Code"
                                                    : "Show QR Code"}
                                            </Button>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                onClick={() => {
                                                    stopPolling();
                                                    setQrCode(null);
                                                    setPairingCode(null);
                                                    setSetupMessage(null);
                                                }}
                                                className="text-xs text-slate-600"
                                            >
                                                {pairingCode && !qrCode
                                                    ? "Try Another Number"
                                                    : "Use 8-Digit Code"}
                                            </Button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3.5">
                                        <div className="space-y-1">
                                            <p className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                                <QrCode className="w-4 h-4 text-emerald-700" />
                                                Instant WhatsApp Auto-Reply (Any Number)
                                            </p>
                                            <p className="text-xs text-slate-600 leading-relaxed">
                                                Link your store&apos;s WhatsApp via QR or phone code (<strong>Linked Devices</strong>) so AI auto-replies to <strong>any customer number</strong> right now—no Meta webhook URL or allowlist required.
                                            </p>
                                        </div>

                                        {setupMessage && (
                                            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 flex items-start gap-2 text-xs text-amber-900">
                                                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                                                <span>{setupMessage}</span>
                                            </div>
                                        )}

                                        <Button
                                            type="button"
                                            onClick={() =>
                                                handleStartPairing(false)
                                            }
                                            disabled={
                                                startingPair || loadingStatus
                                            }
                                            className="gap-1.5 w-full"
                                        >
                                            {startingPair ? (
                                                <Loader2 className="w-4 h-4 animate-spin" />
                                            ) : (
                                                <QrCode className="w-4 h-4" />
                                            )}
                                            {startingPair
                                                ? "Generating QR..."
                                                : "Show QR Code"}
                                        </Button>

                                        <form
                                            onSubmit={handleRequestPairingCode}
                                            className="pt-2.5 border-t border-slate-200/80 space-y-1.5"
                                        >
                                            <Label
                                                htmlFor="wa-pair-phone"
                                                className="text-xs text-slate-600"
                                            >
                                                On the same phone? Link with 8-digit code instead
                                            </Label>
                                            <div className="flex gap-2">
                                                <Input
                                                    id="wa-pair-phone"
                                                    value={pairingPhone}
                                                    onChange={(e) =>
                                                        setPairingPhone(
                                                            e.target.value
                                                        )
                                                    }
                                                    placeholder="+9779841000000"
                                                    className="h-8 text-xs bg-white font-mono"
                                                />
                                                <Button
                                                    type="submit"
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={
                                                        requestingCode ||
                                                        !pairingPhone.trim()
                                                    }
                                                    className="h-8 text-xs shrink-0 whitespace-nowrap"
                                                >
                                                    {requestingCode && (
                                                        <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                                    )}
                                                    Get Code
                                                </Button>
                                            </div>
                                        </form>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}

                <DialogFooter className="gap-2 sm:gap-2 min-w-0">
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => onOpenChange(false)}
                    >
                        Close
                    </Button>

                    {isConnected && (
                        <>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => {
                                    onOpenChange(false);
                                    navigate("/whatsapp-orders");
                                }}
                                className="gap-1.5"
                            >
                                Open Orders &amp; Chats
                                <ArrowUpRight className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                                type="button"
                                variant="destructive"
                                onClick={handleDisconnect}
                                disabled={disconnecting}
                                className="gap-1.5"
                            >
                                {disconnecting ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                    <Unplug className="w-3.5 h-3.5" />
                                )}
                                {disconnecting
                                    ? "Disconnecting..."
                                    : "Disconnect"}
                            </Button>
                        </>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
