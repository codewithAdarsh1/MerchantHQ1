import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    businessProfileApi,
    type BusinessProfile,
    type SavedCustomerRecord,
    type ServiceLevelInsight,
    type ServiceLevelPreset,
    type ServiceLevelTier,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import {
    ArrowUpRight,
    CheckCircle2,
    Loader2,
    MapPin,
    ShieldCheck,
    Truck,
} from "lucide-react";

interface ServiceLevelDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    profile: BusinessProfile | null;
    insight: ServiceLevelInsight | null;
    presets: Record<ServiceLevelTier, ServiceLevelPreset> | null;
    savedCustomers: SavedCustomerRecord[];
    onUpdated: (data: {
        profile: BusinessProfile;
        insight: ServiceLevelInsight;
        savedCustomers: SavedCustomerRecord[];
    }) => void;
}

export default function ServiceLevelDialog({
    open,
    onOpenChange,
    profile,
    insight,
    presets,
    savedCustomers,
    onUpdated,
}: ServiceLevelDialogProps) {
    const { toast } = useToast();
    const [saving, setSaving] = useState(false);
    const [citiesInput, setCitiesInput] = useState("");
    const [localEta, setLocalEta] = useState("");
    const [outstationEta, setOutstationEta] = useState("");
    const [freeMin, setFreeMin] = useState("");
    const [autoSaveLocation, setAutoSaveLocation] = useState(true);
    const [pickupEnabled, setPickupEnabled] = useState(true);

    useEffect(() => {
        if (!profile?.service_level) return;
        const sl = profile.service_level;
        setCitiesInput((sl.service_cities || []).join(", "));
        setLocalEta(sl.delivery_eta_local || "45–60 minutes");
        setOutstationEta(sl.delivery_eta_outstation || "1–2 business days via courier");
        setFreeMin(sl.free_delivery_min_npr ? String(sl.free_delivery_min_npr) : "");
        setAutoSaveLocation(sl.auto_save_customer_location !== false);
        setPickupEnabled(sl.pickup_enabled !== false);
    }, [profile, open]);

    const currentTier: ServiceLevelTier =
        profile?.service_level?.tier || insight?.current_tier || "express";

    const handleSelectTierUpgrade = async (
        tier: ServiceLevelTier,
        extraCities: string[] = []
    ) => {
        if (saving) return;
        setSaving(true);
        try {
            const res = await businessProfileApi.upgradeServiceLevel({
                tier,
                add_cities: extraCities,
                auto_save_customer_location: autoSaveLocation,
                pickup_enabled: pickupEnabled,
                sync_delivery_policy: true,
            });
            onUpdated({
                profile: res.profile,
                insight: res.service_level_insight,
                savedCustomers: res.saved_customers,
            });
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: `Service level set to ${res.service_level_insight.current_label}`,
                description:
                    "WhatsApp AI and Storefront now confirm orders across your updated delivery coverage.",
            });
        } catch {
            toast({
                title: "Could not update service level",
                variant: "destructive",
            });
        } finally {
            setSaving(false);
        }
    };

    const handleSaveCustomSettings = async (e: React.FormEvent) => {
        e.preventDefault();
        if (saving) return;
        setSaving(true);
        try {
            const parsedCities = citiesInput
                .split(",")
                .map((c) => c.trim())
                .filter(Boolean);
            const parsedFreeMin = Number(freeMin.trim());
            const updatedProfile = await businessProfileApi.update({
                service_level: {
                    tier: currentTier,
                    coverage_scope:
                        currentTier === "priority_nationwide"
                            ? "nationwide"
                            : currentTier === "express"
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
            });
            const refreshed = await businessProfileApi.get();
            onUpdated({
                profile: refreshed.profile || updatedProfile,
                insight:
                    refreshed.service_level_insight ||
                    insight || {
                        current_tier: currentTier,
                        current_label: currentTier,
                        score: 75,
                        saved_customer_locations_count: savedCustomers.length,
                        out_of_area_cities_requested: [],
                        next_recommended_tier: null,
                        next_tier_label: null,
                        upgrade_reasons: [],
                    },
                savedCustomers,
            });
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: "Service settings saved",
                description:
                    "Customer address memory and delivery rules are live for all incoming chats.",
            });
        } catch {
            toast({
                title: "Save failed",
                description: "Could not save service settings.",
                variant: "destructive",
            });
        } finally {
            setSaving(false);
        }
    };

    const orderedTiers: ServiceLevelTier[] = [
        "standard",
        "express",
        "priority_nationwide",
    ];

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <Truck className="w-5 h-5 text-emerald-700" />
                        Service Level &amp; Saved Customer Locations
                    </DialogTitle>
                    <DialogDescription>
                        Remember customer delivery addresses automatically after one entry and expand your store's delivery coverage across cities.
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-5 pt-1">
                    {/* Service Score & Recommendations */}
                    {insight && (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-2">
                                    <ShieldCheck className="w-4 h-4 text-emerald-700" />
                                    <span className="text-sm font-semibold text-slate-900">
                                        Active Service Tier: {insight.current_label}
                                    </span>
                                </div>
                                <span className="text-xs font-mono font-semibold text-emerald-800 bg-white border border-emerald-200 px-2 py-0.5 rounded-md tabular-nums">
                                    Service Score {insight.score}/100
                                </span>
                            </div>

                            {insight.out_of_area_cities_requested.length > 0 && (
                                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                                    Customer demand outside local zone:{" "}
                                    <span className="font-semibold">
                                        {insight.out_of_area_cities_requested.join(", ")}
                                    </span>
                                    . Upgrade to Priority Nationwide to accept these orders automatically.
                                </p>
                            )}

                            {insight.upgrade_reasons.length > 0 && (
                                <ul className="space-y-1 text-xs text-slate-700">
                                    {insight.upgrade_reasons.map((r, i) => (
                                        <li key={i} className="flex items-start gap-1.5">
                                            <ArrowUpRight className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                                            <span>{r}</span>
                                        </li>
                                    ))}
                                </ul>
                            )}

                            {insight.next_recommended_tier && (
                                <Button
                                    type="button"
                                    size="sm"
                                    disabled={saving}
                                    onClick={() =>
                                        handleSelectTierUpgrade(
                                            insight.next_recommended_tier!,
                                            insight.out_of_area_cities_requested
                                        )
                                    }
                                    className="h-8 text-xs"
                                >
                                    {saving ? (
                                        <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                    ) : (
                                        <ArrowUpRight className="w-3.5 h-3.5 mr-1.5" />
                                    )}
                                    Increase Service Level to {insight.next_tier_label}
                                </Button>
                            )}
                        </div>
                    )}

                    {/* Service Level Tiers */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {orderedTiers.map((tierKey) => {
                            const preset = presets?.[tierKey];
                            const label =
                                preset?.label ||
                                (tierKey === "standard"
                                    ? "Standard Local"
                                    : tierKey === "express"
                                      ? "Express Metro Valley"
                                      : "Priority Nationwide");
                            const summary =
                                preset?.summary ||
                                (tierKey === "priority_nationwide"
                                    ? "All-Nepal nationwide courier + 30–45 min metro."
                                    : tierKey === "express"
                                      ? "45–60 min Valley express delivery."
                                      : "Single-city local delivery & pickup.");
                            const isActive = currentTier === tierKey;

                            return (
                                <button
                                    key={tierKey}
                                    type="button"
                                    disabled={saving}
                                    onClick={() =>
                                        handleSelectTierUpgrade(
                                            tierKey,
                                            insight?.out_of_area_cities_requested || []
                                        )
                                    }
                                    className={cn(
                                        "text-left rounded-xl border p-3 transition-colors space-y-1.5",
                                        isActive
                                            ? "border-emerald-600 bg-emerald-50/70"
                                            : "border-slate-200 bg-white hover:bg-slate-50"
                                    )}
                                >
                                    <div className="flex items-center justify-between gap-1">
                                        <span className="text-xs font-semibold text-slate-900">
                                            {label}
                                        </span>
                                        {isActive && (
                                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                        )}
                                    </div>
                                    <p className="text-[11px] text-slate-600 leading-relaxed">
                                        {summary}
                                    </p>
                                </button>
                            );
                        })}
                    </div>

                    {/* Coverage & Location Memory Config */}
                    <form
                        onSubmit={handleSaveCustomSettings}
                        className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/50"
                    >
                        <div className="flex items-center justify-between gap-3">
                            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={autoSaveLocation}
                                    onChange={(e) => setAutoSaveLocation(e.target.checked)}
                                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                                />
                                Save customer delivery location permanently after one entry
                            </label>
                            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={pickupEnabled}
                                    onChange={(e) => setPickupEnabled(e.target.checked)}
                                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                                />
                                Store pickup
                            </label>
                        </div>

                        <div className="space-y-1">
                            <Label htmlFor="sl-cities" className="text-xs">
                                Covered Delivery Cities (comma-separated)
                            </Label>
                            <Input
                                id="sl-cities"
                                value={citiesInput}
                                onChange={(e) => setCitiesInput(e.target.value)}
                                placeholder="Kathmandu, Lalitpur, Bhaktapur, Biratnagar, Pokhara"
                                className="h-9 text-xs bg-white"
                            />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="space-y-1">
                                <Label htmlFor="sl-local-eta" className="text-xs">
                                    Local Delivery SLA
                                </Label>
                                <Input
                                    id="sl-local-eta"
                                    value={localEta}
                                    onChange={(e) => setLocalEta(e.target.value)}
                                    placeholder="45–60 minutes"
                                    className="h-9 text-xs bg-white"
                                />
                            </div>
                            <div className="space-y-1">
                                <Label htmlFor="sl-out-eta" className="text-xs">
                                    Outstation / Courier SLA
                                </Label>
                                <Input
                                    id="sl-out-eta"
                                    value={outstationEta}
                                    onChange={(e) => setOutstationEta(e.target.value)}
                                    placeholder="1–2 business days"
                                    className="h-9 text-xs bg-white"
                                />
                            </div>
                            <div className="space-y-1">
                                <Label htmlFor="sl-free-min" className="text-xs">
                                    Free Delivery Above ({profile?.currency || "NPR"})
                                </Label>
                                <Input
                                    id="sl-free-min"
                                    type="number"
                                    min={0}
                                    value={freeMin}
                                    onChange={(e) => setFreeMin(e.target.value)}
                                    placeholder="e.g. 1000"
                                    className="h-9 text-xs bg-white"
                                />
                            </div>
                        </div>

                        <div className="flex justify-end">
                            <Button type="submit" size="sm" disabled={saving}>
                                {saving && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                                Save Service Rules
                            </Button>
                        </div>
                    </form>

                    {/* Saved Customer Locations Directory */}
                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                                <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                                Saved Customer Delivery Addresses ({savedCustomers.length})
                            </h3>
                        </div>
                        {savedCustomers.length === 0 ? (
                            <p className="text-xs text-slate-500 rounded-lg border border-dashed border-slate-200 p-3">
                                When any customer shares their delivery address once on WhatsApp or Storefront, it appears here and auto-fills on future orders.
                            </p>
                        ) : (
                            <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                                {savedCustomers.map((c) => (
                                    <div
                                        key={c.id}
                                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                                    >
                                        <div className="min-w-0">
                                            <p className="font-medium text-slate-900 truncate">
                                                {c.customer_name}{" "}
                                                <span className="text-slate-400 font-normal">
                                                    · {c.phone}
                                                </span>
                                            </p>
                                            <p className="text-emerald-700 truncate">
                                                {c.saved_location}
                                            </p>
                                        </div>
                                        <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                                            {c.orders_count} {c.orders_count === 1 ? "order" : "orders"}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
