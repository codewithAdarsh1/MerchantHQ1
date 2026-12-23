import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
    businessProfileApi,
    preferencesApi,
    type AutoDiscountCustomerScope,
    type AutoDiscountMode,
    type AutoDiscountType,
    type TenantPreferences,
} from "@/lib/api";
import { formatMoney, normalizeCurrency } from "@/lib/currency";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { Check, Loader2, Tag } from "lucide-react";

interface DiscountRuleEditorProps {
    initialPreferences: TenantPreferences | null;
    onPreferencesUpdated: (prefs: TenantPreferences) => void;
}

export default function DiscountRuleEditor({
    initialPreferences,
    onPreferencesUpdated,
}: DiscountRuleEditorProps) {
    const { toast } = useToast();
    const [currency, setCurrency] = useState("NPR");

    useEffect(() => {
        const loadCurrency = () => {
            businessProfileApi
                .get()
                .then((bp) => setCurrency(normalizeCurrency(bp.profile.currency)))
                .catch(() => {});
        };
        loadCurrency();
        window.addEventListener("merchanthq:workspace-updated", loadCurrency);
        return () =>
            window.removeEventListener("merchanthq:workspace-updated", loadCurrency);
    }, []);

    const [enabled, setEnabled] = useState<boolean>(
        initialPreferences?.auto_discounts_enabled !== false
    );
    const [mode, setMode] = useState<AutoDiscountMode>(
        initialPreferences?.auto_discount_mode === "custom"
            ? "custom"
            : "smart_default"
    );
    const [discountType, setDiscountType] = useState<AutoDiscountType>(
        initialPreferences?.auto_discount_type === "fixed" ? "fixed" : "percent"
    );
    const [discountValue, setDiscountValue] = useState<string>(
        String(initialPreferences?.auto_discount_value ?? 10)
    );
    const [minSubtotal, setMinSubtotal] = useState<string>(
        String(initialPreferences?.auto_discount_min_subtotal_npr ?? 500)
    );
    const [promoCode, setPromoCode] = useState<string>(
        initialPreferences?.auto_discount_code || "STORE10"
    );
    const [customLabel, setCustomLabel] = useState<string>(
        initialPreferences?.auto_discount_label || ""
    );
    const [customerScope, setCustomerScope] =
        useState<AutoDiscountCustomerScope>(
            initialPreferences?.auto_discount_customer_scope === "repeat_or_vip"
                ? "repeat_or_vip"
                : "all"
        );
    const [previewCart, setPreviewCart] = useState<number>(1000);
    const [saving, setSaving] = useState(false);

    const previewResult = useMemo(() => {
        if (!enabled) {
            return {
                eligible: false,
                savings: 0,
                finalTotal: previewCart,
                summary: "Auto discounts paused — customers pay full catalog price.",
            };
        }
        if (mode === "smart_default") {
            const est =
                previewCart >= 1500
                    ? 120
                    : previewCart >= 400
                      ? 50
                      : 0;
            return {
                eligible: previewCart >= 400,
                savings: est,
                finalTotal: Math.max(0, previewCart - est),
                summary:
                    previewCart >= 400
                        ? `Smart Default applies WELCOME50 / LOYAL5 / CART120 (${formatMoney(est, currency)} off).`
                        : `Add ${formatMoney(400, currency)}+ to unlock Smart Default welcome/loyalty tier.`,
            };
        }

        const valNum = Math.max(
            1,
            Math.round(Number(discountValue) || (discountType === "percent" ? 10 : 50))
        );
        const clampedVal =
            discountType === "percent" ? Math.min(90, valNum) : valNum;
        const minNum = Math.max(0, Math.round(Number(minSubtotal) || 0));
        const code =
            promoCode
                .trim()
                .toUpperCase()
                .replace(/[^A-Z0-9_-]/g, "") || "STORE10";

        if (previewCart < minNum) {
            return {
                eligible: false,
                savings: 0,
                finalTotal: previewCart,
                summary: `Needs ${formatMoney(minNum - previewCart, currency)} more to unlock ${code}.`,
            };
        }

        const rawSavings =
            discountType === "percent"
                ? Math.round((previewCart * clampedVal) / 100)
                : clampedVal;
        const savings = Math.min(previewCart, Math.max(0, rawSavings));

        return {
            eligible: savings > 0,
            savings,
            finalTotal: Math.max(0, previewCart - savings),
            summary: `${code} deducts ${discountType === "percent" ? `${clampedVal}%` : formatMoney(clampedVal, currency)} (-${formatMoney(savings, currency)}).`,
        };
    }, [enabled, mode, discountType, discountValue, minSubtotal, promoCode, previewCart, currency]);

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        const rawVal = Number(discountValue);
        const rawMin = Number(minSubtotal);

        if (mode === "custom") {
            if (!Number.isFinite(rawVal) || rawVal <= 0) {
                toast({
                    title: "Enter a discount amount",
                    description:
                        discountType === "percent"
                            ? "Enter a percentage between 1 and 90."
                            : `Enter a fixed ${currency} discount greater than 0.`,
                    variant: "destructive",
                });
                return;
            }
            if (discountType === "percent" && rawVal > 90) {
                toast({
                    title: "Percentage too high",
                    description: "Maximum percentage discount is 90%.",
                    variant: "destructive",
                });
                return;
            }
            if (!Number.isFinite(rawMin) || rawMin < 0) {
                toast({
                    title: "Invalid minimum subtotal",
                    description: `Enter 0 or a positive ${currency} threshold.`,
                    variant: "destructive",
                });
                return;
            }
        }

        setSaving(true);
        try {
            const updated = await preferencesApi.update({
                auto_discounts_enabled: enabled,
                auto_discount_mode: mode,
                auto_discount_type: discountType,
                auto_discount_value: Math.round(rawVal || 10),
                auto_discount_min_subtotal_npr: Math.max(0, Math.round(rawMin || 0)),
                auto_discount_code:
                    promoCode
                        .trim()
                        .toUpperCase()
                        .replace(/[^A-Z0-9_-]/g, "") || "STORE10",
                auto_discount_label: customLabel.trim(),
                auto_discount_customer_scope: customerScope,
            });
            onPreferencesUpdated(updated);
            setEnabled(updated.auto_discounts_enabled !== false);
            setMode(
                updated.auto_discount_mode === "custom"
                    ? "custom"
                    : "smart_default"
            );
            setDiscountType(
                updated.auto_discount_type === "fixed" ? "fixed" : "percent"
            );
            setDiscountValue(String(updated.auto_discount_value ?? 10));
            setMinSubtotal(String(updated.auto_discount_min_subtotal_npr ?? 500));
            setPromoCode(updated.auto_discount_code || "STORE10");
            setCustomLabel(updated.auto_discount_label || "");
            setCustomerScope(
                updated.auto_discount_customer_scope === "repeat_or_vip"
                    ? "repeat_or_vip"
                    : "all"
            );
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: "Discount rule saved",
                description: enabled
                    ? mode === "custom"
                        ? `Active rule: ${updated.auto_discount_code} (${updated.auto_discount_type === "percent" ? `${updated.auto_discount_value}%` : formatMoney(updated.auto_discount_value, currency)} off orders ${formatMoney(updated.auto_discount_min_subtotal_npr ?? 0, currency)}+).`
                        : "Using smart loyalty auto-discounts."
                    : "Auto discounts are paused — orders bill at full catalog price.",
            });
        } catch {
            toast({
                title: "Could not save discount rule",
                variant: "destructive",
            });
        } finally {
            setSaving(false);
        }
    };

    return (
        <form onSubmit={handleSave} className="space-y-5">
            {/* Master Toggle & Mode */}
            <div className="rounded-xl bg-white border border-slate-200/80 divide-y divide-slate-100">
                <div className="p-5 flex items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-lg bg-emerald-50 flex items-center justify-center shrink-0 mt-0.5">
                            <Tag className="w-4 h-4 text-emerald-700" />
                        </div>
                        <div>
                            <p className="font-semibold text-slate-900">
                                Automatic WhatsApp Order Discounts
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                                Control whether WhatsApp Order Desk suggests or applies discounts. Turn off to sell strictly at catalog price.
                            </p>
                        </div>
                    </div>
                    <Switch
                        aria-label="Automatic WhatsApp Order Discounts"
                        checked={enabled}
                        onCheckedChange={setEnabled}
                    />
                </div>

                {enabled && (
                    <div className="p-5 space-y-5">
                        <div className="space-y-2">
                            <Label>Pricing Rule Mode</Label>
                            <div className="grid sm:grid-cols-2 gap-3">
                                <button
                                    type="button"
                                    onClick={() => setMode("custom")}
                                    className={cn(
                                        "text-left rounded-lg border p-3.5 transition-colors",
                                        mode === "custom"
                                            ? "border-emerald-500 bg-emerald-50/40"
                                            : "border-slate-200 hover:bg-slate-50"
                                    )}
                                >
                                    <div className="flex items-center justify-between">
                                        <span className="text-sm font-semibold text-slate-900">
                                            Owner Custom Rule
                                        </span>
                                        {mode === "custom" && (
                                            <Check className="w-4 h-4 text-emerald-700" />
                                        )}
                                    </div>
                                    <p className="text-xs text-slate-500 mt-1">
                                        You choose the exact % or fixed {currency} amount, minimum cart value, promo code, and customer tier.
                                    </p>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => setMode("smart_default")}
                                    className={cn(
                                        "text-left rounded-lg border p-3.5 transition-colors",
                                        mode === "smart_default"
                                            ? "border-emerald-500 bg-emerald-50/40"
                                            : "border-slate-200 hover:bg-slate-50"
                                    )}
                                >
                                    <div className="flex items-center justify-between">
                                        <span className="text-sm font-semibold text-slate-900">
                                            Smart Loyalty Default
                                        </span>
                                        {mode === "smart_default" && (
                                            <Check className="w-4 h-4 text-emerald-700" />
                                        )}
                                    </div>
                                    <p className="text-xs text-slate-500 mt-1">
                                        Built-in presets ({formatMoney(50, currency)} off first order, 5% repeat, 8% VIP, {formatMoney(120, currency)} off large carts).
                                    </p>
                                </button>
                            </div>
                        </div>

                        {mode === "custom" && (
                            <div className="space-y-4 pt-1 border-t border-slate-100">
                                <div className="grid sm:grid-cols-2 gap-4 pt-3">
                                    <div className="space-y-1.5">
                                        <Label>Discount Type</Label>
                                        <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setDiscountType("percent")
                                                }
                                                className={cn(
                                                    "py-1.5 text-xs font-medium rounded-md transition-colors",
                                                    discountType === "percent"
                                                        ? "bg-white text-slate-900 shadow-sm"
                                                        : "text-slate-600 hover:text-slate-900"
                                                )}
                                            >
                                                Percentage (%)
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setDiscountType("fixed")
                                                }
                                                className={cn(
                                                    "py-1.5 text-xs font-medium rounded-md transition-colors",
                                                    discountType === "fixed"
                                                        ? "bg-white text-slate-900 shadow-sm"
                                                        : "text-slate-600 hover:text-slate-900"
                                                )}
                                            >
                                                Fixed Amount ({currency})
                                            </button>
                                        </div>
                                    </div>

                                    <div className="space-y-1.5">
                                        <Label htmlFor="discount-value">
                                            {discountType === "percent"
                                                ? "Discount Percentage (%)"
                                                : `Discount Amount (${currency})`}
                                        </Label>
                                        <Input
                                            id="discount-value"
                                            type="number"
                                            min="1"
                                            max={
                                                discountType === "percent"
                                                    ? "90"
                                                    : undefined
                                            }
                                            value={discountValue}
                                            onChange={(e) =>
                                                setDiscountValue(e.target.value)
                                            }
                                            placeholder={
                                                discountType === "percent"
                                                    ? "10"
                                                    : "100"
                                            }
                                            className="font-mono"
                                        />
                                    </div>
                                </div>

                                <div className="grid sm:grid-cols-2 gap-4">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="min-subtotal">
                                            Minimum Order Subtotal ({currency})
                                        </Label>
                                        <Input
                                            id="min-subtotal"
                                            type="number"
                                            min="0"
                                            value={minSubtotal}
                                            onChange={(e) =>
                                                setMinSubtotal(e.target.value)
                                            }
                                            placeholder="500"
                                            className="font-mono"
                                        />
                                    </div>

                                    <div className="space-y-1.5">
                                        <Label htmlFor="promo-code">
                                            Promo Code
                                        </Label>
                                        <Input
                                            id="promo-code"
                                            value={promoCode}
                                            onChange={(e) =>
                                                setPromoCode(
                                                    e.target.value.toUpperCase()
                                                )
                                            }
                                            placeholder="STORE10"
                                            className="font-mono uppercase"
                                        />
                                    </div>
                                </div>

                                <div className="grid sm:grid-cols-2 gap-4">
                                    <div className="space-y-1.5">
                                        <Label>Eligible Customers</Label>
                                        <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setCustomerScope("all")
                                                }
                                                className={cn(
                                                    "py-1.5 text-xs font-medium rounded-md transition-colors",
                                                    customerScope === "all"
                                                        ? "bg-white text-slate-900 shadow-sm"
                                                        : "text-slate-600 hover:text-slate-900"
                                                )}
                                            >
                                                All Customers
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setCustomerScope(
                                                        "repeat_or_vip"
                                                    )
                                                }
                                                className={cn(
                                                    "py-1.5 text-xs font-medium rounded-md transition-colors",
                                                    customerScope ===
                                                        "repeat_or_vip"
                                                        ? "bg-white text-slate-900 shadow-sm"
                                                        : "text-slate-600 hover:text-slate-900"
                                                )}
                                            >
                                                Repeat &amp; VIP
                                            </button>
                                        </div>
                                    </div>

                                    <div className="space-y-1.5">
                                        <Label htmlFor="offer-label">
                                            Display Headline (optional)
                                        </Label>
                                        <Input
                                            id="offer-label"
                                            value={customLabel}
                                            onChange={(e) =>
                                                setCustomLabel(e.target.value)
                                            }
                                            placeholder="e.g., Store Saver Discount"
                                        />
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Live Simulator & Save Footer */}
                <div className="p-5 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-medium text-slate-500">
                                Preview on cart:
                            </span>
                            {[400, 1000, 2000].map((amt) => (
                                <button
                                    key={amt}
                                    type="button"
                                    onClick={() => setPreviewCart(amt)}
                                    className={cn(
                                        "px-2 py-0.5 text-xs font-mono rounded border transition-colors",
                                        previewCart === amt
                                            ? "bg-white border-emerald-500 text-emerald-800 font-semibold"
                                            : "bg-white border-slate-200 text-slate-600 hover:bg-slate-100"
                                    )}
                                >
                                    {formatMoney(amt, currency)}
                                </button>
                            ))}
                        </div>
                        <p className="text-xs text-slate-700">
                            {previewResult.summary}{" "}
                            <span className="font-semibold font-mono tabular-nums text-slate-900">
                                Final:{" "}
                                {formatMoney(previewResult.finalTotal, currency)}
                            </span>
                        </p>
                    </div>

                    <Button
                        type="submit"
                        disabled={saving}
                        className="whitespace-nowrap shrink-0"
                    >
                        {saving && (
                            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        )}
                        Save Discount Rule
                    </Button>
                </div>
            </div>
        </form>
    );
}
