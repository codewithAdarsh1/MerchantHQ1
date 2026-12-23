import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import ChatSidebar from "@/components/ChatSidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    api,
    automationsApi,
    businessProfileApi,
    googleSheetsApi,
    type AutomationRule,
    type GoogleSheetsConnectionStatus,
} from "@/lib/api";
import { normalizeCurrency } from "@/lib/currency";
import { useToast } from "@/hooks/use-toast";
import WhatsAppConnectDialog from "@/components/WhatsAppConnectDialog";
import {
    Zap,
    Plus,
    MessageSquare,
    FileSpreadsheet,
    Calculator,
    DollarSign,
    ArrowUpRight,
    SlidersHorizontal,
    Sparkles,
    Trash2,
    Loader2,
} from "lucide-react";

export default function Automations() {
    const navigate = useNavigate();
    const { toast } = useToast();

    const [automations, setAutomations] = useState<AutomationRule[]>([]);
    const [currency, setCurrency] = useState("NPR");
    const [loading, setLoading] = useState(true);

    // Connector states
    const [whatsappConnected, setWhatsappConnected] = useState(false);
    const [whatsappDialogOpen, setWhatsappDialogOpen] = useState(false);
    const [sheetsStatus, setSheetsStatus] =
        useState<GoogleSheetsConnectionStatus | null>(null);

    // Create Automation Dialog
    const [createOpen, setCreateOpen] = useState(false);
    const [ruleName, setRuleName] = useState("");
    const [ruleTrigger, setRuleTrigger] = useState("");
    const [ruleAction, setRuleAction] = useState("");
    const [ruleChannel, setRuleChannel] =
        useState<AutomationRule["channel"]>("Sales Connector");
    const [savingRule, setSavingRule] = useState(false);
    const [togglingRuleId, setTogglingRuleId] = useState<string | null>(null);
    const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null);

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const [autoList, waRes, gsRes, bpRes] = await Promise.all([
                automationsApi.list(),
                api.get("/api/v1/instance_connect"),
                googleSheetsApi.getConnectionStatus(),
                businessProfileApi.get().catch(() => null),
            ]);
            setAutomations(autoList);
            setWhatsappConnected(Boolean(waRes.data?.is_connected));
            setSheetsStatus(gsRes);
            if (bpRes) setCurrency(normalizeCurrency(bpRes.profile.currency));
        } catch {
            toast({
                title: "Could not load automations",
                description: "Please refresh and try again.",
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    }, [toast]);

    useEffect(() => {
        loadAll();
        const handleUpdated = () => {
            businessProfileApi
                .get()
                .then((bp) => setCurrency(normalizeCurrency(bp.profile.currency)))
                .catch(() => {});
        };
        window.addEventListener("merchanthq:workspace-updated", handleUpdated);
        return () =>
            window.removeEventListener("merchanthq:workspace-updated", handleUpdated);
    }, [loadAll]);

    const handleToggleRule = async (rule: AutomationRule) => {
        if (togglingRuleId === rule.id) return;
        const nextEnabled = !rule.enabled;
        setTogglingRuleId(rule.id);
        setAutomations((prev) =>
            prev.map((a) =>
                a.id === rule.id ? { ...a, enabled: nextEnabled } : a
            )
        );
        try {
            const updated = await automationsApi.toggle(rule.id, nextEnabled);
            setAutomations((prev) =>
                prev.map((a) => (a.id === rule.id ? updated : a))
            );
            toast({
                title: nextEnabled
                    ? "Automation enabled"
                    : "Automation paused",
                description: rule.name,
            });
        } catch {
            setAutomations((prev) =>
                prev.map((a) =>
                    a.id === rule.id ? { ...a, enabled: rule.enabled } : a
                )
            );
            toast({
                title: "Update failed",
                description: "Could not change automation state.",
                variant: "destructive",
            });
        } finally {
            setTogglingRuleId(null);
        }
    };

    const handleCreateRule = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!ruleName.trim() || savingRule) return;
        setSavingRule(true);
        try {
            const created = await automationsApi.create({
                name: ruleName.trim(),
                trigger: ruleTrigger.trim() || "New customer order",
                action: ruleAction.trim() || "Send update and sync ledger",
                channel: ruleChannel,
                enabled: true,
            });
            setAutomations((prev) => [created, ...prev]);
            setRuleName("");
            setRuleTrigger("");
            setRuleAction("");
            setCreateOpen(false);
            toast({
                title: "Automation created",
                description: `${created.name} is now active.`,
            });
        } catch {
            toast({
                title: "Could not create automation",
                description: "Check your rule fields and try again.",
                variant: "destructive",
            });
        } finally {
            setSavingRule(false);
        }
    };

    const handleDeleteRule = async (rule: AutomationRule) => {
        if (deletingRuleId === rule.id) return;
        setDeletingRuleId(rule.id);
        try {
            await automationsApi.remove(rule.id);
            setAutomations((prev) => prev.filter((a) => a.id !== rule.id));
            toast({
                title: "Automation removed",
                description: rule.name,
            });
        } catch {
            toast({
                title: "Delete failed",
                description: "Could not remove automation.",
                variant: "destructive",
            });
        } finally {
            setDeletingRuleId(null);
        }
    };

    const activeCount = automations.filter((a) => a.enabled).length;

    return (
        <div className="flex h-screen w-full bg-[#FAFAFA]">
            <ChatSidebar currentPath="/automations" />

            <main className="flex-1 overflow-y-auto p-6 pt-16 md:p-8">
                <div className="max-w-5xl mx-auto space-y-8">
                    {/* Clean Header */}
                    <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                        <div>
                            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                                Automations &amp; Tools
                            </h1>
                            <p className="text-sm text-slate-500 mt-0.5">
                                Manage workflow rules and your WhatsApp, payment verification, and bookkeeping tools.
                            </p>
                        </div>

                        <div className="flex items-center gap-2.5">
                            <Button
                                variant="outline"
                                onClick={() =>
                                    navigate(
                                        "/chat?prompt=" +
                                            encodeURIComponent(
                                                "Create a new automation rule for my store"
                                            )
                                    )
                                }
                                className="gap-1.5 whitespace-nowrap"
                            >
                                <Sparkles className="w-4 h-4 text-primary" />
                                Ask AI to Automate
                            </Button>
                            <Button
                                onClick={() => setCreateOpen(true)}
                                className="gap-1.5 whitespace-nowrap"
                            >
                                <Plus className="w-4 h-4" />
                                New Automation
                            </Button>
                        </div>
                    </header>

                    {/* Connected Tools Quick Strip */}
                    <section className="space-y-3">
                        <h2 className="text-sm font-semibold text-slate-700">
                            Store Tools &amp; Connectors
                        </h2>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                            {/* WhatsApp Payments */}
                            <div className="rounded-xl bg-white border border-slate-200/80 p-4 flex flex-col justify-between gap-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="w-9 h-9 rounded-lg bg-emerald-50 flex items-center justify-center">
                                        <DollarSign className="w-4 h-4 text-emerald-700" />
                                    </div>
                                    <span className="text-xs font-medium text-emerald-700">
                                        Active
                                    </span>
                                </div>
                                <div>
                                    <p className="font-semibold text-sm text-slate-900">
                                        WhatsApp Payments
                                    </p>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        eSewa, Khalti QR &amp; COD toggles
                                    </p>
                                </div>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="w-full justify-between text-xs"
                                    onClick={() =>
                                        navigate("/chat/payments?view=payments")
                                    }
                                >
                                    Payment Settings
                                    <ArrowUpRight className="w-3.5 h-3.5" />
                                </Button>
                            </div>

                            {/* WhatsApp Sales */}
                            <div className="rounded-xl bg-white border border-slate-200/80 p-4 flex flex-col justify-between gap-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="w-9 h-9 rounded-lg bg-emerald-50 flex items-center justify-center">
                                        <MessageSquare className="w-4 h-4 text-emerald-700" />
                                    </div>
                                    <span
                                        className={
                                            whatsappConnected
                                                ? "text-xs font-medium text-emerald-700"
                                                : "text-xs font-medium text-amber-700"
                                        }
                                    >
                                        {whatsappConnected
                                            ? "Connected"
                                            : "Setup needed"}
                                    </span>
                                </div>
                                <div>
                                    <p className="font-semibold text-sm text-slate-900">
                                        WhatsApp Sales
                                    </p>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        Free Store Link, Cloud API &amp; orders
                                    </p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="flex-1 justify-between text-xs"
                                        onClick={() => navigate("/whatsapp-orders")}
                                    >
                                        WhatsApp Chats
                                        <ArrowUpRight className="w-3.5 h-3.5" />
                                    </Button>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        aria-label="Connect WhatsApp"
                                        className="h-8 w-8 shrink-0 text-slate-500"
                                        onClick={() => setWhatsappDialogOpen(true)}
                                    >
                                        <SlidersHorizontal className="w-3.5 h-3.5" />
                                    </Button>
                                </div>
                            </div>

                            {/* Google Sheets Sync */}
                            <div className="rounded-xl bg-white border border-slate-200/80 p-4 flex flex-col justify-between gap-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="w-9 h-9 rounded-lg bg-emerald-50 flex items-center justify-center">
                                        <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                                    </div>
                                    <span
                                        className={
                                            sheetsStatus?.is_connected
                                                ? "text-xs font-medium text-emerald-700"
                                                : "text-xs font-medium text-slate-500"
                                        }
                                    >
                                        {sheetsStatus?.is_connected
                                            ? "Synced"
                                            : "Not linked"}
                                    </span>
                                </div>
                                <div>
                                    <p className="font-semibold text-sm text-slate-900">
                                        Google Sheets Sync
                                    </p>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        Optional spreadsheet backup
                                    </p>
                                </div>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="w-full justify-between text-xs"
                                    onClick={() =>
                                        navigate("/chat/settings?tab=connections")
                                    }
                                >
                                    Configure in Settings
                                    <ArrowUpRight className="w-3.5 h-3.5" />
                                </Button>
                            </div>

                            {/* Bookkeeping & P&L */}
                            <div className="rounded-xl bg-white border border-slate-200/80 p-4 flex flex-col justify-between gap-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="w-9 h-9 rounded-lg bg-emerald-50 flex items-center justify-center">
                                        <Calculator className="w-4 h-4 text-emerald-700" />
                                    </div>
                                    <span className="text-xs font-medium text-emerald-700">
                                        Built-in
                                    </span>
                                </div>
                                <div>
                                    <p className="font-semibold text-sm text-slate-900">
                                        Bookkeeping &amp; P&amp;L
                                    </p>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        Expenses, net profit &amp; VAT export
                                    </p>
                                </div>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="w-full justify-between text-xs"
                                    onClick={() =>
                                        navigate(
                                            "/chat/payments?view=accounting"
                                        )
                                    }
                                >
                                    Open Ledger
                                    <ArrowUpRight className="w-3.5 h-3.5" />
                                </Button>
                            </div>
                        </div>
                    </section>

                    {/* Workflow Automations List */}
                    <section className="space-y-3">
                        <div className="flex items-center justify-between">
                            <h2 className="text-sm font-semibold text-slate-700">
                                Active Workflows ({activeCount} of{" "}
                                {automations.length} enabled)
                            </h2>
                        </div>

                        <div className="rounded-xl bg-white border border-slate-200/80 divide-y divide-slate-100">
                            {loading ? (
                                <div className="p-8 flex items-center justify-center gap-2 text-sm text-slate-500">
                                    <Loader2 className="w-4 h-4 animate-spin text-primary" />
                                    <span>Loading automations...</span>
                                </div>
                            ) : automations.length === 0 ? (
                                <div className="p-10 text-center space-y-3">
                                    <Zap className="w-8 h-8 text-emerald-600 mx-auto" />
                                    <p className="text-sm font-medium text-slate-800">
                                        No automations configured yet
                                    </p>
                                    <Button
                                        size="sm"
                                        onClick={() => setCreateOpen(true)}
                                    >
                                        Create First Automation
                                    </Button>
                                </div>
                            ) : (
                                automations.map((rule) => (
                                    <div
                                        key={rule.id}
                                        className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/50 transition-colors"
                                    >
                                        <div className="space-y-1 min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="font-semibold text-sm text-slate-900">
                                                    {rule.name}
                                                </span>
                                                <span className="text-xs text-slate-500">
                                                    · {rule.channel}
                                                </span>
                                                <span className="text-xs text-slate-400 tabular-nums">
                                                    · {rule.runs_count} runs
                                                </span>
                                            </div>
                                            <p className="text-xs text-slate-500">
                                                <span className="font-medium text-slate-700">
                                                    When:
                                                </span>{" "}
                                                {rule.trigger}{" "}
                                                <span className="mx-1 text-slate-400">
                                                    →
                                                </span>{" "}
                                                <span className="font-medium text-slate-700">
                                                    Do:
                                                </span>{" "}
                                                {rule.action}
                                            </p>
                                        </div>

                                        <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
                                            <Switch
                                                checked={rule.enabled}
                                                disabled={
                                                    togglingRuleId === rule.id
                                                }
                                                onCheckedChange={() =>
                                                    handleToggleRule(rule)
                                                }
                                                aria-label={`Toggle ${rule.name}`}
                                            />
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                disabled={
                                                    deletingRuleId === rule.id
                                                }
                                                className="h-8 w-8 text-slate-400 hover:text-red-600"
                                                aria-label={`Delete ${rule.name}`}
                                                onClick={() =>
                                                    handleDeleteRule(rule)
                                                }
                                            >
                                                {deletingRuleId === rule.id ? (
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
                    </section>
                </div>
            </main>

            {/* New Automation Modal */}
            <Dialog open={createOpen} onOpenChange={setCreateOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>New Automation Rule</DialogTitle>
                        <DialogDescription>
                            Automate repetitive store tasks across WhatsApp,
                            orders, and accounting.
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleCreateRule} className="space-y-4">
                        <div className="space-y-1.5">
                            <Label htmlFor="auto-name">Rule Name</Label>
                            <Input
                                id="auto-name"
                                value={ruleName}
                                onChange={(e) => setRuleName(e.target.value)}
                                placeholder="e.g., VIP Order Thank-You Message"
                                required
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="auto-channel">Tool</Label>
                            <Select
                                value={ruleChannel}
                                onValueChange={(v) =>
                                    setRuleChannel(
                                        v as AutomationRule["channel"]
                                    )
                                }
                            >
                                <SelectTrigger id="auto-channel">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="Sales Connector">
                                        WhatsApp Sales
                                    </SelectItem>
                                    <SelectItem value="Agent Payments">
                                        WhatsApp Payments
                                    </SelectItem>
                                    <SelectItem value="Inventory Config">
                                        Google Sheets Sync
                                    </SelectItem>
                                    <SelectItem value="Accounts Agent">
                                        Bookkeeping &amp; P&amp;L
                                    </SelectItem>
                                    <SelectItem value="Marketing Hub">
                                        Marketing
                                    </SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="auto-trigger">When (Trigger)</Label>
                            <Input
                                id="auto-trigger"
                                value={ruleTrigger}
                                onChange={(e) => setRuleTrigger(e.target.value)}
                                placeholder={`e.g., Order amount exceeds ${currency} 5,000`}
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="auto-action">Do (Action)</Label>
                            <Input
                                id="auto-action"
                                value={ruleAction}
                                onChange={(e) => setRuleAction(e.target.value)}
                                placeholder="e.g., Send WhatsApp receipt & flag for express shipping"
                            />
                        </div>
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setCreateOpen(false)}
                            >
                                Cancel
                            </Button>
                            <Button type="submit" disabled={savingRule}>
                                {savingRule && (
                                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                                )}
                                {savingRule ? "Saving..." : "Save Automation"}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <WhatsAppConnectDialog
                open={whatsappDialogOpen}
                onOpenChange={setWhatsappDialogOpen}
                onStatusChange={setWhatsappConnected}
            />
        </div>
    );
}
