import { useEffect, useMemo, useState } from "react";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import WhatsAppConnectDialog from "@/components/WhatsAppConnectDialog";
import SocialChannelsDialog from "@/components/SocialChannelsDialog";
import {
    api,
    businessProfileApi,
    socialApi,
    type AiReplyTone,
    type BusinessCategory,
    type BusinessCategoryMeta,
    type BusinessProfile,
    type CurrencyOption,
    type SocialAccount,
    type WorkspaceInitMode,
} from "@/lib/api";
import { useAppLanguage } from "@/lib/i18n";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
    ArrowLeft,
    ArrowRight,
    Check,
    CheckCircle2,
    Clock,
    Globe,
    Loader2,
    MessageCircle,
    Phone,
    Share2,
    Sparkles,
    Store,
    Wallet,
} from "lucide-react";

interface BusinessSetupModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    initialProfile: BusinessProfile;
    categories: BusinessCategoryMeta[];
    currencies: CurrencyOption[];
    onProfileUpdated: (profile: BusinessProfile) => void;
}

const TOTAL_STEPS = 5;

const AI_TONES: Array<{
    id: AiReplyTone;
    label: string;
    description: string;
}> = [
    {
        id: "warm_friendly",
        label: "Warm & Friendly",
        description: "Friendly, polite replies for everyday neighborhood shoppers.",
    },
    {
        id: "professional_concise",
        label: "Short & Professional",
        description: "Quick, direct answers focused on price, stock, and delivery.",
    },
    {
        id: "energetic_sales",
        label: "Helpful & Sales-Focused",
        description: "Upbeat highlights with helpful bundle and offer mentions.",
    },
    {
        id: "editorial_boutique",
        label: "Refined & Boutique",
        description: "Calm, polished voice suited for clothing, beauty, and studios.",
    },
];

