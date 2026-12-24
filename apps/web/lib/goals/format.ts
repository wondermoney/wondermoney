import { amountDecimals } from "@/lib/utils/formatCurrency";

function normalizeGoalLocale(locale: string): string {
  return locale === "pt" ? "pt-PT" : locale;
}

export function formatGoalCurrency(
  value: number,
  currency: null | string | undefined,
  locale: string,
): string {
  const decimals = amountDecimals(currency);
  return new Intl.NumberFormat(normalizeGoalLocale(locale), {
    currency: currency ?? undefined,
    maximumFractionDigits: decimals,
    minimumFractionDigits: decimals,
    style: currency ? "currency" : "decimal",
  }).format(value);
}

export function formatGoalDate(
  value: Date | string,
  locale: string,
  timeZone?: string,
): string {
  // Not `pt-PT`: its short month falls back to digits ("23/06/2027"), unlike
  // every other date in the app.
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone,
    year: "numeric",
  }).format(new Date(value));
}

export function formatGoalPercentage(value: number, locale: string): string {
  return new Intl.NumberFormat(normalizeGoalLocale(locale), {
    maximumFractionDigits: 0,
    style: "percent",
  }).format(value / 100);
}

/** Format an annual interest rate stored in basis points (1999 => "20%"). */
export function formatGoalInterestRate(bps: number, locale: string): string {
  return new Intl.NumberFormat(normalizeGoalLocale(locale), {
    maximumFractionDigits: 2,
    style: "percent",
  }).format(bps / 10000);
}
