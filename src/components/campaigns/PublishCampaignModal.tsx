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
import type { PosterGeneration } from "@/hooks/use-posters";
import type { SocialAccount, SocialPlatform } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
    Calendar,
    Facebook,
    Instagram,
    Linkedin,
    Loader2,
    MessageCircle,
    Send,
} from "lucide-react";

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
    facebook_page: "Facebook Page",
    instagram: "Instagram",
    linkedin: "LinkedIn",
    telegram: "Telegram",
};

function renderPlatformIcon(platform: SocialPlatform) {
    switch (platform) {
        case "facebook_page":
            return <Facebook className="w-3.5 h-3.5 text-[#1877F2]" />;
        case "instagram":
            return <Instagram className="w-3.5 h-3.5 text-[#D62976]" />;
        case "linkedin":
            return <Linkedin className="w-3.5 h-3.5 text-[#0A66C2]" />;
        case "telegram":
            return <Send className="w-3.5 h-3.5 text-[#0088cc]" />;
    }
}

interface PublishCampaignModalProps {
    poster: PosterGeneration | null;
    socialAccounts: SocialAccount[];
    whatsappConnected: boolean;
    whatsappMode: string | null;
    publishTitle: string;
    publishCaption: string;
    selectedAccountIds: string[];
    includeWhatsAppCta: boolean;
    campaignWaPhone: string;
    whatsappRecipientPhones: string;
    scheduleMode: "now" | "later";
    scheduledAtLocal: string;
    publishingCampaign: boolean;
    onClose: () => void;
    onChangeTitle: (v: string) => void;
    onChangeCaption: (v: string) => void;
    onToggleAccount: (id: string) => void;
    onChangeIncludeWhatsAppCta: (v: boolean) => void;
    onChangeCampaignWaPhone: (v: string) => void;
    onChangeWhatsappRecipientPhones: (v: string) => void;
    onChangeScheduleMode: (v: "now" | "later") => void;
    onChangeScheduledAtLocal: (v: string) => void;
    onOpenChannelsDialog: () => void;
    onOpenWhatsAppDialog: () => void;
    onSubmit: (e: React.FormEvent) => void;
}

