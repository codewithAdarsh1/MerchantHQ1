import { useState, useEffect, useCallback } from "react";
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
    Link2,
    Calculator,
    FileSpreadsheet,
    MessageCircle,
    Share2,
    ExternalLink,
    CheckCircle2,
    XCircle,
    Loader2,
    RefreshCw,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api, socialApi } from "@/lib/api";

interface ToolStatus {
    name: string;
    icon: React.ComponentType<{ className?: string }>;
    connected: boolean;
    loading: boolean;
    configureUrl: string;
}

export default function ConnectedToolsPopup() {
    const [open, setOpen] = useState(false);
    const navigate = useNavigate();
    const [tools, setTools] = useState<ToolStatus[]>([
        {
            name: "Bookkeeping & P&L",
            icon: Calculator,
            connected: true,
            loading: false,
            configureUrl: "/chat/payments?view=accounting",
        },
        {
            name: "Google Sheets",
            icon: FileSpreadsheet,
            connected: false,
            loading: true,
            configureUrl: "/chat/settings?tab=connections",
        },
        {
            name: "WhatsApp",
            icon: MessageCircle,
            connected: false,
            loading: true,
            configureUrl: "/chat/settings?tab=connections",
        },
        {
            name: "Social Channels",
            icon: Share2,
            connected: false,
            loading: true,
            configureUrl: "/chat/settings?tab=connections",
        },
    ]);
    const [refreshing, setRefreshing] = useState(false);

    const fetchConnectionStatus = useCallback(async () => {
        const fetchSpreadsheet = async () => {
            try {
                const response = await api.get("/api/v1/google-sheets/status");
                return (
                    response.data?.is_connected === true &&
                    !response.data?.is_token_expired
                );
            } catch {
                return false;
            }
        };

        const fetchWhatsApp = async () => {
            try {
                const response = await api.get("/api/v1/instance_connect");
                const data = response.data;
                return (
                    data?.is_connected === true ||
                    data?.state === "open" ||
                    data?.instance?.state === "open" ||
                    data?.raw?.instance?.state === "open"
                );
            } catch {
                return false;
            }
        };

        const fetchSocial = async () => {
            try {
                const res = await socialApi.listAccounts();
                return res.accounts.length > 0;
            } catch {
                return false;
            }
        };

        const [spreadsheetConnected, whatsAppConnected, socialConnected] =
            await Promise.all([
                fetchSpreadsheet(),
                fetchWhatsApp(),
                fetchSocial(),
            ]);

        setTools([
            {
                name: "Bookkeeping & P&L",
                icon: Calculator,
                connected: true,
                loading: false,
                configureUrl: "/chat/payments?view=accounting",
            },
            {
                name: "Google Sheets",
                icon: FileSpreadsheet,
                connected: spreadsheetConnected,
                loading: false,
                configureUrl: "/chat/settings?tab=connections",
            },
            {
                name: "WhatsApp",
                icon: MessageCircle,
                connected: whatsAppConnected,
                loading: false,
                configureUrl: "/chat/settings?tab=connections",
            },
            {
                name: "Social Channels",
                icon: Share2,
                connected: socialConnected,
                loading: false,
                configureUrl: "/chat/settings?tab=connections",
            },
        ]);
    }, []);

    useEffect(() => {
        fetchConnectionStatus();
    }, [fetchConnectionStatus]);

    useEffect(() => {
        if (open) {
            fetchConnectionStatus();
        }
    }, [open, fetchConnectionStatus]);

    const handleRefresh = async () => {
        setRefreshing(true);
        setTools((prev) =>
            prev.map((tool) =>
                tool.name === "Bookkeeping & P&L"
                    ? tool
                    : { ...tool, loading: true }
            )
        );
        await fetchConnectionStatus();
        setRefreshing(false);
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button
                    variant="outline"
                    size="icon"
                    aria-label="Connected tools"
                    className="h-[54px] w-[48px] shrink-0"
                >
                    <Link2 className="w-4 h-4 text-slate-600" />
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80 p-4 bg-white" align="end">
                <div className="space-y-4">
                    <div className="flex items-center justify-between">
                        <h3 className="font-semibold text-base text-slate-900">
                            Connected Tools
                        </h3>
                        <div className="flex items-center gap-2">
                            <Badge variant="secondary" className="text-xs tabular-nums">
                                {
                                    tools.filter(
                                        (t) => t.connected && !t.loading
                                    ).length
                                }
                                /{tools.length}
                            </Badge>
                            <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Refresh connection status"
                                className="h-7 w-7"
                                onClick={handleRefresh}
                                disabled={refreshing}
                            >
                                <RefreshCw
                                    className={`w-3.5 h-3.5 ${
                                        refreshing ? "animate-spin" : ""
                                    }`}
                                />
                            </Button>
                        </div>
                    </div>

                    <div className="space-y-2.5">
                        {tools.map((tool) => (
                            <div
                                key={tool.name}
                                className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200/80 bg-slate-50/50"
                            >
                                <div className="flex items-center gap-3">
                                    <div className="w-9 h-9 rounded-lg bg-emerald-50 flex items-center justify-center">
                                        <tool.icon className="w-4 h-4 text-emerald-700" />
                                    </div>
                                    <div>
                                        <p className="text-sm font-medium text-slate-900">
                                            {tool.name}
                                        </p>
                                        <div className="flex items-center gap-1 text-xs text-slate-500">
                                            {tool.loading ? (
                                                <>
                                                    <Loader2 className="w-3 h-3 animate-spin" />
                                                    <span>Checking...</span>
                                                </>
                                            ) : tool.connected ? (
                                                <>
                                                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                                    <span className="text-emerald-700">
                                                        {tool.name ===
                                                        "Bookkeeping & P&L"
                                                            ? "Built-in Active"
                                                            : "Connected"}
                                                    </span>
                                                </>
                                            ) : (
                                                <>
                                                    <XCircle className="w-3 h-3 text-slate-400" />
                                                    <span>Not configured</span>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                {!tool.loading && !tool.connected && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-8 text-xs whitespace-nowrap"
                                        onClick={() => {
                                            navigate(tool.configureUrl);
                                            setOpen(false);
                                        }}
                                    >
                                        Configure
                                    </Button>
                                )}
                            </div>
                        ))}
                    </div>

                    <Button
                        variant="outline"
                        className="w-full justify-between text-xs"
                        onClick={() => {
                            navigate("/automations");
                            setOpen(false);
                        }}
                    >
                        Manage Connections &amp; Automations
                        <ExternalLink className="w-3.5 h-3.5" />
                    </Button>
                </div>
            </PopoverContent>
        </Popover>
    );
}
