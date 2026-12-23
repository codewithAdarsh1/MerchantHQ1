import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { InventoryItem, SocialAccount, SocialPlatform } from "@/lib/api";
import type { UploadedImageAsset } from "@/lib/image-utils";
import {
    ChevronDown,
    Facebook,
    Hash,
    Instagram,
    Link2,
    Linkedin,
    Loader2,
    MessageCircle,
    Radio,
    Send,
    SlidersHorizontal,
    Sparkles,
    Upload,
    X,
} from "lucide-react";

interface CampaignStudioCardProps {
    currency: string;
    catalogItems: InventoryItem[];
    socialAccounts: SocialAccount[];
    storefrontUrl: string | null;
    whatsappConnected: boolean;
    whatsappMode: string | null;
    productName: string;
    price: string;
    offer: string;
    channel: string;
    uploadedImage: UploadedImageAsset | null;
    generating: boolean;
    showAdvanced: boolean;
    autoPublishAccountIds: string[];
    autoPublishWaPhones: string;
    onChangeProductName: (v: string) => void;
    onChangePrice: (v: string) => void;
    onChangeOffer: (v: string) => void;
    onChangeChannel: (v: string) => void;
    onChangeShowAdvanced: (v: boolean) => void;
    onSelectFile: (file?: File) => void;
    onClearImage: () => void;
    onToggleAutoPublishAccount: (accountId: string) => void;
    onChangeAutoPublishWaPhones: (v: string) => void;
    onOpenChannelsDialog: () => void;
    onOpenWhatsAppDialog: () => void;
    onClose: () => void;
    onSubmit: (e: React.FormEvent) => void;
}

function previewProductTag(name: string): string {
    const cleaned = name
        .replace(/[^A-Za-z0-9\s]+/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 3);
    if (cleaned.length === 0) return "#FeaturedOffer";
    return (
        "#" +
        cleaned
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
            .join("")
    );
}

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

