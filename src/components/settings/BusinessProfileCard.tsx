import { useCallback, useEffect, useState } from "react";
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
import {
    businessProfileApi,
    type AiReplyTone,
    type BusinessCategory,
    type BusinessCategoryMeta,
    type BusinessProfile,
    type CurrencyOption,
    type ServiceLevelInsight,
    type ServiceLevelPreset,
    type ServiceLevelTier,
} from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import {
    ArrowUpRight,
    Building2,
    CheckCircle2,
    Globe,
    Loader2,
    Sparkles,
    Truck,
    Wand2,
} from "lucide-react";

const AI_TONE_OPTIONS: Array<{ value: AiReplyTone; label: string }> = [
    { value: "warm_friendly", label: "Warm & Friendly" },
    { value: "professional_concise", label: "Professional & Concise" },
    { value: "energetic_sales", label: "Energetic & Sales-Focused" },
    { value: "editorial_boutique", label: "Editorial & Boutique" },
];

export default function BusinessProfileCard() {
    const { toast } = useToast();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [analyzing, setAnalyzing] = useState(false);
    const [applyingMode, setApplyingMode] = useState(false);

    const [profile, setProfile] = useState<BusinessProfile | null>(null);
    const [categories, setCategories] = useState<BusinessCategoryMeta[]>([]);
    const [currencies, setCurrencies] = useState<CurrencyOption[]>([]);

    const [businessName, setBusinessName] = useState("");
    const [category, setCategory] = useState<BusinessCategory>("general_retail");
    const [customCategory, setCustomCategory] = useState("");
    const [location, setLocation] = useState("");
    const [currency, setCurrency] = useState("NPR");
    const [websiteUrl, setWebsiteUrl] = useState("");
    const [websiteSummary, setWebsiteSummary] = useState("");
    const [brandTone, setBrandTone] = useState("");
    const [workingHours, setWorkingHours] = useState("");
    const [deliveryPolicy, setDeliveryPolicy] = useState("");
    const [returnPolicy, setReturnPolicy] = useState("");
    const [aiTone, setAiTone] = useState<AiReplyTone>("warm_friendly");
    const [serviceTier, setServiceTier] = useState<ServiceLevelTier>("express");
    const [serviceCities, setServiceCities] = useState("");
    const [localEta, setLocalEta] = useState("45–60 minutes");
    const [outstationEta, setOutstationEta] = useState("1–2 business days via courier");
    const [freeDeliveryMin, setFreeDeliveryMin] = useState("");
    const [autoSaveLocation, setAutoSaveLocation] = useState(true);
    const [pickupEnabled, setPickupEnabled] = useState(true);
    const [serviceInsight, setServiceInsight] = useState<ServiceLevelInsight | null>(null);
    const [servicePresets, setServicePresets] = useState<Record<
        ServiceLevelTier,
        ServiceLevelPreset
    > | null>(null);
    const [upgradingService, setUpgradingService] = useState(false);

    const loadProfile = useCallback(async () => {
        try {
            const data = await businessProfileApi.get();
            setProfile(data.profile);
            setCategories(data.categories);
            setCurrencies(data.currencies);
            if (data.service_level_insight) setServiceInsight(data.service_level_insight);
            if (data.service_level_presets) setServicePresets(data.service_level_presets);
            setBusinessName(data.profile.business_name || "");
            setCategory(data.profile.business_category || "general_retail");
            setCustomCategory(data.profile.custom_category_label || "");
            setLocation(data.profile.location || "");
            setCurrency(data.profile.currency || "NPR");
            setWebsiteUrl(data.profile.website_url || "");
            setWebsiteSummary(data.profile.website_summary || "");
            setBrandTone(data.profile.brand_tone || "");
            setWorkingHours(data.profile.working_hours || "");
            setDeliveryPolicy(data.profile.delivery_policy || "");
            setReturnPolicy(data.profile.return_refund_policy || "");
            setAiTone(data.profile.ai_reply_tone || "warm_friendly");
            const sl = data.profile.service_level;
            if (sl) {
                setServiceTier(sl.tier || "express");
                setServiceCities((sl.service_cities || []).join(", "));
                setLocalEta(sl.delivery_eta_local || "45–60 minutes");
                setOutstationEta(
                    sl.delivery_eta_outstation || "1–2 business days via courier"
                );
                setFreeDeliveryMin(
                    sl.free_delivery_min_npr ? String(sl.free_delivery_min_npr) : ""
                );
                setAutoSaveLocation(sl.auto_save_customer_location !== false);
                setPickupEnabled(sl.pickup_enabled !== false);
            }
        } catch {
            // Silent ignore if transient error
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadProfile();
        const refreshHandler = () => loadProfile();
        window.addEventListener("merchanthq:workspace-updated", refreshHandler);
        return () =>
            window.removeEventListener(
                "merchanthq:workspace-updated",
                refreshHandler
            );
    }, [loadProfile]);

    const handleUpgradeService = async (nextTier: ServiceLevelTier) => {
        setUpgradingService(true);
        try {
            const res = await businessProfileApi.upgradeServiceLevel({
                tier: nextTier,
                add_cities: serviceInsight?.out_of_area_cities_requested || [],
                sync_delivery_policy: true,
            });
            setProfile(res.profile);
            setServiceInsight(res.service_level_insight);
            if (res.profile.delivery_policy) {
                setDeliveryPolicy(res.profile.delivery_policy);
            }
            if (res.profile.service_level) {
                setServiceTier(res.profile.service_level.tier);
                setServiceCities(res.profile.service_level.service_cities.join(", "));
                setLocalEta(res.profile.service_level.delivery_eta_local);
                setOutstationEta(res.profile.service_level.delivery_eta_outstation);
                setFreeDeliveryMin(
                    res.profile.service_level.free_delivery_min_npr
                        ? String(res.profile.service_level.free_delivery_min_npr)
                        : ""
                );
            }
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: `Service level upgraded to ${res.service_level_insight.current_label}`,
                description:
                    "WhatsApp AI and Storefront now accept and remember customer addresses across your updated coverage.",
            });
        } catch {
            toast({
                title: "Service upgrade failed",
                variant: "destructive",
            });
        } finally {
            setUpgradingService(false);
        }
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            const parsedCities = serviceCities
                .split(",")
                .map((c) => c.trim())
                .filter(Boolean);
            const parsedFreeMin = Number(freeDeliveryMin.trim());
            const updated = await businessProfileApi.update({
                business_name: businessName.trim() || "My Business",
                business_category: category,
                custom_category_label:
                    category === "other" ? customCategory.trim() || null : null,
                location: location.trim(),
                currency,
                website_url: websiteUrl.trim() || null,
                website_summary: websiteSummary.trim() || null,
                brand_tone: brandTone.trim() || null,
                working_hours: workingHours.trim() || null,
                delivery_policy: deliveryPolicy.trim() || null,
                return_refund_policy: returnPolicy.trim() || null,
                ai_reply_tone: aiTone,
                service_level: {
                    tier: serviceTier,
                    coverage_scope:
                        serviceTier === "priority_nationwide"
                            ? "nationwide"
                            : serviceTier === "express"
                              ? "metro_valley"
                              : "local_only",
                    service_cities: parsedCities,
                    delivery_eta_local: localEta.trim() || "45–60 minutes",
                    delivery_eta_outstation:
                        outstationEta.trim() || "1–2 business days via courier",
                    free_delivery_min_npr:
                        Number.isFinite(parsedFreeMin) && parsedFreeMin > 0
                            ? Math.round(parsedFreeMin)
                            : null,
                    pickup_enabled: pickupEnabled,
                    auto_save_customer_location: autoSaveLocation,
                },
                onboarding_status: "completed",
            });
            setProfile(updated);
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: "Business profile updated",
                description:
                    "AI Advisor, WhatsApp replies, and Marketing copy now use your latest business details.",
            });
        } catch {
            toast({
                title: "Save failed",
                description: "Could not save business profile.",
                variant: "destructive",
            });
        } finally {
            setSaving(false);
        }
    };

    const handleAnalyzeWebsite = async () => {
        if (!websiteUrl.trim()) {
            toast({
                title: "Enter a website URL",
                description: "Paste your public business website URL to scan.",
                variant: "destructive",
            });
            return;
        }
        setAnalyzing(true);
        try {
            const { analysis, profile: updated } =
                await businessProfileApi.analyzeWebsite(websiteUrl.trim());
            setProfile(updated);
            setWebsiteUrl(analysis.website_url);
            setWebsiteSummary(analysis.summary || "");
            setBrandTone(analysis.brand_tone || "");
            if (analysis.working_hours) setWorkingHours(analysis.working_hours);
            if (analysis.delivery_policy)
                setDeliveryPolicy(analysis.delivery_policy);
            if (analysis.return_refund_policy)
                setReturnPolicy(analysis.return_refund_policy);
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: "Website AI scan complete",
                description: `Extracted summary, brand tone, policies, and ${analysis.offerings.length} offerings.`,
            });
        } catch (err: unknown) {
            const detail =
                (err as { response?: { data?: { detail?: string } } })?.response
                    ?.data?.detail || "Could not scan website URL.";
            toast({
                title: "Website scan failed",
                description: detail,
                variant: "destructive",
            });
        } finally {
            setAnalyzing(false);
        }
    };

    const handleImportWebsiteOfferings = async () => {
        if (!profile?.extracted_offerings?.length) return;
        setApplyingMode(true);
        try {
            const res = await businessProfileApi.applyWorkspaceMode({
                mode: "website_import",
                category,
                offerings: profile.extracted_offerings,
                complete_onboarding: true,
            });
            setProfile(res.profile);
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: "Catalog imported from website",
                description: `Loaded ${res.inventory.length} offerings into your Inventory catalog.`,
            });
        } catch {
            toast({
                title: "Import failed",
                description: "Could not import website offerings into catalog.",
                variant: "destructive",
            });
        } finally {
            setApplyingMode(false);
        }
    };

    if (loading) {
        return (
            <div className="rounded-xl bg-white border border-slate-200/80 p-6 flex items-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading business intelligence profile...
            </div>
        );
    }

    return (
        <form
            onSubmit={handleSave}
            className="rounded-xl bg-white border border-slate-200/80 p-6 space-y-5"
        >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                    <Building2 className="w-4 h-4 text-primary" />
                    <div>
                        <h2 className="text-base font-semibold text-slate-900">
                            Business Intelligence &amp; Website AI
                        </h2>
                        <p className="text-xs text-slate-500">
                            Adapts Merchant Chat, WhatsApp Sales AI, currency, and Marketing posters to your business.
                        </p>
                    </div>
                </div>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                        window.dispatchEvent(
                            new CustomEvent("merchanthq:open-business-setup")
                        )
                    }
                    className="gap-1.5 self-start sm:self-auto"
                >
                    <Wand2 className="w-3.5 h-3.5" />
                    Guided Setup Wizard
                </Button>
            </div>

            {/* Identity & Region */}
            <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                    <Label htmlFor="bp-name">Business Name</Label>
                    <Input
                        id="bp-name"
                        value={businessName}
                        onChange={(e) => setBusinessName(e.target.value)}
                        placeholder="Your business name"
                    />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="bp-category">Business Category</Label>
                    <Select
                        value={category}
                        onValueChange={(v) => setCategory(v as BusinessCategory)}
                    >
                        <SelectTrigger id="bp-category">
                            <SelectValue placeholder="Choose business category" />
                        </SelectTrigger>
                        <SelectContent>
                            {categories.map((cat) => (
                                <SelectItem key={cat.id} value={cat.id}>
                                    {cat.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>

                {category === "other" && (
                    <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor="bp-custom-cat">Custom Business Type</Label>
                        <Input
                            id="bp-custom-cat"
                            value={customCategory}
                            onChange={(e) => setCustomCategory(e.target.value)}
                            placeholder="e.g., Fitness Coaching, Hardware Supply"
                        />
                    </div>
                )}

                <div className="space-y-1.5">
                    <Label htmlFor="bp-location">Location / Region</Label>
                    <Input
                        id="bp-location"
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        placeholder="e.g., Kathmandu, Nepal or Online"
                    />
                </div>

                <div className="space-y-1.5">
                    <Label htmlFor="bp-currency">Currency</Label>
                    <Select value={currency} onValueChange={setCurrency}>
                        <SelectTrigger id="bp-currency">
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

            {/* Website URL & AI Scan */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <Label htmlFor="bp-website" className="text-sm font-medium text-slate-900">
                        Website URL for AI Learning
                    </Label>
                    {profile?.last_website_analyzed_at && (
                        <span className="text-xs text-emerald-700 flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Scanned{" "}
                            {new Date(profile.last_website_analyzed_at).toLocaleDateString()}
                        </span>
                    )}
                </div>
                <div className="flex gap-2">
                    <div className="relative flex-1">
                        <Globe className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <Input
                            id="bp-website"
                            value={websiteUrl}
                            onChange={(e) => setWebsiteUrl(e.target.value)}
                            placeholder="https://yourbusiness.com"
                            className="pl-9 bg-white"
                        />
                    </div>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={analyzing}
                        onClick={handleAnalyzeWebsite}
                        className="bg-white shrink-0 gap-1.5"
                    >
                        {analyzing ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                            <Sparkles className="w-4 h-4 text-emerald-700" />
                        )}
                        {analyzing ? "Analyzing..." : "Analyze Website"}
                    </Button>
                </div>

                {profile?.extracted_offerings && profile.extracted_offerings.length > 0 && (
                    <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
                        <span>
                            {profile.extracted_offerings.length} offerings extracted from your website.
                        </span>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={applyingMode}
                            onClick={handleImportWebsiteOfferings}
                            className="h-7 text-xs bg-white self-start sm:self-auto"
                        >
                            {applyingMode ? "Importing..." : "Sync Offerings to Inventory"}
                        </Button>
                    </div>
                )}
            </div>

            {/* Learned Context & Policies */}
            <div className="space-y-4">
                <div className="space-y-1.5">
                    <Label htmlFor="bp-summary">AI Business Summary</Label>
                    <Textarea
                        id="bp-summary"
                        rows={2}
                        value={websiteSummary}
                        onChange={(e) => setWebsiteSummary(e.target.value)}
                        placeholder="Short overview of what your business sells, target customers, and unique value."
                    />
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                        <Label htmlFor="bp-brand-tone">Brand Voice (from Website)</Label>
                        <Input
                            id="bp-brand-tone"
                            value={brandTone}
                            onChange={(e) => setBrandTone(e.target.value)}
                            placeholder="e.g., Friendly, craft-focused, clear"
                        />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="bp-ai-tone">AI Reply Tone</Label>
                        <Select
                            value={aiTone}
                            onValueChange={(v) => setAiTone(v as AiReplyTone)}
                        >
                            <SelectTrigger id="bp-ai-tone">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {AI_TONE_OPTIONS.map((t) => (
                                    <SelectItem key={t.value} value={t.value}>
                                        {t.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="bp-hours">Operating Hours</Label>
                        <Input
                            id="bp-hours"
                            value={workingHours}
                            onChange={(e) => setWorkingHours(e.target.value)}
                            placeholder="e.g., 9:00 AM – 8:00 PM Daily"
                        />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="bp-returns">Return / Refund Policy</Label>
                        <Input
                            id="bp-returns"
                            value={returnPolicy}
                            onChange={(e) => setReturnPolicy(e.target.value)}
                            placeholder="e.g., 7-day easy exchange"
                        />
                    </div>
                </div>

                <div className="space-y-1.5">
                    <Label htmlFor="bp-delivery">Delivery / Fulfillment Policy</Label>
                    <Textarea
                        id="bp-delivery"
                        rows={2}
                        value={deliveryPolicy}
                        onChange={(e) => setDeliveryPolicy(e.target.value)}
                        placeholder="Delivery speed, fees, pickup options, or service coverage."
                    />
                </div>

                {/* Service Level & Saved Location Memory */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <Truck className="w-4 h-4 text-emerald-700" />
                            <div>
                                <h3 className="text-sm font-semibold text-slate-900">
                                    Service Level &amp; Delivery Coverage
                                </h3>
                                <p className="text-xs text-slate-500">
                                    Save customer locations after one message and control covered cities &amp; SLAs.
                                </p>
                            </div>
                        </div>
                        {serviceInsight?.next_recommended_tier && (
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={upgradingService}
                                onClick={() =>
                                    handleUpgradeService(
                                        serviceInsight.next_recommended_tier!
                                    )
                                }
                                className="bg-white border-emerald-300 text-emerald-800 hover:bg-emerald-50 h-8 text-xs self-start sm:self-auto"
                            >
                                {upgradingService ? (
                                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                ) : (
                                    <ArrowUpRight className="w-3.5 h-3.5 mr-1.5" />
                                )}
                                Upgrade to {serviceInsight.next_tier_label}
                            </Button>
                        )}
                    </div>

                    <div className="grid sm:grid-cols-3 gap-2">
                        {(["standard", "express", "priority_nationwide"] as const).map(
                            (t) => {
                                const p = servicePresets?.[t];
                                const label =
                                    p?.label ||
                                    (t === "standard"
                                        ? "Standard Local"
                                        : t === "express"
                                          ? "Express Metro"
                                          : "Priority Nationwide");
                                return (
                                    <button
                                        key={t}
                                        type="button"
                                        onClick={() => {
                                            setServiceTier(t);
                                            if (p) {
                                                setServiceCities(
                                                    p.default_cities.join(", ")
                                                );
                                                setLocalEta(p.delivery_eta_local);
                                                setOutstationEta(
                                                    p.delivery_eta_outstation
                                                );
                                            }
                                        }}
                                        className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                                            serviceTier === t
                                                ? "border-emerald-600 bg-white text-slate-900 font-semibold"
                                                : "border-slate-200 bg-white/60 text-slate-600 hover:bg-white"
                                        }`}
                                    >
                                        {label}
                                    </button>
                                );
                            }
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="bp-service-cities" className="text-xs">
                            Covered Delivery Cities
                        </Label>
                        <Input
                            id="bp-service-cities"
                            value={serviceCities}
                            onChange={(e) => setServiceCities(e.target.value)}
                            placeholder="Kathmandu, Lalitpur, Bhaktapur, Biratnagar, Pokhara"
                            className="bg-white h-9 text-xs"
                        />
                    </div>

                    <div className="grid sm:grid-cols-3 gap-3">
                        <div className="space-y-1">
                            <Label htmlFor="bp-local-eta" className="text-xs">
                                Local Delivery SLA
                            </Label>
                            <Input
                                id="bp-local-eta"
                                value={localEta}
                                onChange={(e) => setLocalEta(e.target.value)}
                                className="bg-white h-9 text-xs"
                            />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="bp-out-eta" className="text-xs">
                                Outstation Courier SLA
                            </Label>
                            <Input
                                id="bp-out-eta"
                                value={outstationEta}
                                onChange={(e) => setOutstationEta(e.target.value)}
                                className="bg-white h-9 text-xs"
                            />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="bp-free-min" className="text-xs">
                                Free Delivery Above ({currency})
                            </Label>
                            <Input
                                id="bp-free-min"
                                type="number"
                                min={0}
                                value={freeDeliveryMin}
                                onChange={(e) => setFreeDeliveryMin(e.target.value)}
                                placeholder="1000"
                                className="bg-white h-9 text-xs"
                            />
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 pt-1">
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={autoSaveLocation}
                                onChange={(e) => setAutoSaveLocation(e.target.checked)}
                                className="rounded border-slate-300 text-emerald-700"
                            />
                            Remember customer delivery locations across future orders
                        </label>
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={pickupEnabled}
                                onChange={(e) => setPickupEnabled(e.target.checked)}
                                className="rounded border-slate-300 text-emerald-700"
                            />
                            Allow store pickup
                        </label>
                    </div>
                </div>
            </div>

            <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Save Business Profile
            </Button>
        </form>
    );
}
