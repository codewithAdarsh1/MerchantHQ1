import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
    voiceApi,
    whatsappOrdersApi,
    type AddItemDraft,
    type AddItemMissingField,
    type VoiceCommandResponse,
} from "@/lib/api";
import { useAppLanguage, type AppLanguage } from "@/lib/i18n";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
    AlertTriangle,
    ArrowRight,
    ArrowUp,
    AudioLines,
    BarChart3,
    Camera,
    CheckCircle2,
    ExternalLink,
    Loader2,
    Mic,
    MicOff,
    Package,
    Radio,
    Receipt,
    Undo2,
    Video,
    Volume2,
    VolumeX,
    X,
} from "lucide-react";
import LiveTalkOverlay from "@/components/LiveTalkOverlay";

interface SpeechRecognitionInstance {
    lang: string;
    interimResults: boolean;
    continuous: boolean;
    onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
    onerror: ((ev: { error?: string }) => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
    abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

type TtsProvider = "elevenlabs" | "openai" | "browser";

interface VoiceResult {
    id: string;
    transcript: string;
    response: VoiceCommandResponse;
    imageDataUrl?: string | null;
    photoSaved?: boolean;
}

const PUBLIC_PATHS = new Set(["/", "/auth/callback", "/privacy-policy", "/terms"]);

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
    if (typeof window === "undefined") return null;
    const win = window as unknown as {
        SpeechRecognition?: SpeechRecognitionConstructor;
        webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function speakWithBrowserFallback(text: string, lang: AppLanguage) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = lang === "ne" ? "ne-NP" : "en-US";
        utter.rate = 0.96;
        const voices = window.speechSynthesis.getVoices();
        if (lang === "ne") {
            const matched =
                voices.find((v) => v.lang.toLowerCase().startsWith("ne")) ||
                voices.find((v) => v.lang.toLowerCase().startsWith("hi"));
            if (matched) utter.voice = matched;
        } else {
            const matched =
                voices.find((v) => /natural|neural|google|samantha/i.test(v.name) && v.lang.toLowerCase().startsWith("en")) ||
                voices.find((v) => v.lang.toLowerCase().startsWith("en"));
            if (matched) utter.voice = matched;
        }
        window.speechSynthesis.speak(utter);
    } catch {
        // Browser speech unavailable
    }
}

async function compressCameraImage(file: File): Promise<string> {
    const rawDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Could not read image"));
        reader.readAsDataURL(file);
    });

    if (typeof Image === "undefined" || typeof document === "undefined") {
        return rawDataUrl;
    }

    return new Promise<string>((resolve) => {
        const img = new Image();
        img.onload = () => {
            const maxDim = 1024;
            let { width, height } = img;
            if (width > maxDim || height > maxDim) {
                if (width >= height) {
                    height = Math.round((height * maxDim) / width);
                    width = maxDim;
                } else {
                    width = Math.round((width * maxDim) / height);
                    height = maxDim;
                }
            }
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
                resolve(rawDataUrl);
                return;
            }
            ctx.drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL("image/jpeg", 0.82));
        };
        img.onerror = () => resolve(rawDataUrl);
        img.src = rawDataUrl;
    });
}