export default function CampaignStudioCard({
    currency,
    catalogItems,
    socialAccounts,
    storefrontUrl,
    whatsappConnected,
    whatsappMode,
    productName,
    price,
    offer,
    channel,
    uploadedImage,
    generating,
    showAdvanced,
    autoPublishAccountIds,
    autoPublishWaPhones,
    onChangeProductName,
    onChangePrice,
    onChangeOffer,
    onChangeChannel,
    onChangeShowAdvanced,
    onSelectFile,
    onClearImage,
    onToggleAutoPublishAccount,
    onChangeAutoPublishWaPhones,
    onOpenChannelsDialog,
    onOpenWhatsAppDialog,
    onClose,
    onSubmit,
}: CampaignStudioCardProps) {
    const [dragOver, setDragOver] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const canDirectWhatsAppBroadcast =
        whatsappConnected &&
        (whatsappMode === "cloud_api" || whatsappMode === "evolution_qr");

    const parsedWaPhonesCount = useMemo(
        () =>
            autoPublishWaPhones
                .split(/[\s,;]+/)
                .map((s) => s.trim())
                .filter((s) => s.replace(/\D/g, "").length >= 7).length,
        [autoPublishWaPhones]
    );

    const willAutoPublishCount =
        autoPublishAccountIds.length +
        (canDirectWhatsAppBroadcast ? parsedWaPhonesCount : 0);

    const quickPickProducts = useMemo(
        () =>
            catalogItems
                .filter((i) => i.stock_policy !== "discontinue")
                .slice(0, 6),
        [catalogItems]
    );

    const previewTags = useMemo(() => {
        const productTag = previewProductTag(productName || "Store Deals");
        return [productTag, "#ShopLocal", "#OrderOnWhatsApp"].join(" ");
    }, [productName]);

    return (
        <Card className="border-emerald-200/80 bg-white shadow-sm">
            <CardContent className="p-6">
                <form onSubmit={onSubmit} className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h2 className="text-base font-semibold text-slate-900">
                                Campaign Studio
                            </h2>
                            <p className="text-xs text-slate-500">
                                Upload a photo or pick a product. AI composes the poster, attaches hashtags &amp; your store order link, and auto-publishes if selected.
                            </p>
                        </div>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => onChangeShowAdvanced(!showAdvanced)}
                            className="text-xs text-slate-600 gap-1.5 whitespace-nowrap"
                        >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            More details
                            <ChevronDown
                                className={cn(
                                    "w-3.5 h-3.5 transition-transform",
                                    showAdvanced && "rotate-180"
                                )}
                            />
                        </Button>
                    </div>

                    {quickPickProducts.length > 0 && (
                        <div className="space-y-1.5">
                            <span className="text-[11px] font-medium text-slate-500">
                                Quick pick from inventory:
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                                {quickPickProducts.map((item) => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => {
                                            onChangeProductName(item.name);
                                            onChangePrice(
                                                `${currency} ${item.price}/${item.unit}`
                                            );
                                        }}
                                        className={cn(
                                            "px-2.5 py-1 rounded-md border text-xs transition-colors",
                                            productName === item.name
                                                ? "border-emerald-500 bg-emerald-50 text-emerald-800 font-medium"
                                                : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100"
                                        )}
                                    >
                                        {item.name} · {currency} {item.price}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
                        <div className="md:col-span-7 space-y-4">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="space-y-1.5">
                                    <Label htmlFor="campaign-product-name">
                                        Product Name
                                    </Label>
                                    <Input
                                        id="campaign-product-name"
                                        value={productName}
                                        onChange={(e) =>
                                            onChangeProductName(e.target.value)
                                        }
                                        placeholder="e.g., Organic Wild Honey"
                                        required
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor="campaign-price">
                                        Price (optional)
                                    </Label>
                                    <Input
                                        id="campaign-price"
                                        value={price}
                                        onChange={(e) =>
                                            onChangePrice(e.target.value)
                                        }
                                        placeholder={`e.g., ${currency} 1,200`}
                                    />
                                </div>
                            </div>

                            {showAdvanced && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="campaign-offer">
                                            Offer or Key Benefit
                                        </Label>
                                        <Input
                                            id="campaign-offer"
                                            value={offer}
                                            onChange={(e) =>
                                                onChangeOffer(e.target.value)
                                            }
                                            placeholder="e.g., 20% off today · Free delivery"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="campaign-channel">
                                            Primary Format
                                        </Label>
                                        <select
                                            id="campaign-channel"
                                            value={channel}
                                            onChange={(e) =>
                                                onChangeChannel(e.target.value)
                                            }
                                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                        >
                                            <option value="Instagram & WhatsApp">
                                                Instagram &amp; WhatsApp
                                            </option>
                                            <option value="Facebook Feed">
                                                Facebook Feed
                                            </option>
                                            <option value="Storefront & Web">
                                                Storefront &amp; Web
                                            </option>
                                        </select>
                                    </div>
                                </div>
                            )}

                            {/* Automatic Hashtags & Storefront Link Preview */}
                            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 space-y-1.5 text-xs">
                                <div className="flex items-center gap-1.5 font-medium text-slate-800">
                                    <Hash className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    <span>Auto-linked hashtags:</span>
                                    <span className="font-mono text-emerald-700 truncate">
                                        {previewTags}
                                    </span>
                                </div>
                                {storefrontUrl && (
                                    <div className="flex items-center gap-1.5 text-slate-600">
                                        <Link2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                        <span className="truncate">
                                            Store AI order link attached automatically:{" "}
                                            <span className="font-mono text-slate-800">
                                                {storefrontUrl}
                                            </span>
                                        </span>
                                    </div>
                                )}
                            </div>

                            {/* Auto-Publish on Create */}
                            <div className="rounded-xl border border-slate-200/80 p-3.5 space-y-3 bg-white">
                                <div className="flex items-center justify-between gap-2">
                                    <div>
                                        <p className="text-xs font-semibold text-slate-900">
                                            Auto-publish on create (optional)
                                        </p>
                                        <p className="text-[11px] text-slate-500">
                                            Post the poster image, caption, hashtags &amp; order link right after creation.
                                        </p>
                                    </div>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={onOpenChannelsDialog}
                                        className="h-7 text-xs text-emerald-700 px-2"
                                    >
                                        <Radio className="w-3 h-3 mr-1" />
                                        Manage Channels
                                    </Button>
                                </div>

                                {socialAccounts.length > 0 && (
                                    <div className="grid sm:grid-cols-2 gap-1.5">
                                        {socialAccounts.map((acc) => {
                                            const checked =
                                                autoPublishAccountIds.includes(
                                                    acc.id
                                                );
                                            return (
                                                <label
                                                    key={acc.id}
                                                    className={cn(
                                                        "flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs cursor-pointer transition-colors",
                                                        checked
                                                            ? "border-emerald-500 bg-emerald-50/50 text-slate-900"
                                                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                                    )}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={checked}
                                                        onChange={() =>
                                                            onToggleAutoPublishAccount(
                                                                acc.id
                                                            )
                                                        }
                                                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                                    />
                                                    {renderPlatformIcon(
                                                        acc.platform
                                                    )}
                                                    <span className="truncate font-medium">
                                                        {acc.account_name}
                                                    </span>
                                                </label>
                                            );
                                        })}
                                    </div>
                                )}

                                {canDirectWhatsAppBroadcast ? (
                                    <div className="space-y-1">
                                        <Label
                                            htmlFor="studio-wa-phones"
                                            className="text-[11px] text-slate-600 flex items-center gap-1"
                                        >
                                            <MessageCircle className="w-3 h-3 text-emerald-600" />
                                            Also auto-send on WhatsApp to numbers (comma-separated, optional)
                                        </Label>
                                        <Input
                                            id="studio-wa-phones"
                                            value={autoPublishWaPhones}
                                            onChange={(e) =>
                                                onChangeAutoPublishWaPhones(
                                                    e.target.value
                                                )
                                            }
                                            placeholder="+9779841000001, +9779813000002"
                                            className="h-8 text-xs"
                                        />
                                    </div>
                                ) : (
                                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 pt-0.5">
                                        <span>
                                            Direct WhatsApp auto-broadcast uses WhatsApp Cloud API or QR Sync.
                                        </span>
                                        <button
                                            type="button"
                                            onClick={onOpenWhatsAppDialog}
                                            className="text-emerald-700 font-medium hover:underline shrink-0"
                                        >
                                            Setup WhatsApp
                                        </button>
                                    </div>
                                )}
                            </div>

                            <div className="flex items-center gap-3 pt-1">
                                <Button
                                    type="submit"
                                    disabled={generating || !productName.trim()}
                                    className="gap-2 whitespace-nowrap"
                                >
                                    {generating ? (
                                        <>
                                            <Loader2 className="w-4 h-4 animate-spin" />
                                            {willAutoPublishCount > 0
                                                ? "Creating & Publishing..."
                                                : "Creating Poster..."}
                                        </>
                                    ) : (
                                        <>
                                            <Sparkles className="w-4 h-4" />
                                            {willAutoPublishCount > 0
                                                ? `Create & Auto-Publish (${willAutoPublishCount})`
                                                : "Generate Poster"}
                                        </>
                                    )}
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={onClose}
                                >
                                    Cancel
                                </Button>
                            </div>
                        </div>

                        {/* Product Photo Upload */}
                        <div className="md:col-span-5">
                            <Label className="block mb-1.5">
                                Product Photo (optional)
                            </Label>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/*"
                                className="hidden"
                                aria-label="Upload product photo"
                                onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    onSelectFile(file);
                                    e.target.value = "";
                                }}
                            />

                            {uploadedImage ? (
                                <div className="relative rounded-xl border border-emerald-200 bg-emerald-50/30 p-3 flex items-center gap-3">
                                    <img
                                        src={uploadedImage.previewUrl}
                                        alt={uploadedImage.name}
                                        className="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0"
                                    />
                                    <div className="min-w-0 flex-1">
                                        <p className="text-sm font-medium text-slate-800 truncate">
                                            {uploadedImage.name}
                                        </p>
                                        <p className="text-xs text-emerald-700">
                                            Photo linked to poster &amp; social post
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={onClearImage}
                                        aria-label="Remove product photo"
                                        className="h-8 w-8 rounded-lg hover:bg-white flex items-center justify-center text-slate-500 hover:text-slate-800"
                                    >
                                        <X className="w-4 h-4" />
                                    </button>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => fileInputRef.current?.click()}
                                    onDragOver={(e) => {
                                        e.preventDefault();
                                        setDragOver(true);
                                    }}
                                    onDragLeave={() => setDragOver(false)}
                                    onDrop={(e) => {
                                        e.preventDefault();
                                        setDragOver(false);
                                        onSelectFile(e.dataTransfer.files?.[0]);
                                    }}
                                    className={cn(
                                        "w-full rounded-xl border border-dashed px-4 py-8 text-center transition-colors",
                                        dragOver
                                            ? "border-primary bg-emerald-50/70"
                                            : "border-slate-300 bg-slate-50/60 hover:border-primary/60 hover:bg-emerald-50/30"
                                    )}
                                >
                                    <Upload className="w-6 h-6 mx-auto text-emerald-600 mb-2" />
                                    <p className="text-sm font-medium text-slate-700">
                                        Drop product photo or browse
                                    </p>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        PNG, JPG, or WebP up to 10 MB
                                    </p>
                                </button>
                            )}
                        </div>
                    </div>
                </form>
            </CardContent>
        </Card>
    );
}
