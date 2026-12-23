import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import AuthModal from "@/components/AuthModal";
import { useNavigate, Link, useSearchParams } from "react-router-dom";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { authApi } from "@/lib/api";
import { useAppLanguage } from "@/lib/i18n";
import {
    ArrowRight,
    CheckCircle2,
    Menu,
    MessageSquare,
    Mic,
    Package,
    Receipt,
    ShieldCheck,
    Volume2,
    X,
} from "lucide-react";

const HERO_IMAGE_PATH =
    "/src/assets/images/shop_voice_welcome_1798000007847.jpg";

type PreviewTab = "voice" | "stock" | "billing";

export default function Landing() {
    const { lang, setLang, t } = useAppLanguage();
    const [authModal, setAuthModal] = useState<{
        open: boolean;
        mode: "login" | "signup";
    }>({
        open: false,
        mode: "login",
    });
    const [walkthroughOpen, setWalkthroughOpen] = useState(false);
    const [demoLoading, setDemoLoading] = useState(false);
    const [heroImgFailed, setHeroImgFailed] = useState(false);
    const [activeTab, setActiveTab] = useState<PreviewTab>("voice");
    const [selectedVoiceIdx, setSelectedVoiceIdx] = useState(0);
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();

    useEffect(() => {
        if (searchParams.get("autostart") === "1") {
            const target = searchParams.get("to") || "/dashboard";
            setDemoLoading(true);
            authApi
                .login("demo@merchanthq.app", "MerchantDemo123!")
                .then(() => navigate(target, { replace: true }))
                .catch(() => setDemoLoading(false));
        }
    }, [searchParams, navigate]);

    const handleQuickDemo = async () => {
        setDemoLoading(true);
        try {
            await authApi.login("demo@merchanthq.app", "MerchantDemo123!");
            navigate("/dashboard");
        } catch {
            setAuthModal({ open: true, mode: "login" });
        } finally {
            setDemoLoading(false);
        }
    };

    const voiceExamples = [
        {
            langLabel: "नेपाली",
            command: "चामल कति बाँकी छ?",
            reply: "चामल अहिले १८ बोरा बाँकी छ।",
            action: t("Checked live stock", "ताजा सामान जाँच गरियो"),
        },
        {
            langLabel: "नेपाली",
            command: "चिनी १० केजी थप",
            reply: "चिनीमा १० केजी थपियो। अब कुल ४५ केजी छ।",
            action: t("Updated stock · Undo ready", "सामान थपियो · फिर्ता मिल्छ"),
        },
        {
            langLabel: "English",
            command: "How much did I sell today?",
            reply: "Today's confirmed sales are NPR 14,250 across 9 bills.",
            action: t("Read today's ledger", "आजको बिक्री हिसाब पढियो"),
        },
        {
            langLabel: "Romanized",
            command: "tel ko kharcha 500 rakha",
            reply: "Expense saved: Oil / supplies — NPR 500.",
            action: t("Logged expense", "खर्च दर्ता भयो"),
        },
    ];

    const reasons = [
        {
            id: "voice-control",
            icon: Mic,
            label: t("Voice-First", "बोलेर चलाउनुहोस्"),
            title: t(
                "Run your shop in English or Nepali voice",
                "नेपाली वा अंग्रेजीमा बोलेर पसल चलाउनुहोस्",
            ),
            description: t(
                "Check stock, add new arrivals, log daily expenses, or ask today's sales without hunting through menus. Every stock change includes one-tap Undo.",
                "मेनु खोजिरहनु पर्दैन। सामान कति बाँकी छ सोध्नुहोस्, नयाँ सामान थप्नुहोस्, खर्च लेख्नुहोस् वा आजको बिक्री सुन्नुहोस्। गल्ती भए तुरुन्त फिर्ता गर्नुहोस्।",
            ),
        },
        {
            id: "whatsapp-orders",
            icon: MessageSquare,
            label: t("WhatsApp Sales", "ह्वाट्सएप अर्डर"),
            title: t(
                "Auto-reply & save customer locations once",
                "अटो-रिप्लाई र ग्राहकको ठेगाना सुरक्षित",
            ),
            description: t(
                "Customers message you on WhatsApp, see real stock and pack sizes, and confirm orders cleanly. Repeat buyers never have to re-type their delivery address.",
                "ग्राहकले ह्वाट्सएपमा सोध्दा सही स्टक र मूल्य आफैँ जवाफ जान्छ। एकपटक दिएको डेलिभरी ठेगाना अर्को अर्डरमा आफैँ भरिन्छ।",
            ),
        },
        {
            id: "stock-control",
            icon: Package,
            label: t("Simple Stock", "सजिलो स्टक"),
            title: t(
                "Clear low-stock alerts before you run out",
                "सामान सकिनुअघि नै स्पष्ट जानकारी",
            ),
            description: t(
                "Track sacks, packets, kilos, bottles, or bundles with zero spreadsheets. See what is running low the moment you open your home screen.",
                "बोरा, प्याकेट, केजी वा बन्डल जेसुकै होस् सजिलै राख्नुहोस्। होम स्क्रिन खोल्नेबित्तिकै कम भएका सामान देखिन्छन्।",
            ),
        },
        {
            id: "bills-qr",
            icon: Receipt,
            label: t("Bills & Credit", "बिल र उधारो"),
            title: t(
                "Clean invoices, QR checks & pending udhaaro",
                "सफा बिल, QR जाँच र उधारो हिसाब",
            ),
            description: t(
                "Every order lands in your ledger automatically. Verify eSewa or Khalti payment screenshots, track unpaid bills, and export tax-ready sheets anytime.",
                "प्रत्येक अर्डर सिधै हिसाबमा जोडिन्छ। ईसेवा वा खल्तीको स्क्रिनसट जाँच गर्नुहोस्, बाँकी उधारो हेर्नुहोस् र चाहेको बेला रिपोर्ट निकाल्नुहोस्।",
            ),
        },
    ];

    const previewTabs: { id: PreviewTab; label: string; icon: typeof Mic }[] = [
        {
            id: "voice",
            label: t("Voice (EN / नेपाली)", "आवाज (नेपाली / EN)"),
            icon: Mic,
        },
        {
            id: "stock",
            label: t("Stock", "सामान स्टक"),
            icon: Package,
        },
        {
            id: "billing",
            label: t("Bills & WhatsApp", "बिल र ह्वाट्सएप"),
            icon: MessageSquare,
        },
    ];

    const activeVoice = voiceExamples[selectedVoiceIdx];

    return (
        <div className="min-h-screen bg-background text-foreground font-sans selection:bg-primary/15 selection:text-foreground">
            {/* Top Bar Contract: 3 zones (Brand wordmark — concise nav links — 1 primary CTA) */}
            <header className="sticky top-0 z-50 bg-card/95 backdrop-blur-sm border-b border-border">
                <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
                    <Link
                        to="/"
                        className="text-lg font-bold tracking-tight text-foreground whitespace-nowrap shrink-0"
                    >
                        MerchantHQ
                    </Link>

                    <nav
                        aria-label="Primary navigation"
                        className="hidden md:flex items-center gap-7 text-sm font-medium text-muted-foreground"
                    >
                        <a
                            href="#voice-preview"
                            className="hover:text-foreground transition-colors whitespace-nowrap shrink-0"
                        >
                            {t("Voice", "आवाज")}
                        </a>
                        <a
                            href="#why-choose"
                            className="hover:text-foreground transition-colors whitespace-nowrap shrink-0"
                        >
                            {t("Why MerchantHQ", "विशेषताहरू")}
                        </a>
                        <a
                            href="#setup"
                            className="hover:text-foreground transition-colors whitespace-nowrap shrink-0"
                        >
                            {t("How It Works", "कसरी चलाउने")}
                        </a>
                        <button
                            type="button"
                            onClick={() =>
                                setAuthModal({ open: true, mode: "login" })
                            }
                            className="hover:text-foreground transition-colors whitespace-nowrap shrink-0"
                        >
                            {t("Sign In", "लग-इन")}
                        </button>
                    </nav>

                    <div className="hidden md:flex items-center shrink-0">
                        <Button
                            size="sm"
                            onClick={() =>
                                setAuthModal({ open: true, mode: "signup" })
                            }
                            className="h-9 px-4 bg-primary hover:bg-primary/90 text-primary-foreground font-medium whitespace-nowrap shrink-0"
                        >
                            {t("Get Started", "सुरु गर्नुहोस्")}
                        </Button>
                    </div>

                    <div className="md:hidden">
                        <Sheet>
                            <SheetTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label="Open menu"
                                >
                                    <Menu className="w-5 h-5" />
                                </Button>
                            </SheetTrigger>
                            <SheetContent className="bg-card">
                                <div className="flex flex-col gap-3 mt-8">
                                    <a
                                        href="#voice-preview"
                                        className="px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary rounded-md"
                                    >
                                        {t("Voice", "आवाज")}
                                    </a>
                                    <a
                                        href="#why-choose"
                                        className="px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary rounded-md"
                                    >
                                        {t("Why MerchantHQ", "विशेषताहरू")}
                                    </a>
                                    <a
                                        href="#setup"
                                        className="px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary rounded-md"
                                    >
                                        {t("How It Works", "कसरी चलाउने")}
                                    </a>
                                    <div className="flex items-center gap-1 p-1 rounded-lg bg-secondary border border-border my-1">
                                        <button
                                            type="button"
                                            onClick={() => setLang("en")}
                                            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                                                lang === "en"
                                                    ? "bg-card text-foreground shadow-sm"
                                                    : "text-muted-foreground"
                                            }`}
                                        >
                                            English
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setLang("ne")}
                                            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                                                lang === "ne"
                                                    ? "bg-card text-foreground shadow-sm"
                                                    : "text-muted-foreground"
                                            }`}
                                        >
                                            नेपाली
                                        </button>
                                    </div>
                                    <hr className="border-border my-2" />
                                    <Button
                                        variant="outline"
                                        onClick={() =>
                                            setAuthModal({
                                                open: true,
                                                mode: "login",
                                            })
                                        }
                                    >
                                        {t("Sign In", "लग-इन")}
                                    </Button>
                                    <Button
                                        className="bg-primary hover:bg-primary/90 text-primary-foreground"
                                        onClick={() =>
                                            setAuthModal({
                                                open: true,
                                                mode: "signup",
                                            })
                                        }
                                    >
                                        {t("Get Started", "सुरु गर्नुहोस्")}
                                    </Button>
                                </div>
                            </SheetContent>
                        </Sheet>
                    </div>
                </div>
            </header>

            <main>
                {/* Warm Hero Split Section */}
                <section className="border-b border-border bg-card/60">
                    <div className="max-w-6xl mx-auto px-6 py-12 lg:py-20">
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
                            <div className="lg:col-span-6 space-y-6">
                                {/* Clean inline language toggle inside hero */}
                                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-secondary border border-border">
                                    <button
                                        type="button"
                                        onClick={() => setLang("en")}
                                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                                            lang === "en"
                                                ? "bg-card text-foreground shadow-sm"
                                                : "text-muted-foreground hover:text-foreground"
                                        }`}
                                    >
                                        English
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setLang("ne")}
                                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                                            lang === "ne"
                                                ? "bg-card text-foreground shadow-sm"
                                                : "text-muted-foreground hover:text-foreground"
                                        }`}
                                    >
                                        नेपाली
                                    </button>
                                </div>

                                <div className="space-y-4">
                                    <h1 className="text-[clamp(2.1rem,3.9vw,3.25rem)] font-bold tracking-tight leading-[1.12] text-foreground">
                                        {t(
                                            "Just speak to run your shop. Simple stock, bills, and WhatsApp orders.",
                                            "बोलेरै पसल चलाउनुहोस्। सजिलो स्टक, बिल र ह्वाट्सएप अर्डर।",
                                        )}
                                    </h1>
                                    <p className="text-base md:text-lg text-muted-foreground leading-relaxed max-w-xl">
                                        {t(
                                            "No confusing menus or heavy accounting jargon. Talk in Nepali or English to update stock, check sales, and reply to WhatsApp buyers—calm and fast enough for busy counter hours.",
                                            "झन्झटिला मेनु र गाह्रो हिसाब होइन। नेपाली वा अंग्रेजीमा बोलेर स्टक मिलाउनुहोस्, बिक्री हेर्नुहोस् र ह्वाट्सएप अर्डर सम्हाल्नुहोस्—व्यस्त पसलको लागि एकदमै सजिलो।",
                                        )}
                                    </p>
                                </div>

                                <div className="flex flex-wrap items-center gap-3 pt-1">
                                    <Button
                                        size="lg"
                                        disabled={demoLoading}
                                        onClick={handleQuickDemo}
                                        className="h-11 px-6 bg-primary hover:bg-primary/90 text-primary-foreground font-medium whitespace-nowrap shrink-0"
                                    >
                                        {demoLoading
                                            ? t("Opening Shop...", "खुल्दैछ...")
                                            : t("Try Live Demo", "डेमो चलाएर हेर्नुहोस्")}
                                        <ArrowRight className="w-4 h-4 ml-2" />
                                    </Button>
                                    <Button
                                        size="lg"
                                        variant="outline"
                                        onClick={() =>
                                            setAuthModal({
                                                open: true,
                                                mode: "signup",
                                            })
                                        }
                                        className="h-11 px-6 border-border bg-card hover:bg-secondary text-foreground font-medium whitespace-nowrap shrink-0"
                                    >
                                        {t(
                                            "Create Free Account",
                                            "निःशुल्क खाता बनाउनुहोस्",
                                        )}
                                    </Button>
                                </div>

                                <div className="pt-4 border-t border-border flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
                                    <span className="inline-flex items-center gap-1.5">
                                        <Volume2 className="w-4 h-4 text-primary shrink-0" />
                                        {t(
                                            "Nepali & English voice",
                                            "नेपाली र अंग्रेजी आवाज",
                                        )}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span className="inline-flex items-center gap-1.5">
                                        <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
                                        {t(
                                            "Undo any stock change",
                                            "स्टक गल्ती तुरुन्त फिर्ता",
                                        )}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <button
                                        type="button"
                                        onClick={() => setWalkthroughOpen(true)}
                                        className="text-foreground font-medium hover:text-primary underline underline-offset-4"
                                    >
                                        {t("Quick tour", "छोटो जानकारी")}
                                    </button>
                                </div>
                            </div>

                            <div className="lg:col-span-6">
                                <div className="rounded-2xl border border-border bg-card overflow-hidden">
                                    <div className="relative aspect-[4/3] bg-secondary">
                                        {!heroImgFailed ? (
                                            <img
                                                src={HERO_IMAGE_PATH}
                                                alt="Friendly shopkeeper holding a tablet with voice sound waves inside a warm neighborhood store"
                                                referrerPolicy="no-referrer"
                                                onError={() =>
                                                    setHeroImgFailed(true)
                                                }
                                                className="w-full h-full object-cover"
                                            />
                                        ) : (
                                            <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
                                                <Mic className="w-10 h-10 text-primary mb-3" />
                                                <p className="text-sm font-semibold text-foreground">
                                                    MerchantHQ
                                                </p>
                                                <p className="text-xs text-muted-foreground mt-1">
                                                    {t(
                                                        "Speak to check stock, log bills, and manage WhatsApp orders",
                                                        "बोलेरै स्टक, बिल र ह्वाट्सएप अर्डर चलाउनुहोस्",
                                                    )}
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                    <div className="px-5 py-3.5 bg-card border-t border-border flex items-center justify-between gap-4 text-xs">
                                        <span className="font-medium text-foreground truncate">
                                            {t(
                                                'Try saying: "चामल कति बाँकी छ?" or "Add 5 kg sugar"',
                                                'भनेर हेर्नुहोस्: "चामल कति बाँकी छ?" वा "चिनी १० केजी थप"',
                                            )}
                                        </span>
                                        <span className="font-mono text-muted-foreground shrink-0">
                                            NPR · INR · USD
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>

                {/* Interactive 3-Tab Preview Showcase */}
                <section id="voice-preview" className="py-14 lg:py-20">
                    <div className="max-w-5xl mx-auto px-6 space-y-8">
                        <div className="text-center max-w-2xl mx-auto space-y-2">
                            <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground">
                                {t(
                                    "Three everyday tasks, zero clutter.",
                                    "दैनिक तीन काम, कुनै झन्झट बिना।",
                                )}
                            </h2>
                            <p className="text-sm md:text-base text-muted-foreground">
                                {t(
                                    "Advanced marketing and settings stay tucked out of the way until you need them.",
                                    "मार्केटिङ र सेटिङ जस्ता थप फिचर चाहिएको बेला मात्र खुल्छन्, स्क्रिन सधैँ सफा रहन्छ।",
                                )}
                            </p>
                        </div>

                        <div className="flex justify-center">
                            <div
                                role="tablist"
                                aria-label="Workspace preview"
                                className="inline-flex flex-wrap items-center justify-center gap-1 p-1 rounded-xl bg-secondary border border-border"
                            >
                                {previewTabs.map((tab) => {
                                    const Icon = tab.icon;
                                    const isActive = activeTab === tab.id;
                                    return (
                                        <button
                                            key={tab.id}
                                            type="button"
                                            role="tab"
                                            aria-selected={isActive}
                                            onClick={() => setActiveTab(tab.id)}
                                            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                                                isActive
                                                    ? "bg-card text-foreground shadow-sm"
                                                    : "text-muted-foreground hover:text-foreground"
                                            }`}
                                        >
                                            <Icon className="w-4 h-4 text-primary" />
                                            {tab.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="bg-card border border-border rounded-2xl p-6 md:p-8">
                            {activeTab === "voice" && (
                                <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
                                    <div className="md:col-span-5 space-y-2">
                                        <p className="text-xs font-medium text-muted-foreground mb-2">
                                            {t(
                                                "Tap a phrase to preview the response:",
                                                "जवाफ हेर्न कुनै एक वाक्यमा थिच्नुहोस्:",
                                            )}
                                        </p>
                                        {voiceExamples.map((ex, idx) => (
                                            <button
                                                key={ex.command}
                                                type="button"
                                                onClick={() =>
                                                    setSelectedVoiceIdx(idx)
                                                }
                                                className={`w-full text-left px-4 py-3 rounded-xl border transition-colors ${
                                                    selectedVoiceIdx === idx
                                                        ? "bg-primary/5 border-primary/40 text-foreground"
                                                        : "bg-background border-border text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                                                }`}
                                            >
                                                <span className="block text-[11px] font-medium text-primary mb-0.5">
                                                    {ex.langLabel}
                                                </span>
                                                <span className="block text-sm font-medium">
                                                    “{ex.command}”
                                                </span>
                                            </button>
                                        ))}
                                    </div>

                                    <div className="md:col-span-7 bg-background border border-border rounded-xl p-6 space-y-5">
                                        <div className="flex items-center justify-between border-b border-border pb-3 text-xs text-muted-foreground">
                                            <span className="font-medium text-foreground inline-flex items-center gap-1.5">
                                                <Mic className="w-3.5 h-3.5 text-primary" />
                                                {t(
                                                    "Shop Voice Assistant",
                                                    "पसल आवाज सहायक",
                                                )}
                                            </span>
                                            <span>{activeVoice.action}</span>
                                        </div>

                                        <div className="space-y-3 text-sm">
                                            <div className="bg-card border border-border rounded-lg px-4 py-3 max-w-[85%] text-foreground">
                                                “{activeVoice.command}”
                                            </div>
                                            <div className="bg-primary text-primary-foreground rounded-lg px-4 py-3 ml-auto max-w-[88%]">
                                                {activeVoice.reply}
                                            </div>
                                        </div>

                                        <p className="text-xs text-muted-foreground pt-1">
                                            {t(
                                                "Supports Devanagari Nepali, Romanized Nepali, and English—plus a typed box if you are in a noisy shop.",
                                                "देवनागरी नेपाली, रोमन नेपाली र अंग्रेजी सबै बुझ्छ। पसलमा हल्ला हुँदा टाइप गरेर पनि चलाउन सकिन्छ।",
                                            )}
                                        </p>
                                    </div>
                                </div>
                            )}

                            {activeTab === "stock" && (
                                <div className="space-y-4">
                                    <div className="flex items-center justify-between border-b border-border pb-3">
                                        <h3 className="text-sm font-semibold text-foreground">
                                            {t(
                                                "Quick Stock Overview",
                                                "स्टकको सरल झलक",
                                            )}
                                        </h3>
                                        <span className="text-xs text-muted-foreground">
                                            {t(
                                                "Instant low-stock warning",
                                                "कम सामान तुरुन्त देखाउँछ",
                                            )}
                                        </span>
                                    </div>
                                    <div className="divide-y divide-border text-sm">
                                        {[
                                            {
                                                name: t(
                                                    "Basmati Rice (25 kg sack)",
                                                    "बासमती चामल (२५ केजी बोरा)",
                                                ),
                                                qty: "18 sacks",
                                                price: "NPR 3,150",
                                                low: false,
                                            },
                                            {
                                                name: t(
                                                    "Refined Sugar (1 kg pack)",
                                                    "चिनी (१ केजी प्याकेट)",
                                                ),
                                                qty: "45 kg",
                                                price: "NPR 105",
                                                low: false,
                                            },
                                            {
                                                name: t(
                                                    "Mustard Oil (1 L bottle)",
                                                    "तोरीको तेल (१ लिटर बोतल)",
                                                ),
                                                qty: "4 bottles",
                                                price: "NPR 340",
                                                low: true,
                                            },
                                        ].map((item) => (
                                            <div
                                                key={item.name}
                                                className="py-3 flex items-center justify-between gap-4"
                                            >
                                                <div>
                                                    <p className="font-medium text-foreground">
                                                        {item.name}
                                                    </p>
                                                    <p className="text-xs text-muted-foreground font-mono tabular-nums">
                                                        {item.price}
                                                    </p>
                                                </div>
                                                <span
                                                    className={`text-xs font-medium font-mono tabular-nums ${
                                                        item.low
                                                            ? "text-amber-700"
                                                            : "text-primary"
                                                    }`}
                                                >
                                                    {item.qty}
                                                    {item.low
                                                        ? t(" · Low", " · कम")
                                                        : ""}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {activeTab === "billing" && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                                    <div className="bg-background border border-border rounded-xl p-5 space-y-3 text-sm">
                                        <p className="text-xs font-medium text-muted-foreground">
                                            {t(
                                                "WhatsApp Order Chat",
                                                "ह्वाट्सएप अर्डर संवाद",
                                            )}
                                        </p>
                                        <div className="bg-card border border-border rounded-lg px-3.5 py-2.5 max-w-[88%]">
                                            {t(
                                                "Send 2 bottles mustard oil and 5 kg sugar to my saved home address.",
                                                "घरको ठेगानामा २ बोतल तेल र ५ केजी चिनी पठाइदिनुहोस्।",
                                            )}
                                        </div>
                                        <div className="bg-primary text-primary-foreground rounded-lg px-3.5 py-2.5 ml-auto max-w-[90%]">
                                            {t(
                                                "Confirmed! Total NPR 1,205. Saved address loaded. Pay on delivery or send your eSewa screenshot here.",
                                                "पक्का भयो! जम्मा रु १,२०५। पुरानो ठेगाना राखियो। डेलिभरीमा तिर्नुहोस् वा ईसेवा स्क्रिनसट पठाउनुहोस्।",
                                            )}
                                        </div>
                                    </div>
                                    <div className="space-y-3">
                                        <p className="text-xs font-medium text-muted-foreground">
                                            {t(
                                                "Automatic Ledger Update",
                                                "हिसाबमा आफैँ जोडिन्छ",
                                            )}
                                        </p>
                                        <div className="divide-y divide-border text-sm border border-border rounded-xl bg-background px-4">
                                            <div className="py-3 flex justify-between">
                                                <span className="text-muted-foreground">
                                                    {t(
                                                        "Today's Sales",
                                                        "आजको बिक्री",
                                                    )}
                                                </span>
                                                <span className="font-mono font-semibold text-foreground tabular-nums">
                                                    NPR 14,250
                                                </span>
                                            </div>
                                            <div className="py-3 flex justify-between">
                                                <span className="text-muted-foreground">
                                                    {t(
                                                        "Pending Udhaaro",
                                                        "उठ्न बाँकी उधारो",
                                                    )}
                                                </span>
                                                <span className="font-mono font-medium text-amber-700 tabular-nums">
                                                    NPR 2,400
                                                </span>
                                            </div>
                                            <div className="py-3 flex justify-between">
                                                <span className="text-muted-foreground">
                                                    {t(
                                                        "Stock Deducted",
                                                        "स्टक घटाइयो",
                                                    )}
                                                </span>
                                                <span className="font-medium text-primary">
                                                    {t("Done automatically", "आफैँ भयो")}
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </section>

                {/* Why Shopkeepers Choose MerchantHQ */}
                <section
                    id="why-choose"
                    className="py-14 lg:py-20 bg-card border-y border-border"
                >
                    <div className="max-w-6xl mx-auto px-6 space-y-10">
                        <div className="max-w-2xl space-y-2">
                            <p className="text-xs font-semibold text-primary">
                                {t("Why MerchantHQ", "किन MerchantHQ रोज्ने")}
                            </p>
                            <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground">
                                {t(
                                    "Built for real counter speed—not just spreadsheets.",
                                    "साँचो पसलको गति र सहजताको लागि बनाइएको।",
                                )}
                            </h2>
                            <p className="text-sm md:text-base text-muted-foreground">
                                {t(
                                    "Basic ledger apps only track numbers after the fact. MerchantHQ listens to your voice, takes WhatsApp orders, verifies QR payments, and updates your books in one calm flow.",
                                    "साधारण हिसाब एपमा सबै हातले लेख्नुपर्छ। MerchantHQ ले तपाईंको आवाज सुन्छ, ह्वाट्सएप अर्डर लिन्छ, QR स्क्रिनसट जाँच्छ र हिसाब आफैँ मिलाउँछ।",
                                )}
                            </p>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                            {reasons.map((item) => {
                                const Icon = item.icon;
                                return (
                                    <div
                                        key={item.id}
                                        className="bg-background border border-border rounded-xl p-6 space-y-3"
                                    >
                                        <div className="flex items-center justify-between">
                                            <span className="text-xs font-semibold text-primary">
                                                {item.label}
                                            </span>
                                            <Icon className="w-4 h-4 text-primary" />
                                        </div>
                                        <h3 className="text-lg font-semibold text-foreground">
                                            {item.title}
                                        </h3>
                                        <p className="text-sm text-muted-foreground leading-relaxed">
                                            {item.description}
                                        </p>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </section>

                {/* 3 Simple Steps */}
                <section id="setup" className="py-14 lg:py-20">
                    <div className="max-w-6xl mx-auto px-6 space-y-10">
                        <div className="max-w-2xl space-y-2">
                            <p className="text-xs font-semibold text-primary">
                                {t("How It Works", "सुरु गर्न एकदमै सजिलो")}
                            </p>
                            <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground">
                                {t(
                                    "Open your shop in three quick steps.",
                                    "तीन सानो चरणमा पसल सुरु गर्नुहोस्।",
                                )}
                            </h2>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                            {[
                                {
                                    step: "01",
                                    title: t(
                                        "Name your shop",
                                        "पसलको नाम र मुद्रा छान्नुहोस्",
                                    ),
                                    description: t(
                                        "Choose your business type and currency—no long onboarding forms.",
                                        "कुन पसल हो र कुन मुद्रामा कारोबार गर्नुहुन्छ मात्र छान्नुहोस्।",
                                    ),
                                },
                                {
                                    step: "02",
                                    title: t(
                                        "Speak or add your items",
                                        "बोलेर वा टाइप गरेर सामान राख्नुहोस्",
                                    ),
                                    description: t(
                                        "Add products once, then update stock anytime with your voice in Nepali or English.",
                                        "सामान एकपटक राखेपछि नेपाली वा अंग्रेजीमा बोलेरै स्टक घटाउन वा थप्न मिल्छ।",
                                    ),
                                },
                                {
                                    step: "03",
                                    title: t(
                                        "Start taking orders",
                                        "अर्डर र बिल सुरु गर्नुहोस्",
                                    ),
                                    description: t(
                                        "Link WhatsApp when ready, or use your simple counter billing and voice helper right away.",
                                        "चाहे ह्वाट्सएप जोड्नुहोस् वा सिधै काउन्टरको बिल र आवाज सहायक चलाउन थाल्नुहोस्।",
                                    ),
                                },
                            ].map((item) => (
                                <div
                                    key={item.step}
                                    className="bg-card border border-border rounded-xl p-6 space-y-3"
                                >
                                    <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                                        {item.step}
                                    </span>
                                    <h3 className="text-lg font-semibold text-foreground">
                                        {item.title}
                                    </h3>
                                    <p className="text-sm text-muted-foreground leading-relaxed">
                                        {item.description}
                                    </p>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>

                {/* Warm Forest-Emerald Conversion Banner */}
                <section className="pb-16 lg:pb-24 px-6">
                    <div className="max-w-6xl mx-auto bg-primary text-primary-foreground rounded-2xl p-8 md:p-12 flex flex-col md:flex-row md:items-center justify-between gap-8">
                        <div className="space-y-2.5 max-w-xl">
                            <h2 className="text-2xl md:text-3xl font-bold tracking-tight">
                                {t(
                                    "Try running a shop with just your voice.",
                                    "आजै बोलेर पसल चलाउने अनुभव लिनुहोस्।",
                                )}
                            </h2>
                            <p className="text-sm md:text-base text-primary-foreground/85 leading-relaxed">
                                {t(
                                    "Open the demo shop immediately with zero signup, or create your own clean workspace in under a minute.",
                                    "कुनै फारम नभरिनै डेमो पसल खोल्नुहोस्, वा एक मिनेटमै आफ्नै पसल सुरु गर्नुहोस्।",
                                )}
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 shrink-0">
                            <Button
                                size="lg"
                                onClick={handleQuickDemo}
                                disabled={demoLoading}
                                className="h-11 px-6 bg-card text-foreground hover:bg-card/90 font-medium whitespace-nowrap"
                            >
                                {t("Try Live Demo", "डेमो चलाउनुहोस्")}
                            </Button>
                            <Button
                                size="lg"
                                variant="outline"
                                onClick={() =>
                                    setAuthModal({
                                        open: true,
                                        mode: "signup",
                                    })
                                }
                                className="h-11 px-6 border-primary-foreground/30 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground whitespace-nowrap"
                            >
                                {t(
                                    "Create Free Account",
                                    "निःशुल्क खाता बनाउनुहोस्",
                                )}
                            </Button>
                        </div>
                    </div>
                </section>
            </main>

            {/* Quiet Footer */}
            <footer className="border-t border-border bg-card py-10 px-6">
                <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                    <div className="space-y-1">
                        <span className="text-sm font-bold text-foreground">
                            MerchantHQ
                        </span>
                        <p className="text-xs text-muted-foreground">
                            {t(
                                "Simple voice-ready stock, billing, and WhatsApp order management.",
                                "सरल आवाज-सहायता सहित स्टक, बिल र ह्वाट्सएप अर्डर व्यवस्थापन।",
                            )}
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-6 text-xs text-muted-foreground">
                        <a
                            href="#why-choose"
                            className="hover:text-foreground transition-colors"
                        >
                            {t("Features", "विशेषताहरू")}
                        </a>
                        <Link
                            to="/privacy-policy"
                            className="hover:text-foreground transition-colors"
                        >
                            {t("Privacy Policy", "गोपनीयता नीति")}
                        </Link>
                        <Link
                            to="/terms"
                            className="hover:text-foreground transition-colors"
                        >
                            {t("Terms of Service", "सेवाका सर्तहरू")}
                        </Link>
                        <span>&copy; 2026 MerchantHQ</span>
                    </div>
                </div>
            </footer>

            {/* Quick Tour Modal */}
            <AnimatePresence>
                {walkthroughOpen && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[100] flex items-center justify-center bg-foreground/50 backdrop-blur-[2px] p-4"
                        onClick={() => setWalkthroughOpen(false)}
                    >
                        <motion.div
                            initial={{ scale: 0.96, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.96, opacity: 0 }}
                            transition={{ duration: 0.16 }}
                            className="relative w-full max-w-2xl bg-card rounded-2xl border border-border p-6 md:p-8"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <button
                                type="button"
                                onClick={() => setWalkthroughOpen(false)}
                                aria-label="Close tour"
                                className="absolute top-4 right-4 w-8 h-8 rounded-md hover:bg-secondary flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
                            >
                                <X className="w-4 h-4" />
                            </button>
                            <div className="space-y-6">
                                <div>
                                    <h3 className="text-xl font-bold text-foreground">
                                        {t(
                                            "Quick Tour of MerchantHQ",
                                            "MerchantHQ को छोटो झलक",
                                        )}
                                    </h3>
                                    <p className="text-sm text-muted-foreground mt-1">
                                        {t(
                                            "Everything important stays one tap or one spoken sentence away.",
                                            "आवश्यक सबै काम एक ट्याप वा एक वाक्य बोलेर पूरा हुन्छ।",
                                        )}
                                    </p>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {reasons.map((item) => {
                                        const Icon = item.icon;
                                        return (
                                            <div
                                                key={item.id}
                                                className="p-4 rounded-xl border border-border bg-background space-y-1.5"
                                            >
                                                <div className="flex items-center gap-2">
                                                    <Icon className="w-4 h-4 text-primary" />
                                                    <span className="text-sm font-semibold text-foreground">
                                                        {item.label}
                                                    </span>
                                                </div>
                                                <p className="text-xs text-muted-foreground leading-relaxed">
                                                    {item.description}
                                                </p>
                                            </div>
                                        );
                                    })}
                                </div>
                                <div className="flex items-center justify-between pt-3 border-t border-border gap-3">
                                    <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
                                        <CheckCircle2 className="w-4 h-4 text-primary" />
                                        {t(
                                            "Works with Gemini, OpenAI, Groq & OpenRouter",
                                            "धेरै AI मोडेलसँग आफैँ जोडिन्छ",
                                        )}
                                    </span>
                                    <div className="flex items-center gap-2">
                                        <Button
                                            variant="outline"
                                            onClick={() =>
                                                setWalkthroughOpen(false)
                                            }
                                        >
                                            {t("Close", "बन्द गर्नुहोस्")}
                                        </Button>
                                        <Button
                                            className="bg-primary hover:bg-primary/90 text-primary-foreground"
                                            onClick={() => {
                                                setWalkthroughOpen(false);
                                                setAuthModal({
                                                    open: true,
                                                    mode: "signup",
                                                });
                                            }}
                                        >
                                            {t("Get Started", "सुरु गर्नुहोस्")}
                                            <ArrowRight className="w-4 h-4 ml-1.5" />
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            <AuthModal
                open={authModal.open}
                onClose={() => setAuthModal({ ...authModal, open: false })}
                mode={authModal.mode}
                onSuccess={() => navigate("/dashboard")}
            />
        </div>
    );
}
