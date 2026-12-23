import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import {
    publicStoreApi,
    type PublicStorefrontData,
    type WhatsAppOrderThread,
} from "@/lib/api";
import { formatMoney } from "@/lib/currency";
import { readImageFileForUpload } from "@/lib/image-utils";
import { useToast } from "@/hooks/use-toast";
import { WhatsAppMessageList } from "@/components/whatsapp/OrderChatStream";
import {
    CheckCircle2,
    Clock,
    ImagePlus,
    Loader2,
    MapPin,
    MessageCircle,
    Package,
    Plus,
    Search,
    Send,
    ShoppingBag,
    Sparkles,
    Store,
    Truck,
} from "lucide-react";

export default function Storefront() {
    const { slug } = useParams<{ slug: string }>();
    const { toast } = useToast();

    const [storeData, setStoreData] = useState<PublicStorefrontData | null>(null);
    const [loading, setLoading] = useState(true);
    const [notFound, setNotFound] = useState(false);

    const [catalogSearch, setCatalogSearch] = useState("");
    const [customerName, setCustomerName] = useState("");
    const [phone, setPhone] = useState("");
    const [location, setLocation] = useState("");
    const [thread, setThread] = useState<WhatsAppOrderThread | null>(null);
    const [threadId, setThreadId] = useState<string | undefined>(undefined);
    const [waContinueUrl, setWaContinueUrl] = useState<string | null>(null);
    const [pausedNotice, setPausedNotice] = useState<string | null>(null);

    const [messageText, setMessageText] = useState("");
    const [sending, setSending] = useState(false);
    const [forwardToWhatsapp, setForwardToWhatsapp] = useState(false);
    const [pendingScreenshot, setPendingScreenshot] = useState<{
        data: string;
        mimeType: string;
        previewUrl: string;
    } | null>(null);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const streamEndRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!slug) return;
        let cancelled = false;
        setLoading(true);
        setNotFound(false);

        publicStoreApi
            .getStore(slug)
            .then((data) => {
                if (cancelled) return;
                setStoreData(data);
                setWaContinueUrl(data.wa_link);
                const supportsDirectPush =
                    data.whatsapp_connected &&
                    (data.whatsapp_mode === "cloud_api" ||
                        data.whatsapp_mode === "evolution_qr");
                setForwardToWhatsapp(Boolean(supportsDirectPush));
            })
            .catch(() => {
                if (!cancelled) setNotFound(true);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [slug]);

    useEffect(() => {
        streamEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [thread?.messages.length, sending]);

    const filteredCatalog = useMemo(() => {
        if (!storeData) return [];
        const q = catalogSearch.trim().toLowerCase();
        if (!q) return storeData.catalog;
        return storeData.catalog.filter((item) =>
            item.name.toLowerCase().includes(q)
        );
    }, [storeData, catalogSearch]);

    const cartTotal = useMemo(() => {
        if (!thread) return 0;
        const raw = thread.draft_items.reduce((sum, i) => sum + i.line_total, 0);
        if (!thread.applied_offer) return raw;
        const discount =
            thread.applied_offer.discount_type === "percent"
                ? Math.round((raw * thread.applied_offer.discount_value) / 100)
                : thread.applied_offer.discount_type === "fixed"
                  ? thread.applied_offer.discount_value
                  : 0;
        return Math.max(0, raw - discount);
    }, [thread]);

    const sendMessage = async (overrideText?: string) => {
        if (!slug) return;
        const text = (overrideText ?? messageText).trim();
        if (!text && !pendingScreenshot) return;

        setSending(true);
        setPausedNotice(null);
        try {
            const res = await publicStoreApi.sendChatMessage(slug, {
                thread_id: threadId,
                customer_name: customerName.trim() || undefined,
                phone: phone.trim() || undefined,
                location: location.trim() || undefined,
                text: text || "Payment screenshot",
                image: pendingScreenshot
                    ? {
                          data: pendingScreenshot.data,
                          mimeType: pendingScreenshot.mimeType,
                      }
                    : null,
                forward_to_whatsapp: forwardToWhatsapp,
            });
            setThreadId(res.thread_id);
            setThread(res.thread);
            if (res.thread?.location && !location.trim()) {
                setLocation(res.thread.location);
            }
            if (res.wa_continue_url) setWaContinueUrl(res.wa_continue_url);
            if (res.paused_notice) setPausedNotice(res.paused_notice);
            if (!overrideText) setMessageText("");
            setPendingScreenshot(null);
        } catch (err) {
            toast({
                title: "Could not send message",
                description:
                    err instanceof Error
                        ? err.message
                        : "Please try again in a moment.",
                variant: "destructive",
            });
        } finally {
            setSending(false);
        }
    };

    const handleUploadScreenshot = async (file?: File) => {
        if (!file) return;
        try {
            const asset = await readImageFileForUpload(file);
            setPendingScreenshot({
                data: asset.data,
                mimeType: asset.mimeType,
                previewUrl: asset.previewUrl,
            });
        } catch (err) {
            toast({
                title: "Could not read image",
                description:
                    err instanceof Error ? err.message : "Invalid image file",
                variant: "destructive",
            });
        }
    };

    if (loading) {
        return (
            <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center">
                <div className="flex flex-col items-center gap-3">
                    <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
                    <p className="text-sm text-slate-500">Opening storefront...</p>
                </div>
            </div>
        );
    }

    if (notFound || !storeData) {
        return (
            <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center p-6">
                <Card className="max-w-md w-full border-slate-200/80 shadow-none">
                    <CardContent className="p-8 text-center space-y-4">
                        <Store className="w-9 h-9 text-slate-400 mx-auto" />
                        <h1 className="text-xl font-semibold text-slate-900">
                            Storefront not found
                        </h1>
                        <p className="text-sm text-slate-600">
                            Check the store link you received, or return to the MerchantHQ home page.
                        </p>
                        <Link to="/">
                            <Button variant="outline" className="mt-2">
                                Go to Home
                            </Button>
                        </Link>
                    </CardContent>
                </Card>
            </div>
        );
    }

    const canForwardWhatsApp =
        storeData.whatsapp_connected &&
        (storeData.whatsapp_mode === "cloud_api" ||
            storeData.whatsapp_mode === "evolution_qr");

    return (
        <div className="min-h-screen bg-[#FAFAFA] text-slate-900 flex flex-col">
            {/* Minimal Store Header */}
            <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200/80">
                <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                        <div className="flex items-center gap-2.5">
                            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                                <Store className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                                <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 truncate">
                                    {storeData.store_name}
                                </h1>
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                                    {storeData.location && (
                                        <span className="inline-flex items-center gap-1">
                                            <MapPin className="w-3 h-3" />
                                            {storeData.location}
                                        </span>
                                    )}
                                    {storeData.working_hours && (
                                        <span className="inline-flex items-center gap-1">
                                            <Clock className="w-3 h-3" />
                                            {storeData.working_hours}
                                        </span>
                                    )}
                                    {storeData.service_level && (
                                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                            <Truck className="w-3 h-3" />
                                            {storeData.service_level.tier === "priority_nationwide"
                                                ? `Nationwide · ${storeData.service_level.delivery_eta_outstation}`
                                                : storeData.service_level.tier === "express"
                                                  ? `Express · ${storeData.service_level.delivery_eta_local}`
                                                  : `Local · ${storeData.service_level.delivery_eta_local}`}
                                        </span>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                        <span className="text-xs font-medium text-slate-600 border border-slate-200 bg-slate-50 px-2.5 py-1 rounded-md">
                            {storeData.auto_reply_enabled
                                ? "AI Order Assistant Active"
                                : "Direct Owner Inbox"}
                        </span>
                        {waContinueUrl && (
                            <a
                                href={waContinueUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                            >
                                <Button
                                    size="sm"
                                    className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 h-8 text-xs"
                                >
                                    <MessageCircle className="w-3.5 h-3.5" />
                                    WhatsApp Order
                                </Button>
                            </a>
                        )}
                    </div>
                </div>
            </header>

            {/* Main 2-column Storefront + AI Order Chat */}
            <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:hidden flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5">
                    <span className="text-xs font-medium text-emerald-950 truncate">
                        {thread && thread.draft_items.length > 0
                            ? `${thread.draft_items.length === 1 ? "1 item" : `${thread.draft_items.length} items`} in order (${formatMoney(cartTotal, storeData.currency)})`
                            : "Chat with AI to ask prices or place an order"}
                    </span>
                    <button
                        type="button"
                        onClick={() =>
                            document
                                .getElementById("storefront-chat")
                                ?.scrollIntoView({ behavior: "smooth" })
                        }
                        className="shrink-0 h-7 px-2.5 rounded-md bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 whitespace-nowrap"
                    >
                        Go to AI Chat
                    </button>
                </div>

                {/* Left: Live Product Catalog & Store Policies (5 cols) */}
                <section className="lg:col-span-5 space-y-5">
                    <Card className="border-slate-200/80 shadow-none bg-white">
                        <CardContent className="p-4 sm:p-5 space-y-4">
                            <div className="flex items-center justify-between gap-2">
                                <div>
                                    <h2 className="text-sm font-semibold text-slate-900">
                                        Available Catalog
                                    </h2>
                                    <p className="text-xs text-slate-500">
                                        Tap any item to add it to your chat order.
                                    </p>
                                </div>
                                <span className="text-xs font-mono text-slate-500">
                                    {storeData.catalog.length} items
                                </span>
                            </div>

                            <div className="relative">
                                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                <Input
                                    value={catalogSearch}
                                    onChange={(e) => setCatalogSearch(e.target.value)}
                                    placeholder="Search items..."
                                    className="pl-8 h-9 text-xs bg-slate-50/60"
                                />
                            </div>

                            {filteredCatalog.length === 0 ? (
                                <p className="text-xs text-slate-500 py-6 text-center">
                                    No matching items in stock right now.
                                </p>
                            ) : (
                                <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto pr-1">
                                    {filteredCatalog.map((item) => {
                                        const outOfStock = item.stock_qty <= 0;
                                        return (
                                            <div
                                                key={item.id}
                                                className="py-2.5 flex items-center justify-between gap-3"
                                            >
                                                <div className="min-w-0">
                                                    <p className="text-sm font-medium text-slate-900 truncate">
                                                        {item.name}
                                                    </p>
                                                    <p className="text-xs text-slate-500 font-mono">
                                                        {formatMoney(item.price, storeData.currency)} /{" "}
                                                        {item.unit}
                                                        {outOfStock
                                                            ? " · Out of stock"
                                                            : ` · ${item.stock_qty} ${item.unit} left`}
                                                    </p>
                                                </div>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={outOfStock || sending}
                                                    onClick={() =>
                                                        void sendMessage(
                                                            `I need 1 ${item.unit} ${item.name}`
                                                        )
                                                    }
                                                    className="h-7 px-2.5 text-xs shrink-0 gap-1"
                                                >
                                                    <Plus className="w-3 h-3" />
                                                    Order
                                                </Button>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {storeData.combos.length > 0 && (
                                <div className="pt-3 border-t border-slate-100 space-y-2">
                                    <p className="text-xs font-semibold text-slate-700">
                                        Combo Deals
                                    </p>
                                    {storeData.combos.map((combo) => (
                                        <div
                                            key={combo.id}
                                            className="rounded-lg border border-slate-200/80 p-2.5 flex items-center justify-between gap-3 bg-slate-50/50"
                                        >
                                            <div className="min-w-0">
                                                <p className="text-xs font-semibold text-slate-900 truncate">
                                                    {combo.name}
                                                </p>
                                                <p className="text-[11px] text-slate-500">
                                                    {formatMoney(
                                                        combo.combo_price,
                                                        storeData.currency
                                                    )}
                                                </p>
                                            </div>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                disabled={sending}
                                                onClick={() =>
                                                    void sendMessage(
                                                        `I want the ${combo.name}`
                                                    )
                                                }
                                                className="h-7 px-2.5 text-xs shrink-0"
                                            >
                                                Add Combo
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </CardContent>
                    </Card>

                    {(storeData.delivery_policy ||
                        storeData.service_level ||
                        storeData.active_payment_methods.length > 0) && (
                        <Card className="border-slate-200/80 shadow-none bg-white">
                            <CardContent className="p-4 space-y-2 text-xs text-slate-600">
                                {storeData.delivery_policy && (
                                    <p>
                                        <span className="font-semibold text-slate-800">
                                            Delivery:
                                        </span>{" "}
                                        {storeData.delivery_policy}
                                    </p>
                                )}
                                {storeData.service_level && (
                                    <p>
                                        <span className="font-semibold text-slate-800">
                                            Service Coverage:
                                        </span>{" "}
                                        {storeData.service_level.service_cities.slice(0, 8).join(", ")}
                                        {storeData.service_level.service_cities.length > 8
                                            ? ` +${storeData.service_level.service_cities.length - 8} more`
                                            : ""}
                                        {storeData.service_level.free_delivery_min_npr
                                            ? ` · Free over ${formatMoney(
                                                  storeData.service_level.free_delivery_min_npr,
                                                  storeData.currency
                                              )}`
                                            : ""}
                                    </p>
                                )}
                                {storeData.active_payment_methods.length > 0 && (
                                    <p>
                                        <span className="font-semibold text-slate-800">
                                            Accepted payments:
                                        </span>{" "}
                                        {storeData.active_payment_methods.join(" · ")}
                                    </p>
                                )}
                            </CardContent>
                        </Card>
                    )}
                </section>

                {/* Right: Live AI Order & Auto-Reply Chat (7 cols) */}
                <section id="storefront-chat" className="lg:col-span-7">
                    <Card className="border-slate-200/80 shadow-none bg-white overflow-hidden flex flex-col">
                        {/* Customer details strip */}
                        <div className="border-b border-slate-200/80 p-3.5 bg-slate-50/70 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                                    <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                                    <span>Instant AI Order Chat</span>
                                </div>
                                {thread && thread.draft_items.length > 0 && (
                                    <div className="flex items-center gap-2 text-xs font-mono text-emerald-700 font-semibold">
                                        <ShoppingBag className="w-3.5 h-3.5" />
                                        <span>
                                            {thread.draft_items.length === 1
                                                ? "1 item"
                                                : `${thread.draft_items.length} items`}{" "}
                                            ·{" "}
                                            {formatMoney(cartTotal, storeData.currency)}
                                        </span>
                                    </div>
                                )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <Input
                                    value={customerName}
                                    onChange={(e) => setCustomerName(e.target.value)}
                                    placeholder="Your name"
                                    aria-label="Customer name"
                                    className="h-8 text-xs bg-white"
                                />
                                <Input
                                    value={phone}
                                    onChange={(e) => setPhone(e.target.value)}
                                    placeholder="WhatsApp phone (+977...)"
                                    aria-label="WhatsApp phone"
                                    className="h-8 text-xs bg-white"
                                />
                                <Input
                                    value={location}
                                    onChange={(e) => setLocation(e.target.value)}
                                    placeholder="Delivery address"
                                    aria-label="Delivery address"
                                    className="h-8 text-xs bg-white"
                                />
                            </div>

                            {canForwardWhatsApp && (
                                <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={forwardToWhatsapp}
                                        onChange={(e) =>
                                            setForwardToWhatsapp(e.target.checked)
                                        }
                                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                    />
                                    <span>
                                        Also send confirmation &amp; invoice directly to my WhatsApp number above
                                    </span>
                                </label>
                            )}
                        </div>

                        {/* Chat History */}
                        <div className="p-4 sm:p-5 h-[420px] overflow-y-auto bg-[#F8FAF9]">
                            {!thread ? (
                                <div className="h-full flex flex-col items-center justify-center text-center max-w-sm mx-auto space-y-3">
                                    <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
                                        <Package className="w-5 h-5" />
                                    </div>
                                    <p className="text-sm font-medium text-slate-900">
                                        Ask for items, prices, or place your order right here
                                    </p>
                                    <p className="text-xs text-slate-500 leading-relaxed">
                                        Try typing something like &ldquo;I need 2kg Rice and 1L Cooking Oil&rdquo; or click any item on the left. AI checks live stock and takes your order automatically.
                                    </p>
                                </div>
                            ) : (
                                <WhatsAppMessageList
                                    messages={thread.messages}
                                    customerName={thread.customer_name}
                                    perspective="customer"
                                    currency={storeData.currency}
                                />
                            )}

                            {pausedNotice && (
                                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                                    {pausedNotice}
                                </div>
                            )}

                            {thread?.status === "completed" && thread.invoice_id && (
                                <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-2 text-xs text-emerald-900">
                                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                        <span>
                                            Order confirmed! Invoice{" "}
                                            <strong className="font-mono">
                                                {thread.invoice_id}
                                            </strong>
                                        </span>
                                    </div>
                                    {waContinueUrl && (
                                        <a
                                            href={waContinueUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-xs font-medium text-emerald-700 hover:underline shrink-0"
                                        >
                                            Open WhatsApp
                                        </a>
                                    )}
                                </div>
                            )}
                            <div ref={streamEndRef} />
                        </div>

                        {/* Quick Action Strip when cart is active */}
                        {thread &&
                            thread.draft_items.length > 0 &&
                            thread.status !== "completed" && (
                                <div className="px-4 py-2 border-t border-slate-100 bg-white flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-xs text-slate-500">
                                        Ready to confirm your order?
                                    </span>
                                    <div className="flex items-center gap-2">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            disabled={sending}
                                            onClick={() => void sendMessage("done")}
                                            className="h-7 text-xs border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                                        >
                                            Checkout (&ldquo;done&rdquo;)
                                        </Button>
                                    </div>
                                </div>
                            )}

                        {/* Composer */}
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                void sendMessage();
                            }}
                            className="p-3 sm:p-4 border-t border-slate-200/80 bg-white space-y-2.5"
                        >
                            {pendingScreenshot && (
                                <div className="flex items-center gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg p-2">
                                    <img
                                        src={pendingScreenshot.previewUrl}
                                        alt="Payment proof"
                                        className="w-10 h-10 rounded object-cover"
                                    />
                                    <span className="flex-1 text-slate-700 truncate">
                                        Payment screenshot attached
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => setPendingScreenshot(null)}
                                        className="text-slate-500 hover:text-slate-800 px-1.5"
                                    >
                                        Remove
                                    </button>
                                </div>
                            )}

                            <div className="flex items-center gap-2">
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onChange={(e) =>
                                        void handleUploadScreenshot(
                                            e.target.files?.[0]
                                        )
                                    }
                                />
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    className="h-10 w-10 shrink-0"
                                    title="Upload payment screenshot"
                                    aria-label="Upload payment screenshot"
                                    onClick={() => fileInputRef.current?.click()}
                                >
                                    <ImagePlus className="w-4 h-4 text-slate-600" />
                                </Button>
                                <Input
                                    value={messageText}
                                    onChange={(e) => setMessageText(e.target.value)}
                                    placeholder='Type items (e.g. "2kg Rice") or "done" to order...'
                                    aria-label="Order chat message"
                                    className="h-10 text-sm"
                                    disabled={sending}
                                />
                                <Button
                                    type="submit"
                                    disabled={
                                        sending ||
                                        (!messageText.trim() && !pendingScreenshot)
                                    }
                                    className="h-10 px-4 bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 gap-1.5"
                                >
                                    {sending ? (
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                        <Send className="w-4 h-4" />
                                    )}
                                    Send
                                </Button>
                            </div>
                        </form>
                    </Card>
                </section>
            </main>
        </div>
    );
}
