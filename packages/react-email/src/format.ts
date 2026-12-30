import type { EmailDate, TransactionalEmailLanguage } from "./types.js";

/** The `Intl` locale that formats dates and numbers beside the copy of each email language. */
export const INTL_LOCALE: Record<TransactionalEmailLanguage, string> = { de: "de-DE", en: "en-GB", es: "es-ES", fr: "fr-FR", it: "it-IT", pt: "pt-PT" };

export function toDate(value: EmailDate, field: string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`${field} must be a valid date`);
  return date;
}

/** "20 November 2026", "20 de novembro de 2026": the calendar day in `timeZone`. */
export function formatLongDate(value: EmailDate, language: TransactionalEmailLanguage, timeZone = "UTC"): string {
  const date = new Intl.DateTimeFormat(INTL_LOCALE[language], { day: "numeric", month: "long", timeZone, year: "numeric" }).format(toDate(value, "date"));
  return language === "fr" ? frenchDay(date) : date;
}

/** The colon after a label: French puts a narrow no-break space before it. */
export const colon = (language: TransactionalEmailLanguage) => (language === "fr" ? "\u202f:" : ":");

/** "Net worth: €10", and in French "Patrimoine net : 10 €". */
export const labelled = (language: TransactionalEmailLanguage, label: string, value: string) => `${label}${colon(language)} ${value}`;

/** French writes the first of the month as an ordinal, which `Intl` does not: "1er juin", "2 juin". */
export const frenchDay = (day: string) => day.replace(/^1(?!\d)/u, "1er");

/** "de" before a French month, elided before a vowel: "de mars", "d’avril", "d’août". */
export const frenchOfMonth = (month: string) => (/^[aeiouy]/iu.test(month) ? `d’${month}` : `de ${month}`);
