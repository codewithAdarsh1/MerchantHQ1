import { useState, useEffect, useCallback, useRef } from "react";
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
    socialApi,
    type SocialAccount,
    type SocialAccountsResponse,
} from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import {
    Facebook,
    Instagram,
    Linkedin,
    Send,
    Loader2,
    CheckCircle2,
    Trash2,
    Copy,
    Check,
    ExternalLink,
    AlertCircle,
} from "lucide-react";

interface SocialChannelsDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onAccountsUpdated?: (accounts: SocialAccount[]) => void;
}

export default function SocialChannelsDialog({
    open,
    onOpenChange,
    onAccountsUpdated,
}: SocialChannelsDialogProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [data, setData] = useState<SocialAccountsResponse | null>(null);

    // Telegram connection form
    const [botToken, setBotToken] = useState("");
    const [channelId, setChannelId] = useState("");
    const [connectingTelegram, setConnectingTelegram] = useState(false);
    const [telegramError, setTelegramError] = useState<string | null>(null);

    // Setup help state when OAuth env keys aren't set yet
    const [setupHint, setSetupHint] = useState<{
        title: string;
        envVars: string[];
        callbackUrl: string;
        portalUrl: string;
        portalLabel: string;
    } | null>(null);
    const [copiedUrl, setCopiedUrl] = useState(false);
    const [disconnectingId, setDisconnectingId] = useState<string | null>(null);

    const onAccountsUpdatedRef = useRef(onAccountsUpdated);
    onAccountsUpdatedRef.current = onAccountsUpdated;

    const loadAccounts = useCallback(async () => {
        setLoading(true);
        try {
            const resp = await socialApi.listAccounts();
            setData(resp);
            onAccountsUpdatedRef.current?.(resp.accounts);
        } catch {
            toast({
                title: "Could not load social channels",
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    }, [toast]);

    useEffect(() => {
        if (open) {
            setSetupHint(null);
            setTelegramError(null);
            void loadAccounts();
        }
    }, [open, loadAccounts]);

    // Listen for cross-origin popup postMessage after Meta/LinkedIn OAuth
    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const origin = event.origin || "";
            if (
                origin !== window.location.origin &&
                !origin.endsWith(".run.app") &&
                !origin.includes("localhost")
            ) {
                return;
            }
            if (event.data?.type === "OAUTH_AUTH_SUCCESS") {
                toast({
                    title: "Social channel connected",
                    description:
                        event.data.message ||
                        "Official account linked for publishing.",
                });
                void loadAccounts();
            } else if (event.data?.type === "OAUTH_AUTH_ERROR") {
                toast({
                    title: "Connection failed",
                    description:
                        event.data.message || "OAuth authorization failed.",
                    variant: "destructive",
                });
            }
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, [loadAccounts, toast]);

    const handleConnectOAuth = async (provider: "meta" | "linkedin") => {
        setSetupHint(null);
        try {
            const resp =
                provider === "meta"
                    ? await socialApi.getMetaAuthUrl()
                    : await socialApi.getLinkedInAuthUrl();

            if (!resp.configured || !resp.auth_url) {
                setSetupHint(
                    provider === "meta"
                        ? {
                              title: "Meta App credentials needed for Facebook & Instagram",
                              envVars: ["META_APP_ID", "META_APP_SECRET"],
                              callbackUrl: resp.redirect_uri,
                              portalUrl: "https://developers.facebook.com/apps/",
                              portalLabel: "Open Meta Developer Portal",
                          }
                        : {
                              title: "LinkedIn App credentials needed",
                              envVars: [
                                  "LINKEDIN_CLIENT_ID",
                                  "LINKEDIN_CLIENT_SECRET",
                              ],
                              callbackUrl: resp.redirect_uri,
                              portalUrl:
                                  "https://www.linkedin.com/developers/apps",
                              portalLabel: "Open LinkedIn Developers",
                          }
                );
                return;
            }

            const popup = window.open(
                resp.auth_url,
                "oauth_popup",
                "width=620,height=720"
            );
            if (!popup) {
                toast({
                    title: "Popup blocked",
                    description:
                        "Allow popups in your browser to complete official sign-in.",
                    variant: "destructive",
                });
            }
        } catch {
            toast({
                title: "Could not start connection",
                variant: "destructive",
            });
        }
    };

    const handleConnectTelegram = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!botToken.trim() || !channelId.trim() || connectingTelegram) {
            return;
        }
        setConnectingTelegram(true);
        setTelegramError(null);
        try {
            const created = await socialApi.connectTelegram({
                bot_token: botToken.trim(),
                channel_id: channelId.trim(),
            });
            setBotToken("");
            setChannelId("");
            toast({
                title: "Telegram channel connected",
                description: `Verified ${created.account_name} (${created.handle || created.external_account_id}).`,
            });
            await loadAccounts();
        } catch (err: unknown) {
            const detail = (
                err as { response?: { data?: { detail?: string } } }
            )?.response?.data?.detail;
            setTelegramError(
                detail ||
                    "Could not verify bot token and channel. Ensure the bot is an admin in your channel."
            );
        } finally {
            setConnectingTelegram(false);
        }
    };

    const handleDisconnect = async (account: SocialAccount) => {
        setDisconnectingId(account.id);
        try {
            await socialApi.disconnectAccount(account.id);
            toast({
                title: "Channel disconnected",
                description: account.account_name,
            });
            await loadAccounts();
        } catch {
            toast({
                title: "Failed to disconnect",
                variant: "destructive",
            });
        } finally {
            setDisconnectingId(null);
        }
    };

    const copyCallback = async (url: string) => {
        try {
            await navigator.clipboard.writeText(url);
            setCopiedUrl(true);
            window.setTimeout(() => setCopiedUrl(false), 1800);
        } catch {
            toast({
                title: "Copy failed",
                description: "Copy the URL manually.",
            });
        }
    };

    const accounts = data?.accounts || [];

    const platformIcon = (platform: SocialAccount["platform"]) => {
        switch (platform) {
            case "facebook_page":
                return <Facebook className="w-4 h-4 text-[#1877F2]" />;
            case "instagram":
                return <Instagram className="w-4 h-4 text-[#D62976]" />;
            case "linkedin":
                return <Linkedin className="w-4 h-4 text-[#0A66C2]" />;
            case "telegram":
                return <Send className="w-4 h-4 text-[#0088cc]" />;
        }
    };

    const platformLabel = (platform: SocialAccount["platform"]) => {
        switch (platform) {
            case "facebook_page":
                return "Facebook Page";
            case "instagram":
                return "Instagram Business";
            case "linkedin":
                return "LinkedIn";
            case "telegram":
                return "Telegram Channel";
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-2xl w-[calc(100vw-2rem)] max-h-[88vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>
                        Connect Social Channels
                    </DialogTitle>
                    <DialogDescription>
                        Link Facebook Pages, Instagram Business, LinkedIn, or Telegram once to auto-publish campaigns with product photos, hashtags, and your store order link.
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-5 py-1">
                    {/* Official OAuth Connect Actions */}
                    <div className="grid sm:grid-cols-2 gap-3">
                        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                            <div className="flex items-center gap-2.5">
                                <div className="w-9 h-9 rounded-lg bg-blue-50 flex items-center justify-center shrink-0">
                                    <Facebook className="w-4 h-4 text-[#1877F2]" />
                                </div>
                                <div className="min-w-0">
                                    <p className="text-sm font-semibold text-slate-900">
                                        Facebook &amp; Instagram
                                    </p>
                                    <p className="text-xs text-slate-500">
                                        Official Meta Graph API · Free
                                    </p>
                                </div>
                            </div>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="w-full"
                                onClick={() => handleConnectOAuth("meta")}
                            >
                                Connect with Meta
                                <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
                            </Button>
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                            <div className="flex items-center gap-2.5">
                                <div className="w-9 h-9 rounded-lg bg-sky-50 flex items-center justify-center shrink-0">
                                    <Linkedin className="w-4 h-4 text-[#0A66C2]" />
                                </div>
                                <div className="min-w-0">
                                    <p className="text-sm font-semibold text-slate-900">
                                        LinkedIn
                                    </p>
                                    <p className="text-xs text-slate-500">
                                        Official Share API · Free
                                    </p>
                                </div>
                            </div>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="w-full"
                                onClick={() => handleConnectOAuth("linkedin")}
                            >
                                Connect with LinkedIn
                                <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
                            </Button>
                        </div>
                    </div>

                    {/* OAuth setup instructions when env keys are not yet added */}
                    {setupHint && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-2.5 text-xs text-amber-950">
                            <div className="flex items-start gap-2">
                                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                                <div className="space-y-1.5 min-w-0 flex-1">
                                    <p className="font-semibold">
                                        {setupHint.title}
                                    </p>
                                    <p className="text-amber-900">
                                        Add app credentials in project Settings to enable one-click auto-posting, or use one-tap Download &amp; Share on any campaign.
                                    </p>
                                    <details className="rounded-lg border border-amber-200/80 bg-white/70 px-3 py-2">
                                        <summary className="cursor-pointer font-medium text-amber-900 select-none">
                                            Developer OAuth setup details
                                        </summary>
                                        <div className="mt-2 space-y-2">
                                            <p className="text-amber-900">
                                                Set{" "}
                                                {setupHint.envVars.map((v, idx) => (
                                                    <span key={v}>
                                                        <code className="font-mono bg-white px-1 py-0.5 rounded border border-amber-200">
                                                            {v}
                                                        </code>
                                                        {idx < setupHint.envVars.length - 1 ? " and " : ""}
                                                    </span>
                                                ))}{" "}
                                                and add this Redirect URI in{" "}
                                                <a
                                                    href={setupHint.portalUrl}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="underline font-medium"
                                                >
                                                    {setupHint.portalLabel}
                                                </a>
                                                :
                                            </p>
                                            <div className="flex items-center gap-2">
                                                <code className="min-w-0 flex-1 truncate text-[11px] font-mono bg-white px-2.5 py-1.5 rounded border border-amber-200 text-slate-800">
                                                    {setupHint.callbackUrl}
                                                </code>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="icon"
                                                    aria-label="Copy OAuth redirect URI"
                                                    className="h-8 w-8 shrink-0 bg-white"
                                                    onClick={() =>
                                                        copyCallback(
                                                            setupHint.callbackUrl
                                                        )
                                                    }
                                                >
                                                    {copiedUrl ? (
                                                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                                                    ) : (
                                                        <Copy className="w-3.5 h-3.5" />
                                                    )}
                                                </Button>
                                            </div>
                                        </div>
                                    </details>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Instant Free Telegram Channel Connection (Zero App Review) */}
                    <form
                        onSubmit={handleConnectTelegram}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                    >
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                                <div className="w-8 h-8 rounded-lg bg-sky-50 flex items-center justify-center shrink-0">
                                    <Send className="w-4 h-4 text-[#0088cc]" />
                                </div>
                                <div>
                                    <p className="text-sm font-semibold text-slate-900">
                                        Telegram Broadcast Channel
                                    </p>
                                    <p className="text-xs text-slate-500">
                                        100% Free · Zero App Review · Works
                                        Instantly
                                    </p>
                                </div>
                            </div>
                        </div>

                        <div className="grid sm:grid-cols-2 gap-3">
                            <div className="space-y-1">
                                <Label
                                    htmlFor="tg-bot-token"
                                    className="text-xs"
                                >
                                    Bot Token (from @BotFather)
                                </Label>
                                <Input
                                    id="tg-bot-token"
                                    type="password"
                                    value={botToken}
                                    onChange={(e) =>
                                        setBotToken(e.target.value)
                                    }
                                    placeholder="123456789:AAH..."
                                    className="bg-white font-mono text-xs h-9"
                                />
                            </div>
                            <div className="space-y-1">
                                <Label
                                    htmlFor="tg-channel-handle"
                                    className="text-xs"
                                >
                                    Channel @username or Chat ID
                                </Label>
                                <Input
                                    id="tg-channel-handle"
                                    value={channelId}
                                    onChange={(e) =>
                                        setChannelId(e.target.value)
                                    }
                                    placeholder="@your_store_deals"
                                    className="bg-white text-xs h-9"
                                />
                            </div>
                        </div>

                        {telegramError && (
                            <p className="text-xs text-red-600">
                                {telegramError}
                            </p>
                        )}

                        <div className="flex items-center justify-between gap-3">
                            <p className="text-[11px] text-slate-500">
                                Add your bot as Administrator in the Telegram
                                channel before connecting.
                            </p>
                            <Button
                                type="submit"
                                size="sm"
                                disabled={
                                    connectingTelegram ||
                                    !botToken.trim() ||
                                    !channelId.trim()
                                }
                                className="shrink-0 whitespace-nowrap"
                            >
                                {connectingTelegram && (
                                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                )}
                                Connect Telegram
                            </Button>
                        </div>
                    </form>

                    {/* Connected Accounts List */}
                    <div className="space-y-2.5">
                        <h3 className="text-xs font-semibold text-slate-700">
                            Connected Accounts ({accounts.length})
                        </h3>
                        {loading ? (
                            <div className="py-4 flex items-center gap-2 text-xs text-slate-500">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Loading connected channels...
                            </div>
                        ) : accounts.length === 0 ? (
                            <p className="text-xs text-slate-500 rounded-lg border border-dashed border-slate-200 p-4 text-center">
                                No official channels connected yet. Connect
                                Facebook/Instagram, LinkedIn, or Telegram above,
                                or use one-tap Free Share on any campaign card.
                            </p>
                        ) : (
                            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                                {accounts.map((acc) => (
                                    <div
                                        key={acc.id}
                                        className="p-3 flex items-center justify-between gap-3"
                                    >
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="w-8 h-8 rounded-lg bg-slate-50 border border-slate-200/80 flex items-center justify-center shrink-0">
                                                {platformIcon(acc.platform)}
                                            </div>
                                            <div className="min-w-0">
                                                <p className="text-sm font-medium text-slate-900 truncate">
                                                    {acc.account_name}
                                                </p>
                                                <p className="text-xs text-slate-500 flex items-center gap-1.5 truncate">
                                                    <span>
                                                        {platformLabel(
                                                            acc.platform
                                                        )}
                                                    </span>
                                                    {acc.handle && (
                                                        <>
                                                            <span aria-hidden="true">
                                                                ·
                                                            </span>
                                                            <span>
                                                                {acc.handle}
                                                            </span>
                                                        </>
                                                    )}
                                                    <span aria-hidden="true">
                                                        ·
                                                    </span>
                                                    <CheckCircle2 className="w-3 h-3 text-emerald-600 inline" />
                                                    <span className="text-emerald-700">
                                                        Ready
                                                    </span>
                                                </p>
                                            </div>
                                        </div>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            disabled={
                                                disconnectingId === acc.id
                                            }
                                            onClick={() =>
                                                handleDisconnect(acc)
                                            }
                                            className="text-slate-500 hover:text-red-600 shrink-0"
                                            aria-label={`Disconnect ${acc.account_name}`}
                                        >
                                            {disconnectingId === acc.id ? (
                                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : (
                                                <Trash2 className="w-3.5 h-3.5" />
                                            )}
                                        </Button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => onOpenChange(false)}
                    >
                        Done
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
