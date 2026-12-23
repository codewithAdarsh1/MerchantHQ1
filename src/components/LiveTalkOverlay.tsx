import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAppLanguage, type AppLanguage } from "@/lib/i18n";
import type { AddItemDraft, AddItemMissingField } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
    ArrowUp,
    Camera,
    CameraOff,
    ExternalLink,
    ImagePlus,
    Keyboard,
    Loader2,
    Maximize2,
    Mic,
    MicOff,
    Minimize2,
    PhoneOff,
    RefreshCw,
    Square,
    X,
} from "lucide-react";

interface LiveTalkOverlayProps {
    open: boolean;
    initialCameraOn?: boolean;
    onClose: () => void;
    onDraftEvent?: (payload: {
        action: "open" | "patch" | "confirm_save";
        draft: AddItemDraft;
        missingFields?: AddItemMissingField[];
    }) => void;
}

type LiveStatus = "connecting" | "listening" | "speaking" | "error" | "closed";
type LiveViewMode = "full" | "dock";

function float32ToPcm16Base64(float32: Float32Array): string {
    const pcm16 = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i += 1) {
        const s = Math.max(-1, Math.min(1, float32[i]));
        pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    const bytes = new Uint8Array(pcm16.buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
    const pcm16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i += 1) {
        float32[i] = pcm16[i] / 0x8000;
    }
    return float32;
}

function MiniWaveform({ active, speaking }: { active: boolean; speaking: boolean }) {
    return (
        <span className="inline-flex items-center gap-[3px] h-5 shrink-0" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
                <span
                    key={i}
                    style={{
                        animationDelay: `${i * 120}ms`,
                        height: speaking ? `${10 + ((i * 5) % 10)}px` : active ? `${7 + ((i * 3) % 7)}px` : "4px",
                    }}
                    className={cn(
                        "w-[3px] rounded-full transition-all duration-150",
                        speaking
                            ? "bg-gradient-to-t from-teal-300 via-sky-300 to-purple-300 animate-pulse"
                            : active
                              ? "bg-white/85"
                              : "bg-white/35"
                    )}
                />
            ))}
        </span>
    );
}

