import type { Lang } from "./i18nLocale"

/**
 * The Intl locale for each site language. A bare "pt" resolves to Brazilian
 * conventions ("€ 2.450,00"); the site speaks to Portugal ("2450,00 €").
 */
const INTL_LOCALE = {
	pt: "pt-PT",
	en: "en-IE",
	es: "es-ES",
	fr: "fr-FR",
	de: "de-DE",
	it: "it-IT",
} as const satisfies Record<Lang, string>

export function toIntlLocale(lang: Lang): string {
	return INTL_LOCALE[lang]
}

/**
 * Intl's own formatter in the site's conventions, for what the helpers below don't cover (a unit,
 * "up to two decimals"). ESLint refuses one built from the bare language.
 */
export function numberFormatter(lang: Lang, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
	return new Intl.NumberFormat(toIntlLocale(lang), options)
}

export type MoneyOptions = {
	currency?: "EUR" | "USD" | "GBP"
	/** Fixed fraction digits (default 0; a compact figure shows up to 2, only where it has them). */
	decimals?: number
	/** More digits than `decimals`, shown only where the value has them, e.g. the steps of a price axis. */
	maxDecimals?: number
	/** "always" prefixes a plus on gains. */
	sign?: "auto" | "always"
	/** Compact notation for large figures, e.g. a market cap. */
	compact?: boolean
}

export function formatMoney(
	lang: Lang,
	value: number,
	{ currency = "EUR", decimals, maxDecimals, sign = "auto", compact = false }: MoneyOptions = {},
): string {
	return new Intl.NumberFormat(toIntlLocale(lang), {
		style: "currency",
		currency,
		notation: compact ? "compact" : "standard",
		minimumFractionDigits: decimals ?? 0,
		// Rounding 1.3 million to "1M" would make a chart's even lines read as uneven.
		maximumFractionDigits: maxDecimals ?? decimals ?? (compact ? 2 : 0),
		signDisplay: sign,
	}).format(value)
}

export type PercentOptions = {
	/** Fixed fraction digits (default 1). */
	decimals?: number
	sign?: "auto" | "always"
}

/** `value` is in percent units: 12.4 renders as "12,4%" in pt. */
export function formatPercent(lang: Lang, value: number, { decimals = 1, sign = "auto" }: PercentOptions = {}): string {
	return new Intl.NumberFormat(toIntlLocale(lang), {
		style: "percent",
		minimumFractionDigits: decimals,
		maximumFractionDigits: decimals,
		signDisplay: sign,
	}).format(value / 100)
}

export function formatNumber(lang: Lang, value: number, decimals = 0): string {
	return new Intl.NumberFormat(toIntlLocale(lang), {
		minimumFractionDigits: decimals,
		maximumFractionDigits: decimals,
	}).format(value)
}

/** A month and year, e.g. "mar. de 2029" in pt. */
export function formatMonthYear(lang: Lang, date: Date): string {
	// Composed from the month name rather than Intl's month-year pattern: that pattern differs
	// between ICU builds (pt-PT is "set. de 2026" in Node and "09/2026" in Chrome), which breaks
	// hydration of prerendered pages. Short month names agree across both.
	return `${formatMonth(lang, date)} ${date.getUTCFullYear()}`
}

/** A short month name, e.g. "mai." in pt. */
export function formatMonth(lang: Lang, date: Date): string {
	return new Intl.DateTimeFormat(toIntlLocale(lang), { month: "short", timeZone: "UTC" }).format(date)
}