export default function VoiceAssistant() {
    const location = useLocation();
    const navigate = useNavigate();
    const { toast } = useToast();
    const { lang, setLang, t } = useAppLanguage();

    const [open, setOpen] = useState(false);
    const [listening, setListening] = useState(false);
    const [processing, setProcessing] = useState(false);
    const [muted, setMuted] = useState(false);
    const [speaking, setSpeaking] = useState(false);
    const [typedText, setTypedText] = useState("");
    const [interimText, setInterimText] = useState("");
    const [micNote, setMicNote] = useState<string | null>(null);
    const [attachedImage, setAttachedImage] = useState<string | null>(null);
    const [latest, setLatest] = useState<VoiceResult | null>(null);
    const [undoing, setUndoing] = useState(false);
    const [savingPhoto, setSavingPhoto] = useState(false);
    const [activeItemDraft, setActiveItemDraft] = useState<AddItemDraft | null>(null);
    const [draftMissing, setDraftMissing] = useState<AddItemMissingField[]>([]);
    const [draftDockOpen, setDraftDockOpen] = useState(false);
    const [liveOpen, setLiveOpen] = useState(false);
    const [liveInitialCamera, setLiveInitialCamera] = useState(false);

    const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const audioUrlRef = useRef<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const ttsProviderRef = useRef<TtsProvider | null>(null);
    const attachedImageRef = useRef<string | null>(null);
    const activeItemDraftRef = useRef<AddItemDraft | null>(null);

    useEffect(() => {
        activeItemDraftRef.current = activeItemDraft;
    }, [activeItemDraft]);

    useEffect(() => {
        attachedImageRef.current = attachedImage;
    }, [attachedImage]);

    const speechSupported = Boolean(getSpeechRecognitionCtor());
    const isStorefront = location.pathname.startsWith("/store/");
    const canActivate =
        !PUBLIC_PATHS.has(location.pathname) &&
        !isStorefront &&
        Boolean(typeof window !== "undefined" && localStorage.getItem("access_token"));

    const stopAudio = useCallback(() => {
        if (audioRef.current) {
            try {
                audioRef.current.pause();
            } catch {
                // ignore
            }
            audioRef.current = null;
        }
        if (audioUrlRef.current) {
            URL.revokeObjectURL(audioUrlRef.current);
            audioUrlRef.current = null;
        }
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
            try {
                window.speechSynthesis.cancel();
            } catch {
                // ignore
            }
        }
        setSpeaking(false);
    }, []);

    const ensureTtsProvider = useCallback(async (): Promise<TtsProvider> => {
        if (ttsProviderRef.current !== null) return ttsProviderRef.current;
        try {
            const status = await voiceApi.getStatus();
            ttsProviderRef.current = status.provider || (status.elevenlabs ? "elevenlabs" : "browser");
        } catch {
            ttsProviderRef.current = "browser";
        }
        return ttsProviderRef.current;
    }, []);

    // Auto-plays natural human audio (ElevenLabs or OpenAI TTS) when configured.
    // Skips auto-playing the robotic browser voice; users can tap Replay to hear browser speech.
    const speakText = useCallback(
        async (text: string, targetLang: AppLanguage, force = false) => {
            if ((!force && muted) || !text.trim()) return;
            stopAudio();

            const provider = await ensureTtsProvider();
            if (provider !== "browser") {
                try {
                    const token = localStorage.getItem("access_token");
                    const res = await fetch("/api/v1/voice/speak", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        },
                        body: JSON.stringify({ text, language: targetLang }),
                    });
                    if (res.status === 503 || res.status === 502) {
                        ttsProviderRef.current = "browser";
                    } else if (res.ok) {
                        const blob = await res.blob();
                        const url = URL.createObjectURL(blob);
                        audioUrlRef.current = url;
                        const audio = new Audio(url);
                        audioRef.current = audio;
                        setSpeaking(true);
                        audio.onended = () => stopAudio();
                        audio.onerror = () => {
                            stopAudio();
                            if (force) speakWithBrowserFallback(text, targetLang);
                        };
                        await audio.play().catch(() => {
                            stopAudio();
                            if (force) speakWithBrowserFallback(text, targetLang);
                        });
                        return;
                    }
                } catch {
                    // Fall through cleanly
                }
            }

            if (force) {
                speakWithBrowserFallback(text, targetLang);
            }
        },
        [ensureTtsProvider, muted, stopAudio]
    );

    const stopListening = useCallback(() => {
        if (recognitionRef.current) {
            try {
                recognitionRef.current.stop();
            } catch {
                // ignore
            }
            recognitionRef.current = null;
        }
        setListening(false);
    }, []);

    const executeCommand = useCallback(
        async (text: string, overrideImage?: string | null) => {
            const clean = text.trim();
            const imageToUse = overrideImage !== undefined ? overrideImage : attachedImageRef.current;
            if ((!clean && !imageToUse) || processing) return;

            stopListening();
            stopAudio();
            setInterimText("");
            setTypedText("");
            setMicNote(null);
            setProcessing(true);

            try {
                const res = imageToUse
                    ? await voiceApi.analyzeCamera({
                          imageBase64: imageToUse,
                          text: clean || undefined,
                          lang,
                      })
                    : await voiceApi.runCommand(clean, lang, activeItemDraftRef.current);

                setLatest({
                    id: `${Date.now()}`,
                    transcript: clean || (lang === "ne" ? "फोटो स्क्यान" : "Photo scan"),
                    response: res,
                    imageDataUrl: imageToUse || null,
                    photoSaved: false,
                });
                if (imageToUse) {
                    setAttachedImage(null);
                }

                void speakText(res.spokenText, res.language);

                if (res.draftAction === "open" && res.addItemDraft) {
                    setActiveItemDraft(res.addItemDraft);
                    setDraftMissing(res.missingFields ?? []);
                    try {
                        sessionStorage.setItem(
                            "merchanthq:pending-add-item",
                            JSON.stringify({
                                draft: res.addItemDraft,
                                missingFields: res.missingFields ?? [],
                            })
                        );
                    } catch {
                        // ignore storage quota errors
                    }
                    setOpen(false);
                    setDraftDockOpen(true);
                    if (location.pathname !== "/inventory") {
                        navigate("/inventory");
                    } else {
                        window.dispatchEvent(
                            new CustomEvent("merchanthq:open-add-item", {
                                detail: {
                                    draft: res.addItemDraft,
                                    missingFields: res.missingFields ?? [],
                                },
                            })
                        );
                    }
                    return;
                }

                if (res.draftAction === "patch" && res.addItemDraft) {
                    setActiveItemDraft(res.addItemDraft);
                    setDraftMissing(res.missingFields ?? []);
                    setDraftDockOpen(true);
                    window.dispatchEvent(
                        new CustomEvent("merchanthq:patch-add-item", {
                            detail: {
                                draft: res.addItemDraft,
                                missingFields: res.missingFields ?? [],
                            },
                        })
                    );
                    return;
                }

                if (res.draftAction === "confirm_save" && res.addItemDraft) {
                    window.dispatchEvent(
                        new CustomEvent("merchanthq:save-add-item", {
                            detail: { draft: res.addItemDraft },
                        })
                    );
                    return;
                }

                if (res.draftAction === "cancel") {
                    setActiveItemDraft(null);
                    setDraftMissing([]);
                    setDraftDockOpen(false);
                    window.dispatchEvent(new CustomEvent("merchanthq:cancel-add-item"));
                    return;
                }

                if (
                    res.ok &&
                    (res.intent === "adjust_stock" ||
                        res.intent === "record_expense" ||
                        res.intent === "create_order")
                ) {
                    window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
                }

                if (res.ok && res.intent === "navigate" && res.navigateTo) {
                    navigate(res.navigateTo);
                    setTimeout(() => setOpen(false), 500);
                }
            } catch {
                toast({
                    title: t("Couldn't complete request", "अनुरोध पूरा भएन"),
                    variant: "destructive",
                });
            } finally {
                setProcessing(false);
            }
        },
        [lang, location.pathname, navigate, processing, speakText, stopAudio, stopListening, t, toast]
    );

    const startListening = useCallback(() => {
        const Ctor = getSpeechRecognitionCtor();
        if (!Ctor) {
            setMicNote(t("Type above or tap a quick action below.", "माथि टाइप गर्नुहोस् वा तल थिच्नुहोस्।"));
            return;
        }
        stopAudio();
        stopListening();
        setMicNote(null);
        setInterimText("");

        const rec = new Ctor();
        rec.lang = lang === "ne" ? "ne-NP" : "en-US";
        rec.interimResults = true;
        rec.continuous = false;

        let finalTranscript = "";
        rec.onresult = (ev) => {
            let interim = "";
            for (let i = 0; i < ev.results.length; i += 1) {
                const res = ev.results[i];
                const piece = res[0]?.transcript || "";
                if (res.isFinal) {
                    finalTranscript += `${piece} `;
                } else {
                    interim += piece;
                }
            }
            setInterimText((finalTranscript + interim).trim());
        };
        rec.onerror = (ev) => {
            if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
                setMicNote(
                    t(
                        "Allow mic access or type above.",
                        "माइक अनुमति खोल्नुहोस् वा माथि टाइप गर्नुहोस्।"
                    )
                );
            } else if (ev.error === "no-speech") {
                setMicNote(t("Didn't hear anything. Tap Talk again.", "सुन्न सकिएन। फेरि थिच्नुहोस्।"));
            }
            setListening(false);
        };
        rec.onend = () => {
            setListening(false);
            recognitionRef.current = null;
            if (finalTranscript.trim()) {
                void executeCommand(finalTranscript.trim());
            }
        };

        recognitionRef.current = rec;
        try {
            rec.start();
            setListening(true);
        } catch {
            setListening(false);
        }
    }, [executeCommand, lang, stopAudio, stopListening, t]);

    const handleCameraPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        try {
            const compressed = await compressCameraImage(file);
            setAttachedImage(compressed);
            setMicNote(null);
        } catch {
            toast({
                title: t("Couldn't open photo", "फोटो खोल्न सकिएन"),
                variant: "destructive",
            });
        }
    };

    const handleSaveMatchedPhoto = async () => {
        const matchedItemId = typeof latest?.response.data?.matchedItemId === "string"
            ? latest.response.data.matchedItemId
            : null;
        if (!matchedItemId || !latest?.imageDataUrl) return;
        setSavingPhoto(true);
        try {
            await whatsappOrdersApi.adjustStock(matchedItemId, {
                image_url: latest.imageDataUrl,
            });
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            setLatest((prev) => (prev ? { ...prev, photoSaved: true } : null));
            toast({
                title: t("Saved photo for WhatsApp", "ह्वाट्सएपको लागि फोटो सेभ भयो"),
            });
        } catch {
            toast({
                title: t("Couldn't save photo", "फोटो सेभ भएन"),
                variant: "destructive",
            });
        } finally {
            setSavingPhoto(false);
        }
    };

    const handleUndo = async () => {
        const undo = latest?.response.undo;
        if (!undo) return;
        setUndoing(true);
        try {
            await whatsappOrdersApi.adjustStock(undo.itemId, { delta: undo.delta });
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            setLatest((prev) =>
                prev ? { ...prev, response: { ...prev.response, undo: undefined } } : null
            );
            toast({ title: t(`Undid ${undo.itemName}`, `${undo.itemName} फिर्ता गरियो`) });
        } catch {
            toast({ title: t("Could not undo", "फिर्ता गर्न सकिएन"), variant: "destructive" });
        } finally {
            setUndoing(false);
        }
    };

    useEffect(() => {
        const onOpenVoice = (e: Event) => {
            if (!canActivate) return;
            const detail = (
                e as CustomEvent<{
                    command?: string;
                    autoListen?: boolean;
                    live?: boolean;
                    camera?: boolean;
                }>
            ).detail;
            if (detail?.live) {
                setOpen(false);
                setLiveInitialCamera(Boolean(detail.camera));
                setLiveOpen(true);
                return;
            }
            setOpen(true);
            void ensureTtsProvider();
            if (detail?.command) {
                void executeCommand(detail.command);
            } else if (detail?.autoListen) {
                setTimeout(() => startListening(), 150);
            }
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.altKey && e.key.toLowerCase() === "v" && canActivate) {
                e.preventDefault();
                setOpen((prev) => !prev);
            }
        };
        const onAddItemClosed = (e: Event) => {
            const detail = (
                e as CustomEvent<{ saved?: boolean; item?: { name?: string } }>
            ).detail;
            setActiveItemDraft(null);
            setDraftMissing([]);
            setDraftDockOpen(false);
            if (detail?.saved && detail?.item?.name) {
                const msg =
                    lang === "ne"
                        ? `${detail.item.name} स्टकमा सेभ भयो।`
                        : `Saved ${detail.item.name} to your stock.`;
                setLatest((prev) =>
                    prev
                        ? {
                              ...prev,
                              response: {
                                  ...prev.response,
                                  ok: true,
                                  title: detail.item?.name
                                      ? lang === "ne"
                                          ? `${detail.item.name} सेभ भयो`
                                          : `Saved ${detail.item.name}`
                                      : prev.response.title,
                                  detail: msg,
                                  spokenText: msg,
                              },
                          }
                        : null
                );
                void speakText(msg, lang);
            }
        };

        window.addEventListener("merchanthq:open-voice", onOpenVoice);
        window.addEventListener("merchanthq:add-item-closed", onAddItemClosed);
        window.addEventListener("keydown", onKeyDown);
        return () => {
            window.removeEventListener("merchanthq:open-voice", onOpenVoice);
            window.removeEventListener("merchanthq:add-item-closed", onAddItemClosed);
            window.removeEventListener("keydown", onKeyDown);
        };
    }, [canActivate, ensureTtsProvider, executeCommand, lang, speakText, startListening]);

    useEffect(() => {
        if (!open && !draftDockOpen) {
            stopListening();
            stopAudio();
            setInterimText("");
            setMicNote(null);
            setAttachedImage(null);
        }
    }, [open, draftDockOpen, stopAudio, stopListening]);

    if (!canActivate) return null;

    const matchedItemId =
        typeof latest?.response.data?.matchedItemId === "string"
            ? latest.response.data.matchedItemId
            : null;
    const matchedItemName =
        typeof latest?.response.data?.matchedItemName === "string"
            ? latest.response.data.matchedItemName
            : null;

    const quickActions = [
        {
            label: t("Today's sales", "आजको बिक्री"),
            command: lang === "ne" ? "आजको बिक्री कति भयो?" : "Today's sales",
            icon: BarChart3,
        },
        {
            label: t("Low stock", "कम स्टक"),
            command: lang === "ne" ? "कम भएको सामान" : "Low stock",
            icon: AlertTriangle,
        },
        {
            label: t("Pending bills", "बाँकी बिल"),
            command: lang === "ne" ? "बिल खोल" : "Open bills",
            icon: Receipt,
        },
        {
            label: t("Stock", "स्टक"),
            command: lang === "ne" ? "स्टक खोल" : "Open stock",
            icon: Package,
        },
    ];

    return (
        <>
            {/* Desktop floating button (hidden on WhatsApp Chats so Send button stays unobstructed; sidebar already has Speak to Shop) */}
            {location.pathname !== "/whatsapp-orders" && (
                <button
                    type="button"
                    aria-label={t("Open voice assistant", "बोल्नुहोस्")}
                    onClick={() => setOpen(true)}
                    className="hidden md:flex fixed bottom-5 right-5 z-40 h-12 px-4 rounded-full bg-primary text-primary-foreground shadow-lg hover:bg-primary/90 active:scale-95 transition-transform items-center gap-2 font-medium text-sm whitespace-nowrap print:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                    <Mic className="w-4 h-4 shrink-0" />
                    <span>{t("Voice", "बोल्नुहोस्")}</span>
                </button>
            )}

            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent
                    aria-label={t("Voice Assistant", "भ्वाइस सहायक")}
                    className="w-[calc(100%-24px)] sm:max-w-[380px] max-h-[85dvh] flex flex-col p-0 gap-0 overflow-hidden rounded-3xl bg-card border-border shadow-2xl"
                >
                    {/* Hidden camera / photo input */}
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        aria-label={t("Capture product photo", "सामानको फोटो खिच्नुहोस्")}
                        onChange={(e) => void handleCameraPick(e)}
                        className="hidden"
                    />

                    {/* Minimal Header */}
                    <div className="px-5 pt-4 pb-3 flex items-center justify-between gap-2 shrink-0 pr-12">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <span className="h-9 w-9 rounded-xl bg-foreground text-background flex items-center justify-center shrink-0">
                                <AudioLines className="w-5 h-5" />
                            </span>
                            <DialogTitle className="text-base font-bold text-foreground truncate">
                                {t("Voice", "सहायक")}
                            </DialogTitle>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                            <div
                                role="group"
                                aria-label="Voice language"
                                className="inline-flex items-center p-0.5 rounded-lg bg-secondary border border-border/70"
                            >
                                <button
                                    type="button"
                                    onClick={() => setLang("en")}
                                    className={cn(
                                        "px-2 py-0.5 text-xs font-medium rounded-md transition-colors",
                                        lang === "en"
                                            ? "bg-card text-foreground shadow-sm"
                                            : "text-muted-foreground"
                                    )}
                                >
                                    EN
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setLang("ne")}
                                    className={cn(
                                        "px-2 py-0.5 text-xs font-medium rounded-md transition-colors",
                                        lang === "ne"
                                            ? "bg-card text-foreground shadow-sm"
                                            : "text-muted-foreground"
                                    )}
                                >
                                    नेपाली
                                </button>
                            </div>

                            <button
                                type="button"
                                aria-label={muted ? "Unmute voice" : "Mute voice"}
                                onClick={() => {
                                    if (!muted) stopAudio();
                                    setMuted((m) => !m);
                                }}
                                className="h-7 w-7 rounded-lg border border-border bg-background flex items-center justify-center text-muted-foreground hover:text-foreground"
                            >
                                {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                            </button>
                        </div>
                    </div>

                    {/* Clean Body */}
                    <div className="px-5 pb-5 pt-1 overflow-y-auto flex flex-col gap-3.5">
                        {/* Command Input Pill with Camera Vision inside */}
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                void executeCommand(typedText);
                            }}
                            className="flex items-center gap-1.5 h-12 pl-4 pr-1.5 rounded-full bg-background border border-border focus-within:ring-2 focus-within:ring-primary/25 focus-within:border-primary/50 transition-shadow"
                        >
                            <input
                                type="text"
                                value={typedText}
                                onChange={(e) => setTypedText(e.target.value)}
                                placeholder={
                                    attachedImage
                                        ? t("Ask about this photo...", "यो फोटोको बारेमा सोध्नुहोस्...")
                                        : t("Find item or ask...", "सामान खोज्नुहोस् वा सोध्नुहोस्...")
                                }
                                aria-label={t("Find item or ask", "सामान खोज्नुहोस् वा सोध्नुहोस्")}
                                className="flex-1 min-w-0 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                            />
                            <button
                                type="button"
                                disabled={processing}
                                onClick={() => fileInputRef.current?.click()}
                                aria-label={t("Open camera", "क्यामेरा खोल्नुहोस्")}
                                className={cn(
                                    "h-9 w-9 rounded-full flex items-center justify-center shrink-0 transition-colors",
                                    attachedImage
                                        ? "bg-primary/15 text-primary"
                                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                                )}
                            >
                                <Camera className="w-[18px] h-[18px]" />
                            </button>
                            <button
                                type="submit"
                                disabled={(!typedText.trim() && !attachedImage) || processing}
                                aria-label={t("Send", "पठाउनुहोस्")}
                                className="h-9 w-9 rounded-full bg-foreground text-background flex items-center justify-center shrink-0 disabled:opacity-35 hover:opacity-90 transition-opacity"
                            >
                                {processing ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                    <ArrowUp className="w-4 h-4" />
                                )}
                            </button>
                        </form>

                        {/* Attached Photo Strip (only when photo selected) */}
                        {attachedImage && (
                            <div className="flex items-center gap-2.5 p-2 rounded-2xl bg-secondary/70 border border-border/70">
                                <img
                                    src={attachedImage}
                                    alt={t("Captured item", "खिचेको फोटो")}
                                    className="h-12 w-12 rounded-xl object-cover shrink-0 border border-border"
                                />
                                <p className="text-xs font-medium text-foreground flex-1 min-w-0">
                                    {t("Photo ready — tap Send or Talk.", "फोटो तयार — पठाउनुहोस् वा बोल्नुहोस्।")}
                                </p>
                                <button
                                    type="button"
                                    aria-label={t("Remove photo", "फोटो हटाउनुहोस्")}
                                    onClick={() => setAttachedImage(null)}
                                    className="h-7 w-7 rounded-full flex items-center justify-center text-muted-foreground hover:bg-card hover:text-foreground shrink-0"
                                >
                                    <X className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        )}

                        {/* Single Big Talk Pill Button */}
                        <div className="flex flex-col gap-1.5">
                            <button
                                type="button"
                                disabled={processing}
                                onClick={listening ? stopListening : startListening}
                                aria-label={listening ? t("Stop listening", "रोक्नुहोस्") : t("Talk", "बोल्नुहोस्")}
                                className={cn(
                                    "w-full h-12 rounded-full font-semibold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                                    listening
                                        ? "bg-red-600 text-white shadow-md"
                                        : speaking
                                          ? "bg-primary text-primary-foreground ring-4 ring-primary/20 shadow-sm"
                                          : "bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm"
                                )}
                            >
                                {processing ? (
                                    <>
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                        <span>{t("Checking...", "हेर्दै छु...")}</span>
                                    </>
                                ) : listening ? (
                                    <>
                                        <MicOff className="w-4 h-4" />
                                        <span>{t("Listening… tap to stop", "सुन्दै छु… रोक्नुहोस्")}</span>
                                    </>
                                ) : (
                                    <>
                                        <Mic className="w-4 h-4" />
                                        <span>
                                            {attachedImage
                                                ? t("Talk about photo", "फोटोको बारेमा बोल्नुहोस्")
                                                : t("Talk", "बोल्नुहोस्")}
                                        </span>
                                    </>
                                )}
                            </button>

                            {(interimText || micNote || (!speechSupported && !latest)) && (
                                <div className="text-xs text-center text-muted-foreground min-h-[16px] flex flex-col items-center gap-1">
                                    <p>
                                        {interimText
                                            ? `“${interimText}”`
                                            : micNote || t("Type above or tap below.", "माथि टाइप गर्नुहोस् वा तल थिच्नुहोस्।")}
                                    </p>
                                    {micNote &&
                                        /mic|माइक|allow|अनुमति/i.test(micNote) &&
                                        typeof window !== "undefined" && (
                                            <a
                                                href={window.location.href}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 text-primary font-medium hover:underline"
                                            >
                                                <ExternalLink className="w-3 h-3" />
                                                {t("Open in new tab", "नयाँ ट्याबमा खोल्नुहोस्")}
                                            </a>
                                        )}
                                </div>
                            )}

                            {/* Real-time Sky-style Live Talk & Live Camera launchers */}
                            <div className="grid grid-cols-2 gap-2 pt-1">
                                <button
                                    type="button"
                                    onClick={() => {
                                        stopListening();
                                        stopAudio();
                                        setOpen(false);
                                        setLiveInitialCamera(false);
                                        setLiveOpen(true);
                                    }}
                                    className="h-10 px-3 rounded-full bg-secondary/80 border border-border/80 hover:border-primary/45 hover:bg-primary/10 flex items-center justify-center gap-1.5 text-xs font-semibold text-foreground transition-colors"
                                >
                                    <Radio className="w-3.5 h-3.5 text-primary shrink-0" />
                                    <span className="truncate">{t("Live Talk", "लाइभ टक")}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        stopListening();
                                        stopAudio();
                                        setOpen(false);
                                        setLiveInitialCamera(true);
                                        setLiveOpen(true);
                                    }}
                                    className="h-10 px-3 rounded-full bg-secondary/80 border border-border/80 hover:border-primary/45 hover:bg-primary/10 flex items-center justify-center gap-1.5 text-xs font-semibold text-foreground transition-colors"
                                >
                                    <Video className="w-3.5 h-3.5 text-primary shrink-0" />
                                    <span className="truncate">{t("Live Camera", "लाइभ क्यामेरा")}</span>
                                </button>
                            </div>
                        </div>

                        {/* Single Answer Card (only shown after asking) */}
                        {latest && (
                            <div className="w-full rounded-2xl border border-border bg-background p-3.5 flex flex-col gap-2.5">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                                            {latest.response.ok && (
                                                <CheckCircle2 className="w-4 h-4 text-primary shrink-0" />
                                            )}
                                            <span className="break-words">{latest.response.title}</span>
                                        </p>
                                        <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                                            {latest.response.detail}
                                        </p>
                                    </div>

                                    <button
                                        type="button"
                                        aria-label={t("Replay spoken answer", "फेरि सुन्नुहोस्")}
                                        onClick={() =>
                                            void speakText(
                                                latest.response.spokenText,
                                                latest.response.language,
                                                true
                                            )
                                        }
                                        className="h-8 w-8 rounded-full border border-border bg-card flex items-center justify-center text-muted-foreground hover:text-primary shrink-0"
                                    >
                                        <Volume2 className="w-4 h-4" />
                                    </button>
                                </div>

                                {(latest.response.undo ||
                                    latest.response.intent === "query_low_stock" ||
                                    (latest.response.intent === "camera_vision" && matchedItemId && latest.imageDataUrl)) && (
                                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                        {latest.response.intent === "camera_vision" &&
                                            matchedItemId &&
                                            latest.imageDataUrl && (
                                                <Button
                                                    size="sm"
                                                    variant={latest.photoSaved ? "secondary" : "default"}
                                                    disabled={savingPhoto || latest.photoSaved}
                                                    onClick={() => void handleSaveMatchedPhoto()}
                                                    className="h-8 rounded-full text-xs gap-1.5"
                                                >
                                                    {savingPhoto ? (
                                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                    ) : (
                                                        <Camera className="w-3.5 h-3.5" />
                                                    )}
                                                    {latest.photoSaved
                                                        ? t("Saved to WhatsApp", "सेभ भयो")
                                                        : t(
                                                              `Save photo to ${matchedItemName || "item"}`,
                                                              `${matchedItemName || "सामान"} मा फोटो राख्नुहोस्`
                                                          )}
                                                </Button>
                                            )}

                                        {latest.response.undo && (
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                disabled={undoing}
                                                onClick={() => void handleUndo()}
                                                className="h-8 rounded-full px-3 text-xs gap-1"
                                            >
                                                <Undo2 className="w-3.5 h-3.5" />
                                                {t("Undo", "फिर्ता")}
                                            </Button>
                                        )}

                                        {latest.response.intent === "query_low_stock" && (
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onClick={() => {
                                                    setOpen(false);
                                                    navigate("/inventory");
                                                }}
                                                className="h-8 rounded-full px-3 text-xs gap-1"
                                            >
                                                {t("Open stock", "स्टक हेर्नुहोस्")}
                                                <ArrowRight className="w-3.5 h-3.5" />
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Compact 2x2 Quick Actions */}
                        <div className="grid grid-cols-2 gap-2">
                            {quickActions.map(({ label, command, icon: Icon }) => (
                                <button
                                    key={label}
                                    type="button"
                                    disabled={processing}
                                    onClick={() => void executeCommand(command)}
                                    className="h-11 px-3 rounded-2xl bg-background border border-border/80 hover:border-primary/40 hover:bg-primary/5 flex items-center gap-2 text-xs font-medium text-foreground transition-colors truncate"
                                >
                                    <Icon className="w-4 h-4 text-primary shrink-0" />
                                    <span className="truncate">{label}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            {/* Non-blocking Floating Voice Draft Dock (only for single-turn Voice dialog; hidden when Live Talk aurora dock is active) */}
            {!liveOpen && draftDockOpen && activeItemDraft && latest && (
                <div
                    role="region"
                    data-voice-draft-dock="true"
                    aria-label={t("Guided Add Item assistant", "नयाँ सामान सहायक")}
                    className="pointer-events-auto fixed bottom-3 left-3 right-3 sm:left-auto sm:right-5 sm:bottom-5 sm:w-[360px] z-[80] rounded-2xl border border-primary/30 bg-card shadow-2xl p-3 flex flex-col gap-2.5"
                >
                    <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex items-start gap-2">
                            <span className="h-7 w-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
                                <AudioLines className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                                <p className="text-xs font-semibold text-foreground leading-snug">
                                    {latest.response.title}
                                </p>
                                <p className="text-[11px] text-muted-foreground leading-snug mt-0.5">
                                    {interimText ? `“${interimText}”` : latest.response.detail}
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            aria-label={t("Close assistant dock", "बन्द गर्नुहोस्")}
                            onClick={() => {
                                setDraftDockOpen(false);
                                setActiveItemDraft(null);
                                setDraftMissing([]);
                                window.dispatchEvent(new CustomEvent("merchanthq:cancel-add-item"));
                            }}
                            className="h-6 w-6 rounded-full flex items-center justify-center text-muted-foreground hover:bg-secondary hover:text-foreground shrink-0"
                        >
                            <X className="w-3.5 h-3.5" />
                        </button>
                    </div>

                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            void executeCommand(typedText);
                        }}
                        className="flex items-center gap-1.5"
                    >
                        <button
                            type="button"
                            disabled={processing}
                            onClick={listening ? stopListening : startListening}
                            aria-label={listening ? t("Stop listening", "रोक्नुहोस्") : t("Talk", "बोल्नुहोस्")}
                            className={cn(
                                "h-9 w-9 rounded-full flex items-center justify-center shrink-0 transition-colors",
                                listening
                                    ? "bg-red-600 text-white"
                                    : "bg-primary text-primary-foreground hover:bg-primary/90"
                            )}
                        >
                            {processing ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                            ) : listening ? (
                                <MicOff className="w-4 h-4" />
                            ) : (
                                <Mic className="w-4 h-4" />
                            )}
                        </button>
                        <input
                            type="text"
                            value={typedText}
                            onChange={(e) => setTypedText(e.target.value)}
                            placeholder={
                                draftMissing.length > 0
                                    ? t("Say or type missing detail...", "बाँकी विवरण भन्नुहोस् वा लेख्नुहोस्...")
                                    : t("Say 'save it' or edit...", "'सेभ गर' भन्नुहोस् वा बदल्नुहोस्...")
                            }
                            aria-label={t("Reply to Add Item assistant", "सामान थप्ने सहायकलाई जवाफ दिनुहोस्")}
                            className="flex-1 min-w-0 h-9 px-3 rounded-full bg-background border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/25"
                        />
                        {draftMissing.length === 0 ? (
                            <Button
                                type="button"
                                size="sm"
                                disabled={processing}
                                onClick={() =>
                                    window.dispatchEvent(
                                        new CustomEvent("merchanthq:save-add-item", {
                                            detail: { draft: activeItemDraft },
                                        })
                                    )
                                }
                                className="h-9 rounded-full px-3 text-xs shrink-0"
                            >
                                {t("Save", "सेभ")}
                            </Button>
                        ) : (
                            <button
                                type="submit"
                                disabled={!typedText.trim() || processing}
                                aria-label={t("Send", "पठाउनुहोस्")}
                                className="h-9 w-9 rounded-full bg-foreground text-background flex items-center justify-center shrink-0 disabled:opacity-35"
                            >
                                <ArrowUp className="w-4 h-4" />
                            </button>
                        )}
                    </form>
                </div>
            )}

            <LiveTalkOverlay
                open={liveOpen}
                initialCameraOn={liveInitialCamera}
                onClose={() => setLiveOpen(false)}
                onDraftEvent={({ action, draft, missingFields }) => {
                    const missing = missingFields ?? [];
                    if (action === "open" || action === "patch") {
                        setActiveItemDraft(draft);
                        setDraftMissing(missing);
                        setDraftDockOpen(true);
                        const detail =
                            missing.length > 0
                                ? lang === "ne"
                                    ? `बाँकी विवरण भन्नुहोस् वा फारममा भर्नुहोस् (${missing.join(", ")}).`
                                    : `Say or fill the missing detail: ${missing.join(", ")}.`
                                : lang === "ne"
                                  ? "सबै तयार छ — जाँच गरेर 'सेभ गर' भन्नुहोस् वा Save थिच्नुहोस्।"
                                  : "Ready — review and say 'save it' or tap Save.";
                        setLatest({
                            id: `${Date.now()}`,
                            transcript: draft.name || t("Add item", "नयाँ सामान"),
                            response: {
                                ok: true,
                                intent: action === "open" ? "add_item" : "fill_item_field",
                                language: lang,
                                title: draft.name
                                    ? t(`Adding ${draft.name}`, `${draft.name} थप्दै`)
                                    : t("New item draft", "नयाँ सामान"),
                                detail,
                                spokenText: detail,
                                draftAction: action,
                                addItemDraft: draft,
                                missingFields: missing,
                            },
                        });
                    }
                }}
            />
        </>
    );
}