export default function LiveTalkOverlay({
    open,
    initialCameraOn = false,
    onClose,
    onDraftEvent,
}: LiveTalkOverlayProps) {
    const navigate = useNavigate();
    const location = useLocation();
    const { lang, setLang, t } = useAppLanguage();

    const [status, setStatus] = useState<LiveStatus>("connecting");
    const [viewMode, setViewMode] = useState<LiveViewMode>("full");
    const [dockTypeOpen, setDockTypeOpen] = useState(false);
    const [micMuted, setMicMuted] = useState(false);
    const [cameraOn, setCameraOn] = useState(initialCameraOn);
    const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
    const [userTranscript, setUserTranscript] = useState("");
    const [assistantTranscript, setAssistantTranscript] = useState("");
    const [actionStatus, setActionStatus] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [typedPrompt, setTypedPrompt] = useState("");
    const [audioLevel, setAudioLevel] = useState(0);

    const wsRef = useRef<WebSocket | null>(null);
    const inputCtxRef = useRef<AudioContext | null>(null);
    const outputCtxRef = useRef<AudioContext | null>(null);
    const processorRef = useRef<ScriptProcessorNode | null>(null);
    const micStreamRef = useRef<MediaStream | null>(null);
    const camStreamRef = useRef<MediaStream | null>(null);
    const videoElRef = useRef<HTMLVideoElement | null>(null);
    const photoInputRef = useRef<HTMLInputElement | null>(null);
    const frameTimerRef = useRef<number | null>(null);
    const nextStartTimeRef = useRef<number>(0);
    const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
    const micMutedRef = useRef(false);
    const cameraOnRef = useRef(initialCameraOn);
    const langRef = useRef<AppLanguage>(lang);
    const onDraftEventRef = useRef(onDraftEvent);
    const locationRef = useRef(location.pathname);

    useEffect(() => {
        micMutedRef.current = micMuted;
    }, [micMuted]);

    useEffect(() => {
        cameraOnRef.current = cameraOn;
    }, [cameraOn]);

    useEffect(() => {
        langRef.current = lang;
    }, [lang]);

    useEffect(() => {
        onDraftEventRef.current = onDraftEvent;
    }, [onDraftEvent]);

    useEffect(() => {
        locationRef.current = location.pathname;
    }, [location.pathname]);

    // Sync manual modal save/close back to the live AI so it never loses track of screen state
    useEffect(() => {
        if (!open) return;
        const onAddClosed = () => {
            const ws = wsRef.current;
            if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "sync_draft", draft: null }));
            }
        };
        window.addEventListener("merchanthq:add-item-closed", onAddClosed);
        return () => window.removeEventListener("merchanthq:add-item-closed", onAddClosed);
    }, [open]);

    const clearQueuedAudio = useCallback(() => {
        for (const src of activeSourcesRef.current) {
            try {
                src.stop();
            } catch {
                // ignore
            }
        }
        activeSourcesRef.current = [];
        if (outputCtxRef.current) {
            nextStartTimeRef.current = outputCtxRef.current.currentTime;
        }
    }, []);

    const stopCamera = useCallback(() => {
        if (frameTimerRef.current !== null) {
            window.clearInterval(frameTimerRef.current);
            frameTimerRef.current = null;
        }
        if (camStreamRef.current) {
            for (const track of camStreamRef.current.getTracks()) {
                track.stop();
            }
            camStreamRef.current = null;
        }
        if (videoElRef.current) {
            videoElRef.current.srcObject = null;
        }
    }, []);

    const teardownAll = useCallback(() => {
        stopCamera();
        clearQueuedAudio();
        if (processorRef.current) {
            try {
                processorRef.current.disconnect();
            } catch {
                // ignore
            }
            processorRef.current = null;
        }
        if (micStreamRef.current) {
            for (const track of micStreamRef.current.getTracks()) {
                track.stop();
            }
            micStreamRef.current = null;
        }
        if (inputCtxRef.current) {
            void inputCtxRef.current.close().catch(() => undefined);
            inputCtxRef.current = null;
        }
        if (outputCtxRef.current) {
            void outputCtxRef.current.close().catch(() => undefined);
            outputCtxRef.current = null;
        }
        if (wsRef.current) {
            try {
                wsRef.current.close();
            } catch {
                // ignore
            }
            wsRef.current = null;
        }
        setAudioLevel(0);
    }, [clearQueuedAudio, stopCamera]);

    const startCamera = useCallback(
        async (mode: "environment" | "user") => {
            stopCamera();
            if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
                setNotice(t("Camera unavailable on this device.", "यो डिभाइसमा क्यामेरा उपलब्ध छैन।"));
                setCameraOn(false);
                return;
            }
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    video: {
                        facingMode: mode,
                        width: { ideal: 640 },
                        height: { ideal: 480 },
                    },
                    audio: false,
                });
                camStreamRef.current = stream;
                if (videoElRef.current) {
                    videoElRef.current.srcObject = stream;
                    await videoElRef.current.play().catch(() => undefined);
                }

                // Stream 1 FPS JPEG snapshots to Gemini Live API
                const canvas = document.createElement("canvas");
                frameTimerRef.current = window.setInterval(() => {
                    const video = videoElRef.current;
                    const ws = wsRef.current;
                    if (
                        !cameraOnRef.current ||
                        !video ||
                        !ws ||
                        ws.readyState !== WebSocket.OPEN ||
                        video.videoWidth === 0 ||
                        video.videoHeight === 0
                    ) {
                        return;
                    }
                    const maxW = 512;
                    const scale = Math.min(1, maxW / video.videoWidth);
                    canvas.width = Math.round(video.videoWidth * scale);
                    canvas.height = Math.round(video.videoHeight * scale);
                    const ctx = canvas.getContext("2d");
                    if (!ctx) return;
                    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                    const dataUrl = canvas.toDataURL("image/jpeg", 0.65);
                    const b64 = dataUrl.split(",")[1];
                    if (b64) {
                        ws.send(JSON.stringify({ video: b64 }));
                    }
                }, 1000);
            } catch {
                setCameraOn(false);
                setNotice(
                    t(
                        "Camera access was blocked. Allow camera permission to show products live.",
                        "क्यामेरा अनुमति रोकियो। सामान देखाउन क्यामेरा अनुमति दिनुहोस्।"
                    )
                );
            }
        },
        [stopCamera, t]
    );

    const playPcmChunk = useCallback((base64: string) => {
        try {
            let ctx = outputCtxRef.current;
            if (!ctx) {
                ctx = new AudioContext({ sampleRate: 24000 });
                outputCtxRef.current = ctx;
            }
            if (ctx.state === "suspended") {
                void ctx.resume().catch(() => undefined);
            }
            const float32 = base64Pcm16ToFloat32(base64);
            if (float32.length === 0) return;

            const buffer = ctx.createBuffer(1, float32.length, 24000);
            buffer.getChannelData(0).set(float32);

            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.connect(ctx.destination);

            const startAt = Math.max(ctx.currentTime, nextStartTimeRef.current);
            src.start(startAt);
            nextStartTimeRef.current = startAt + buffer.duration;
            activeSourcesRef.current.push(src);

            src.onended = () => {
                activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== src);
                if (activeSourcesRef.current.length === 0) {
                    setStatus((prev) => (prev === "speaking" ? "listening" : prev));
                }
            };
        } catch {
            // ignore playback error
        }
    }, []);

    // Keep the live video stream attached smoothly across full <-> dock mode transitions
    useEffect(() => {
        if (open && cameraOn && camStreamRef.current && videoElRef.current) {
            if (videoElRef.current.srcObject !== camStreamRef.current) {
                videoElRef.current.srcObject = camStreamRef.current;
                void videoElRef.current.play().catch(() => undefined);
            }
        }
    }, [open, cameraOn, viewMode]);

    useEffect(() => {
        if (!open) {
            teardownAll();
            return;
        }

        setStatus("connecting");
        setViewMode("full");
        setDockTypeOpen(false);
        setNotice(null);
        setActionStatus(null);
        setUserTranscript("");
        setAssistantTranscript("");
        setCameraOn(initialCameraOn);
        setMicMuted(false);

        const token = typeof window !== "undefined" ? localStorage.getItem("access_token") || "" : "";
        if (!token) {
            setStatus("error");
            setNotice(t("Please sign in again to start Live Talk.", "लाइभ कुरा गर्न फेरि लगइन गर्नुहोस्।"));
            return;
        }

        const protocol = window.location.protocol === "https:" ? "wss" : "ws";
        const wsUrl = `${protocol}://${window.location.host}/api/v1/live?token=${encodeURIComponent(token)}&lang=${langRef.current}`;
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        let cancelled = false;

        const startMic = async () => {
            if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
                setNotice(
                    t(
                        "Microphone unavailable — you can still type below.",
                        "माइक उपलब्ध छैन — तल टाइप गर्न सक्नुहुन्छ।"
                    )
                );
                return;
            }
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: true,
                        noiseSuppression: true,
                        autoGainControl: true,
                    },
                });
                if (cancelled) {
                    for (const tr of stream.getTracks()) tr.stop();
                    return;
                }
                micStreamRef.current = stream;

                const inputCtx = new AudioContext({ sampleRate: 16000 });
                inputCtxRef.current = inputCtx;
                const source = inputCtx.createMediaStreamSource(stream);
                const processor = inputCtx.createScriptProcessor(4096, 1, 1);
                processorRef.current = processor;

                source.connect(processor);
                processor.connect(inputCtx.destination);

                processor.onaudioprocess = (ev) => {
                    if (micMutedRef.current) {
                        setAudioLevel(0);
                        return;
                    }
                    const ch = ev.inputBuffer.getChannelData(0);
                    let peak = 0;
                    for (let i = 0; i < ch.length; i += 8) {
                        const a = Math.abs(ch[i]);
                        if (a > peak) peak = a;
                    }
                    setAudioLevel(Math.min(1, peak * 3.5));

                    const sock = wsRef.current;
                    if (sock && sock.readyState === WebSocket.OPEN) {
                        const b64 = float32ToPcm16Base64(ch);
                        sock.send(JSON.stringify({ audio: b64 }));
                    }
                };
            } catch {
                setNotice(
                    t(
                        "Microphone permission blocked — allow mic or type below.",
                        "माइक अनुमति रोकियो — अनुमति दिनुहोस् वा तल टाइप गर्नुहोस्।"
                    )
                );
            }
        };

        ws.onmessage = (ev) => {
            try {
                const msg = JSON.parse(String(ev.data)) as {
                    type?: string;
                    data?: string;
                    role?: "user" | "assistant";
                    text?: string;
                    message?: string;
                    action?: "open" | "patch" | "confirm_save";
                    draft?: AddItemDraft;
                    missingFields?: AddItemMissingField[];
                    path?: string;
                };

                if (msg.type === "ready") {
                    setStatus("listening");
                    void startMic();
                    if (cameraOnRef.current) {
                        void startCamera(facingMode);
                    }
                } else if (msg.type === "audio" && msg.data) {
                    setActionStatus(null);
                    setStatus("speaking");
                    playPcmChunk(msg.data);
                } else if (msg.type === "interrupted") {
                    clearQueuedAudio();
                    setStatus("listening");
                } else if (msg.type === "turn_complete") {
                    if (activeSourcesRef.current.length === 0) {
                        setStatus("listening");
                    }
                } else if (msg.type === "action_status" && msg.text) {
                    setActionStatus(msg.text);
                } else if (msg.type === "transcript" && msg.text) {
                    if (msg.role === "user") {
                        setUserTranscript(msg.text);
                    } else {
                        setActionStatus(null);
                        setAssistantTranscript(msg.text);
                    }
                } else if (msg.type === "draft" && msg.action && msg.draft) {
                    onDraftEventRef.current?.({
                        action: msg.action,
                        draft: msg.draft,
                        missingFields: msg.missingFields,
                    });
                    if (msg.action === "open") {
                        try {
                            sessionStorage.setItem(
                                "merchanthq:pending-add-item",
                                JSON.stringify({
                                    draft: msg.draft,
                                    missingFields: msg.missingFields ?? [],
                                })
                            );
                        } catch {
                            // ignore
                        }
                        if (locationRef.current !== "/inventory") {
                            navigate("/inventory");
                        } else {
                            window.dispatchEvent(
                                new CustomEvent("merchanthq:open-add-item", {
                                    detail: {
                                        draft: msg.draft,
                                        missingFields: msg.missingFields ?? [],
                                    },
                                })
                            );
                        }
                        // STAY ALIVE! Collapse smoothly to the colorful aurora dock so AI keeps talking while guiding the user.
                        setViewMode("dock");
                    } else if (msg.action === "patch") {
                        window.dispatchEvent(
                            new CustomEvent("merchanthq:patch-add-item", {
                                detail: {
                                    draft: msg.draft,
                                    missingFields: msg.missingFields ?? [],
                                },
                            })
                        );
                        setViewMode("dock");
                    } else if (msg.action === "confirm_save") {
                        window.dispatchEvent(
                            new CustomEvent("merchanthq:save-add-item", {
                                detail: { draft: msg.draft },
                            })
                        );
                    }
                } else if (msg.type === "workspace_updated") {
                    window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
                } else if (msg.type === "navigate" && msg.path) {
                    setActionStatus(null);
                    navigate(msg.path);
                    // Stay connected & visible in sleek aurora dock while showing the target screen!
                    setViewMode("dock");
                } else if (msg.type === "error") {
                    setStatus("error");
                    setNotice(
                        msg.message ||
                            t("Could not connect to Live Talk right now.", "अहिले लाइभ टक जोड्न सकिएन।")
                    );
                } else if (msg.type === "closed") {
                    setStatus("closed");
                }
            } catch {
                // ignore malformed frame
            }
        };

        ws.onerror = () => {
            if (!cancelled) {
                setStatus("error");
                setNotice(
                    t(
                        "Live Talk connection interrupted. Try again.",
                        "लाइभ टक कनेक्सन टुट्यो। फेरि प्रयास गर्नुहोस्।"
                    )
                );
            }
        };

        ws.onclose = () => {
            if (!cancelled) {
                setStatus((prev) => (prev === "error" ? prev : "closed"));
            }
        };

        return () => {
            cancelled = true;
            teardownAll();
        };
    }, [open, initialCameraOn]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleLanguageSwitch = (next: AppLanguage) => {
        setLang(next);
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "set_language", language: next }));
        }
    };

    const handleToggleCamera = () => {
        if (cameraOn) {
            setCameraOn(false);
            stopCamera();
        } else {
            setCameraOn(true);
            setNotice(null);
            void startCamera(facingMode);
        }
    };

    const handleFlipCamera = () => {
        const nextMode = facingMode === "environment" ? "user" : "environment";
        setFacingMode(nextMode);
        if (cameraOn) {
            void startCamera(nextMode);
        }
    };

    const handleSendText = (e: React.FormEvent) => {
        e.preventDefault();
        const clean = typedPrompt.trim();
        const ws = wsRef.current;
        if (!clean || !ws || ws.readyState !== WebSocket.OPEN) return;
        setUserTranscript(clean);
        setTypedPrompt("");
        ws.send(JSON.stringify({ text: clean }));
    };

    const handlePhotoPick = useCallback(
        (e: React.ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                const rawUrl = String(reader.result || "");
                const img = new Image();
                img.onload = () => {
                    const maxW = 640;
                    const scale = Math.min(1, maxW / (img.width || maxW));
                    const canvas = document.createElement("canvas");
                    canvas.width = Math.round((img.width || maxW) * scale);
                    canvas.height = Math.round((img.height || maxW) * scale);
                    const ctx = canvas.getContext("2d");
                    if (!ctx) return;
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    const b64 = canvas.toDataURL("image/jpeg", 0.72).split(",")[1];
                    const ws = wsRef.current;
                    if (b64 && ws && ws.readyState === WebSocket.OPEN) {
                        ws.send(JSON.stringify({ video: b64 }));
                        ws.send(
                            JSON.stringify({
                                text:
                                    typedPrompt.trim() ||
                                    (langRef.current === "ne"
                                        ? "यो फोटो हेरेर सामान पहिचान गर्नुहोस् र स्टक जाँच गर्नुहोस्।"
                                        : "Look at this photo, identify the product, and check if it is in my stock."),
                            })
                        );
                        setTypedPrompt("");
                        setUserTranscript(
                            typedPrompt.trim() || t("Sent a photo", "फोटो पठाइयो")
                        );
                    }
                };
                img.src = rawUrl;
            };
            reader.readAsDataURL(file);
        },
        [t, typedPrompt]
    );

    if (!open) return null;

    const isSpeaking = status === "speaking";
    const isMicBlocked = Boolean(notice && /microphone|माइक|blocked|रोकियो|unavailable|उपलब्ध/i.test(notice));
    const statusLabel =
        status === "connecting"
            ? t("Connecting…", "जोडिँदै छ…")
            : status === "speaking"
              ? t("Speaking", "बोल्दै छ")
              : status === "error"
                ? t("Paused", "रोकियो")
                : status === "closed"
                  ? t("Ended", "समाप्त")
                  : micMuted
                    ? t("Muted", "म्युट")
                    : isMicBlocked
                      ? t("Ready", "तयार")
                      : t("Listening", "सुन्दै छ");

    const orbScale = isSpeaking
        ? 1.12
        : status === "listening" && !micMuted
          ? 1 + audioLevel * 0.22
          : 0.96;

    const liveLine =
        actionStatus ||
        assistantTranscript ||
        userTranscript ||
        t("Listening — ask anything or show an item.", "सुन्दै छु — जे पनि सोध्नुहोस्।");

    return (
        <>
            {/* Subtle animated colorful viewport glow while AI controls the live screen */}
            {viewMode === "dock" && (
                <div
                    aria-hidden="true"
                    className="fixed inset-0 z-[85] live-screen-glow pointer-events-none"
                />
            )}

            {/* Shared hidden photo picker (works in both full & dock modes) */}
            <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                aria-label={t("Send product photo", "सामानको फोटो पठाउनुहोस्")}
                onChange={handlePhotoPick}
                className="hidden"
            />

            {/* Single persistent video element: full-bleed in full mode, sleek PiP card in dock mode */}
            <video
                ref={videoElRef}
                playsInline
                muted
                autoPlay
                className={cn(
                    "transition-all duration-300 object-cover",
                    !cameraOn && "hidden",
                    viewMode === "full"
                        ? "fixed inset-0 z-[94] h-full w-full"
                        : "fixed bottom-[92px] left-4 sm:left-5 z-[91] w-20 h-28 sm:w-28 sm:h-36 rounded-2xl border-2 border-white/25 shadow-2xl bg-black"
                )}
            />

            {viewMode === "full" ? (
                <div
                    data-testid="live-talk-overlay"
                    role="dialog"
                    aria-modal="true"
                    aria-label={t("Live Talk with AI", "लाइभ आवाज र क्यामेरा सहायक")}
                    className={cn(
                        "fixed inset-0 z-[95] flex flex-col justify-between text-white overflow-hidden select-none",
                        cameraOn
                            ? "bg-gradient-to-b from-black/55 via-transparent to-black/75"
                            : "bg-[radial-gradient(circle_at_50%_38%,#142f3a_0%,#0b1420_58%,#050911_100%)]"
                    )}
                >
                    {/* Minimal Top Header */}
                    <div className="relative z-10 flex items-center justify-between px-4 pt-4 pb-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-sm font-semibold tracking-tight text-white/95 truncate">
                                {t("Live Talk", "लाइभ टक")}
                            </span>
                            <span className="text-xs text-white/65 truncate">{statusLabel}</span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                            <div
                                role="group"
                                aria-label="Live Talk language"
                                className="inline-flex items-center p-0.5 rounded-full bg-white/10 backdrop-blur-md"
                            >
                                <button
                                    type="button"
                                    onClick={() => handleLanguageSwitch("en")}
                                    className={cn(
                                        "px-2.5 py-1 text-xs font-medium rounded-full transition-colors",
                                        lang === "en" ? "bg-white text-slate-900" : "text-white/75"
                                    )}
                                >
                                    EN
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleLanguageSwitch("ne")}
                                    className={cn(
                                        "px-2.5 py-1 text-xs font-medium rounded-full transition-colors",
                                        lang === "ne" ? "bg-white text-slate-900" : "text-white/75"
                                    )}
                                >
                                    नेपाली
                                </button>
                            </div>

                            <button
                                type="button"
                                onClick={() => setViewMode("dock")}
                                aria-label={t("Minimize to floating bar", "सानो बारमा राख्नुहोस्")}
                                className="h-9 w-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center backdrop-blur-md transition-colors"
                            >
                                <Minimize2 className="w-4 h-4" />
                            </button>

                            <button
                                type="button"
                                onClick={onClose}
                                aria-label={t("Close Live Talk", "लाइभ टक बन्द गर्नुहोस्")}
                                className="h-9 w-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center backdrop-blur-md transition-colors"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                    </div>

                    {/* Center Stage: Aurora breathing orb (or clear camera view) */}
                    <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6">
                        {!cameraOn ? (
                            <div className="flex flex-col items-center gap-7">
                                <div className="relative flex items-center justify-center">
                                    <div
                                        style={{
                                            transform: `scale(${(orbScale * 1.24).toFixed(3)})`,
                                            opacity: isSpeaking ? 0.65 : 0.35,
                                        }}
                                        className="absolute h-56 w-56 sm:h-64 sm:w-64 rounded-full bg-gradient-to-tr from-teal-400/55 via-sky-400/45 to-purple-500/45 blur-3xl transition-transform duration-150 motion-reduce:transition-none"
                                    />
                                    <div
                                        style={{ transform: `scale(${orbScale.toFixed(3)})` }}
                                        className="relative h-44 w-44 sm:h-52 sm:w-52 rounded-full live-orb-aurora transition-transform duration-150 motion-reduce:transition-none"
                                    />
                                </div>

                                <div className="text-center max-w-md space-y-2">
                                    {status === "connecting" ? (
                                        <p className="text-sm text-white/75 flex items-center justify-center gap-2">
                                            <Loader2 className="w-4 h-4 animate-spin" />
                                            {t("Starting live voice…", "लाइभ आवाज सुरु हुँदै छ…")}
                                        </p>
                                    ) : (
                                        <>
                                            <p className="text-base sm:text-lg font-medium text-white/95 leading-snug min-h-[1.6rem]">
                                                {actionStatus ||
                                                    assistantTranscript ||
                                                    t(
                                                        "Speak naturally in English or Nepali — ask to add an item, make a poster, or check stock.",
                                                        "अंग्रेजी वा नेपालीमा सहजै बोल्नुहोस् — सामान थप्न, पोस्टर बनाउन वा स्टक हेर्न भन्नुहोस्।"
                                                    )}
                                            </p>
                                            {userTranscript && (
                                                <p className="text-xs text-white/60">
                                                    “{userTranscript}”
                                                </p>
                                            )}
                                        </>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <div className="mt-auto mb-4 w-full max-w-md text-center space-y-1.5">
                                {(actionStatus || assistantTranscript) && (
                                    <p className="text-sm sm:text-base font-medium text-white drop-shadow-sm leading-snug">
                                        {actionStatus || assistantTranscript}
                                    </p>
                                )}
                                {userTranscript && (
                                    <p className="text-xs text-white/80 drop-shadow-sm">
                                        “{userTranscript}”
                                    </p>
                                )}
                            </div>
                        )}

                        {notice && (
                            <div className="mt-4 max-w-sm text-center text-xs text-amber-200 bg-black/50 backdrop-blur-md rounded-xl px-3.5 py-2.5 border border-amber-300/25 flex flex-col items-center gap-2">
                                <p>{notice}</p>
                                {/microphone|camera|माइक|क्यामेरा|blocked|रोकियो|unavailable|उपलब्ध/i.test(notice) &&
                                    typeof window !== "undefined" && (
                                        <a
                                            href={window.location.href}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1.5 rounded-full bg-white text-slate-900 px-3 py-1.5 text-[11px] font-semibold hover:bg-white/90 transition-colors"
                                        >
                                            <ExternalLink className="w-3 h-3" />
                                            {t("Open in new tab for mic & camera", "माइक र क्यामेराको लागि नयाँ ट्याबमा खोल्नुहोस्")}
                                        </a>
                                    )}
                            </div>
                        )}
                    </div>

                    {/* Thumb-Zone Controls */}
                    <div className="relative z-10 px-4 pb-6 pt-3 flex flex-col items-center gap-3">
                        <form
                            onSubmit={handleSendText}
                            className="w-full max-w-md flex items-center gap-1.5 h-11 pl-4 pr-1.5 rounded-full bg-white/10 backdrop-blur-md border border-white/15 focus-within:border-sky-300/60"
                        >
                            <input
                                type="text"
                                value={typedPrompt}
                                onChange={(e) => setTypedPrompt(e.target.value)}
                                placeholder={t("Say or type to your assistant…", "यहाँ लेख्नुहोस् वा बोल्नुहोस्…")}
                                aria-label={t("Message live assistant", "लाइभ सहायकलाई सन्देश")}
                                className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-white/55 focus:outline-none"
                            />
                            <button
                                type="button"
                                disabled={status === "connecting" || status === "error"}
                                onClick={() => photoInputRef.current?.click()}
                                aria-label={t("Snap or upload photo", "फोटो खिच्नुहोस् वा छान्नुहोस्")}
                                className="h-8 w-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 disabled:opacity-35"
                            >
                                <ImagePlus className="w-4 h-4" />
                            </button>
                            <button
                                type="submit"
                                disabled={!typedPrompt.trim() || status === "connecting" || status === "error"}
                                aria-label={t("Send message", "सन्देश पठाउनुहोस्")}
                                className="h-8 w-8 rounded-full bg-white text-slate-900 flex items-center justify-center shrink-0 disabled:opacity-35"
                            >
                                <ArrowUp className="w-4 h-4" />
                            </button>
                        </form>

                        {/* Colorful Aurora Action Bar */}
                        <div className="flex items-center justify-center gap-3.5">
                            <button
                                type="button"
                                onClick={() => setMicMuted((m) => !m)}
                                aria-label={micMuted ? t("Unmute microphone", "माइक खोल्नुहोस्") : t("Mute microphone", "माइक म्युट गर्नुहोस्")}
                                className={cn(
                                    "h-14 w-14 rounded-full flex items-center justify-center transition-transform active:scale-95 backdrop-blur-md",
                                    micMuted
                                        ? "bg-white text-slate-900"
                                        : "bg-white/15 text-white hover:bg-white/25"
                                )}
                            >
                                {micMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
                            </button>

                            <button
                                type="button"
                                onClick={handleToggleCamera}
                                aria-label={cameraOn ? t("Turn camera off", "क्यामेरा बन्द गर्नुहोस्") : t("Turn camera on", "क्यामेरा खोल्नुहोस्")}
                                className={cn(
                                    "h-14 w-14 rounded-full flex items-center justify-center transition-transform active:scale-95 backdrop-blur-md",
                                    cameraOn
                                        ? "bg-teal-500 text-white hover:bg-teal-400"
                                        : "bg-white/15 text-white hover:bg-white/25"
                                )}
                            >
                                {cameraOn ? <Camera className="w-6 h-6" /> : <CameraOff className="w-6 h-6" />}
                            </button>

                            {cameraOn && (
                                <button
                                    type="button"
                                    onClick={handleFlipCamera}
                                    aria-label={t("Switch camera", "क्यामेरा फेर्नुहोस्")}
                                    className="h-14 w-14 rounded-full bg-white/15 text-white hover:bg-white/25 flex items-center justify-center transition-transform active:scale-95 backdrop-blur-md"
                                >
                                    <RefreshCw className="w-5 h-5" />
                                </button>
                            )}

                            <button
                                type="button"
                                onClick={onClose}
                                aria-label={t("End Live Talk", "लाइभ टक समाप्त गर्नुहोस्")}
                                className="h-14 w-14 rounded-full bg-red-600 text-white hover:bg-red-500 flex items-center justify-center transition-transform active:scale-95 shadow-lg"
                            >
                                <PhoneOff className="w-6 h-6" />
                            </button>
                        </div>
                    </div>
                </div>
            ) : (
                /* Docked Colorful Aurora Live Bar — stays active while controlling Add Item, Campaigns, etc.! */
                <div
                    data-testid="live-talk-dock"
                    data-voice-draft-dock="true"
                    role="region"
                    aria-label={t("Live AI controlling screen", "लाइभ सहायक सक्रिय छ")}
                    className="pointer-events-auto fixed bottom-4 left-1/2 -translate-x-1/2 z-[90] w-[calc(100%-24px)] max-w-[460px] flex flex-col gap-2"
                >
                    {/* Live spoken caption bubble floating gently above the aurora pill */}
                    <div className="px-3.5 py-2 rounded-2xl bg-[#0e131b]/90 backdrop-blur-xl border border-white/10 text-white shadow-xl">
                        <p className="text-xs sm:text-[13px] font-medium leading-snug line-clamp-2 flex items-center gap-2">
                            {actionStatus && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300 shrink-0" />}
                            <span className="min-w-0">{liveLine}</span>
                        </p>
                        {isMicBlocked && typeof window !== "undefined" && (
                            <a
                                href={window.location.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-sky-300 hover:underline"
                            >
                                <ExternalLink className="w-3 h-3" />
                                {t("Open in new tab for mic", "माइकको लागि नयाँ ट्याब खोल्नुहोस्")}
                            </a>
                        )}
                    </div>

                    {/* Optional quick text input when user taps keyboard icon or mic is blocked */}
                    {(dockTypeOpen || isMicBlocked) && (
                        <form
                            onSubmit={handleSendText}
                            className="flex items-center gap-1.5 h-10 pl-3.5 pr-1.5 rounded-full bg-[#0e131b]/95 backdrop-blur-xl border border-white/15 shadow-xl"
                        >
                            <input
                                type="text"
                                value={typedPrompt}
                                onChange={(e) => setTypedPrompt(e.target.value)}
                                placeholder={t("Reply here (e.g. Brush, 140, fixed)…", "यहाँ लेख्नुहोस्…")}
                                aria-label={t("Reply to Live AI", "लाइभ सहायकलाई जवाफ")}
                                className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder:text-white/50 focus:outline-none"
                            />
                            <button
                                type="button"
                                onClick={() => photoInputRef.current?.click()}
                                aria-label={t("Upload photo", "फोटो पठाउनुहोस्")}
                                className="h-7 w-7 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0"
                            >
                                <ImagePlus className="w-3.5 h-3.5" />
                            </button>
                            <button
                                type="submit"
                                disabled={!typedPrompt.trim()}
                                aria-label={t("Send", "पठाउनुहोस्")}
                                className="h-7 w-7 rounded-full bg-white text-slate-900 flex items-center justify-center shrink-0 disabled:opacity-35"
                            >
                                <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                        </form>
                    )}

                    {/* Colorful animated aurora pill bar (60fps sliding gradient ring) */}
                    <div
                        className={cn(
                            "live-aurora-bar rounded-full shadow-2xl",
                            isSpeaking && "live-aurora-bar-speaking"
                        )}
                    >
                        <div className="live-aurora-bar-inner px-2 py-1.5 flex items-center justify-between gap-2 text-white">
                        <div className="flex items-center gap-2 min-w-0 pl-0.5">
                            <button
                                type="button"
                                onClick={() => setViewMode("full")}
                                aria-label={t("Expand Live Talk", "पूरा स्क्रिन खोल्नुहोस्")}
                                className="h-9 w-9 rounded-full bg-white text-slate-900 flex items-center justify-center shrink-0 shadow hover:bg-white/90 transition-transform active:scale-95"
                            >
                                <Maximize2 className="w-4 h-4" />
                            </button>
                            <MiniWaveform active={status === "listening" && !micMuted} speaking={isSpeaking} />
                            <span className="text-xs font-semibold text-white/95 truncate">
                                {statusLabel}
                            </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                            <button
                                type="button"
                                onClick={() => setDockTypeOpen((v) => !v)}
                                aria-label={t("Type reply", "लेखेर जवाफ दिनुहोस्")}
                                className={cn(
                                    "h-9 w-9 rounded-full flex items-center justify-center transition-colors",
                                    dockTypeOpen
                                        ? "bg-white/25 text-white"
                                        : "bg-white/10 text-white/80 hover:bg-white/20"
                                )}
                            >
                                <Keyboard className="w-4 h-4" />
                            </button>

                            <button
                                type="button"
                                onClick={() => setMicMuted((m) => !m)}
                                aria-label={micMuted ? t("Unmute microphone", "माइक खोल्नुहोस्") : t("Mute microphone", "माइक म्युट गर्नुहोस्")}
                                className={cn(
                                    "h-9 w-9 rounded-full flex items-center justify-center transition-colors",
                                    micMuted
                                        ? "bg-white text-slate-900"
                                        : "bg-white/10 text-white hover:bg-white/20"
                                )}
                            >
                                {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                            </button>

                            <button
                                type="button"
                                onClick={handleToggleCamera}
                                aria-label={cameraOn ? t("Turn camera off", "क्यामेरा बन्द गर्नुहोस्") : t("Turn camera on", "क्यामेरा खोल्नुहोस्")}
                                className={cn(
                                    "h-9 w-9 rounded-full flex items-center justify-center transition-colors",
                                    cameraOn
                                        ? "bg-teal-500 text-white"
                                        : "bg-white/10 text-white hover:bg-white/20"
                                )}
                            >
                                {cameraOn ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
                            </button>

                            <button
                                type="button"
                                onClick={onClose}
                                aria-label={t("Stop Live Talk", "लाइभ टक रोक्नुहोस्")}
                                className="h-9 w-9 rounded-full bg-red-500/20 border border-red-400/35 text-red-300 hover:bg-red-500/35 flex items-center justify-center transition-colors"
                            >
                                <Square className="w-3.5 h-3.5 fill-current" />
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
