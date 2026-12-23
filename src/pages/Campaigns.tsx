import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import axios from "axios";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import ChatSidebar from "@/components/ChatSidebar";
import SocialChannelsDialog from "@/components/SocialChannelsDialog";
import WhatsAppConnectDialog from "@/components/WhatsAppConnectDialog";
import CampaignStudioCard from "@/components/campaigns/CampaignStudioCard";
import PublishCampaignModal from "@/components/campaigns/PublishCampaignModal";
import {
    usePosters,
    posterApi,
    type PosterGeneration,
} from "@/hooks/use-posters";
import {
    businessProfileApi,
    socialApi,
    whatsappOrdersApi,
    type InventoryItem,
    type SocialAccount,
    type SocialPlatform,
    type SocialPostJob,
} from "@/lib/api";
import { normalizeCurrency } from "@/lib/currency";
import {
    buildPlatformPosts,
    type MarketingPlatform,
} from "@/lib/social-copy";
import { useToast } from "@/hooks/use-toast";
import {
    readImageFileForUpload,
    type UploadedImageAsset,
} from "@/lib/image-utils";
import {
    Copy,
    ChevronLeft,
    ChevronRight,
    Facebook,
    Twitter,
    Linkedin,
    Instagram,
    MessageCircle,
    Plus,
    X,
    Loader2,
    Download,
    Trash2,
    ImageOff,
    Sparkles,
    Search,
    Send,
    Share2,
    Clock,
    RefreshCw,
    ExternalLink,
    CheckCircle2,
    AlertCircle,
    Radio,
} from "lucide-react";
import { cn } from "@/lib/utils";

const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    });
};

const formatDateTime = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
};

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
    facebook_page: "Facebook Page",
    instagram: "Instagram",
    linkedin: "LinkedIn",
    telegram: "Telegram",
};

