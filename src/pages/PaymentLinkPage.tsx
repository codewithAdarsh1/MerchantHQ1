import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
    AlertTriangle,
    CheckCircle2,
    Clock,
    Loader2,
    ShieldCheck,
    XCircle,
} from "lucide-react";

interface PublicPaymentSummary {
    id: string;
    store_name: string;
    order_id: string | null;
    customer_name: string;
    provider: "esewa" | "khalti";
    amount_npr: number;
    status: "pending" | "paid" | "amount_mismatch" | "failed" | "expired";
    gateway_ref_id: string | null;
    failure_reason: string | null;
    expires_at: string;
    verified_at: string | null;
    env: "sandbox" | "live";
    provider_configured: boolean;
}

export default function PaymentLinkPage() {
    const { linkId: paramLinkId } = useParams();
    const [searchParams] = useSearchParams();
    const linkId = paramLinkId || searchParams.get("linkId") || "";
    const urlError = searchParams.get("error");
    const isStatusView = !paramLinkId;

    const [summary, setSummary] = useState<PublicPaymentSummary | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [starting, setStarting] = useState(false);

    useEffect(() => {
        if (!linkId) {
            setError(
                urlError === "cancelled"
                    ? "Payment was cancelled before completion."
                    : "Payment link not found."
            );
            setLoading(false);
            return;
        }
        let cancelled = false;
        setLoading(true);
        fetch(`/api/payments/public/${encodeURIComponent(linkId)}`)
            .then(async (r) => {
                if (!r.ok) throw new Error("Payment link not found.");
                return (await r.json()) as PublicPaymentSummary;
            })
            .then((data) => {
                if (!cancelled) {
                    setSummary(data);
                    setError(null);
                }
            })
            .catch((err) => {
                if (!cancelled) {
                    setError(
                        err instanceof Error
                            ? err.message
                            : "Could not load payment details."
                    );
                }
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [linkId, urlError]);

    const handlePayNow = async () => {
        if (!summary || starting) return;
        setStarting(true);
        setError(null);
        try {
            if (summary.provider === "esewa") {
                window.location.href = `/api/payments/esewa/checkout/${encodeURIComponent(summary.id)}`;
                return;
            }
            const resp = await fetch(
                `/api/payments/khalti/start/${encodeURIComponent(summary.id)}`,
                { method: "POST" }
            );
            const data = (await resp.json().catch(() => ({}))) as {
                payment_url?: string;
                detail?: string;
            };
            if (!resp.ok || !data.payment_url) {
                throw new Error(
                    data.detail || "Could not start Khalti checkout."
                );
            }
            window.location.href = data.payment_url;
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Unable to open payment gateway."
            );
            setStarting(false);
        }
    };

    const providerLabel = summary?.provider === "khalti" ? "Khalti" : "eSewa";

    return (
        <div className="min-h-screen bg-[#f6f8f7] flex items-center justify-center p-4">
            <div className="w-full max-w-sm rounded-2xl bg-card border border-border shadow-sm p-6 space-y-5">
                {loading ? (
                    <div className="py-12 flex flex-col items-center gap-3 text-muted-foreground">
                        <Loader2 className="w-6 h-6 animate-spin text-primary" />
                        <p className="text-sm">Checking payment status...</p>
                    </div>
                ) : !summary ? (
                    <div className="py-6 text-center space-y-3">
                        <XCircle className="w-10 h-10 text-rose-500 mx-auto" />
                        <h1 className="text-lg font-semibold text-foreground">
                            Link Unavailable
                        </h1>
                        <p className="text-sm text-muted-foreground">
                            {error || "This payment link could not be loaded."}
                        </p>
                    </div>
                ) : (
                    <>
                        <div className="text-center space-y-1">
                            <p className="text-xs font-medium text-muted-foreground">
                                {summary.store_name}
                            </p>
                            <p className="text-3xl font-bold font-mono tabular-nums text-foreground">
                                NPR {summary.amount_npr.toLocaleString()}
                            </p>
                            <p className="text-xs text-muted-foreground">
                                {summary.order_id
                                    ? `Order ${summary.order_id}`
                                    : `Payment ${summary.id}`}{" "}
                                · {summary.customer_name}
                            </p>
                        </div>

                        {summary.status === "paid" ? (
                            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center space-y-2">
                                <CheckCircle2 className="w-9 h-9 text-emerald-600 mx-auto" />
                                <p className="text-base font-semibold text-emerald-900">
                                    Payment Verified
                                </p>
                                <p className="text-xs text-emerald-800">
                                    Confirmed via {providerLabel}
                                    {summary.gateway_ref_id
                                        ? ` · Ref ${summary.gateway_ref_id}`
                                        : ""}
                                    . We&apos;ve sent your confirmation on
                                    WhatsApp.
                                </p>
                            </div>
                        ) : summary.status === "amount_mismatch" ? (
                            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-center space-y-2">
                                <AlertTriangle className="w-9 h-9 text-amber-600 mx-auto" />
                                <p className="text-base font-semibold text-amber-900">
                                    Amount Needs Check
                                </p>
                                <p className="text-xs text-amber-800">
                                    {summary.failure_reason ||
                                        "The paid amount did not match this order total. Please message the store on WhatsApp."}
                                </p>
                            </div>
                        ) : summary.status === "failed" ||
                          summary.status === "expired" ? (
                            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-center space-y-2">
                                <XCircle className="w-9 h-9 text-rose-500 mx-auto" />
                                <p className="text-base font-semibold text-rose-900">
                                    {summary.status === "expired"
                                        ? "Link Expired"
                                        : "Payment Not Completed"}
                                </p>
                                <p className="text-xs text-rose-800">
                                    {summary.failure_reason ||
                                        "No payment was charged. Ask the store on WhatsApp for a fresh link or Cash on Delivery."}
                                </p>
                            </div>
                        ) : (
                            <div className="space-y-4">
                                {isStatusView && (
                                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-center gap-2.5 text-xs text-slate-700">
                                        <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                                        <span>
                                            Waiting for confirmation from{" "}
                                            {providerLabel}. Even if you close
                                            this tab, we&apos;ll auto-reply on
                                            WhatsApp once verified.
                                        </span>
                                    </div>
                                )}

                                {!summary.provider_configured && (
                                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                                        {providerLabel} merchant keys aren&apos;t
                                        configured on the server yet. Please use
                                        the store&apos;s QR code or Cash on
                                        Delivery.
                                    </div>
                                )}

                                {error && (
                                    <p className="text-xs text-rose-600 text-center">
                                        {error}
                                    </p>
                                )}

                                <Button
                                    type="button"
                                    onClick={() => void handlePayNow()}
                                    disabled={
                                        starting || !summary.provider_configured
                                    }
                                    className="w-full h-11 text-sm font-semibold rounded-xl"
                                >
                                    {starting ? (
                                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                    ) : null}
                                    Pay NPR{" "}
                                    {summary.amount_npr.toLocaleString()} with{" "}
                                    {providerLabel}
                                </Button>

                                <p className="text-[11px] text-muted-foreground text-center flex items-center justify-center gap-1.5">
                                    <ShieldCheck className="w-3.5 h-3.5 text-primary" />
                                    Paying from another phone? Your original
                                    WhatsApp order still confirms automatically.
                                </p>
                            </div>
                        )}

                        {summary.env === "sandbox" && (
                            <p className="text-[10px] text-center text-muted-foreground">
                                Test mode (sandbox)
                            </p>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
