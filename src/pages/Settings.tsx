import { useState, useEffect } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import ChatSidebar from "@/components/ChatSidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    authApi,
    api,
    businessProfileApi,
    preferencesApi,
    socialApi,
    type SocialAccount,
    type TenantPreferences,
} from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import WhatsAppConnectDialog from "@/components/WhatsAppConnectDialog";
import SocialChannelsDialog from "@/components/SocialChannelsDialog";
import DiscountRuleEditor from "@/components/settings/DiscountRuleEditor";
import BusinessProfileCard from "@/components/settings/BusinessProfileCard";
import {
    User,
    Shield,
    LogOut,
    Loader2,
    Key,
    Eye,
    EyeOff,
    MessageCircle,
    FileSpreadsheet,
    Calculator,
    ChevronDown,
    ChevronRight,
    CheckCircle2,
    AlertCircle,
    ArrowUpRight,
    QrCode,
    Wallet,
    Share2,
    Globe,
    Sparkles,
} from "lucide-react";

interface PasswordStatus {
    has_password: boolean;
    is_oauth_user: boolean;
    oauth_provider: string | null;
}

interface SheetStatus {
    is_connected: boolean;
    is_token_expired?: boolean;
    inventory_workbook_id?: string | null;
    inventory_worksheet_name?: string | null;
    orders_workbook_id?: string | null;
    orders_worksheet_name?: string | null;
}

interface SpreadsheetInfo {
    id: string;
    name: string;
}

interface WorksheetInfo {
    name: string;
}

type SettingsTab = "general" | "discounts" | "connections";

function resolveSettingsTab(raw: string | null): SettingsTab {
    if (raw === "discounts" || raw === "advanced") return "discounts";
    if (raw === "connections") return "connections";
    return "general";
}

