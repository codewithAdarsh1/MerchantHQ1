import { useState, useEffect, useRef, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import ChatSidebar from "@/components/ChatSidebar";
import ConnectedToolsPopup from "@/components/ConnectedToolsPopup";
import { cn } from "@/lib/utils";
import {
    Send,
    Loader2,
    Bot,
    User,
    ImagePlus,
    X,
    Sparkles,
    TrendingUp,
    Camera,
    Zap,
    ArrowUpRight,
    Copy,
    Receipt,
    Package,
    Brain,
} from "lucide-react";
import {
    businessProfileApi,
    chatApi,
    type ChatActionResult,
    type ChatMessage,
} from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import {
    readImageFileForUpload,
    type UploadedImageAsset,
} from "@/lib/image-utils";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";

interface Message {
    role: "user" | "assistant";
    content: string;
    id: string;
    imagePreviews?: string[];
    actions?: ChatActionResult[];
}

const getStarterPrompts = (currency: string) => [
    {
        label: "Make campaign from photo",
        icon: Camera,
        action: "upload" as const,
        prompt: "Create a marketing campaign poster and social caption from this product photo.",
    },
    {
        label: "Create an automation",
        icon: Zap,
        action: "prompt" as const,
        prompt: "Create an automation rule that replies to new WhatsApp inquiries with catalog prices and logs orders.",
    },
    {
        label: "What to keep, drop & grow",
        icon: TrendingUp,
        action: "prompt" as const,
        prompt: `Analyze all business data over time: tell me what stock to keep, what to stop keeping, and top growth opportunities in ${currency}.`,
    },
];

export default function Chat() {
    const { conversationId: urlConversationId } = useParams<{
        conversationId?: string;
    }>();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const [currency, setCurrency] = useState("NPR");
    const [messages, setMessages] = useState<Message[]>([]);
    const [input, setInput] = useState("");
    const [attachedImages, setAttachedImages] = useState<UploadedImageAsset[]>(
        []
    );
    const [loading, setLoading] = useState(false);
    const [conversationId, setConversationId] = useState<string | null>(null);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [dragActive, setDragActive] = useState(false);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const skipLoadConvIdRef = useRef<string | null>(null);
    const activeStreamRef = useRef<boolean>(false);
    const { toast } = useToast();

    useEffect(() => {
        const loadProfile = () => {
            businessProfileApi
                .get()
                .then((res) => {
                    if (res.profile?.currency) {
                        setCurrency(res.profile.currency);
                    }
                })
                .catch(() => {});
        };
        loadProfile();
        window.addEventListener("merchanthq:workspace-updated", loadProfile);
        return () =>
            window.removeEventListener(
                "merchanthq:workspace-updated",
                loadProfile
            );
    }, []);

    const scrollToBottom = useCallback(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, []);

    useEffect(() => {
        scrollToBottom();
    }, [messages, scrollToBottom]);

    useEffect(() => {
        const preset = searchParams.get("prompt");
        if (preset) {
            setInput(preset);
            setSearchParams({}, { replace: true });
            textareaRef.current?.focus();
        }
    }, [searchParams, setSearchParams]);

    useEffect(() => {
        const loadConversation = async () => {
            if (urlConversationId) {
                if (skipLoadConvIdRef.current === urlConversationId) {
                    skipLoadConvIdRef.current = null;
                    setConversationId(urlConversationId);
                    return;
                }
                if (activeStreamRef.current) {
                    return;
                }
                if (urlConversationId !== conversationId) {
                    setLoadingHistory(true);
                    try {
                        const conversation = await chatApi.getConversation(
                            urlConversationId
                        );

                        const loadedMessages: Message[] = (
                            conversation.messages ?? []
                        ).map((msg) => ({
                            id: msg.id,
                            role: msg.role as "user" | "assistant",
                            content: msg.content,
                            imagePreviews: msg.image_previews,
                            actions: msg.actions,
                        }));

                        setMessages(loadedMessages);
                        setConversationId(conversation.id);
                    } catch (error) {
                        console.error("Failed to load conversation:", error);
                        toast({
                            title: "Error",
                            description: "Failed to load conversation history",
                            variant: "destructive",
                        });
                        navigate("/chat");
                    } finally {
                        setLoadingHistory(false);
                    }
                }
            } else if (
                !urlConversationId &&
                conversationId &&
                !activeStreamRef.current
            ) {
                setMessages([]);
                setConversationId(null);
            }
        };

        loadConversation();
    }, [urlConversationId, conversationId, navigate, toast]);

    const addFiles = useCallback(
        async (files: FileList | File[]) => {
            const list = Array.from(files).slice(0, 3);
            if (list.length === 0) return;

            for (const file of list) {
                try {
                    const asset = await readImageFileForUpload(file);
                    setAttachedImages((prev) => {
                        if (prev.length >= 3) return prev;
                        return [...prev, asset];
                    });
                } catch (err) {
                    toast({
                        title: "Could not attach image",
                        description:
                            err instanceof Error
                                ? err.message
                                : "Unsupported image file",
                        variant: "destructive",
                    });
                }
            }
        },
        [toast]
    );

    const handleSend = useCallback(async () => {
        if ((!input.trim() && attachedImages.length === 0) || loading) return;

        const userInput =
            input.trim() ||
            "Analyze this product image and suggest pricing, key selling points, and marketing copy.";
        const currentImages = [...attachedImages];
        const userMessage: Message = {
            role: "user",
            content: userInput,
            id: Date.now().toString(),
            imagePreviews: currentImages.map((img) => img.previewUrl),
        };

        setInput("");
        setAttachedImages([]);
        setMessages((prev) => [...prev, userMessage]);
        setLoading(true);

        const thinkingId = (Date.now() + 1).toString();
        setMessages((prev) => [
            ...prev,
            { role: "assistant", content: "", id: thinkingId, actions: [] },
        ]);

        activeStreamRef.current = true;
        try {
            let assistantContent = "";
            let updateCounter = 0;
            let lastUpdateTime = Date.now();

            const allMessages = [...messages, userMessage];
            const recentMessages = allMessages.slice(-15);
            const messageHistory: ChatMessage[] = recentMessages.map(
                (msg, index) => {
                    const isLast = index === recentMessages.length - 1;
                    return {
                        role: msg.role,
                        content: msg.content,
                        images:
                            isLast && currentImages.length > 0
                                ? currentImages.map(({ data, mimeType }) => ({
                                      data,
                                      mimeType,
                                  }))
                                : undefined,
                    };
                }
            );

            await chatApi.stream(
                messageHistory,
                conversationId,
                (chunk: string) => {
                    assistantContent += chunk;
                    updateCounter++;
                    const now = Date.now();
                    const shouldUpdate =
                        now - lastUpdateTime >= 50 || updateCounter % 2 === 0;

                    if (shouldUpdate) {
                        lastUpdateTime = now;
                        const snapshotText = assistantContent;
                        setMessages((prev) =>
                            prev.map((m) =>
                                m.id === thinkingId
                                    ? { ...m, content: snapshotText }
                                    : m
                            )
                        );
                    }
                },
                (snapshot) => {
                    const newConvId = snapshot?.conversation?.id;
                    if (!conversationId && newConvId) {
                        skipLoadConvIdRef.current = newConvId;
                        setConversationId(newConvId);
                        navigate(`/chat/${newConvId}`, { replace: true });
                    }
                },
                (action) => {
                    setMessages((prev) =>
                        prev.map((m) =>
                            m.id === thinkingId
                                ? {
                                      ...m,
                                      actions: [...(m.actions || []), action],
                                  }
                                : m
                        )
                    );
                }
            );

            const finalText =
                assistantContent ||
                "Done! Use the action card below to inspect the result.";
            setMessages((prev) =>
                prev.map((m) =>
                    m.id === thinkingId ? { ...m, content: finalText } : m
                )
            );
        } catch (error: unknown) {
            const errorMessage =
                error instanceof Error
                    ? error.message
                    : "Failed to send message";
            toast({
                title: "Chat Error",
                description: errorMessage,
                variant: "destructive",
            });

            setMessages((prev) => prev.filter((m) => m.id !== thinkingId));
        } finally {
            activeStreamRef.current = false;
            setLoading(false);
        }
    }, [input, attachedImages, loading, messages, conversationId, toast, navigate]);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
        const items = e.clipboardData?.files;
        if (items && items.length > 0) {
            const imageFiles = Array.from(items).filter((f) =>
                f.type.startsWith("image/")
            );
            if (imageFiles.length > 0) {
                e.preventDefault();
                addFiles(imageFiles);
            }
        }
    };

    const copyActionCaption = async (caption?: string) => {
        if (!caption) return;
        try {
            await navigator.clipboard.writeText(caption);
            toast({
                title: "Caption copied",
                description: "Copied campaign caption to clipboard.",
            });
        } catch {
            // ignore
        }
    };

    return (
        <div
            className="flex h-screen w-full"
            onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
            }}
            onDragLeave={(e) => {
                if (e.currentTarget === e.target) setDragActive(false);
            }}
            onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (e.dataTransfer.files?.length) {
                    addFiles(e.dataTransfer.files);
                }
            }}
        >
            <ChatSidebar currentPath="/chat" />

            <main className="relative flex-1 flex flex-col bg-[#FAFAFA]">
                {dragActive && (
                    <div className="pointer-events-none absolute inset-4 z-30 rounded-2xl border-2 border-dashed border-primary bg-emerald-50/90 flex items-center justify-center">
                        <div className="text-center space-y-2">
                            <ImagePlus className="w-10 h-10 text-primary mx-auto" />
                            <p className="font-semibold text-emerald-950">
                                Drop product photo to attach
                            </p>
                        </div>
                    </div>
                )}

                {/* Chat Messages */}
                <div className="flex-1 overflow-y-auto p-6 pt-16 md:pt-6 space-y-6">
                    {loadingHistory ? (
                        <div className="h-full flex items-center justify-center">
                            <div className="text-center space-y-3">
                                <Loader2 className="w-10 h-10 animate-spin mx-auto text-primary" />
                                <p className="text-sm text-muted-foreground">
                                    Loading conversation...
                                </p>
                            </div>
                        </div>
                    ) : messages.length === 0 ? (
                        <div className="h-full flex items-center justify-center">
                            <div className="text-center space-y-6 max-w-xl">
                                <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center mx-auto">
                                    <Sparkles className="w-7 h-7 text-primary" />
                                </div>
                                <div className="space-y-2">
                                    <h2 className="text-2xl font-bold text-slate-900">
                                        MerchantHQ Assistant
                                    </h2>
                                    <p className="text-sm text-slate-500">
                                        Analyze product photos, create campaign
                                        posters, set up workflow automations, or
                                        check orders right from chat.
                                    </p>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left pt-2">
                                    {getStarterPrompts(currency).map((item) => {
                                        const Icon = item.icon;
                                        return (
                                            <button
                                                key={item.label}
                                                type="button"
                                                onClick={() => {
                                                    setInput(item.prompt);
                                                    if (
                                                        item.action === "upload"
                                                    ) {
                                                        fileInputRef.current?.click();
                                                    } else {
                                                        textareaRef.current?.focus();
                                                    }
                                                }}
                                                className="rounded-xl border border-slate-200 bg-white p-3.5 hover:border-emerald-300 hover:bg-emerald-50/30 transition-colors text-left"
                                            >
                                                <Icon className="w-4 h-4 text-emerald-700 mb-2" />
                                                <p className="text-sm font-medium text-slate-800">
                                                    {item.label}
                                                </p>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="max-w-4xl mx-auto space-y-5">
                            {messages.map((message) => (
                                <div
                                    key={message.id}
                                    className={`flex gap-3 ${
                                        message.role === "user"
                                            ? "justify-end"
                                            : "justify-start"
                                    }`}
                                >
                                    {message.role === "assistant" && (
                                        <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0 mt-1">
                                            <Bot className="w-4 h-4 text-emerald-700" />
                                        </div>
                                    )}

                                    <div
                                        className={`max-w-[78%] overflow-hidden break-words [overflow-wrap:anywhere] rounded-2xl px-4 py-3 space-y-3 ${
                                            message.role === "user"
                                                ? "bg-primary text-primary-foreground shadow-xs"
                                                : "bg-white border border-slate-200/80 shadow-xs"
                                        }`}
                                    >
                                        {message.imagePreviews &&
                                            message.imagePreviews.length >
                                                0 && (
                                                <div className="flex flex-wrap gap-2">
                                                    {message.imagePreviews.map(
                                                        (src, idx) => (
                                                            <img
                                                                key={idx}
                                                                src={src}
                                                                alt={`Uploaded product ${
                                                                    idx + 1
                                                                }`}
                                                                className="h-28 w-28 rounded-lg object-cover border border-white/20"
                                                            />
                                                        )
                                                    )}
                                                </div>
                                            )}

                                        {message.content ? (
                                            <div className="prose prose-sm dark:prose-invert max-w-none">
                                                <ReactMarkdown
                                                    remarkPlugins={[remarkGfm]}
                                                >
                                                    {message.content}
                                                </ReactMarkdown>
                                            </div>
                                        ) : (
                                            <div className="flex items-center gap-2">
                                                <Loader2 className="w-4 h-4 animate-spin" />
                                                <span className="text-sm text-muted-foreground">
                                                    Thinking...
                                                </span>
                                            </div>
                                        )}

                                        {message.actions &&
                                            message.actions.length > 0 && (
                                                <div className="space-y-2.5 pt-1">
                                                    {message.actions.map(
                                                        (act) => (
                                                            <div
                                                                key={act.id}
                                                                className={cn(
                                                                    "rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3 gap-3",
                                                                    act.type === "poster" && act.image_url
                                                                        ? "flex flex-col sm:flex-row sm:items-start"
                                                                        : "flex items-start"
                                                                )}
                                                            >
                                                                {act.type ===
                                                                    "poster" &&
                                                                act.image_url ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() =>
                                                                            navigate(
                                                                                act.link_path ||
                                                                                    "/campaigns"
                                                                            )
                                                                        }
                                                                        className="w-full sm:w-32 aspect-[4/5] rounded-xl overflow-hidden border border-border bg-white shrink-0 shadow-sm hover:opacity-95 transition-opacity"
                                                                    >
                                                                        <img
                                                                            src={
                                                                                act.image_url
                                                                            }
                                                                            alt=""
                                                                            onError={(e) => {
                                                                                e.currentTarget.style.display = "none";
                                                                            }}
                                                                            className="w-full h-full object-cover"
                                                                        />
                                                                    </button>
                                                                ) : (
                                                                    <div className="w-9 h-9 rounded-lg bg-emerald-100 flex items-center justify-center shrink-0">
                                                                        {act.type ===
                                                                        "order" ? (
                                                                            <Receipt className="w-4 h-4 text-emerald-700" />
                                                                        ) : act.type ===
                                                                          "inventory" ? (
                                                                            <Package className="w-4 h-4 text-emerald-700" />
                                                                        ) : act.type ===
                                                                          "memory" ? (
                                                                            <Brain className="w-4 h-4 text-emerald-700" />
                                                                        ) : (
                                                                            <Zap className="w-4 h-4 text-emerald-700" />
                                                                        )}
                                                                    </div>
                                                                )}

                                                                <div className="min-w-0 flex-1 space-y-1">
                                                                    <div className="flex items-center justify-between gap-2">
                                                                        <p className="text-sm font-semibold text-slate-900 truncate">
                                                                            {
                                                                                act.title
                                                                            }
                                                                        </p>
                                                                        {act.status && (
                                                                            <Badge
                                                                                variant="secondary"
                                                                                className="text-[11px]"
                                                                            >
                                                                                {
                                                                                    act.status
                                                                                }
                                                                            </Badge>
                                                                        )}
                                                                    </div>
                                                                    {act.subtitle && (
                                                                        <p className="text-xs text-slate-600">
                                                                            {
                                                                                act.subtitle
                                                                            }
                                                                        </p>
                                                                    )}
                                                                    {act.caption && (
                                                                        <p className="text-xs text-slate-500 line-clamp-2">
                                                                            {
                                                                                act.caption
                                                                            }
                                                                        </p>
                                                                    )}
                                                                    <div className="flex items-center gap-2 pt-1">
                                                                        {act.caption && (
                                                                            <Button
                                                                                type="button"
                                                                                variant="outline"
                                                                                size="sm"
                                                                                className="h-7 text-xs gap-1"
                                                                                onClick={() =>
                                                                                    copyActionCaption(
                                                                                        act.caption
                                                                                    )
                                                                                }
                                                                            >
                                                                                <Copy className="w-3 h-3" />
                                                                                Copy
                                                                                caption
                                                                            </Button>
                                                                        )}
                                                                        {act.link_path && (
                                                                            <Button
                                                                                type="button"
                                                                                variant="outline"
                                                                                size="sm"
                                                                                className="h-7 text-xs gap-1"
                                                                                onClick={() =>
                                                                                    navigate(
                                                                                        act.link_path!
                                                                                    )
                                                                                }
                                                                            >
                                                                                Open
                                                                                <ArrowUpRight className="w-3 h-3" />
                                                                            </Button>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        )
                                                    )}
                                                </div>
                                            )}
                                    </div>

                                    {message.role === "user" && (
                                        <div className="w-8 h-8 rounded-full bg-slate-200 flex items-center justify-center shrink-0 mt-1">
                                            <User className="w-4 h-4 text-slate-700" />
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                    <div ref={messagesEndRef} />
                </div>

                {/* Input Area */}
                <div className="border-t border-slate-200/80 bg-white p-4">
                    <div className="max-w-4xl mx-auto space-y-3">
                        {attachedImages.length > 0 && (
                            <div className="flex flex-wrap gap-2.5">
                                {attachedImages.map((img) => (
                                    <div
                                        key={img.id}
                                        className="relative flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/40 pr-2 overflow-hidden"
                                    >
                                        <img
                                            src={img.previewUrl}
                                            alt={img.name}
                                            className="h-12 w-12 object-cover"
                                        />
                                        <span className="text-xs font-medium text-slate-700 max-w-[140px] truncate">
                                            {img.name}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setAttachedImages((prev) =>
                                                    prev.filter(
                                                        (item) =>
                                                            item.id !== img.id
                                                    )
                                                )
                                            }
                                            aria-label={`Remove image ${img.name}`}
                                            className="h-6 w-6 rounded-full hover:bg-white flex items-center justify-center text-slate-500"
                                        >
                                            <X className="w-3.5 h-3.5" />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}

                        <div className="flex items-end gap-2.5">
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/*"
                                multiple
                                className="hidden"
                                aria-label="Attach product image"
                                onChange={(e) => {
                                    if (e.target.files) {
                                        addFiles(e.target.files);
                                    }
                                    e.target.value = "";
                                }}
                            />
                            <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="h-[54px] w-[48px] shrink-0"
                                aria-label="Attach product image"
                                onClick={() => fileInputRef.current?.click()}
                                disabled={loading || attachedImages.length >= 3}
                            >
                                <ImagePlus className="w-5 h-5 text-slate-600" />
                            </Button>

                            <Textarea
                                ref={textareaRef}
                                value={input}
                                onChange={(e) => setInput(e.target.value)}
                                onKeyDown={handleKeyDown}
                                onPaste={handlePaste}
                                placeholder="Ask anything, attach a product photo, or say 'create a campaign' / 'add an automation'..."
                                className="resize-none min-h-[54px] max-h-[180px] bg-slate-50/60"
                                disabled={loading}
                            />

                            <ConnectedToolsPopup />

                            <Button
                                onClick={handleSend}
                                disabled={
                                    (!input.trim() &&
                                        attachedImages.length === 0) ||
                                    loading
                                }
                                size="icon"
                                aria-label="Send message"
                                className="h-[54px] w-[54px] shrink-0"
                            >
                                {loading ? (
                                    <Loader2 className="w-5 h-5 animate-spin" />
                                ) : (
                                    <Send className="w-5 h-5" />
                                )}
                            </Button>
                        </div>
                    </div>
                </div>
            </main>
        </div>
    );
}
