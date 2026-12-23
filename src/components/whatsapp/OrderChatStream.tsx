import {
    useEffect,
    useRef,
    useState,
    type ChangeEvent,
    type KeyboardEvent,
    type RefObject,
} from "react";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/currency";
import WhatsAppFormattedText from "@/components/whatsapp/WhatsAppFormattedText";
import type {
    PaymentMethodSettings,
    SavedCustomerRecord,
    WhatsAppChatMessage,
    WhatsAppOrderThread,
} from "@/lib/api";
import {
    AlertCircle,
    ArrowUp,
    Bot,
    Check,
    CheckCheck,
    CheckCircle2,
    ChevronLeft,
    Copy,
    ImagePlus,
    Link2,
    Loader2,
    MapPin,
    MessageSquare,
    MoreVertical,
    Plus,
    QrCode,
    ShoppingBag,
    Sparkles,
    UserRound,
    X,
} from "lucide-react";

export type ComposerMode = "owner" | "customer";

export interface AttachedChatImage {
    data: string;
    mimeType: string;
    previewUrl: string;
    fileName: string;
}

function formatMessageTime(iso: string): string {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return "";
    return dt.toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
    });
}

function getInitials(name: string): string {
    const clean = name.replace(/WhatsApp\s+/i, "").trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "?";
    if (parts[0].startsWith("+")) return parts[0].slice(-2);
    return parts
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() || "")
        .join("");
}