export default function Settings() {
    const [searchParams, setSearchParams] = useSearchParams();
    const [activeTab, setActiveTab] = useState<SettingsTab>(() =>
        resolveSettingsTab(searchParams.get("tab"))
    );
    const { toast } = useToast();
    const navigate = useNavigate();

    // Profile state
    const [profileName, setProfileName] = useState("");
    const [profileEmail, setProfileEmail] = useState("");
    const [savingProfile, setSavingProfile] = useState(false);

    // Security state
    const [passwordStatus, setPasswordStatus] = useState<PasswordStatus | null>(null);
    const [loadingPasswordStatus, setLoadingPasswordStatus] = useState(true);
    const [showPasswordForm, setShowPasswordForm] = useState(false);
    const [savingPassword, setSavingPassword] = useState(false);
    const [currentPassword, setCurrentPassword] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [showCurrentPassword, setShowCurrentPassword] = useState(false);
    const [showNewPassword, setShowNewPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);

    // Connections state
    const [connWebsiteUrl, setConnWebsiteUrl] = useState("");
    const [connWebsiteSummary, setConnWebsiteSummary] = useState("");
    const [scanningWebsite, setScanningWebsite] = useState(false);
    const [whatsappConnected, setWhatsappConnected] = useState(false);
    const [whatsappDialogOpen, setWhatsappDialogOpen] = useState(false);
    const [socialAccounts, setSocialAccounts] = useState<SocialAccount[]>([]);
    const [socialDialogOpen, setSocialDialogOpen] = useState(false);
    const [sheetsStatus, setSheetsStatus] = useState<SheetStatus | null>(null);
    const [showAdvancedSheetMapping, setShowAdvancedSheetMapping] = useState(false);
    const [spreadsheets, setSpreadsheets] = useState<SpreadsheetInfo[]>([]);
    const [inventoryWorksheets, setInventoryWorksheets] = useState<WorksheetInfo[]>([]);
    const [ordersWorksheets, setOrdersWorksheets] = useState<WorksheetInfo[]>([]);
    const [invSheetId, setInvSheetId] = useState("");
    const [invWsName, setInvWsName] = useState("");
    const [ordSheetId, setOrdSheetId] = useState("");
    const [ordWsName, setOrdWsName] = useState("");
    const [loadingWorksheets, setLoadingWorksheets] = useState(false);
    const [savingSheets, setSavingSheets] = useState(false);

    // Store preferences & owner discount rule
    const [fullPreferences, setFullPreferences] = useState<TenantPreferences | null>(null);
    const [notifications, setNotifications] = useState(true);
    const [conciseReplies, setConciseReplies] = useState(true);
    const [savingPrefs, setSavingPrefs] = useState(false);
    const [signingOut, setSigningOut] = useState(false);

    useEffect(() => {
        setActiveTab(resolveSettingsTab(searchParams.get("tab")));
    }, [searchParams]);

    const handleTabChange = (tab: SettingsTab) => {
        setActiveTab(tab);
        setSearchParams(tab === "general" ? {} : { tab });
    };

    useEffect(() => {
        const loadAccount = async () => {
            try {
                const [me, pwRes, waRes, gsRes, prefs, socialRes, bpRes] = await Promise.all([
                    authApi.getCurrentUser(),
                    api.get("/api/v1/auth/password-status"),
                    api.get("/api/v1/instance_connect"),
                    api.get("/api/v1/google-sheets/status"),
                    preferencesApi.get().catch(() => null),
                    socialApi.listAccounts().catch(() => null),
                    businessProfileApi.get().catch(() => null),
                ]);
                setProfileName(me?.name || "");
                setProfileEmail(me?.email || "");
                setPasswordStatus(pwRes.data);
                setWhatsappConnected(Boolean(waRes.data?.is_connected));
                setSocialAccounts(socialRes?.accounts || []);
                setSheetsStatus(gsRes.data);
                if (bpRes?.profile) {
                    setConnWebsiteUrl(bpRes.profile.website_url || "");
                    setConnWebsiteSummary(bpRes.profile.website_summary || "");
                }
                if (prefs) {
                    setFullPreferences(prefs);
                    setNotifications(prefs.email_alerts_enabled);
                    setConciseReplies(prefs.concise_ai_replies);
                }
                if (gsRes.data?.is_connected) {
                    const sheetsRes = await api.get("/api/v1/google-sheets/spreadsheets");
                    setSpreadsheets(sheetsRes.data?.spreadsheets || []);
                    const initInvId = gsRes.data.inventory_workbook_id || "";
                    const initOrdId = gsRes.data.orders_workbook_id || "";
                    setInvSheetId(initInvId);
                    setInvWsName(gsRes.data.inventory_worksheet_name || "");
                    setOrdSheetId(initOrdId);
                    setOrdWsName(gsRes.data.orders_worksheet_name || "");
                    await Promise.all([
                        initInvId ? fetchWorksheets(initInvId, "inventory") : Promise.resolve(),
                        initOrdId ? fetchWorksheets(initOrdId, "orders") : Promise.resolve(),
                    ]);
                }
            } catch (err) {
                console.error("Failed to load settings:", err);
            } finally {
                setLoadingPasswordStatus(false);
            }
        };
        loadAccount();
        const handleUpdated = () => {
            businessProfileApi
                .get()
                .then((bp) => {
                    setConnWebsiteUrl(bp.profile.website_url || "");
                    setConnWebsiteSummary(bp.profile.website_summary || "");
                })
                .catch(() => {});
        };
        window.addEventListener("merchanthq:workspace-updated", handleUpdated);
        return () =>
            window.removeEventListener("merchanthq:workspace-updated", handleUpdated);
    }, []);

    const handleConnectWebsite = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!connWebsiteUrl.trim()) {
            toast({
                title: "Paste a website URL",
                description: "Enter your public website link (e.g., https://yourstore.com).",
                variant: "destructive",
            });
            return;
        }
        setScanningWebsite(true);
        try {
            const { analysis } = await businessProfileApi.analyzeWebsite(
                connWebsiteUrl.trim()
            );
            setConnWebsiteUrl(analysis.website_url);
            setConnWebsiteSummary(analysis.summary || "");
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: "Website connected & scanned",
                description: `Learned brand tone, summary, and ${analysis.offerings.length} offerings.`,
            });
        } catch (err: unknown) {
            const detail =
                (err as { response?: { data?: { detail?: string } } })?.response
                    ?.data?.detail || "Could not scan this website URL.";
            toast({
                title: "Website scan failed",
                description: detail,
                variant: "destructive",
            });
        } finally {
            setScanningWebsite(false);
        }
    };

    const handleTogglePreference = async (
        field: "email_alerts_enabled" | "concise_ai_replies",
        nextVal: boolean
    ) => {
        if (field === "email_alerts_enabled") {
            setNotifications(nextVal);
        } else {
            setConciseReplies(nextVal);
        }
        setSavingPrefs(true);
        try {
            const updated = await preferencesApi.update({ [field]: nextVal });
            setFullPreferences(updated);
            setNotifications(updated.email_alerts_enabled);
            setConciseReplies(updated.concise_ai_replies);
            toast({
                title: "Preference saved",
                description:
                    field === "email_alerts_enabled"
                        ? `Order & low-stock alerts ${updated.email_alerts_enabled ? "enabled" : "paused"}.`
                        : `AI replies set to ${updated.concise_ai_replies ? "concise executive format" : "detailed step-by-step format"}.`,
            });
        } catch {
            if (field === "email_alerts_enabled") {
                setNotifications(!nextVal);
            } else {
                setConciseReplies(!nextVal);
            }
            toast({
                title: "Could not save preference",
                variant: "destructive",
            });
        } finally {
            setSavingPrefs(false);
        }
    };

    const handleSaveProfile = async (e: React.FormEvent) => {
        e.preventDefault();
        setSavingProfile(true);
        try {
            const updated = await authApi.updateProfile(profileName);
            setProfileName(updated.name || "");
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: "Profile saved",
                description: "Your store profile has been updated.",
            });
        } catch {
            toast({
                title: "Save failed",
                description: "Could not update profile.",
                variant: "destructive",
            });
        } finally {
            setSavingProfile(false);
        }
    };

    const handlePasswordSubmit = async () => {
        if (!passwordStatus) return;
        if (passwordStatus.has_password && !currentPassword) {
            toast({ title: "Error", description: "Enter your current password", variant: "destructive" });
            return;
        }
        if (newPassword.length < 8) {
            toast({ title: "Error", description: "Password must be at least 8 characters", variant: "destructive" });
            return;
        }
        if (newPassword !== confirmPassword) {
            toast({ title: "Error", description: "Passwords do not match", variant: "destructive" });
            return;
        }
        setSavingPassword(true);
        try {
            if (passwordStatus.has_password) {
                await api.post("/api/v1/auth/change-password", {
                    old_password: currentPassword,
                    new_password: newPassword,
                });
                toast({ title: "Success", description: "Password updated." });
            } else {
                await api.post("/api/v1/auth/add-password", {
                    new_password: newPassword,
                    confirm_password: confirmPassword,
                });
                setPasswordStatus({ ...passwordStatus, has_password: true });
                toast({ title: "Success", description: "Password added." });
            }
            setCurrentPassword("");
            setNewPassword("");
            setConfirmPassword("");
            setShowPasswordForm(false);
        } catch (err: unknown) {
            const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
            toast({ title: "Error", description: detail || "Failed to update password", variant: "destructive" });
        } finally {
            setSavingPassword(false);
        }
    };

    // WhatsApp pairing & management is handled cleanly via WhatsAppConnectDialog

    const fetchWorksheets = async (sheetId: string, kind: "inventory" | "orders") => {
        setLoadingWorksheets(true);
        try {
            const { data } = await api.get(`/api/v1/google-sheets/spreadsheets/${sheetId}/worksheets`);
            if (kind === "inventory") {
                setInventoryWorksheets(data.worksheets || []);
            } else {
                setOrdersWorksheets(data.worksheets || []);
            }
        } catch {
            toast({ title: "Error", description: "Could not load worksheets.", variant: "destructive" });
        } finally {
            setLoadingWorksheets(false);
        }
    };

    const handleSaveSheetMapping = async () => {
        if (!invSheetId || !invWsName || !ordSheetId || !ordWsName) {
            toast({
                title: "Select worksheets",
                description: "Choose both inventory and orders spreadsheets.",
                variant: "destructive",
            });
            return;
        }
        setSavingSheets(true);
        try {
            const { data } = await api.post("/api/v1/google-sheets/config", {
                inventory: { workbook_id: invSheetId, worksheet_name: invWsName },
                orders: { workbook_id: ordSheetId, worksheet_name: ordWsName },
            });
            setSheetsStatus(data);
            toast({ title: "Mapping updated", description: "Spreadsheet sync configuration saved." });
        } catch {
            toast({ title: "Error", description: "Failed to save mapping.", variant: "destructive" });
        } finally {
            setSavingSheets(false);
        }
    };

    const handleLogout = async () => {
        if (signingOut) return;
        setSigningOut(true);
        try {
            await authApi.logout();
            navigate("/");
        } catch {
            toast({ title: "Error", description: "Failed to sign out", variant: "destructive" });
        } finally {
            setSigningOut(false);
        }
    };

    return (
        <div className="flex h-screen w-full bg-[#FAFAFA]">
            <ChatSidebar currentPath="/chat/settings" />

            <main className="flex-1 overflow-y-auto p-6 pt-16 md:p-8">
                <div className="max-w-3xl mx-auto space-y-6">
                    <div>
                        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                            Store Settings
                        </h1>
                        <p className="text-sm text-slate-500 mt-0.5">
                            Manage store profile, owner discount rules, alerts, and connected channels.
                        </p>
                    </div>

                    {/* Dedicated Settings Tab Menu */}
                    <div
                        role="tablist"
                        aria-label="Settings sections"
                        className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
                    >
                        {(
                            [
                                { key: "general", label: "Store & Profile" },
                                { key: "discounts", label: "Discounts & Offers" },
                                { key: "connections", label: "Connections" },
                            ] as const
                        ).map((tab) => (
                            <button
                                key={tab.key}
                                type="button"
                                role="tab"
                                aria-selected={activeTab === tab.key}
                                onClick={() => handleTabChange(tab.key)}
                                className={cn(
                                    "px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap",
                                    activeTab === tab.key
                                        ? "bg-white text-slate-900 shadow-sm"
                                        : "text-slate-600 hover:text-slate-900"
                                )}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {/* Tab 1: General */}
                    {activeTab === "general" && (
                        <div className="space-y-5">
                            <form
                                onSubmit={handleSaveProfile}
                                className="rounded-xl bg-white border border-slate-200/80 p-6 space-y-4"
                            >
                                <div className="flex items-center gap-2.5">
                                    <User className="w-4 h-4 text-primary" />
                                    <h2 className="text-base font-semibold text-slate-900">
                                        Store Profile
                                    </h2>
                                </div>
                                <div className="grid sm:grid-cols-2 gap-4">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="name">Store / Owner Name</Label>
                                        <Input
                                            id="name"
                                            value={profileName}
                                            onChange={(e) => setProfileName(e.target.value)}
                                            placeholder="Your store name"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="email">Email</Label>
                                        <Input
                                            id="email"
                                            type="email"
                                            value={profileEmail}
                                            disabled
                                            className="bg-slate-50 text-slate-500"
                                        />
                                    </div>
                                </div>
                                <Button type="submit" disabled={savingProfile}>
                                    {savingProfile && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                                    Save Changes
                                </Button>
                            </form>

                            <BusinessProfileCard />

                            <div className="rounded-xl bg-white border border-slate-200/80 p-6 space-y-4">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2.5">
                                        <Shield className="w-4 h-4 text-primary" />
                                        <h2 className="text-base font-semibold text-slate-900">
                                            Password &amp; Sign Out
                                        </h2>
                                    </div>
                                    <Button variant="outline" size="sm" disabled={signingOut} onClick={handleLogout}>
                                        {signingOut ? (
                                            <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                                        ) : (
                                            <LogOut className="w-4 h-4 mr-1.5" />
                                        )}
                                        {signingOut ? "Signing Out..." : "Sign Out"}
                                    </Button>
                                </div>

                                {loadingPasswordStatus ? (
                                    <div className="flex items-center gap-2 text-sm text-slate-500">
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                        Checking security status...
                                    </div>
                                ) : !showPasswordForm ? (
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setShowPasswordForm(true)}
                                    >
                                        <Key className="w-4 h-4 mr-1.5" />
                                        {passwordStatus?.has_password ? "Change Password" : "Add Password"}
                                    </Button>
                                ) : (
                                    <div className="space-y-3 pt-2 border-t border-slate-100">
                                        {passwordStatus?.has_password && (
                                            <div className="space-y-1.5">
                                                <Label htmlFor="current-password">Current Password</Label>
                                                <div className="relative">
                                                    <Input
                                                        id="current-password"
                                                        type={showCurrentPassword ? "text" : "password"}
                                                        value={currentPassword}
                                                        onChange={(e) => setCurrentPassword(e.target.value)}
                                                        className="pr-10"
                                                    />
                                                    <button
                                                        type="button"
                                                        aria-label="Toggle current password visibility"
                                                        onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
                                                    >
                                                        {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                        <div className="grid sm:grid-cols-2 gap-3">
                                            <div className="space-y-1.5">
                                                <Label htmlFor="new-password">New Password</Label>
                                                <div className="relative">
                                                    <Input
                                                        id="new-password"
                                                        type={showNewPassword ? "text" : "password"}
                                                        value={newPassword}
                                                        onChange={(e) => setNewPassword(e.target.value)}
                                                        className="pr-10"
                                                    />
                                                    <button
                                                        type="button"
                                                        aria-label="Toggle new password visibility"
                                                        onClick={() => setShowNewPassword(!showNewPassword)}
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
                                                    >
                                                        {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                                    </button>
                                                </div>
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="confirm-password">Confirm Password</Label>
                                                <div className="relative">
                                                    <Input
                                                        id="confirm-password"
                                                        type={showConfirmPassword ? "text" : "password"}
                                                        value={confirmPassword}
                                                        onChange={(e) => setConfirmPassword(e.target.value)}
                                                        className="pr-10"
                                                    />
                                                    <button
                                                        type="button"
                                                        aria-label="Toggle confirm password visibility"
                                                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
                                                    >
                                                        {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex gap-2 pt-1">
                                            <Button size="sm" onClick={handlePasswordSubmit} disabled={savingPassword}>
                                                {savingPassword && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                                                Save Password
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="outline"
                                                onClick={() => setShowPasswordForm(false)}
                                            >
                                                Cancel
                                            </Button>
                                        </div>
                                </div>
                            )}
                        </div>

                        <div className="rounded-xl bg-white border border-slate-200/80 divide-y divide-slate-100">
                            <div className="p-5 flex items-center justify-between gap-4">
                                <div>
                                    <p className="font-medium text-slate-900">
                                        Order &amp; Low-Stock Email Alerts
                                    </p>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        Receive daily summaries when new orders or pending payments arrive.
                                    </p>
                                </div>
                                <Switch
                                    aria-label="Order and Low-Stock Email Alerts"
                                    disabled={savingPrefs}
                                    checked={notifications}
                                    onCheckedChange={(checked) =>
                                        handleTogglePreference(
                                            "email_alerts_enabled",
                                            checked
                                        )
                                    }
                                />
                            </div>
                            <div className="p-5 flex items-center justify-between gap-4">
                                <div>
                                    <p className="font-medium text-slate-900">
                                        Concise Executive Responses
                                    </p>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        Format AI Assistant replies with direct action bullets and financial tables.
                                    </p>
                                </div>
                                <Switch
                                    aria-label="Concise Executive Responses"
                                    disabled={savingPrefs}
                                    checked={conciseReplies}
                                    onCheckedChange={(checked) =>
                                        handleTogglePreference(
                                            "concise_ai_replies",
                                            checked
                                        )
                                    }
                                />
                            </div>
                        </div>
                    </div>
                )}

                    {/* Tab 2: Connections & Automations (Consolidated from 3 cluttered pages) */}
                    {activeTab === "connections" && (
                        <div className="rounded-xl bg-white border border-slate-200/80 divide-y divide-slate-100">
                            {/* Business Website AI Link */}
                            <div className="p-5 space-y-3">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center shrink-0">
                                            <Globe className="w-5 h-5 text-emerald-700" />
                                        </div>
                                        <div>
                                            <p className="font-semibold text-slate-900">
                                                Business Website (AI Context)
                                            </p>
                                            <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                                                {connWebsiteUrl ? (
                                                    <>
                                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                                        <span className="text-emerald-700 truncate max-w-md">
                                                            Connected · {connWebsiteUrl}
                                                        </span>
                                                    </>
                                                ) : (
                                                    <span>
                                                        Paste your storefront URL so AI extracts your brand tone, offerings, and policies
                                                    </span>
                                                )}
                                            </p>
                                        </div>
                                    </div>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => handleTabChange("general")}
                                        className="text-xs text-slate-600 hover:text-slate-900 self-start sm:self-auto whitespace-nowrap"
                                    >
                                        Edit full profile
                                        <ArrowUpRight className="w-3.5 h-3.5 ml-1" />
                                    </Button>
                                </div>

                                <form
                                    onSubmit={handleConnectWebsite}
                                    className="flex flex-col sm:flex-row gap-2 sm:pl-[52px]"
                                >
                                    <Input
                                        type="url"
                                        value={connWebsiteUrl}
                                        onChange={(e) =>
                                            setConnWebsiteUrl(e.target.value)
                                        }
                                        placeholder="https://yourbusiness.com"
                                        aria-label="Business website URL"
                                        className="flex-1 h-9 text-sm bg-white"
                                    />
                                    <Button
                                        type="submit"
                                        variant="outline"
                                        size="sm"
                                        disabled={scanningWebsite}
                                        className="h-9 whitespace-nowrap shrink-0 gap-1.5"
                                    >
                                        {scanningWebsite ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                            <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                                        )}
                                        {scanningWebsite
                                            ? "Scanning..."
                                            : connWebsiteUrl
                                              ? "Rescan Website"
                                              : "Scan & Connect"}
                                    </Button>
                                </form>
                                {connWebsiteSummary && (
                                    <p className="text-xs text-slate-600 sm:pl-[52px] line-clamp-2">
                                        {connWebsiteSummary}
                                    </p>
                                )}
                            </div>

                            {/* Google Sheets */}
                            <div className="p-5 space-y-4">
                                <div className="flex items-center justify-between gap-4">
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center">
                                            <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
                                        </div>
                                        <div>
                                            <p className="font-semibold text-slate-900">
                                                Google Sheets Sync
                                            </p>
                                            <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                                                {sheetsStatus?.is_connected ? (
                                                    <>
                                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                                        <span className="text-emerald-700">
                                                            Connected · {sheetsStatus.orders_worksheet_name || "Customer Orders"}
                                                        </span>
                                                    </>
                                                ) : (
                                                    <>
                                                        <AlertCircle className="w-3.5 h-3.5 text-slate-400" />
                                                        <span>Not connected</span>
                                                    </>
                                                )}
                                            </p>
                                        </div>
                                    </div>
                                    {sheetsStatus?.is_connected ? (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() => setShowAdvancedSheetMapping((v) => !v)}
                                        >
                                            {showAdvancedSheetMapping ? (
                                                <ChevronDown className="w-4 h-4 mr-1.5" />
                                            ) : (
                                                <ChevronRight className="w-4 h-4 mr-1.5" />
                                            )}
                                            Advanced Mapping
                                        </Button>
                                    ) : (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={async () => {
                                                try {
                                                    const { data } = await api.get("/api/v1/google-sheets/auth-url");
                                                    if (data?.auth_url) {
                                                        window.location.assign(data.auth_url);
                                                    } else {
                                                        toast({
                                                            title: "Google Sheets OAuth not configured",
                                                            description: "Set GOOGLE_CLIENT_ID in environment secrets to connect your Google account.",
                                                        });
                                                    }
                                                } catch {
                                                    toast({
                                                        title: "Could not start Google Sheets connection",
                                                        variant: "destructive",
                                                    });
                                                }
                                            }}
                                        >
                                            Connect Sheets
                                            <ArrowUpRight className="w-3.5 h-3.5 ml-1" />
                                        </Button>
                                    )}
                                </div>

                                {sheetsStatus?.is_connected && showAdvancedSheetMapping && (
                                    <div className="pt-4 border-t border-slate-100 space-y-4">
                                        <div className="grid sm:grid-cols-2 gap-4">
                                            <div className="space-y-1.5">
                                                <Label>Inventory Workbook</Label>
                                                <Select
                                                    value={invSheetId}
                                                    onValueChange={(v) => {
                                                        setInvSheetId(v);
                                                        setInvWsName("");
                                                        fetchWorksheets(v, "inventory");
                                                    }}
                                                >
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Select spreadsheet" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        {spreadsheets.map((s) => (
                                                            <SelectItem key={s.id} value={s.id}>
                                                                {s.name}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label>Inventory Worksheet</Label>
                                                <Select
                                                    value={invWsName}
                                                    onValueChange={setInvWsName}
                                                    disabled={!invSheetId}
                                                >
                                                    <SelectTrigger>
                                                        <SelectValue placeholder={invWsName || "Select worksheet"} />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        {inventoryWorksheets.map((w) => (
                                                            <SelectItem key={w.name} value={w.name}>
                                                                {w.name}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label>Orders Workbook</Label>
                                                <Select
                                                    value={ordSheetId}
                                                    onValueChange={(v) => {
                                                        setOrdSheetId(v);
                                                        setOrdWsName("");
                                                        fetchWorksheets(v, "orders");
                                                    }}
                                                >
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Select spreadsheet" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        {spreadsheets.map((s) => (
                                                            <SelectItem key={s.id} value={s.id}>
                                                                {s.name}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label>Orders Worksheet</Label>
                                                <Select
                                                    value={ordWsName}
                                                    onValueChange={setOrdWsName}
                                                    disabled={!ordSheetId}
                                                >
                                                    <SelectTrigger>
                                                        <SelectValue placeholder={ordWsName || "Select worksheet"} />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        {ordersWorksheets.map((w) => (
                                                            <SelectItem key={w.name} value={w.name}>
                                                                {w.name}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </div>
                                        </div>
                                        <Button size="sm" onClick={handleSaveSheetMapping} disabled={savingSheets || loadingWorksheets}>
                                            {(savingSheets || loadingWorksheets) && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                                            Save Mapping
                                        </Button>
                                    </div>
                                )}
                            </div>

                            {/* WhatsApp Business Connection */}
                            <div className="p-5 flex items-center justify-between gap-4">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center">
                                        <MessageCircle className="w-5 h-5 text-emerald-700" />
                                    </div>
                                    <div>
                                        <p className="font-semibold text-slate-900">
                                            Connect WhatsApp Business
                                        </p>
                                        <p className="text-xs text-slate-500 mt-0.5">
                                            {whatsappConnected
                                                ? "Connected · Customer messages and orders sync live"
                                                : "Not connected · Free Store Link, Official Cloud API, or QR Sync"}
                                        </p>
                                    </div>
                                </div>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setWhatsappDialogOpen(true)}
                                >
                                    <QrCode className="w-4 h-4 mr-1.5" />
                                    {whatsappConnected ? "Manage" : "Connect"}
                                </Button>
                            </div>

                            {/* Official Social Media Channels */}
                            <div className="p-5 flex items-center justify-between gap-4">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center">
                                        <Share2 className="w-5 h-5 text-emerald-700" />
                                    </div>
                                    <div>
                                        <p className="font-semibold text-slate-900">
                                            Social Media Channels (Free Official APIs)
                                        </p>
                                        <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                                            {socialAccounts.length > 0 ? (
                                                <>
                                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                                    <span className="text-emerald-700">
                                                        Connected · {socialAccounts.length} official channel{socialAccounts.length === 1 ? "" : "s"} ready to publish
                                                    </span>
                                                </>
                                            ) : (
                                                <span>
                                                    Not connected · Link Facebook, Instagram, LinkedIn, or Telegram at $0/mo
                                                </span>
                                            )}
                                        </p>
                                    </div>
                                </div>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setSocialDialogOpen(true)}
                                >
                                    <Share2 className="w-4 h-4 mr-1.5" />
                                    {socialAccounts.length > 0 ? "Manage" : "Connect"}
                                </Button>
                            </div>

                            {/* WhatsApp Payment Methods */}
                            <div className="p-5 flex items-center justify-between gap-4">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center">
                                        <Wallet className="w-5 h-5 text-emerald-700" />
                                    </div>
                                    <div>
                                        <p className="font-semibold text-slate-900">
                                            WhatsApp Payment Methods &amp; QR Codes
                                        </p>
                                        <p className="text-xs text-slate-500 mt-0.5">
                                            Toggle eSewa, Khalti, and COD and upload your payment QRs for WhatsApp checkout.
                                        </p>
                                    </div>
                                </div>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                        navigate("/chat/payments?view=payments")
                                    }
                                >
                                    Configure
                                    <ArrowUpRight className="w-4 h-4 ml-1.5" />
                                </Button>
                            </div>

                            {/* Built-in Bookkeeping & P&L */}
                            <div className="p-5 flex items-center justify-between gap-4">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center">
                                        <Calculator className="w-5 h-5 text-emerald-700" />
                                    </div>
                                    <div>
                                        <p className="font-semibold text-slate-900">
                                            Built-in Bookkeeping &amp; P&amp;L
                                        </p>
                                        <p className="text-xs text-emerald-700 mt-0.5 flex items-center gap-1.5">
                                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                            <span>
                                                Active · Tracks revenue, expenses, net profit &amp; VAT CSV export
                                            </span>
                                        </p>
                                    </div>
                                </div>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                        navigate(
                                            "/chat/payments?view=accounting"
                                        )
                                    }
                                >
                                    Open Ledger
                                    <ArrowUpRight className="w-4 h-4 ml-1.5" />
                                </Button>
                            </div>
                        </div>
                    )}

                    {/* Tab 2: Owner-Defined Auto Discounts & Offers */}
                    {activeTab === "discounts" && (
                        <DiscountRuleEditor
                            key={fullPreferences?.updated_at || "loading"}
                            initialPreferences={fullPreferences}
                            onPreferencesUpdated={setFullPreferences}
                        />
                    )}
                </div>
            </main>

            <WhatsAppConnectDialog
                open={whatsappDialogOpen}
                onOpenChange={setWhatsappDialogOpen}
                onStatusChange={setWhatsappConnected}
            />

            <SocialChannelsDialog
                open={socialDialogOpen}
                onOpenChange={setSocialDialogOpen}
                onAccountsUpdated={setSocialAccounts}
            />
        </div>
    );
}