export default function BusinessSetupModal({
    open,
    onOpenChange,
    initialProfile,
    categories,
    currencies,
    onProfileUpdated,
}: BusinessSetupModalProps) {
    const { toast } = useToast();
    const { setLang, t } = useAppLanguage();

    const [step, setStep] = useState<number>(
        Math.min(TOTAL_STEPS, Math.max(1, initialProfile.onboarding_step || 1))
    );
    const [saving, setSaving] = useState(false);
    const [skipping, setSkipping] = useState(false);

    // Step 1: Shop identity & language
    const [businessName, setBusinessName] = useState(
        initialProfile.business_name === "My Business"
            ? ""
            : initialProfile.business_name || ""
    );
    const [ownerName, setOwnerName] = useState(initialProfile.owner_name || "");
    const [preferredLanguage, setPreferredLanguage] = useState<"en" | "ne">(
        initialProfile.preferred_language || "en"
    );

    // Step 2: Category, city, currency & starting catalog
    const [businessCategory, setBusinessCategory] = useState<BusinessCategory>(
        initialProfile.business_category || "general_retail"
    );
    const [customCategoryLabel, setCustomCategoryLabel] = useState(
        initialProfile.custom_category_label || ""
    );
    const [location, setLocation] = useState(initialProfile.location || "");
    const [currency, setCurrency] = useState(initialProfile.currency || "NPR");
    const [workspaceMode, setWorkspaceMode] = useState<WorkspaceInitMode>(
        initialProfile.workspace_init_mode ||
            (initialProfile.extracted_offerings?.length > 0
                ? "website_import"
                : "category_template")
    );

    const selectedCategoryMeta = useMemo(
        () => categories.find((c) => c.id === businessCategory) || categories[0],
        [categories, businessCategory]
    );

    // Step 3: Contact phone, hours & delivery rules
    const [businessPhone, setBusinessPhone] = useState(
        initialProfile.business_phone || ""
    );
    const [workingHours, setWorkingHours] = useState(
        initialProfile.working_hours || selectedCategoryMeta?.defaultHours || ""
    );
    const [deliveryPolicy, setDeliveryPolicy] = useState(
        initialProfile.delivery_policy ||
            selectedCategoryMeta?.sampleDeliveryRule ||
            ""
    );
    const [returnRefundPolicy, setReturnRefundPolicy] = useState(
        initialProfile.return_refund_policy || ""
    );

    // Step 4: Payments & AI reply tone
    const [acceptsCod, setAcceptsCod] = useState(
        initialProfile.accepts_cod ?? true
    );
    const [esewaId, setEsewaId] = useState(initialProfile.esewa_id || "");
    const [khaltiId, setKhaltiId] = useState(initialProfile.khalti_id || "");
    const [aiReplyTone, setAiReplyTone] = useState<AiReplyTone>(
        initialProfile.ai_reply_tone || "warm_friendly"
    );

    // Step 5: Connect WhatsApp, social pages & optional website scan
    const [websiteUrl, setWebsiteUrl] = useState(initialProfile.website_url || "");
    const [websiteNotes, setWebsiteNotes] = useState("");
    const [analyzingWebsite, setAnalyzingWebsite] = useState(false);
    const [websiteSummary, setWebsiteSummary] = useState(
        initialProfile.website_summary || ""
    );
    const [brandTone, setBrandTone] = useState(initialProfile.brand_tone || "");
    const [extractedOfferings, setExtractedOfferings] = useState(
        initialProfile.extracted_offerings || []
    );
    const [importOfferingsChecked, setImportOfferingsChecked] = useState(true);
    const [whatsappConnected, setWhatsappConnected] = useState(false);
    const [socialAccounts, setSocialAccounts] = useState<SocialAccount[]>([]);
    const [waDialogOpen, setWaDialogOpen] = useState(false);
    const [socialDialogOpen, setSocialDialogOpen] = useState(false);

    useEffect(() => {
        if (!open) return;
        setStep(Math.min(TOTAL_STEPS, Math.max(1, initialProfile.onboarding_step || 1)));
        setBusinessName(
            initialProfile.business_name === "My Business"
                ? ""
                : initialProfile.business_name || ""
        );
        setOwnerName(initialProfile.owner_name || "");
        setPreferredLanguage(initialProfile.preferred_language || "en");
        setBusinessCategory(initialProfile.business_category || "general_retail");
        setCustomCategoryLabel(initialProfile.custom_category_label || "");
        setLocation(initialProfile.location || "");
        setCurrency(initialProfile.currency || "NPR");
        setBusinessPhone(initialProfile.business_phone || "");
        setWorkingHours(
            initialProfile.working_hours || selectedCategoryMeta?.defaultHours || ""
        );
        setDeliveryPolicy(
            initialProfile.delivery_policy ||
                selectedCategoryMeta?.sampleDeliveryRule ||
                ""
        );
        setReturnRefundPolicy(initialProfile.return_refund_policy || "");
        setAcceptsCod(initialProfile.accepts_cod ?? true);
        setEsewaId(initialProfile.esewa_id || "");
        setKhaltiId(initialProfile.khalti_id || "");
        setAiReplyTone(initialProfile.ai_reply_tone || "warm_friendly");
        setWebsiteUrl(initialProfile.website_url || "");
        setWebsiteSummary(initialProfile.website_summary || "");
        setBrandTone(initialProfile.brand_tone || "");
        setExtractedOfferings(initialProfile.extracted_offerings || []);

        Promise.allSettled([
            api.get("/api/v1/instance_connect"),
            socialApi.listAccounts(),
        ]).then(([waRes, socRes]) => {
            if (waRes.status === "fulfilled") {
                setWhatsappConnected(Boolean(waRes.value.data?.is_connected));
            }
            if (socRes.status === "fulfilled") {
                setSocialAccounts(socRes.value.accounts || []);
            }
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, initialProfile]);

    const handleCategorySelect = (nextCat: BusinessCategory) => {
        const prevMeta = categories.find((c) => c.id === businessCategory);
        const nextMeta = categories.find((c) => c.id === nextCat);
        setBusinessCategory(nextCat);
        if (nextMeta) {
            if (!workingHours || workingHours === prevMeta?.defaultHours) {
                setWorkingHours(nextMeta.defaultHours);
            }
            if (!deliveryPolicy || deliveryPolicy === prevMeta?.sampleDeliveryRule) {
                setDeliveryPolicy(nextMeta.sampleDeliveryRule);
            }
        }
    };

    const handleAnalyzeWebsite = async () => {
        if (!websiteUrl.trim()) {
            toast({
                title: "Enter a website URL",
                description: "Paste your shop website URL first.",
                variant: "destructive",
            });
            return;
        }
        setAnalyzingWebsite(true);
        try {
            const { analysis, profile } = await businessProfileApi.analyzeWebsite(
                websiteUrl.trim(),
                websiteNotes.trim() || undefined
            );
            setWebsiteUrl(analysis.website_url);
            setWebsiteSummary(analysis.summary || "");
            setBrandTone(analysis.brand_tone || "");
            setExtractedOfferings(analysis.offerings || []);
            if (analysis.suggested_business_name && !businessName.trim()) {
                setBusinessName(analysis.suggested_business_name);
            }
            if (analysis.suggested_category) {
                setBusinessCategory(analysis.suggested_category);
            }
            if (analysis.working_hours) setWorkingHours(analysis.working_hours);
            if (analysis.delivery_policy) setDeliveryPolicy(analysis.delivery_policy);
            if (analysis.return_refund_policy)
                setReturnRefundPolicy(analysis.return_refund_policy);
            if (analysis.offerings.length > 0) {
                setWorkspaceMode("website_import");
                setImportOfferingsChecked(true);
            }
            onProfileUpdated(profile);
            toast({
                title: "Website analyzed",
                description: `Found ${analysis.offerings.length} offerings and saved your store details.`,
            });
        } catch (err: unknown) {
            const detail =
                (err as { response?: { data?: { detail?: string } } })?.response?.data
                    ?.detail || "Could not scan that website URL.";
            toast({
                title: "Website scan failed",
                description: detail,
                variant: "destructive",
            });
        } finally {
            setAnalyzingWebsite(false);
        }
    };

    const buildProfilePatch = (
        status: BusinessProfile["onboarding_status"],
        nextStep: number
    ): Partial<BusinessProfile> => ({
        business_name: businessName.trim() || "My Business",
        owner_name: ownerName.trim() || null,
        business_phone: businessPhone.trim() || null,
        preferred_language: preferredLanguage,
        esewa_id: esewaId.trim() || null,
        khalti_id: khaltiId.trim() || null,
        accepts_cod: acceptsCod,
        business_category: businessCategory,
        custom_category_label:
            businessCategory === "other" ? customCategoryLabel.trim() || null : null,
        location: location.trim(),
        currency,
        website_url: websiteUrl.trim() || null,
        website_summary: websiteSummary.trim() || null,
        brand_tone: brandTone.trim() || null,
        ai_reply_tone: aiReplyTone,
        working_hours: workingHours.trim() || null,
        delivery_policy: deliveryPolicy.trim() || null,
        return_refund_policy: returnRefundPolicy.trim() || null,
        extracted_offerings: extractedOfferings,
        onboarding_status: status,
        onboarding_step: nextStep,
    });

    const handleSetupLater = async () => {
        if (skipping || saving) return;
        setSkipping(true);
        try {
            const updated = await businessProfileApi.update(
                buildProfilePatch("skipped", step)
            );
            onProfileUpdated(updated);
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            onOpenChange(false);
            toast({
                title: "Setup saved for later",
                description: "Finish your shop setup anytime from Settings.",
            });
        } catch {
            onOpenChange(false);
        } finally {
            setSkipping(false);
        }
    };

    const handleNextStep = async () => {
        if (step === 1 && !businessName.trim()) {
            toast({
                title: t("Enter your shop name", "पसलको नाम लेख्नुहोस्"),
                description: t(
                    "Tell us your shop name to personalize your workspace.",
                    "तपाईंको ड्यासबोर्ड तयार गर्न पसलको नाम चाहिन्छ।"
                ),
                variant: "destructive",
            });
            return;
        }

        if (step < TOTAL_STEPS) {
            const nextStep = step + 1;
            setSaving(true);
            try {
                const updated = await businessProfileApi.update(
                    buildProfilePatch(
                        initialProfile.onboarding_status === "completed"
                            ? "completed"
                            : "pending",
                        nextStep
                    )
                );
                onProfileUpdated(updated);
            } catch {
                // Allow stepping locally even if background save hiccups
            } finally {
                setSaving(false);
            }
            setStep(nextStep);
            return;
        }

        // Final step: complete profile & apply catalog preference
        setSaving(true);
        try {
            await businessProfileApi.update(
                buildProfilePatch("completed", TOTAL_STEPS)
            );

            const effectiveMode: WorkspaceInitMode =
                extractedOfferings.length > 0 && importOfferingsChecked
                    ? "website_import"
                    : workspaceMode === "website_import"
                      ? "category_template"
                      : workspaceMode;

            const applied = await businessProfileApi.applyWorkspaceMode({
                mode: effectiveMode,
                category: businessCategory,
                offerings:
                    effectiveMode === "website_import" ? extractedOfferings : undefined,
                complete_onboarding: true,
            });

            onProfileUpdated(applied.profile);
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            onOpenChange(false);
            toast({
                title: t("Your shop is ready!", "तपाईंको पसल तयार भयो!"),
                description:
                    applied.inventory.length > 0
                        ? `${applied.profile.business_name} is set up with ${applied.inventory.length} items.`
                        : `${applied.profile.business_name} is ready — add products by voice or camera anytime.`,
            });
        } catch (err: unknown) {
            const detail =
                (err as { response?: { data?: { detail?: string } } })?.response?.data
                    ?.detail || "Could not finish shop setup.";
            toast({
                title: "Save failed",
                description: detail,
                variant: "destructive",
            });
        } finally {
            setSaving(false);
        }
    };

    const stepHeading: Record<number, { title: string; subtitle: string }> = {
        1: {
            title: t("Welcome! Name your shop", "स्वागत छ! पसलको नाम राख्नुहोस्"),
            subtitle: t(
                "Quick 1-minute setup so your AI assistant speaks your language.",
                "तपाईंको AI सहायक तयार गर्न १ मिनेटको सजिलो सेटअप।"
            ),
        },
        2: {
            title: t("What do you sell & where?", "के बेच्नुहुन्छ र कहाँ छ?"),
            subtitle: t(
                "We tailor your starting stock, units, and currency to your shop.",
                "तपाईंको पसल अनुसार सामान, एकाइ र मुद्रा मिलाउँछौं।"
            ),
        },
        3: {
            title: t("Phone, delivery & hours", "फोन, डेलिभरी र समय"),
            subtitle: t(
                "Customers see these details automatically when placing orders.",
                "अर्डर गर्दा ग्राहकलाई यी जानकारी स्वत: देखिन्छन्।"
            ),
        },
        4: {
            title: t("Payments & AI reply style", "भुक्तानी र AI शैली"),
            subtitle: t(
                "Add eSewa, Khalti, or Cash on Delivery — change anytime later.",
                "eSewa, Khalti वा क्यास अन डेलिभरी थप्नुहोस्।"
            ),
        },
        5: {
            title: t("Connect WhatsApp & channels", "ह्वाट्सएप र च्यानल जोड्नुहोस्"),
            subtitle: t(
                "Optional — connect now to auto-reply and post photos, or finish right away.",
                "ऐच्छिक — अहिले जोड्नुहोस् वा पछि Settings बाट जोड्नुहोस्।"
            ),
        },
    };

    return (
        <>
            <Dialog
                open={open}
                onOpenChange={(nextOpen) => {
                    if (!nextOpen) {
                        void handleSetupLater();
                    }
                }}
            >
                <DialogContent className="sm:max-w-xl w-[calc(100vw-1.5rem)] max-h-[90dvh] overflow-y-auto bg-white border-slate-200 p-0 rounded-2xl">
                    {/* Header with crisp 5-step bar */}
                    <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-100">
                        <div className="flex items-start justify-between gap-3 pr-6">
                            <DialogHeader className="space-y-1 text-left">
                                <p className="text-xs font-medium text-emerald-700 tabular-nums">
                                    Step {step} of {TOTAL_STEPS} · {t("Shop Setup", "पसल सेटअप")}
                                </p>
                                <DialogTitle className="text-xl font-bold tracking-tight text-slate-900">
                                    {stepHeading[step]?.title}
                                </DialogTitle>
                                <DialogDescription className="text-sm text-slate-500">
                                    {stepHeading[step]?.subtitle}
                                </DialogDescription>
                            </DialogHeader>
                        </div>

                        <div className="grid grid-cols-5 gap-1.5 mt-4">
                            {[1, 2, 3, 4, 5].map((idx) => (
                                <div
                                    key={idx}
                                    className={cn(
                                        "h-1.5 rounded-full transition-colors",
                                        idx <= step ? "bg-emerald-600" : "bg-slate-200"
                                    )}
                                />
                            ))}
                        </div>
                    </div>

                    {/* Step Content */}
                    <div className="px-5 sm:px-6 py-5 space-y-4">
                        {step === 1 && (
                            <div className="space-y-4">
                                <div className="space-y-1.5">
                                    <Label htmlFor="setup-biz-name" className="flex items-center gap-1.5">
                                        <Store className="w-3.5 h-3.5 text-slate-400" />
                                        {t("Shop / Business Name", "पसलको नाम")} *
                                    </Label>
                                    <Input
                                        id="setup-biz-name"
                                        autoFocus
                                        value={businessName}
                                        onChange={(e) => setBusinessName(e.target.value)}
                                        placeholder="e.g., Sita Kirana Store or Peak Roast Cafe"
                                        className="h-11 text-base"
                                    />
                                </div>

                                <div className="space-y-1.5">
                                    <Label htmlFor="setup-owner-name">
                                        {t("Your Name", "तपाईंको नाम")}
                                    </Label>
                                    <Input
                                        id="setup-owner-name"
                                        value={ownerName}
                                        onChange={(e) => setOwnerName(e.target.value)}
                                        placeholder="e.g., Sita Shrestha"
                                        className="h-11"
                                    />
                                </div>

                                <div className="space-y-2 pt-1">
                                    <Label>{t("Preferred App & Voice Language", "भाषा छान्नुहोस्")}</Label>
                                    <div className="grid grid-cols-2 gap-2.5">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setPreferredLanguage("en");
                                                setLang("en");
                                            }}
                                            className={cn(
                                                "h-12 rounded-xl border px-4 text-sm font-medium flex items-center justify-between transition-colors",
                                                preferredLanguage === "en"
                                                    ? "border-emerald-600 bg-emerald-50/60 text-emerald-900"
                                                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                                            )}
                                        >
                                            <span>English</span>
                                            {preferredLanguage === "en" && (
                                                <Check className="w-4 h-4 text-emerald-700" />
                                            )}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setPreferredLanguage("ne");
                                                setLang("ne");
                                            }}
                                            className={cn(
                                                "h-12 rounded-xl border px-4 text-sm font-medium flex items-center justify-between transition-colors",
                                                preferredLanguage === "ne"
                                                    ? "border-emerald-600 bg-emerald-50/60 text-emerald-900"
                                                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                                            )}
                                        >
                                            <span>नेपाली</span>
                                            {preferredLanguage === "ne" && (
                                                <Check className="w-4 h-4 text-emerald-700" />
                                            )}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}

                        {step === 2 && (
                            <div className="space-y-4">
                                <div className="space-y-2">
                                    <Label>{t("Shop Type", "पसलको प्रकार")}</Label>
                                    <div className="grid grid-cols-2 gap-2">
                                        {categories.map((cat) => {
                                            const active = businessCategory === cat.id;
                                            return (
                                                <button
                                                    key={cat.id}
                                                    type="button"
                                                    onClick={() => handleCategorySelect(cat.id)}
                                                    className={cn(
                                                        "rounded-xl border p-3 text-left transition-colors",
                                                        active
                                                            ? "border-emerald-600 bg-emerald-50/60"
                                                            : "border-slate-200 hover:border-slate-300 bg-white"
                                                    )}
                                                >
                                                    <div className="flex items-center justify-between gap-1.5">
                                                        <span className="text-sm font-medium text-slate-900 truncate">
                                                            {cat.shortLabel}
                                                        </span>
                                                        {active && (
                                                            <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                                        )}
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                    {businessCategory === "other" && (
                                        <Input
                                            value={customCategoryLabel}
                                            onChange={(e) => setCustomCategoryLabel(e.target.value)}
                                            placeholder="Describe your shop (e.g., Pet Care, Bookstore)"
                                        />
                                    )}
                                </div>

                                <div className="grid sm:grid-cols-2 gap-3">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="setup-location">
                                            {t("City / Area", "शहर / ठाउँ")}
                                        </Label>
                                        <Input
                                            id="setup-location"
                                            value={location}
                                            onChange={(e) => setLocation(e.target.value)}
                                            placeholder="e.g., Baneshwor, Kathmandu"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="setup-currency">
                                            {t("Currency", "मुद्रा")}
                                        </Label>
                                        <Select value={currency} onValueChange={setCurrency}>
                                            <SelectTrigger id="setup-currency">
                                                <SelectValue placeholder="Select currency" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {currencies.map((cur) => (
                                                    <SelectItem key={cur.code} value={cur.code}>
                                                        {cur.label}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <Label>{t("Starting Stock List", "सुरुवाती सामान सूची")}</Label>
                                    <div className="grid sm:grid-cols-2 gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setWorkspaceMode("category_template")}
                                            className={cn(
                                                "rounded-xl border p-3 text-left transition-colors",
                                                workspaceMode !== "blank"
                                                    ? "border-emerald-600 bg-emerald-50/60"
                                                    : "border-slate-200 bg-white"
                                            )}
                                        >
                                            <p className="text-sm font-medium text-slate-900">
                                                {t("Add sample items", "नमुना सामान थप्नुहोस्")}
                                            </p>
                                            <p className="text-xs text-slate-500 mt-0.5">
                                                Quick start for {selectedCategoryMeta?.shortLabel}
                                            </p>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setWorkspaceMode("blank")}
                                            className={cn(
                                                "rounded-xl border p-3 text-left transition-colors",
                                                workspaceMode === "blank"
                                                    ? "border-emerald-600 bg-emerald-50/60"
                                                    : "border-slate-200 bg-white"
                                            )}
                                        >
                                            <p className="text-sm font-medium text-slate-900">
                                                {t("Start empty", "खाली बाट सुरु गर्नुहोस्")}
                                            </p>
                                            <p className="text-xs text-slate-500 mt-0.5">
                                                Add items by voice or camera
                                            </p>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}

                        {step === 3 && (
                            <div className="space-y-4">
                                <div className="grid sm:grid-cols-2 gap-3">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="setup-phone" className="flex items-center gap-1.5">
                                            <Phone className="w-3.5 h-3.5 text-slate-400" />
                                            {t("Shop Phone / WhatsApp", "फोन / ह्वाट्सएप नम्बर")}
                                        </Label>
                                        <Input
                                            id="setup-phone"
                                            value={businessPhone}
                                            onChange={(e) => setBusinessPhone(e.target.value)}
                                            placeholder="+9779841000000"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="setup-hours" className="flex items-center gap-1.5">
                                            <Clock className="w-3.5 h-3.5 text-slate-400" />
                                            {t("Opening Hours", "खुल्ने समय")}
                                        </Label>
                                        <Input
                                            id="setup-hours"
                                            value={workingHours}
                                            onChange={(e) => setWorkingHours(e.target.value)}
                                            placeholder="e.g., 7:00 AM – 9:00 PM Daily"
                                        />
                                    </div>
                                </div>

                                <div className="space-y-1.5">
                                    <Label htmlFor="setup-delivery">
                                        {t("Delivery / Pickup Info", "डेलिभरी जानकारी")}
                                    </Label>
                                    <Textarea
                                        id="setup-delivery"
                                        rows={2}
                                        value={deliveryPolicy}
                                        onChange={(e) => setDeliveryPolicy(e.target.value)}
                                        placeholder={`e.g., Free local delivery over ${currency || "NPR"} 1,000; 45–60 min delivery.`}
                                    />
                                </div>

                                <div className="space-y-1.5">
                                    <Label htmlFor="setup-returns">
                                        {t("Exchange / Return Policy (optional)", "फिर्ता नीति (ऐच्छिक)")}
                                    </Label>
                                    <Input
                                        id="setup-returns"
                                        value={returnRefundPolicy}
                                        onChange={(e) => setReturnRefundPolicy(e.target.value)}
                                        placeholder="e.g., Same-day exchange for damaged items"
                                    />
                                </div>
                            </div>
                        )}

                        {step === 4 && (
                            <div className="space-y-4">
                                <div className="rounded-xl border border-slate-200 p-3.5 space-y-3 bg-slate-50/50">
                                    <div className="flex items-center justify-between gap-3">
                                        <div className="flex items-center gap-2">
                                            <Wallet className="w-4 h-4 text-emerald-700" />
                                            <div>
                                                <p className="text-sm font-medium text-slate-900">
                                                    {t("Cash on Delivery (COD)", "क्यास अन डेलिभरी")}
                                                </p>
                                                <p className="text-xs text-slate-500">
                                                    Let customers pay in cash on arrival
                                                </p>
                                            </div>
                                        </div>
                                        <Switch
                                            aria-label="Accept Cash on Delivery"
                                            checked={acceptsCod}
                                            onCheckedChange={setAcceptsCod}
                                        />
                                    </div>

                                    <div className="grid sm:grid-cols-2 gap-3 pt-1">
                                        <div className="space-y-1">
                                            <Label htmlFor="setup-esewa" className="text-xs">
                                                eSewa ID / Phone (optional)
                                            </Label>
                                            <Input
                                                id="setup-esewa"
                                                value={esewaId}
                                                onChange={(e) => setEsewaId(e.target.value)}
                                                placeholder="98XXXXXXXX"
                                                className="bg-white h-9"
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <Label htmlFor="setup-khalti" className="text-xs">
                                                Khalti ID / Phone (optional)
                                            </Label>
                                            <Input
                                                id="setup-khalti"
                                                value={khaltiId}
                                                onChange={(e) => setKhaltiId(e.target.value)}
                                                placeholder="98XXXXXXXX"
                                                className="bg-white h-9"
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <Label>{t("Customer AI Reply Style", "AI उत्तरको शैली")}</Label>
                                    <div className="grid sm:grid-cols-2 gap-2">
                                        {AI_TONES.map((tone) => {
                                            const active = aiReplyTone === tone.id;
                                            return (
                                                <button
                                                    key={tone.id}
                                                    type="button"
                                                    onClick={() => setAiReplyTone(tone.id)}
                                                    className={cn(
                                                        "rounded-xl border p-3 text-left transition-colors",
                                                        active
                                                            ? "border-emerald-600 bg-emerald-50/60"
                                                            : "border-slate-200 hover:border-slate-300 bg-white"
                                                    )}
                                                >
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="text-sm font-medium text-slate-900">
                                                            {tone.label}
                                                        </span>
                                                        {active && (
                                                            <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                                                        )}
                                                    </div>
                                                    <p className="text-xs text-slate-500 mt-1">
                                                        {tone.description}
                                                    </p>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        )}

                        {step === 5 && (
                            <div className="space-y-3">
                                <div className="rounded-xl border border-slate-200 p-3.5 flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center shrink-0">
                                            <MessageCircle className="w-5 h-5 text-emerald-700" />
                                        </div>
                                        <div className="min-w-0">
                                            <p className="font-semibold text-slate-900 text-sm">
                                                WhatsApp AI &amp; Photo Posts
                                            </p>
                                            <p className="text-xs text-slate-500 truncate">
                                                {whatsappConnected
                                                    ? "Connected · ready to take orders & send photos"
                                                    : "Link your WhatsApp number by QR or API"}
                                            </p>
                                        </div>
                                    </div>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setWaDialogOpen(true)}
                                    >
                                        {whatsappConnected ? "Manage" : "Connect"}
                                    </Button>
                                </div>

                                <div className="rounded-xl border border-slate-200 p-3.5 flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center shrink-0">
                                            <Share2 className="w-5 h-5 text-emerald-700" />
                                        </div>
                                        <div className="min-w-0">
                                            <p className="font-semibold text-slate-900 text-sm">
                                                Social Pages (Optional)
                                            </p>
                                            <p className="text-xs text-slate-500 truncate">
                                                {socialAccounts.length > 0
                                                    ? `${socialAccounts.length} page${socialAccounts.length === 1 ? "" : "s"} connected`
                                                    : "Facebook, Instagram, LinkedIn, or Telegram"}
                                            </p>
                                        </div>
                                    </div>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setSocialDialogOpen(true)}
                                    >
                                        {socialAccounts.length > 0 ? "Manage" : "Connect"}
                                    </Button>
                                </div>

                                {/* Optional quick website import */}
                                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                                    <Label htmlFor="setup-website-url" className="text-xs font-medium text-slate-700">
                                        Have a website? AI can import your products (optional)
                                    </Label>
                                    <div className="flex gap-2">
                                        <div className="relative flex-1">
                                            <Globe className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                            <Input
                                                id="setup-website-url"
                                                value={websiteUrl}
                                                onChange={(e) => setWebsiteUrl(e.target.value)}
                                                placeholder="https://yourshop.com"
                                                className="pl-9 bg-white h-9 text-sm"
                                            />
                                        </div>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            onClick={handleAnalyzeWebsite}
                                            disabled={analyzingWebsite}
                                            className="h-9 gap-1.5 shrink-0 bg-white"
                                        >
                                            {analyzingWebsite ? (
                                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : (
                                                <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                                            )}
                                            Scan
                                        </Button>
                                    </div>

                                    {extractedOfferings.length > 0 && (
                                        <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                                            <span className="flex items-center gap-1.5 text-emerald-800 font-medium">
                                                <CheckCircle2 className="w-3.5 h-3.5" />
                                                {extractedOfferings.length} offerings ready to import
                                            </span>
                                            <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
                                                <Checkbox
                                                    checked={importOfferingsChecked}
                                                    onCheckedChange={(c) =>
                                                        setImportOfferingsChecked(Boolean(c))
                                                    }
                                                />
                                                Import
                                            </label>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Footer Controls */}
                    <div className="px-5 sm:px-6 py-4 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                            {step > 1 && (
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={saving || skipping}
                                    onClick={() => setStep((s) => Math.max(1, s - 1))}
                                >
                                    <ArrowLeft className="w-4 h-4 mr-1" />
                                    Back
                                </Button>
                            )}
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={saving || skipping}
                                onClick={handleSetupLater}
                                className="text-slate-600"
                            >
                                {skipping ? "Saving..." : "Skip for now"}
                            </Button>
                        </div>

                        <Button
                            type="button"
                            onClick={handleNextStep}
                            disabled={saving || skipping || analyzingWebsite}
                            className="gap-1.5 h-10 px-5"
                        >
                            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                            {step < TOTAL_STEPS ? (
                                <>
                                    Continue
                                    <ArrowRight className="w-4 h-4" />
                                </>
                            ) : (
                                <>
                                    Finish Setup
                                    <Check className="w-4 h-4" />
                                </>
                            )}
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>

            <WhatsAppConnectDialog
                open={waDialogOpen}
                onOpenChange={setWaDialogOpen}
                onStatusChange={setWhatsappConnected}
            />

            <SocialChannelsDialog
                open={socialDialogOpen}
                onOpenChange={setSocialDialogOpen}
                onAccountsUpdated={setSocialAccounts}
            />
        </>
    );
}