export function WhatsAppMessageList({
    messages,
    currency = "NPR",
    perspective = "merchant",
}: {
    messages: WhatsAppChatMessage[];
    customerName?: string;
    currency?: string;
    perspective?: "merchant" | "customer";
}) {
    return (
        <div className="space-y-1.5">
            {messages.map((msg) => {
                const isCustomer = msg.sender === "customer";
                const alignRight =
                    perspective === "customer" ? isCustomer : !isCustomer;
                const isAi = msg.sender === "ai";
                const time = formatMessageTime(msg.created_at);

                return (
                    <div
                        key={msg.id}
                        className={cn(
                            "flex w-full",
                            alignRight ? "justify-end" : "justify-start"
                        )}
                    >
                        <div
                            className={cn(
                                "relative max-w-[84%] sm:max-w-[74%] rounded-2xl px-3 py-2 text-[14px] leading-[1.4] shadow-[0_1px_1px_rgba(0,0,0,0.06)] space-y-2",
                                alignRight
                                    ? isAi
                                        ? "bg-[#e3f5e8] text-foreground rounded-tr-sm border border-[#cbe8d2]"
                                        : "bg-[#d5f4df] text-foreground rounded-tr-sm border border-[#bae6c8]"
                                    : "bg-card text-foreground rounded-tl-sm border border-border/60"
                            )}
                        >
                            {msg.attachment_kind === "payment_qr" &&
                                msg.image_url && (
                                    <div className="rounded-xl bg-white border border-border/80 p-2.5 space-y-1.5 max-w-[210px]">
                                        <div className="flex items-center justify-between gap-2 text-xs">
                                            <span className="font-semibold text-foreground inline-flex items-center gap-1">
                                                <QrCode className="w-3.5 h-3.5 text-primary" />
                                                {msg.payment_method || "Online"} QR
                                            </span>
                                            {msg.order_total_npr &&
                                                msg.order_total_npr > 0 && (
                                                    <span className="font-mono font-semibold text-primary tabular-nums">
                                                        {formatMoney(
                                                            msg.order_total_npr,
                                                            currency
                                                        )}
                                                    </span>
                                                )}
                                        </div>
                                        <img
                                            src={msg.image_url}
                                            alt={`${msg.payment_method || "Payment"} QR code`}
                                            className="w-40 h-40 object-contain mx-auto rounded-lg bg-white p-1"
                                        />
                                    </div>
                                )}

                            {msg.attachment_kind === "payment_screenshot" &&
                                msg.image_url && (
                                    <div className="rounded-xl overflow-hidden border border-border/60 bg-background max-w-[230px]">
                                        <img
                                            src={msg.image_url}
                                            alt="Customer payment screenshot"
                                            className="max-h-52 w-auto object-contain mx-auto"
                                        />
                                    </div>
                                )}

                            {msg.attachment_kind === "product_image" &&
                                msg.image_url && (
                                    <div className="rounded-xl overflow-hidden border border-border/60 bg-white max-w-[220px]">
                                        <img
                                            src={msg.image_url}
                                            alt="Product preview"
                                            className="max-h-48 w-full object-cover"
                                        />
                                    </div>
                                )}

                            <div className="text-foreground">
                                <WhatsAppFormattedText
                                    text={msg.text}
                                    variant={isAi ? "ai" : "customer"}
                                />
                            </div>

                            {msg.payment_verification && (
                                <div
                                    className={cn(
                                        "rounded-lg px-2.5 py-1.5 text-xs border flex items-start gap-1.5",
                                        msg.payment_verification.verified
                                            ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                                            : "bg-amber-50 border-amber-200 text-amber-900"
                                    )}
                                >
                                    {msg.payment_verification.verified ? (
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                                    ) : (
                                        <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                                    )}
                                    <div className="min-w-0">
                                        <p className="font-semibold">
                                            {msg.payment_verification.verified
                                                ? `Verified · ${msg.payment_verification.method}${
                                                      msg.payment_verification
                                                          .detected_amount_npr
                                                          ? ` ${formatMoney(msg.payment_verification.detected_amount_npr, currency)}`
                                                          : ""
                                                  }`
                                                : "Could not verify payment"}
                                        </p>
                                        <p className="text-[11px] opacity-85">
                                            {msg.payment_verification.reason}
                                        </p>
                                    </div>
                                </div>
                            )}

                            {/* Compact WhatsApp-style inline meta footer */}
                            <div className="flex items-center justify-end gap-1 -mb-0.5 pt-0.5 text-[10px] text-muted-foreground leading-none tabular-nums select-none">
                                {isAi && (
                                    <Bot className="w-2.5 h-2.5 text-primary/70 mr-0.5" />
                                )}
                                <span>{time}</span>
                                {!isCustomer && msg.delivery_status && (
                                    <>
                                        {msg.delivery_status === "read" ? (
                                            <CheckCheck className="w-3.5 h-3.5 text-sky-600" />
                                        ) : msg.delivery_status === "delivered" ? (
                                            <CheckCheck className="w-3.5 h-3.5 text-muted-foreground" />
                                        ) : msg.delivery_status === "sent" ? (
                                            <Check className="w-3.5 h-3.5 text-muted-foreground" />
                                        ) : msg.delivery_status === "failed" ? (
                                            <AlertCircle className="w-3 h-3 text-red-500" />
                                        ) : null}
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

interface OrderChatStreamProps {
    selectedThread: WhatsAppOrderThread | null;
    savedCustomer?: SavedCustomerRecord | null;
    currency?: string;
    waConnected?: boolean;
    waMode?: string | null;
    paymentMethods?: PaymentMethodSettings | null;
    mobileVisible: boolean;
    copiedPhone: boolean;
    onBackMobile: () => void;
    onCopyPhone: () => void;
    onStartNewChat: () => void;
    composerMode: ComposerMode;
    onChangeComposerMode: (mode: ComposerMode) => void;
    messageText: string;
    onChangeMessageText: (text: string) => void;
    sendingMessage: boolean;
    suggestingReply?: boolean;
    onSuggestReply?: () => void;
    onSendMessage: (
        override?: string,
        image?: { data: string; mimeType: string },
        templateName?: string,
        qrProvider?: "eSewa" | "Khalti"
    ) => void;
    onUpdateLocation?: (threadId: string, location: string) => Promise<void> | void;
    onSendPaymentLink?: (provider: "esewa" | "khalti") => void;
    messagesEndRef: RefObject<HTMLDivElement | null>;
}

export default function OrderChatStream({
    selectedThread,
    savedCustomer = null,
    currency = "NPR",
    waConnected = false,
    waMode = null,
    paymentMethods = null,
    mobileVisible,
    copiedPhone,
    onBackMobile,
    onCopyPhone,
    onStartNewChat,
    composerMode,
    onChangeComposerMode,
    messageText,
    onChangeMessageText,
    sendingMessage,
    suggestingReply = false,
    onSuggestReply,
    onSendMessage,
    onUpdateLocation,
    onSendPaymentLink,
    messagesEndRef,
}: OrderChatStreamProps) {
    const [attachedImage, setAttachedImage] =
        useState<AttachedChatImage | null>(null);
    const [trayOpen, setTrayOpen] = useState(false);
    const [infoOpen, setInfoOpen] = useState(false);
    const [locationDraft, setLocationDraft] = useState("");
    const [savingLocation, setSavingLocation] = useState(false);
    const streamScrollRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        if (!mobileVisible && typeof window !== "undefined" && window.innerWidth < 1024) {
            return;
        }
        const el = streamScrollRef.current;
        if (!el) return;
        window.requestAnimationFrame(() => {
            el.scrollTop = el.scrollHeight;
        });
    }, [selectedThread?.id, selectedThread?.messages.length, mobileVisible]);

    useEffect(() => {
        setAttachedImage(null);
        setTrayOpen(false);
        setLocationDraft(selectedThread?.location || savedCustomer?.saved_location || "");
    }, [selectedThread?.id, selectedThread?.location, savedCustomer?.saved_location]);

    useEffect(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.style.height = "auto";
        const clampedHeight = Math.min(104, Math.max(40, el.scrollHeight));
        el.style.height = `${clampedHeight}px`;
    }, [messageText]);

    const handleFileSelect = (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const result = typeof reader.result === "string" ? reader.result : "";
            const match = result.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
                setAttachedImage({
                    mimeType: match[1],
                    data: match[2],
                    previewUrl: result,
                    fileName: file.name,
                });
                setTrayOpen(false);
            }
        };
        reader.readAsDataURL(file);
        e.target.value = "";
    };

    const submitMessage = () => {
        if (sendingMessage) return;
        if (!messageText.trim() && !attachedImage) return;
        const imagePayload = attachedImage
            ? { data: attachedImage.data, mimeType: attachedImage.mimeType }
            : undefined;
        const textPayload =
            messageText.trim() ||
            (attachedImage ? "Sent payment screenshot" : "");
        setAttachedImage(null);
        setTrayOpen(false);
        onSendMessage(textPayload, imagePayload);
    };

    const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            submitMessage();
        }
    };

    if (!selectedThread) {
        return (
            <section
                className={cn(
                    "rounded-2xl bg-card border border-border flex flex-col overflow-hidden min-h-0",
                    !mobileVisible && "hidden lg:flex"
                )}
            >
                <div className="p-10 text-center m-auto space-y-3">
                    <MessageSquare className="w-10 h-10 text-muted-foreground/40 mx-auto" />
                    <p className="text-sm text-muted-foreground">
                        Pick a chat on the left to read and reply.
                    </p>
                    <Button onClick={onStartNewChat} className="rounded-full">
                        New Chat
                    </Button>
                </div>
            </section>
        );
    }

    const canSendEsewaQr = paymentMethods ? paymentMethods.esewa_enabled : true;
    const canSendKhaltiQr = paymentMethods ? paymentMethods.khalti_enabled : true;
    const hasPhone = Boolean(selectedThread.phone?.trim());
    const isAwaitingPayment =
        selectedThread.status !== "completed" &&
        selectedThread.payment_status === "awaiting_screenshot";

    const subtitle =
        composerMode === "customer"
            ? "Test AI mode"
            : selectedThread.status === "completed"
              ? "Order confirmed"
              : isAwaitingPayment
                ? "Waiting for payment"
                : selectedThread.location ||
                  (waConnected ? "Online" : "Offline · saved in inbox");

    const draftTotal = selectedThread.draft_items.reduce(
        (sum, line) => sum + line.line_total,
        0
    );

    const effectiveLocation =
        selectedThread.location || savedCustomer?.saved_location || "";

    return (
        <section
            className={cn(
                "bg-card lg:rounded-2xl lg:border border-border flex flex-col overflow-hidden min-h-0 h-full",
                !mobileVisible && "hidden lg:flex"
            )}
        >
            {/* Slim Real-WhatsApp Header */}
            <header className="px-3 py-2.5 lg:px-4 border-b border-border/80 bg-card flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                    <button
                        type="button"
                        onClick={onBackMobile}
                        aria-label="Back to customer chats"
                        className="lg:hidden h-9 w-9 -ml-1 rounded-full flex items-center justify-center text-foreground hover:bg-secondary shrink-0"
                    >
                        <ChevronLeft className="w-5 h-5" />
                    </button>

                    <button
                        type="button"
                        onClick={() => setInfoOpen(true)}
                        className="flex items-center gap-2.5 min-w-0 text-left group"
                    >
                        <span className="h-9 w-9 rounded-full bg-primary/15 text-primary font-semibold text-xs flex items-center justify-center shrink-0">
                            {getInitials(selectedThread.customer_name)}
                        </span>
                        <div className="min-w-0">
                            <h2 className="font-semibold text-[15px] text-foreground truncate leading-tight group-hover:text-primary transition-colors">
                                {selectedThread.customer_name}
                            </h2>
                            <p className="text-[11px] text-muted-foreground truncate leading-tight mt-0.5">
                                {subtitle}
                            </p>
                        </div>
                    </button>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                    {composerMode === "customer" && (
                        <button
                            type="button"
                            onClick={() => onChangeComposerMode("owner")}
                            className="h-7 px-2.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-medium hover:bg-amber-200 transition-colors"
                        >
                            Exit Test
                        </button>
                    )}

                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button
                                type="button"
                                aria-label="Chat options"
                                className="h-9 w-9 rounded-full flex items-center justify-center text-muted-foreground hover:bg-secondary hover:text-foreground shrink-0"
                            >
                                <MoreVertical className="w-5 h-5" />
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                            <DropdownMenuItem onClick={() => setInfoOpen(true)}>
                                <UserRound className="w-4 h-4 mr-2" />
                                Customer info &amp; sales
                            </DropdownMenuItem>
                            {selectedThread.phone && (
                                <DropdownMenuItem onClick={onCopyPhone}>
                                    {copiedPhone ? (
                                        <Check className="w-4 h-4 mr-2 text-primary" />
                                    ) : (
                                        <Copy className="w-4 h-4 mr-2" />
                                    )}
                                    {copiedPhone ? "Phone copied" : "Copy phone number"}
                                </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                onClick={() =>
                                    onChangeComposerMode(
                                        composerMode === "customer"
                                            ? "owner"
                                            : "customer"
                                    )
                                }
                            >
                                <Bot className="w-4 h-4 mr-2" />
                                {composerMode === "customer"
                                    ? "Switch back to Reply"
                                    : "Test AI reply"}
                            </DropdownMenuItem>
                            {waConnected &&
                                waMode === "cloud_api" &&
                                hasPhone && (
                                    <DropdownMenuItem
                                        onClick={() =>
                                            onSendMessage(
                                                "[Template: hello_world] Hello World! Welcome to MerchantHQ on WhatsApp.",
                                                undefined,
                                                "hello_world"
                                            )
                                        }
                                    >
                                        <MessageSquare className="w-4 h-4 mr-2" />
                                        Send hello_world template
                                    </DropdownMenuItem>
                                )}
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </header>

            {/* Full-Height Roomy Conversation Feed */}
            <div
                ref={streamScrollRef}
                className="flex-1 overflow-y-auto px-3 py-3 sm:px-4 bg-[#f2f4ee] min-h-0"
            >
                <WhatsAppMessageList
                    messages={selectedThread.messages}
                    customerName={selectedThread.customer_name}
                    currency={currency}
                    perspective="merchant"
                />
                <div ref={messagesEndRef} />
            </div>

            {/* Compact Pop-up Action Tray (only when + tapped) */}
            {trayOpen && (
                <div className="px-2.5 py-2.5 bg-card border-t border-border/80 grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
                    <button
                        type="button"
                        disabled={sendingMessage}
                        onClick={() => fileInputRef.current?.click()}
                        className="h-9 px-3 rounded-full bg-secondary text-foreground text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:bg-primary/10"
                    >
                        <ImagePlus className="w-4 h-4 text-primary shrink-0" />
                        Photo
                    </button>
                    {composerMode === "owner" && onSuggestReply && (
                        <button
                            type="button"
                            disabled={sendingMessage || suggestingReply}
                            onClick={() => {
                                setTrayOpen(false);
                                onSuggestReply();
                            }}
                            className="h-9 px-3 rounded-full bg-secondary text-foreground text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:bg-primary/10"
                        >
                            {suggestingReply ? (
                                <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" />
                            ) : (
                                <Sparkles className="w-4 h-4 text-primary shrink-0" />
                            )}
                            AI Reply
                        </button>
                    )}
                    {composerMode === "owner" && canSendEsewaQr && (
                        <button
                            type="button"
                            disabled={sendingMessage}
                            onClick={() => {
                                setTrayOpen(false);
                                onSendMessage(
                                    "Scan this *eSewa* QR code to complete your payment, then send a screenshot here.",
                                    undefined,
                                    undefined,
                                    "eSewa"
                                );
                            }}
                            className="h-9 px-3 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:bg-emerald-100"
                        >
                            <QrCode className="w-4 h-4 text-emerald-700 shrink-0" />
                            eSewa QR
                        </button>
                    )}
                    {composerMode === "owner" && canSendKhaltiQr && (
                        <button
                            type="button"
                            disabled={sendingMessage}
                            onClick={() => {
                                setTrayOpen(false);
                                onSendMessage(
                                    "Scan this *Khalti* QR code to complete your payment, then send a screenshot here.",
                                    undefined,
                                    undefined,
                                    "Khalti"
                                );
                            }}
                            className="h-9 px-3 rounded-full bg-secondary text-foreground text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:bg-primary/10"
                        >
                            <QrCode className="w-4 h-4 text-primary shrink-0" />
                            Khalti QR
                        </button>
                    )}
                    {composerMode === "owner" &&
                        onSendPaymentLink &&
                        draftTotal > 0 &&
                        canSendEsewaQr && (
                            <button
                                type="button"
                                disabled={sendingMessage}
                                onClick={() => {
                                    setTrayOpen(false);
                                    onSendPaymentLink("esewa");
                                }}
                                className="h-9 px-3 rounded-full bg-emerald-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:bg-emerald-700"
                            >
                                <Link2 className="w-3.5 h-3.5 shrink-0" />
                                eSewa Link
                            </button>
                        )}
                    {composerMode === "owner" &&
                        onSendPaymentLink &&
                        draftTotal > 0 &&
                        canSendKhaltiQr && (
                            <button
                                type="button"
                                disabled={sendingMessage}
                                onClick={() => {
                                    setTrayOpen(false);
                                    onSendPaymentLink("khalti");
                                }}
                                className="h-9 px-3 rounded-full bg-purple-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:bg-purple-700"
                            >
                                <Link2 className="w-3.5 h-3.5 shrink-0" />
                                Khalti Link
                            </button>
                        )}
                    {composerMode === "customer" &&
                        [
                            { label: "Catalog", prompt: "What items do you have?" },
                            { label: "Order 1kg Rice", prompt: "1kg rice, deliver to Baneshwor" },
                            { label: "Ask eSewa QR", prompt: "Send me eSewa QR" },
                        ].map((s) => (
                            <button
                                key={s.label}
                                type="button"
                                onClick={() => {
                                    setTrayOpen(false);
                                    onChangeMessageText(s.prompt);
                                    textareaRef.current?.focus();
                                }}
                                className="h-9 px-3 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium whitespace-nowrap shrink-0"
                            >
                                {s.label}
                            </button>
                        ))}
                </div>
            )}

            {/* Attached Image Preview Strip */}
            {attachedImage && (
                <div className="px-3 py-2 bg-card border-t border-border/80 flex items-center gap-2 shrink-0">
                    <img
                        src={attachedImage.previewUrl}
                        alt="Attached image preview"
                        className="w-10 h-10 rounded-lg object-cover border border-border shrink-0"
                    />
                    <p className="text-xs text-foreground truncate flex-1">
                        {attachedImage.fileName}
                    </p>
                    <button
                        type="button"
                        onClick={() => setAttachedImage(null)}
                        aria-label="Remove attached image"
                        className="h-7 w-7 rounded-full flex items-center justify-center text-muted-foreground hover:bg-secondary shrink-0"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>
            )}

            {/* Single-Row WhatsApp-Style Composer Bar */}
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    submitMessage();
                }}
                className="px-2.5 py-2 bg-card border-t border-border/80 flex items-end gap-2 shrink-0"
            >
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleFileSelect}
                    className="hidden"
                    aria-label="Upload image"
                />
                <button
                    type="button"
                    aria-label={trayOpen ? "Close quick actions" : "Open quick actions"}
                    onClick={() => setTrayOpen((v) => !v)}
                    className={cn(
                        "h-10 w-10 rounded-full flex items-center justify-center shrink-0 transition-transform",
                        trayOpen
                            ? "bg-secondary text-foreground rotate-45"
                            : "bg-secondary/80 text-muted-foreground hover:text-foreground hover:bg-secondary"
                    )}
                >
                    <Plus className="w-5 h-5" />
                </button>

                <textarea
                    ref={textareaRef}
                    rows={1}
                    value={messageText}
                    onChange={(e) => onChangeMessageText(e.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder={
                        composerMode === "customer"
                            ? "Type test customer message..."
                            : "Message..."
                    }
                    aria-label="WhatsApp message input"
                    disabled={sendingMessage}
                    className="flex-1 min-h-[40px] max-h-[104px] resize-none rounded-2xl border border-border bg-background px-3.5 py-2 text-[14px] leading-[1.35] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/50"
                />

                <button
                    type="submit"
                    disabled={
                        sendingMessage ||
                        (!messageText.trim() && !attachedImage)
                    }
                    aria-label="Send message"
                    className="h-10 w-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0 disabled:opacity-40 hover:bg-primary/90 active:scale-95 transition-transform"
                >
                    {sendingMessage ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                        <ArrowUp className="w-5 h-5" />
                    )}
                </button>
            </form>

            {/* Customer Info & Server Sales Insights Sheet */}
            <Dialog open={infoOpen} onOpenChange={setInfoOpen}>
                <DialogContent className="w-[calc(100%-24px)] sm:max-w-sm rounded-2xl">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2.5 text-base">
                            <span className="h-9 w-9 rounded-full bg-primary/15 text-primary font-semibold text-xs flex items-center justify-center shrink-0">
                                {getInitials(selectedThread.customer_name)}
                            </span>
                            <div className="min-w-0 text-left">
                                <p className="truncate font-semibold">
                                    {selectedThread.customer_name}
                                </p>
                                <p className="text-xs font-normal text-muted-foreground">
                                    {selectedThread.phone || "Phone pending"}
                                </p>
                            </div>
                        </DialogTitle>
                    </DialogHeader>

                    <div className="space-y-4 pt-1">
                        {/* Key Server-Analyzed Stats */}
                        <div className="grid grid-cols-2 gap-2.5">
                            <div className="rounded-xl border border-border bg-background p-3">
                                <p className="text-[11px] text-muted-foreground">
                                    Past orders
                                </p>
                                <p className="text-lg font-bold font-mono text-foreground tabular-nums">
                                    {savedCustomer?.orders_count ?? (selectedThread.status === "completed" ? 1 : 0)}
                                </p>
                            </div>
                            <div className="rounded-xl border border-border bg-background p-3">
                                <p className="text-[11px] text-muted-foreground">
                                    Current cart
                                </p>
                                <p className="text-lg font-bold font-mono text-primary tabular-nums">
                                    {formatMoney(draftTotal, currency)}
                                </p>
                            </div>
                        </div>

                        {/* Saved Delivery Area */}
                        <div className="space-y-1.5">
                            <p className="text-xs font-medium text-foreground flex items-center gap-1.5">
                                <MapPin className="w-3.5 h-3.5 text-primary" />
                                Saved delivery area
                            </p>
                            {onUpdateLocation ? (
                                <form
                                    onSubmit={async (e) => {
                                        e.preventDefault();
                                        if (savingLocation) return;
                                        setSavingLocation(true);
                                        try {
                                            await onUpdateLocation(
                                                selectedThread.id,
                                                locationDraft.trim()
                                            );
                                        } finally {
                                            setSavingLocation(false);
                                        }
                                    }}
                                    className="flex items-center gap-2"
                                >
                                    <input
                                        type="text"
                                        value={locationDraft}
                                        onChange={(e) =>
                                            setLocationDraft(e.target.value)
                                        }
                                        placeholder="e.g., Baneshwor, Kathmandu"
                                        className="flex-1 h-9 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                                    />
                                    <Button
                                        type="submit"
                                        size="sm"
                                        disabled={savingLocation}
                                        className="h-9"
                                    >
                                        {savingLocation ? "..." : "Save"}
                                    </Button>
                                </form>
                            ) : (
                                <p className="text-sm text-muted-foreground">
                                    {effectiveLocation || "Not set yet"}
                                </p>
                            )}
                        </div>

                        {/* Draft Cart Items */}
                        {selectedThread.draft_items.length > 0 && (
                            <div className="space-y-1.5">
                                <p className="text-xs font-medium text-foreground flex items-center gap-1.5">
                                    <ShoppingBag className="w-3.5 h-3.5 text-primary" />
                                    Items in this order
                                </p>
                                <div className="rounded-xl border border-border bg-background divide-y divide-border/60">
                                    {selectedThread.draft_items.map((item) => (
                                        <div
                                            key={`${item.item_id}-${item.name}`}
                                            className="px-3 py-2 flex items-center justify-between text-xs"
                                        >
                                            <span className="text-foreground">
                                                {item.qty} {item.unit} {item.name}
                                            </span>
                                            <span className="font-mono font-medium text-foreground tabular-nums">
                                                {formatMoney(item.line_total, currency)}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Missed Demand / Unavailable Items */}
                        {selectedThread.rejected_items.length > 0 && (
                            <div className="space-y-1.5">
                                <p className="text-xs font-medium text-amber-800">
                                    Unavailable items asked for
                                </p>
                                <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 space-y-1">
                                    {selectedThread.rejected_items.map((rej, idx) => (
                                        <p
                                            key={`${rej.requested_name}-${idx}`}
                                            className="text-xs text-amber-900"
                                        >
                                            {rej.requested_name}: {rej.reason}
                                        </p>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </DialogContent>
            </Dialog>
        </section>
    );
}