export default function Campaigns() {
    const [searchParams, setSearchParams] = useSearchParams();
    const [page, setPage] = useState(1);
    const pageSize = 12;
    const { posters, loading, error, totalPages, setPosters, setTotal } =
        usePosters(page, pageSize);
    const { toast } = useToast();
    const [searchQuery, setSearchQuery] = useState("");
    const [previewPoster, setPreviewPoster] = useState<PosterGeneration | null>(
        null
    );

    const [studioOpen, setStudioOpen] = useState(false);
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [productName, setProductName] = useState("");
    const [price, setPrice] = useState("");
    const [offer, setOffer] = useState("");
    const [channel, setChannel] = useState("Instagram & WhatsApp");
    const [uploadedImage, setUploadedImage] =
        useState<UploadedImageAsset | null>(null);
    const [generating, setGenerating] = useState(false);
    const [failedImages, setFailedImages] = useState<Record<string, boolean>>(
        {}
    );
    const [posterToDelete, setPosterToDelete] =
        useState<PosterGeneration | null>(null);
    const [deleting, setDeleting] = useState(false);

    // Real Social Channels, Catalog & Campaign Publishing state
    const [currency, setCurrency] = useState("NPR");
    const [businessMeta, setBusinessMeta] = useState<{
        name: string;
        category: string;
        location: string;
    }>({ name: "", category: "general_retail", location: "" });
    const [cardPlatforms, setCardPlatforms] = useState<
        Record<string, MarketingPlatform>
    >({});
    const [previewPlatform, setPreviewPlatform] =
        useState<MarketingPlatform>("whatsapp");
    const [catalogItems, setCatalogItems] = useState<InventoryItem[]>([]);
    const [socialAccounts, setSocialAccounts] = useState<SocialAccount[]>([]);
    const [whatsappPhone, setWhatsappPhone] = useState<string>("");
    const [whatsappConnected, setWhatsappConnected] = useState(false);
    const [whatsappMode, setWhatsappMode] = useState<string | null>(null);
    const [storefrontUrl, setStorefrontUrl] = useState<string | null>(null);
    const [autoPublishAccountIds, setAutoPublishAccountIds] = useState<string[]>([]);
    const [autoPublishWaPhones, setAutoPublishWaPhones] = useState("");
    const [jobs, setJobs] = useState<SocialPostJob[]>([]);
    const [channelsDialogOpen, setChannelsDialogOpen] = useState(false);
    const [whatsappDialogOpen, setWhatsappDialogOpen] = useState(false);
    const [runsOpen, setRunsOpen] = useState(false);
    const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
    const [deletingJobId, setDeletingJobId] = useState<string | null>(null);

    // Publish / Schedule Campaign modal state
    const [publishPoster, setPublishPoster] = useState<PosterGeneration | null>(
        null
    );
    const [publishTitle, setPublishTitle] = useState("");
    const [publishCaption, setPublishCaption] = useState("");
    const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
    const [includeWhatsAppCta, setIncludeWhatsAppCta] = useState(true);
    const [campaignWaPhone, setCampaignWaPhone] = useState("");
    const [whatsappRecipientPhones, setWhatsappRecipientPhones] = useState("");
    const [scheduleMode, setScheduleMode] = useState<"now" | "later">("now");
    const [scheduledAtLocal, setScheduledAtLocal] = useState("");
    const [publishingCampaign, setPublishingCampaign] = useState(false);

    const loadSocialAndJobs = useCallback(async () => {
        try {
            const [accRes, jobsList, bpRes, wsRes] = await Promise.all([
                socialApi.listAccounts(),
                socialApi.listJobs(),
                businessProfileApi.get().catch(() => null),
                whatsappOrdersApi.getWorkspace().catch(() => null),
            ]);
            setSocialAccounts(accRes.accounts);
            setWhatsappPhone(accRes.whatsapp_business_phone || "");
            setWhatsappConnected(Boolean(accRes.whatsapp_connected));
            setWhatsappMode(accRes.whatsapp_mode || null);
            setStorefrontUrl(accRes.storefront_url || null);
            setJobs(jobsList);
            if (bpRes) {
                setCurrency(normalizeCurrency(bpRes.profile.currency));
                setBusinessMeta({
                    name: bpRes.profile.business_name || "",
                    category: bpRes.profile.business_category || "general_retail",
                    location: bpRes.profile.location || "",
                });
            }
            if (wsRes?.inventory) setCatalogItems(wsRes.inventory);
        } catch {
            // Non-blocking: Marketing Hub still works for poster studio & quick share
        }
    }, []);

    useEffect(() => {
        void loadSocialAndJobs();
        const handleUpdated = () => {
            businessProfileApi
                .get()
                .then((bp) => setCurrency(normalizeCurrency(bp.profile.currency)))
                .catch(() => {});
        };
        window.addEventListener("merchanthq:workspace-updated", handleUpdated);
        return () =>
            window.removeEventListener("merchanthq:workspace-updated", handleUpdated);
    }, [loadSocialAndJobs]);

    useEffect(() => {
        const paramProduct = searchParams.get("product");
        if (!paramProduct) return;
        setProductName(paramProduct);
        const paramPrice = searchParams.get("price");
        if (paramPrice) setPrice(paramPrice);
        const paramOffer = searchParams.get("offer");
        if (paramOffer) {
            setOffer(paramOffer);
            setShowAdvanced(true);
        }
        const paramChannel = searchParams.get("channel");
        if (paramChannel) {
            setChannel(paramChannel);
            setShowAdvanced(true);
        }
        setStudioOpen(true);
        setSearchParams({}, { replace: true });
    }, [searchParams, setSearchParams]);

    const visiblePosters = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return posters;
        return posters.filter((p) =>
            (p.image_caption || "").toLowerCase().includes(q)
        );
    }, [posters, searchQuery]);

    const sharePlatforms: Array<{
        key: MarketingPlatform;
        label: string;
        short: string;
        icon: typeof MessageCircle;
        className: string;
    }> = [
        {
            key: "whatsapp",
            label: "WhatsApp",
            short: "WA",
            icon: MessageCircle,
            className: "text-emerald-600",
        },
        {
            key: "instagram",
            label: "Instagram",
            short: "IG",
            icon: Instagram,
            className: "text-[#D62976]",
        },
        {
            key: "facebook",
            label: "Facebook",
            short: "FB",
            icon: Facebook,
            className: "text-[#1877F2]",
        },
        {
            key: "linkedin",
            label: "LinkedIn",
            short: "IN",
            icon: Linkedin,
            className: "text-[#0A66C2]",
        },
        {
            key: "twitter",
            label: "X",
            short: "X",
            icon: Twitter,
            className: "text-slate-800",
        },
    ];

    const getPosterPlatformPosts = useCallback(
        (poster: PosterGeneration) =>
            buildPlatformPosts({
                rawCaption: poster.image_caption || "",
                businessName: businessMeta.name || null,
                businessCategory: businessMeta.category || null,
                location: businessMeta.location || null,
                storeUrl: storefrontUrl,
            }),
        [businessMeta, storefrontUrl]
    );

    const handleFileSelected = async (file?: File) => {
        if (!file) return;
        try {
            const asset = await readImageFileForUpload(file);
            setUploadedImage(asset);
        } catch (err) {
            toast({
                title: "Image upload failed",
                description:
                    err instanceof Error
                        ? err.message
                        : "Could not process image",
                variant: "destructive",
            });
        }
    };

    const handleGenerateCampaign = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!productName.trim()) {
            toast({
                title: "Product name required",
                description: "Enter a product name to generate your campaign.",
                variant: "destructive",
            });
            return;
        }

        const waPhones = autoPublishWaPhones
            .split(/[\s,;]+/)
            .map((s) => s.trim())
            .filter((s) => s.replace(/\D/g, "").length >= 7);

        setGenerating(true);
        try {
            const created = await posterApi.generatePoster({
                productName: productName.trim(),
                price: price.trim() || undefined,
                offer: offer.trim() || undefined,
                channel,
                image: uploadedImage
                    ? {
                          data: uploadedImage.data,
                          mimeType: uploadedImage.mimeType,
                      }
                    : null,
                auto_publish_account_ids:
                    autoPublishAccountIds.length > 0
                        ? autoPublishAccountIds
                        : undefined,
                auto_publish_whatsapp_phones:
                    waPhones.length > 0 ? waPhones : undefined,
                include_whatsapp_cta: true,
            });

            setPosters((prev) => [created, ...prev]);
            setTotal((prev) => prev + 1);
            setProductName("");
            setPrice("");
            setOffer("");
            setUploadedImage(null);
            setAutoPublishAccountIds([]);
            setAutoPublishWaPhones("");
            setShowAdvanced(false);
            setStudioOpen(false);

            if (created.publish_summary) {
                await loadSocialAndJobs();
                setRunsOpen(true);
                const ps = created.publish_summary;
                toast({
                    title: "Campaign created & published",
                    description: `Social: ${ps.published_count} published${ps.failed_count ? `, ${ps.failed_count} failed` : ""}${ps.whatsapp_sent_count ? ` · WhatsApp: ${ps.whatsapp_sent_count} sent` : ""}.`,
                });
            } else {
                toast({
                    title: "Campaign created",
                    description:
                        "Poster saved with auto-generated hashtags & store order link.",
                });
            }
        } catch (err) {
            const detail = axios.isAxiosError(err)
                ? err.response?.data?.detail ?? err.message
                : err instanceof Error
                  ? err.message
                  : "Failed to generate campaign";
            toast({
                title: "Generation failed",
                description: detail,
                variant: "destructive",
            });
        } finally {
            setGenerating(false);
        }
    };

    const handleCopyCaption = async (caption: string | null) => {
        if (!caption) {
            toast({
                title: "No caption",
                description: "This poster doesn't have a caption to copy.",
                variant: "destructive",
            });
            return;
        }

        try {
            await navigator.clipboard.writeText(caption);
            toast({
                title: "Caption copied",
                description: "Copied caption to your clipboard.",
            });
        } catch {
            toast({
                title: "Copy failed",
                description: "Failed to copy caption to clipboard.",
                variant: "destructive",
            });
        }
    };

    const isSvgPosterSource = (url: string) =>
        url.startsWith("data:image/svg") ||
        url.endsWith(".svg") ||
        /\/api\/v1\/posters\/[^/]+\/image(\?|$)/.test(url);

    const triggerBlobDownload = (href: string, filename: string) => {
        const a = document.createElement("a");
        a.href = href;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    };

    const rasterizeSvgUrlToPngDataUrl = async (
        svgUrl: string
    ): Promise<string | null> => {
        const resp = await fetch(svgUrl);
        if (!resp.ok) return null;
        const svgText = await resp.text();
        const svgBlob = new Blob([svgText], {
            type: "image/svg+xml;charset=utf-8",
        });
        const objectUrl = URL.createObjectURL(svgBlob);
        try {
            const img = await new Promise<HTMLImageElement>(
                (resolve, reject) => {
                    const el = new Image();
                    el.onload = () => resolve(el);
                    el.onerror = () => reject(new Error("SVG render failed"));
                    el.src = objectUrl;
                }
            );
            const canvas = document.createElement("canvas");
            canvas.width = 1200;
            canvas.height = 1500;
            const ctx = canvas.getContext("2d");
            if (!ctx) return null;
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            return canvas.toDataURL("image/png");
        } finally {
            URL.revokeObjectURL(objectUrl);
        }
    };

    const handleDownloadPoster = async (
        poster: PosterGeneration,
        index: number
    ) => {
        const baseName = `merchanthq-campaign-${index + 1}`;
        if (isSvgPosterSource(poster.image_url)) {
            try {
                const pngDataUrl = await rasterizeSvgUrlToPngDataUrl(
                    poster.image_url
                );
                if (pngDataUrl) {
                    triggerBlobDownload(pngDataUrl, `${baseName}.png`);
                    return;
                }
            } catch {
                // Fall back to downloading the clean SVG file rather than a corrupt .jpg
            }
            triggerBlobDownload(poster.image_url, `${baseName}.svg`);
            return;
        }
        const extMatch = poster.image_url.match(/\.(png|jpe?g|webp)(?:$|\?)/i);
        const ext = extMatch ? extMatch[1].toLowerCase() : "jpg";
        triggerBlobDownload(poster.image_url, `${baseName}.${ext}`);
    };

    const confirmDeletePoster = async () => {
        if (!posterToDelete) return;
        setDeleting(true);
        try {
            await posterApi.deletePoster(posterToDelete.id);
            setPosters((prev) =>
                prev.filter((item) => item.id !== posterToDelete.id)
            );
            setTotal((prev) => Math.max(0, prev - 1));
            setPosterToDelete(null);
            toast({
                title: "Campaign deleted",
                description: "Removed poster from your campaign wall.",
            });
        } catch {
            toast({
                title: "Delete failed",
                description: "Could not delete this campaign poster.",
                variant: "destructive",
            });
        } finally {
            setDeleting(false);
        }
    };

    const openExternalShareLink = (url: string) => {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
    };

    const getShareableImageUrl = (poster: PosterGeneration) => {
        if (poster.image_url.startsWith("data:")) {
            return window.location.href;
        }
        if (/\/api\/v1\/posters\/[^/]+\/image(\?|$)/.test(poster.image_url)) {
            return new URL(
                `/api/v1/posters/${encodeURIComponent(poster.id)}/image.png`,
                window.location.origin
            ).toString();
        }
        return new URL(poster.image_url, window.location.origin).toString();
    };

    const buildPosterImageFile = async (
        poster: PosterGeneration
    ): Promise<File | null> => {
        try {
            let blob: Blob | null = null;
            if (isSvgPosterSource(poster.image_url)) {
                const pngResp = await fetch(
                    `/api/v1/posters/${encodeURIComponent(poster.id)}/image.png`
                );
                if (pngResp.ok) {
                    blob = await pngResp.blob();
                } else {
                    const dataUrl = await rasterizeSvgUrlToPngDataUrl(
                        poster.image_url
                    );
                    if (dataUrl) {
                        const r = await fetch(dataUrl);
                        blob = await r.blob();
                    }
                }
            } else {
                const imgResp = await fetch(poster.image_url);
                if (imgResp.ok) {
                    blob = await imgResp.blob();
                }
            }
            if (!blob) return null;
            const ext = blob.type.includes("jpeg")
                ? "jpg"
                : blob.type.includes("webp")
                  ? "webp"
                  : "png";
            return new File(
                [blob],
                `merchanthq-campaign-${poster.id.slice(0, 8)}.${ext}`,
                { type: blob.type || "image/png" }
            );
        } catch {
            return null;
        }
    };

    const handleNativeShare = async (
        poster: PosterGeneration,
        platform: MarketingPlatform = "whatsapp"
    ) => {
        const draft = getPosterPlatformPosts(poster)[platform];
        const caption = draft.copy;
        const canShare =
            typeof navigator !== "undefined" &&
            typeof navigator.share === "function";

        if (canShare) {
            try {
                const file = await buildPosterImageFile(poster);
                if (
                    file &&
                    typeof navigator.canShare === "function" &&
                    navigator.canShare({ files: [file] })
                ) {
                    await navigator.share({
                        title: `${draft.label} Campaign`,
                        text: caption,
                        files: [file],
                    });
                    return;
                }
                if (platform !== "whatsapp") {
                    await navigator.share({
                        title: `${draft.label} Campaign`,
                        text: caption,
                        url: storefrontUrl || getShareableImageUrl(poster),
                    });
                    return;
                }
            } catch (err) {
                if ((err as { name?: string })?.name === "AbortError") {
                    return;
                }
            }
        }

        try {
            if (caption) await navigator.clipboard.writeText(caption);
        } catch {
            // Ignore clipboard errors
        }
        await handleDownloadPoster(poster, 0);
        toast({
            title:
                platform === "whatsapp"
                    ? "Photo downloaded & clean caption copied"
                    : `${draft.label} post ready`,
            description:
                platform === "whatsapp"
                    ? "Attach the downloaded photo in WhatsApp and paste the caption — no ugly preview links."
                    : `Caption${draft.hashtags.length ? ` with ${draft.hashtags.length} hashtags` : ""} copied and photo downloaded.`,
        });
    };

    const shareToSocialMedia = async (
        poster: PosterGeneration,
        platform: MarketingPlatform
    ) => {
        const draft = getPosterPlatformPosts(poster)[platform];
        const caption = draft.copy;
        const cleanShareUrl = storefrontUrl || getShareableImageUrl(poster);

        if (platform === "whatsapp") {
            await handleNativeShare(poster, "whatsapp");
            return;
        }

        if (platform === "instagram") {
            try {
                await navigator.clipboard.writeText(caption);
            } catch {
                // Ignore clipboard errors
            }
            await handleDownloadPoster(poster, 0);
            toast({
                title: "Instagram post & hashtags ready",
                description: `Photo downloaded and caption copied with ${draft.hashtags.length} reach hashtags.`,
            });
            return;
        }

        try {
            if (caption) await navigator.clipboard.writeText(caption);
        } catch {
            // Ignore clipboard errors
        }

        let shareUrl = "";
        switch (platform) {
            case "facebook":
                shareUrl = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(
                    cleanShareUrl
                )}&quote=${encodeURIComponent(caption)}`;
                break;

            case "twitter":
                shareUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(
                    caption
                )}`;
                break;

            case "linkedin":
                shareUrl = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(
                    cleanShareUrl
                )}`;
                break;
        }

        openExternalShareLink(shareUrl);
        toast({
            title: `Opening ${draft.label}`,
            description: `${draft.label} caption & ${draft.hashtags.length} hashtags copied to clipboard.`,
        });
    };

    const openPublishDialog = (poster: PosterGeneration) => {
        const waClean = getPosterPlatformPosts(poster).whatsapp.copy;
        setPublishPoster(poster);
        setPublishTitle(
            (waClean || poster.image_caption || "Store Campaign").split("\n")[0].slice(0, 60)
        );
        setPublishCaption(
            whatsappConnected ? waClean : poster.image_caption || waClean
        );
        setSelectedAccountIds(socialAccounts.map((a) => a.id));
        setCampaignWaPhone(whatsappPhone);
        setWhatsappRecipientPhones("");
        setIncludeWhatsAppCta(!whatsappConnected && Boolean(whatsappPhone));
        setScheduleMode("now");
        setScheduledAtLocal("");
    };

    const toggleAccountSelection = (accountId: string) => {
        setSelectedAccountIds((prev) =>
            prev.includes(accountId)
                ? prev.filter((id) => id !== accountId)
                : [...prev, accountId]
        );
    };

    const handleLaunchCampaign = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!publishPoster || publishingCampaign) return;
        const waPhones = whatsappRecipientPhones
            .split(/[\s,;]+/)
            .map((s) => s.trim())
            .filter((s) => s.replace(/\D/g, "").length >= 7);

        if (selectedAccountIds.length === 0 && waPhones.length === 0) {
            toast({
                title: "Select at least one target",
                description:
                    "Connect Instagram, Facebook, LinkedIn, or Telegram — or enter WhatsApp broadcast numbers.",
                variant: "destructive",
            });
            return;
        }
        if (scheduleMode === "later" && !scheduledAtLocal) {
            toast({
                title: "Pick a date and time",
                description: "Choose when this scheduled campaign should publish.",
                variant: "destructive",
            });
            return;
        }

        let scheduledIso: string | null = null;
        if (scheduleMode === "later" && scheduledAtLocal) {
            const d = new Date(scheduledAtLocal);
            if (Number.isNaN(d.getTime())) {
                toast({
                    title: "Invalid schedule time",
                    variant: "destructive",
                });
                return;
            }
            scheduledIso = d.toISOString();
        }

        setPublishingCampaign(true);
        try {
            const res = await socialApi.publishCampaign({
                poster_id: publishPoster.id,
                account_ids: selectedAccountIds,
                caption: publishCaption,
                campaign_title: publishTitle.trim() || undefined,
                include_whatsapp_cta: includeWhatsAppCta,
                whatsapp_phone: includeWhatsAppCta
                    ? campaignWaPhone.trim() || undefined
                    : undefined,
                whatsapp_phones:
                    scheduleMode === "now" && waPhones.length > 0
                        ? waPhones
                        : undefined,
                scheduled_for: scheduledIso,
            });
            setPublishPoster(null);
            setRunsOpen(true);
            await loadSocialAndJobs();
            const waNote =
                (res.whatsapp_sent_count || 0) > 0
                    ? ` · ${res.whatsapp_sent_count} WhatsApp sent`
                    : "";
            toast({
                title:
                    res.queued_count > 0 && res.published_count === 0
                        ? "Campaign scheduled"
                        : res.failed_count > 0
                          ? "Campaign finished with warnings"
                          : "Campaign published live",
                description: `${res.published_count} published · ${res.queued_count} scheduled · ${res.failed_count} failed${waNote}.`,
                variant:
                    res.failed_count > 0 &&
                    res.published_count === 0 &&
                    (res.whatsapp_sent_count || 0) === 0
                        ? "destructive"
                        : "default",
            });
        } catch (err) {
            const detail = axios.isAxiosError(err)
                ? err.response?.data?.detail ?? err.message
                : "Could not publish campaign";
            toast({
                title: "Publish failed",
                description: detail,
                variant: "destructive",
            });
        } finally {
            setPublishingCampaign(false);
        }
    };

    const handleRetryJob = async (jobId: string) => {
        setRetryingJobId(jobId);
        try {
            const updated = await socialApi.retryJob(jobId);
            setJobs((prev) =>
                prev.map((j) => (j.id === jobId ? updated : j))
            );
            toast({
                title:
                    updated.status === "published"
                        ? "Published on retry"
                        : "Retry failed",
                description: updated.error_message || updated.account_name,
                variant:
                    updated.status === "failed" ? "destructive" : "default",
            });
        } catch {
            toast({ title: "Retry failed", variant: "destructive" });
        } finally {
            setRetryingJobId(null);
        }
    };

    const handleDeleteJob = async (jobId: string) => {
        setDeletingJobId(jobId);
        try {
            await socialApi.deleteJob(jobId);
            setJobs((prev) => prev.filter((j) => j.id !== jobId));
        } catch {
            toast({ title: "Could not remove run", variant: "destructive" });
        } finally {
            setDeletingJobId(null);
        }
    };

    const renderPlatformIcon = (platform: SocialPlatform) => {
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
    };

    return (
        <div className="flex min-h-screen bg-[#FAFAFA]">
            <ChatSidebar currentPath="/campaigns" />

            <main className="flex-1 overflow-y-auto">
                <div className="container mx-auto px-4 sm:px-6 py-8 pt-16 md:pt-8 pb-24 md:pb-24 max-w-6xl space-y-6">
                    {/* Clean Header */}
                    <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                        <div>
                            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                                Marketing Hub
                            </h1>
                            <p className="text-sm text-slate-500 mt-0.5">
                                Create product ad posters and publish or schedule directly to connected free channels.
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                            <div className="relative w-44 sm:w-48">
                                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                <Input
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder="Search captions..."
                                    aria-label="Search campaign posters"
                                    className="pl-8 h-9 text-xs bg-white border-slate-200"
                                />
                            </div>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setChannelsDialogOpen(true)}
                                className="whitespace-nowrap gap-1.5 h-9 bg-white tabular-nums"
                            >
                                <Radio className="w-3.5 h-3.5 text-emerald-700" />
                                Channels ({socialAccounts.length})
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setRunsOpen((v) => !v)}
                                className="whitespace-nowrap gap-1.5 h-9 bg-white tabular-nums"
                            >
                                <Clock className="w-3.5 h-3.5 text-slate-600" />
                                Runs ({jobs.length})
                            </Button>
                            <Button
                                onClick={() => setStudioOpen((open) => !open)}
                                className="whitespace-nowrap gap-2 shadow-sm h-9"
                            >
                                {studioOpen ? (
                                    <>
                                        <X className="w-4 h-4" />
                                        Close Studio
                                    </>
                                ) : (
                                    <>
                                        <Plus className="w-4 h-4" />
                                        Create Campaign
                                    </>
                                )}
                            </Button>
                        </div>
                    </header>

                    {/* Campaign Runs & Scheduled Posts History */}
                    {runsOpen && (
                        <Card className="border-slate-200/80 bg-white">
                            <CardContent className="p-5 space-y-3">
                                <div className="flex items-center justify-between gap-3">
                                    <div>
                                        <h2 className="text-sm font-semibold text-slate-900">
                                            Published &amp; Scheduled Campaign Runs
                                        </h2>
                                        <p className="text-xs text-slate-500">
                                            Real API dispatches to your connected channels. Scheduled runs publish automatically.
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => void loadSocialAndJobs()}
                                            className="h-8 text-xs gap-1.5"
                                        >
                                            <RefreshCw className="w-3.5 h-3.5" />
                                            Refresh
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            aria-label="Close campaign runs"
                                            onClick={() => setRunsOpen(false)}
                                            className="h-8 w-8"
                                        >
                                            <X className="w-4 h-4" />
                                        </Button>
                                    </div>
                                </div>

                                {jobs.length === 0 ? (
                                    <p className="text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg p-4 text-center">
                                        No campaign runs yet. Click &ldquo;Publish&rdquo; on any poster below to post or schedule to Facebook, Instagram, LinkedIn, or Telegram.
                                    </p>
                                ) : (
                                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/80">
                                        {jobs.slice(0, 12).map((job) => (
                                            <div
                                                key={job.id}
                                                className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                                            >
                                                <div className="flex items-start gap-3 min-w-0">
                                                    <div className="w-8 h-8 rounded-lg bg-slate-50 border border-slate-200/80 flex items-center justify-center shrink-0 mt-0.5">
                                                        {renderPlatformIcon(job.platform)}
                                                    </div>
                                                    <div className="min-w-0 space-y-0.5">
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            <span className="text-sm font-medium text-slate-900 truncate">
                                                                {job.account_name}
                                                            </span>
                                                            <span className="text-xs text-slate-400">
                                                                · {PLATFORM_LABELS[job.platform]}
                                                            </span>
                                                            {job.status === "published" && (
                                                                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                                                                    <CheckCircle2 className="w-3 h-3" />
                                                                    Published
                                                                </span>
                                                            )}
                                                            {job.status === "queued" && (
                                                                <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                                                                    <Clock className="w-3 h-3" />
                                                                    Scheduled {job.scheduled_for ? formatDateTime(job.scheduled_for) : ""}
                                                                </span>
                                                            )}
                                                            {job.status === "publishing" && (
                                                                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                                                                    <Loader2 className="w-3 h-3 animate-spin" />
                                                                    Publishing
                                                                </span>
                                                            )}
                                                            {job.status === "failed" && (
                                                                <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600">
                                                                    <AlertCircle className="w-3 h-3" />
                                                                    Failed
                                                                </span>
                                                            )}
                                                        </div>
                                                        <p className="text-xs text-slate-600 line-clamp-1">
                                                            {job.caption}
                                                        </p>
                                                        {job.error_message && (
                                                            <p className="text-xs text-red-600">
                                                                {job.error_message}
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>

                                                <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                                                    {job.external_permalink && (
                                                        <a
                                                            href={job.external_permalink}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                                        >
                                                            View Post
                                                            <ExternalLink className="w-3 h-3" />
                                                        </a>
                                                    )}
                                                    {job.status === "failed" && (
                                                        <Button
                                                            type="button"
                                                            variant="outline"
                                                            size="sm"
                                                            disabled={retryingJobId === job.id}
                                                            onClick={() =>
                                                                void handleRetryJob(job.id)
                                                            }
                                                            className="h-7 px-2.5 text-xs"
                                                        >
                                                            {retryingJobId === job.id ? (
                                                                <Loader2 className="w-3 h-3 animate-spin" />
                                                            ) : (
                                                                "Retry"
                                                            )}
                                                        </Button>
                                                    )}
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="icon"
                                                        aria-label="Delete campaign run"
                                                        disabled={deletingJobId === job.id}
                                                        onClick={() =>
                                                            void handleDeleteJob(job.id)
                                                        }
                                                        className="h-7 w-7 text-slate-400 hover:text-red-600"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </Button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    )}

                    {/* Collapsible Campaign Studio */}
                    {studioOpen && (
                        <CampaignStudioCard
                            currency={currency}
                            catalogItems={catalogItems}
                            socialAccounts={socialAccounts}
                            storefrontUrl={storefrontUrl}
                            whatsappConnected={whatsappConnected}
                            whatsappMode={whatsappMode}
                            productName={productName}
                            price={price}
                            offer={offer}
                            channel={channel}
                            uploadedImage={uploadedImage}
                            generating={generating}
                            showAdvanced={showAdvanced}
                            autoPublishAccountIds={autoPublishAccountIds}
                            autoPublishWaPhones={autoPublishWaPhones}
                            onChangeProductName={setProductName}
                            onChangePrice={setPrice}
                            onChangeOffer={setOffer}
                            onChangeChannel={setChannel}
                            onChangeShowAdvanced={setShowAdvanced}
                            onSelectFile={(file) => void handleFileSelected(file)}
                            onClearImage={() => setUploadedImage(null)}
                            onToggleAutoPublishAccount={(id) =>
                                setAutoPublishAccountIds((prev) =>
                                    prev.includes(id)
                                        ? prev.filter((x) => x !== id)
                                        : [...prev, id]
                                )
                            }
                            onChangeAutoPublishWaPhones={setAutoPublishWaPhones}
                            onOpenChannelsDialog={() =>
                                setChannelsDialogOpen(true)
                            }
                            onOpenWhatsAppDialog={() =>
                                setWhatsappDialogOpen(true)
                            }
                            onClose={() => setStudioOpen(false)}
                            onSubmit={handleGenerateCampaign}
                        />
                    )}

                    {/* Error State */}
                    {error && (
                        <Card className="border-red-200 bg-red-50">
                            <CardContent className="pt-6">
                                <p className="text-red-600 text-center text-sm">
                                    {error}
                                </p>
                            </CardContent>
                        </Card>
                    )}

                    {/* Loading State */}
                    {loading && (
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                            {[...Array(6)].map((_, i) => (
                                <Card key={i} className="overflow-hidden">
                                    <Skeleton className="aspect-[3/4] w-full" />
                                    <CardContent className="p-4">
                                        <Skeleton className="h-4 w-3/4 mb-2" />
                                        <Skeleton className="h-4 w-1/2" />
                                    </CardContent>
                                </Card>
                            ))}
                        </div>
                    )}

                    {/* Empty State */}
                    {!loading && !error && posters.length === 0 && (
                        <Card className="border-dashed bg-white">
                            <CardContent className="pt-12 pb-12 text-center">
                                <div className="flex flex-col items-center gap-4">
                                    <div className="w-12 h-12 rounded-xl border border-emerald-200/80 bg-emerald-50/70 flex items-center justify-center">
                                        <Sparkles className="w-7 h-7 text-emerald-600" />
                                    </div>
                                    <div>
                                        <h3 className="text-lg font-semibold text-slate-900 mb-1">
                                            No campaigns yet
                                        </h3>
                                        <p className="text-sm text-slate-500 max-w-md">
                                            Create your first product ad poster
                                            with or without a product photo.
                                        </p>
                                    </div>
                                    <Button
                                        onClick={() => setStudioOpen(true)}
                                        className="gap-2"
                                    >
                                        <Plus className="w-4 h-4" />
                                        Create Campaign
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>
                    )}

                    {/* 3-Column Poster Wall */}
                    {!loading && !error && posters.length > 0 && visiblePosters.length === 0 && (
                        <Card className="bg-white border-slate-200/80">
                            <CardContent className="py-10 text-center space-y-2">
                                <p className="text-sm font-medium text-slate-700">
                                    No campaign posters match &ldquo;{searchQuery}&rdquo;
                                </p>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setSearchQuery("")}
                                >
                                    Clear search
                                </Button>
                            </CardContent>
                        </Card>
                    )}
                    {!loading && !error && visiblePosters.length > 0 && (
                        <>
                            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
                                {visiblePosters.map((poster, index) => {
                                    const imageFailed =
                                        failedImages[poster.id] === true;
                                    const labelHint =
                                        poster.image_caption?.slice(0, 32) ||
                                        `Campaign ${index + 1}`;
                                    const activePlatform: MarketingPlatform =
                                        cardPlatforms[poster.id] || "whatsapp";
                                    const platformPosts =
                                        getPosterPlatformPosts(poster);
                                    const activeDraft =
                                        platformPosts[activePlatform];
                                    const activeMeta =
                                        sharePlatforms.find(
                                            (p) => p.key === activePlatform
                                        ) || sharePlatforms[0];
                                    const ActiveIcon = activeMeta.icon;
                                    return (
                                        <article
                                            key={poster.id}
                                            className="group flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white transition-colors hover:border-emerald-300/80"
                                        >
                                            <div className="relative aspect-[3/4] overflow-hidden bg-slate-100">
                                                {imageFailed ? (
                                                    <div className="h-full w-full flex flex-col items-center justify-center text-slate-400 gap-2 p-4 text-center">
                                                        <ImageOff className="w-8 h-8" />
                                                        <span className="text-xs">
                                                            Poster preview
                                                            unavailable
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setPreviewPlatform(
                                                                activePlatform
                                                            );
                                                            setPreviewPoster(
                                                                poster
                                                            );
                                                        }}
                                                        className="block h-full w-full text-left cursor-zoom-in"
                                                        aria-label={`Preview poster ${labelHint}`}
                                                    >
                                                        <img
                                                            src={poster.image_url}
                                                            alt={
                                                                poster.image_caption ||
                                                                "Campaign poster"
                                                            }
                                                            referrerPolicy="no-referrer"
                                                            onError={() =>
                                                                setFailedImages(
                                                                    (prev) => ({
                                                                        ...prev,
                                                                        [poster.id]:
                                                                            true,
                                                                    })
                                                                )
                                                            }
                                                            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
                                                            loading="lazy"
                                                        />
                                                    </button>
                                                )}

                                                {/* Top-right Download & Delete */}
                                                <div className="absolute top-3 right-3 flex items-center gap-1.5 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            handleDownloadPoster(
                                                                poster,
                                                                index
                                                            )
                                                        }
                                                        aria-label={`Download poster ${labelHint}`}
                                                        className="h-8 w-8 rounded-lg bg-white/95 text-slate-700 hover:bg-white shadow-sm flex items-center justify-center transition-colors"
                                                    >
                                                        <Download className="w-4 h-4" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setPosterToDelete(
                                                                poster
                                                            )
                                                        }
                                                        aria-label={`Delete poster ${labelHint}`}
                                                        className="h-8 w-8 rounded-lg bg-white/95 text-red-600 hover:bg-white shadow-sm flex items-center justify-center transition-colors"
                                                    >
                                                        <Trash2 className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="flex flex-1 flex-col gap-3 p-4 sm:p-5">
                                                <div className="flex items-center justify-between gap-2">
                                                    <p className="text-[11px] font-medium text-slate-400">
                                                        Created{" "}
                                                        {formatDate(
                                                            poster.created_at
                                                        )}
                                                    </p>
                                                    <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                                                        {activeDraft.maxChars
                                                            ? `${activeDraft.charCount}/${activeDraft.maxChars}`
                                                            : activeDraft.hashtags.length > 0
                                                              ? `${activeDraft.hashtags.length} tags`
                                                              : "No hashtags"}
                                                    </span>
                                                </div>

                                                {/* Platform-specific copy selector */}
                                                <div
                                                    role="tablist"
                                                    aria-label={`Post format for ${labelHint}`}
                                                    className="grid grid-cols-5 gap-1 rounded-lg bg-slate-100 p-1"
                                                >
                                                    {sharePlatforms.map(
                                                        ({
                                                            key,
                                                            label,
                                                            short,
                                                        }) => (
                                                            <button
                                                                key={key}
                                                                type="button"
                                                                role="tab"
                                                                aria-selected={
                                                                    activePlatform ===
                                                                    key
                                                                }
                                                                aria-label={`${label} post for ${labelHint}`}
                                                                onClick={() =>
                                                                    setCardPlatforms(
                                                                        (prev) => ({
                                                                            ...prev,
                                                                            [poster.id]:
                                                                                key,
                                                                        })
                                                                    )
                                                                }
                                                                className={cn(
                                                                    "h-7 rounded-md text-[11px] font-semibold transition-colors",
                                                                    activePlatform ===
                                                                        key
                                                                        ? "bg-white text-slate-900 shadow-sm"
                                                                        : "text-slate-500 hover:text-slate-800"
                                                                )}
                                                            >
                                                                {short}
                                                            </button>
                                                        )
                                                    )}
                                                </div>

                                                <p className="text-xs leading-relaxed text-slate-700 whitespace-pre-line line-clamp-4">
                                                    {activeDraft.copy}
                                                </p>

                                                <div className="mt-auto space-y-2 border-t border-slate-100 pt-3">
                                                    <div className="flex items-center gap-1.5">
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="outline"
                                                            onClick={() =>
                                                                void shareToSocialMedia(
                                                                    poster,
                                                                    activePlatform
                                                                )
                                                            }
                                                            className="flex-1 h-8 text-xs gap-1.5 bg-white"
                                                        >
                                                            <ActiveIcon
                                                                className={cn(
                                                                    "h-3.5 w-3.5",
                                                                    activeMeta.className
                                                                )}
                                                            />
                                                            {activePlatform ===
                                                            "whatsapp"
                                                                ? "Share Photo"
                                                                : activePlatform ===
                                                                    "instagram"
                                                                  ? "Copy + Download"
                                                                  : `Post to ${activeDraft.label}`}
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            size="icon"
                                                            variant="outline"
                                                            onClick={() =>
                                                                handleCopyCaption(
                                                                    activeDraft.copy
                                                                )
                                                            }
                                                            aria-label={`Copy ${activeDraft.label} caption for ${labelHint}`}
                                                            className="h-8 w-8 shrink-0 bg-white"
                                                        >
                                                            <Copy className="h-3.5 w-3.5 text-slate-600" />
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            size="icon"
                                                            variant="outline"
                                                            onClick={() =>
                                                                void handleNativeShare(
                                                                    poster,
                                                                    activePlatform
                                                                )
                                                            }
                                                            aria-label={`Native share ${labelHint}`}
                                                            className="h-8 w-8 shrink-0 bg-white"
                                                        >
                                                            <Share2 className="h-3.5 w-3.5 text-slate-600" />
                                                        </Button>
                                                    </div>

                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        onClick={() =>
                                                            openPublishDialog(
                                                                poster
                                                            )
                                                        }
                                                        className="w-full h-8 text-xs gap-1.5 whitespace-nowrap"
                                                    >
                                                        <Send className="h-3.5 w-3.5" />
                                                        Publish / Schedule
                                                    </Button>
                                                </div>
                                            </div>
                                        </article>
                                    );
                                })}
                            </div>

                            {totalPages > 1 && (
                                <div className="flex items-center justify-center gap-4 pt-4">
                                    <Button
                                        variant="outline"
                                        size="icon"
                                        className="rounded-lg border-slate-200 text-slate-700 hover:bg-slate-50"
                                        aria-label="Previous page"
                                        onClick={() =>
                                            setPage((p) => Math.max(1, p - 1))
                                        }
                                        disabled={page === 1}
                                    >
                                        <ChevronLeft className="w-4 h-4" />
                                    </Button>

                                    <span className="text-sm text-slate-500 tabular-nums">
                                        Page {page} of {totalPages}
                                    </span>

                                    <Button
                                        variant="outline"
                                        size="icon"
                                        className="rounded-lg border-slate-200 text-slate-700 hover:bg-slate-50"
                                        aria-label="Next page"
                                        onClick={() =>
                                            setPage((p) =>
                                                Math.min(totalPages, p + 1)
                                            )
                                        }
                                        disabled={page === totalPages}
                                    >
                                        <ChevronRight className="w-4 h-4" />
                                    </Button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </main>

            <Dialog
                open={Boolean(posterToDelete)}
                onOpenChange={(open) => {
                    if (!open && !deleting) setPosterToDelete(null);
                }}
            >
                <DialogContent className="sm:max-w-sm">
                    <DialogHeader>
                        <DialogTitle>Delete campaign poster?</DialogTitle>
                        <DialogDescription>
                            This removes the poster and its caption from your
                            Marketing Hub.
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter className="gap-2 sm:gap-0">
                        <Button
                            variant="outline"
                            onClick={() => setPosterToDelete(null)}
                            disabled={deleting}
                        >
                            Cancel
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={confirmDeletePoster}
                            disabled={deleting}
                        >
                            {deleting ? "Deleting..." : "Delete"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <Dialog
                open={Boolean(previewPoster)}
                onOpenChange={(open) => {
                    if (!open) setPreviewPoster(null);
                }}
            >
                <DialogContent className="sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>Campaign Preview</DialogTitle>
                    </DialogHeader>
                    {previewPoster &&
                        (() => {
                            const draft =
                                getPosterPlatformPosts(previewPoster)[
                                    previewPlatform
                                ];
                            return (
                                <div className="space-y-4">
                                    <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50 max-h-[42vh] flex items-center justify-center">
                                        <img
                                            src={previewPoster.image_url}
                                            alt={
                                                previewPoster.image_caption ||
                                                "Campaign poster"
                                            }
                                            className="max-h-[42vh] w-auto object-contain"
                                        />
                                    </div>
                                    <div
                                        role="tablist"
                                        aria-label="Choose social platform"
                                        className="grid grid-cols-5 gap-1 rounded-lg bg-slate-100 p-1"
                                    >
                                        {sharePlatforms.map(
                                            ({ key, label, short }) => (
                                                <button
                                                    key={key}
                                                    type="button"
                                                    role="tab"
                                                    aria-selected={
                                                        previewPlatform === key
                                                    }
                                                    onClick={() =>
                                                        setPreviewPlatform(key)
                                                    }
                                                    className={cn(
                                                        "h-8 rounded-md text-xs font-semibold transition-colors",
                                                        previewPlatform === key
                                                            ? "bg-white text-slate-900 shadow-sm"
                                                            : "text-slate-500 hover:text-slate-800"
                                                    )}
                                                >
                                                    <span className="sm:hidden">
                                                        {short}
                                                    </span>
                                                    <span className="hidden sm:inline">
                                                        {label}
                                                    </span>
                                                </button>
                                            )
                                        )}
                                    </div>
                                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                                        <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                                            {draft.copy}
                                        </p>
                                        <p className="text-[11px] text-slate-500">
                                            {draft.tip}
                                        </p>
                                    </div>
                                    <DialogFooter className="gap-2">
                                        <Button
                                            variant="outline"
                                            onClick={() =>
                                                handleCopyCaption(draft.copy)
                                            }
                                        >
                                            <Copy className="w-4 h-4 mr-1.5" />
                                            Copy {draft.label}
                                        </Button>
                                        <Button
                                            variant="outline"
                                            onClick={() =>
                                                void shareToSocialMedia(
                                                    previewPoster,
                                                    previewPlatform
                                                )
                                            }
                                        >
                                            <Share2 className="w-4 h-4 mr-1.5" />
                                            Share
                                        </Button>
                                        <Button
                                            onClick={() => {
                                                const target = previewPoster;
                                                setPreviewPoster(null);
                                                openPublishDialog(target);
                                            }}
                                        >
                                            <Send className="w-4 h-4 mr-1.5" />
                                            Publish
                                        </Button>
                                    </DialogFooter>
                                </div>
                            );
                        })()}
                </DialogContent>
            </Dialog>

            <PublishCampaignModal
                poster={publishPoster}
                socialAccounts={socialAccounts}
                whatsappConnected={whatsappConnected}
                whatsappMode={whatsappMode}
                publishTitle={publishTitle}
                publishCaption={publishCaption}
                selectedAccountIds={selectedAccountIds}
                includeWhatsAppCta={includeWhatsAppCta}
                campaignWaPhone={campaignWaPhone}
                whatsappRecipientPhones={whatsappRecipientPhones}
                scheduleMode={scheduleMode}
                scheduledAtLocal={scheduledAtLocal}
                publishingCampaign={publishingCampaign}
                onClose={() => setPublishPoster(null)}
                onChangeTitle={setPublishTitle}
                onChangeCaption={setPublishCaption}
                onToggleAccount={toggleAccountSelection}
                onChangeIncludeWhatsAppCta={setIncludeWhatsAppCta}
                onChangeCampaignWaPhone={setCampaignWaPhone}
                onChangeWhatsappRecipientPhones={setWhatsappRecipientPhones}
                onChangeScheduleMode={setScheduleMode}
                onChangeScheduledAtLocal={setScheduledAtLocal}
                onOpenChannelsDialog={() => setChannelsDialogOpen(true)}
                onOpenWhatsAppDialog={() => setWhatsappDialogOpen(true)}
                onSubmit={handleLaunchCampaign}
            />

            <SocialChannelsDialog
                open={channelsDialogOpen}
                onOpenChange={setChannelsDialogOpen}
                onAccountsUpdated={(accounts) => {
                    setSocialAccounts(accounts);
                    if (publishPoster && selectedAccountIds.length === 0) {
                        setSelectedAccountIds(accounts.map((a) => a.id));
                    }
                }}
            />

            <WhatsAppConnectDialog
                open={whatsappDialogOpen}
                onOpenChange={setWhatsappDialogOpen}
                onStatusChange={() => {
                    void loadSocialAndJobs();
                }}
            />
        </div>
    );
}
