export function normalizeCurrency(currency?: string | null): string {
    const code = (currency || "").trim().toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : "NPR";
}

export function formatMoney(
    amount: number,
    currency?: string | null,
    options?: { signed?: boolean; decimals?: number }
): string {
    const code = normalizeCurrency(currency);
    const num = Number(amount || 0);
    const abs = Math.abs(num);
    const formatted =
        typeof options?.decimals === "number"
            ? abs.toLocaleString(undefined, {
                  minimumFractionDigits: options.decimals,
                  maximumFractionDigits: options.decimals,
              })
            : Number.isInteger(abs)
              ? abs.toLocaleString()
              : abs.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                });

    if (num < 0) return `-${code} ${formatted}`;
    if (options?.signed && num > 0) return `+${code} ${formatted}`;
    return `${code} ${formatted}`;
}

/**
 * Rewrites pre-formatted legacy strings like "NPR 1,200" stored on older records
 * when rendered under the merchant's active BusinessProfile currency.
 */
export function formatDisplayAmountWithCurrency(
    rawDisplay: string | null | undefined,
    fallbackNumeric: number,
    currency?: string | null
): string {
    const code = normalizeCurrency(currency);
    const trimmed = (rawDisplay || "").trim();
    if (!trimmed) {
        return formatMoney(fallbackNumeric, code);
    }
    const match = trimmed.match(/^([A-Z]{3})\s+(.+)$/);
    if (match) {
        return `${code} ${match[2]}`;
    }
    return trimmed;
}