export default function PublishCampaignModal({
    poster,
    socialAccounts,
    whatsappConnected,
    whatsappMode,
    publishTitle,
    publishCaption,
    selectedAccountIds,
    includeWhatsAppCta,
    campaignWaPhone,
    whatsappRecipientPhones,
    scheduleMode,
    scheduledAtLocal,
    publishingCampaign,
    onClose,
    onChangeTitle,
    onChangeCaption,
    onToggleAccount,
    onChangeIncludeWhatsAppCta,
    onChangeCampaignWaPhone,
    onChangeWhatsappRecipientPhones,
    onChangeScheduleMode,
    onChangeScheduledAtLocal,
    onOpenChannelsDialog,
    onOpenWhatsAppDialog,
    onSubmit,
}: PublishCampaignModalProps) {
    const canDirectWhatsAppBroadcast =
        whatsappConnected &&
        (whatsappMode === "cloud_api" || whatsappMode === "evolution_qr");

    const parsedWaPhonesCount = whatsappRecipientPhones
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter((s) => s.replace(/\D/g, "").length >= 7).length;

    const totalTargets =
        selectedAccountIds.length +
        (canDirectWhatsAppBroadcast && scheduleMode === "now"
            ? parsedWaPhonesCount
            : 0);

    const isLocalhostOrigin =
        typeof window !== "undefined" &&
        /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);

    const hasInstagramSelected = socialAccounts.some(
        (a) => selectedAccountIds.includes(a.id) && a.platform === "instagram"
    );

    return (
        <Dialog
            open={Boolean(poster)}
            onOpenChange={(open) => {
                if (!open && !publishingCampaign) onClose();
            }}
        >
            <DialogContent className="sm:max-w-xl w-[calc(100vw-2rem)] max-h-[88vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Publish or Schedule Ad Campaign</DialogTitle>
                    <DialogDescription>
                        Send as a clean WhatsApp photo (no link) or post to connected social pages.
                    </DialogDescription>
                </DialogHeader>

                {poster && (
                    <form onSubmit={onSubmit} className="space-y-4">
                        <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                            <img
                                src={poster.image_url}
                                alt={poster.image_caption || "Campaign poster"}
                                className="w-16 h-20 rounded-lg object-cover border border-slate-200 shrink-0 bg-white"
                            />
                            <div className="flex-1 min-w-0 space-y-2">
                                <div>
                                    <Label htmlFor="pub-title" className="text-xs">
                                        Campaign Name
                                    </Label>
                                    <Input
                                        id="pub-title"
                                        value={publishTitle}
                                        onChange={(e) => onChangeTitle(e.target.value)}
                                        className="bg-white h-8 text-xs mt-1"
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="pub-caption">
                                Caption, Hashtags &amp; Order Link
                            </Label>
                            <textarea
                                id="pub-caption"
                                rows={4}
                                value={publishCaption}
                                onChange={(e) => onChangeCaption(e.target.value)}
                                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                placeholder="Write or refine your ad copy..."
                            />
                        </div>

                        {/* WhatsApp Order CTA */}
                        <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 bg-white">
                            <div className="flex items-center justify-between gap-3">
                                <div>
                                    <p className="text-sm font-medium text-slate-900">
                                        Include WhatsApp &ldquo;Order Now&rdquo; link
                                    </p>
                                    <p className="text-xs text-slate-500">
                                        Appends a clickable <code className="font-mono">wa.me</code> checkout link.
                                    </p>
                                </div>
                                <Switch
                                    aria-label="Include WhatsApp order link"
                                    checked={includeWhatsAppCta}
                                    onCheckedChange={onChangeIncludeWhatsAppCta}
                                />
                            </div>

                            {includeWhatsAppCta && (
                                <div className="flex items-center gap-2 pt-1">
                                    <Input
                                        value={campaignWaPhone}
                                        onChange={(e) =>
                                            onChangeCampaignWaPhone(e.target.value)
                                        }
                                        placeholder="+9779841000000"
                                        aria-label="WhatsApp business phone number"
                                        className="h-8 text-xs"
                                    />
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={onOpenWhatsAppDialog}
                                        className="h-8 text-xs shrink-0 whitespace-nowrap"
                                    >
                                        WhatsApp Setup
                                    </Button>
                                </div>
                            )}
                        </div>

                        {/* Direct WhatsApp Photo Send */}
                        {canDirectWhatsAppBroadcast && scheduleMode === "now" && (
                            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3.5 space-y-1.5">
                                <Label
                                    htmlFor="pub-wa-recipients"
                                    className="text-xs font-semibold text-slate-900 flex items-center gap-1.5"
                                >
                                    <MessageCircle className="w-3.5 h-3.5 text-emerald-700" />
                                    Send as WhatsApp Photo (no link)
                                </Label>
                                <Input
                                    id="pub-wa-recipients"
                                    value={whatsappRecipientPhones}
                                    onChange={(e) =>
                                        onChangeWhatsappRecipientPhones(e.target.value)
                                    }
                                    placeholder="+9779841000001, +9779813000002"
                                    className="h-8 text-xs bg-white"
                                />
                                <p className="text-[11px] text-slate-500">
                                    Delivers the actual photo directly in WhatsApp with your clean caption right underneath — zero links or hashtags.
                                </p>
                            </div>
                        )}

                        {/* Target Social Channels */}
                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <Label>
                                    Social Pages ({selectedAccountIds.length} selected)
                                </Label>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={onOpenChannelsDialog}
                                    className="h-7 text-xs text-emerald-700"
                                >
                                    + Connect Channel
                                </Button>
                            </div>

                            {socialAccounts.length === 0 ? (
                                <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center space-y-2.5">
                                    <p className="text-xs text-slate-600">
                                        No social pages connected yet. Connect Instagram, Facebook Page, LinkedIn, or Telegram for instant auto-posting.
                                    </p>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={onOpenChannelsDialog}
                                    >
                                        Connect Channels
                                    </Button>
                                </div>
                            ) : (
                                <div className="grid sm:grid-cols-2 gap-2">
                                    {socialAccounts.map((acc) => {
                                        const checked = selectedAccountIds.includes(
                                            acc.id
                                        );
                                        return (
                                            <label
                                                key={acc.id}
                                                className={cn(
                                                    "flex items-center gap-2.5 rounded-lg border p-2.5 cursor-pointer transition-colors",
                                                    checked
                                                        ? "border-emerald-500 bg-emerald-50/50"
                                                        : "border-slate-200 bg-white hover:bg-slate-50"
                                                )}
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={checked}
                                                    onChange={() =>
                                                        onToggleAccount(acc.id)
                                                    }
                                                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                                />
                                                <div className="shrink-0">
                                                    {renderPlatformIcon(acc.platform)}
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="text-xs font-medium text-slate-900 truncate">
                                                        {acc.account_name}
                                                    </p>
                                                    <p className="text-[11px] text-slate-500 truncate">
                                                        {PLATFORM_LABELS[acc.platform]}
                                                    </p>
                                                </div>
                                            </label>
                                        );
                                    })}
                                </div>
                            )}

                            {hasInstagramSelected && isLocalhostOrigin && (
                                <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                                    Instagram requires a public HTTPS URL to fetch the poster image — publish from your deployed HTTPS URL for live Instagram delivery.
                                </p>
                            )}
                        </div>

                        {/* Timing Selector */}
                        <div className="space-y-2">
                            <Label>Schedule</Label>
                            <div className="grid grid-cols-2 gap-2">
                                <button
                                    type="button"
                                    onClick={() => onChangeScheduleMode("now")}
                                    className={cn(
                                        "flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors",
                                        scheduleMode === "now"
                                            ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                                            : "border-slate-200 bg-white text-slate-600"
                                    )}
                                >
                                    <Send className="w-3.5 h-3.5" />
                                    Publish Now
                                </button>
                                <button
                                    type="button"
                                    onClick={() => onChangeScheduleMode("later")}
                                    className={cn(
                                        "flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors",
                                        scheduleMode === "later"
                                            ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                                            : "border-slate-200 bg-white text-slate-600"
                                    )}
                                >
                                    <Calendar className="w-3.5 h-3.5" />
                                    Schedule Date &amp; Time
                                </button>
                            </div>
                            {scheduleMode === "later" && (
                                <Input
                                    type="datetime-local"
                                    value={scheduledAtLocal}
                                    onChange={(e) =>
                                        onChangeScheduledAtLocal(e.target.value)
                                    }
                                    className="text-xs h-9"
                                />
                            )}
                        </div>

                        <DialogFooter className="gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={onClose}
                                disabled={publishingCampaign}
                            >
                                Cancel
                            </Button>
                            <Button
                                type="submit"
                                disabled={publishingCampaign || totalTargets === 0}
                                className="gap-1.5 whitespace-nowrap"
                            >
                                {publishingCampaign ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                ) : scheduleMode === "later" ? (
                                    <Calendar className="w-4 h-4" />
                                ) : (
                                    <Send className="w-4 h-4" />
                                )}
                                {publishingCampaign
                                    ? "Launching..."
                                    : scheduleMode === "later"
                                      ? "Schedule Campaign"
                                      : `Publish to ${totalTargets} Target${totalTargets === 1 ? "" : "s"}`}
                            </Button>
                        </DialogFooter>
                    </form>
                )}
            </DialogContent>
        </Dialog>
    );
}
