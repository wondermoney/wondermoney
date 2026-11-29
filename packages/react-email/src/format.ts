import type { EmailDate, TransactionalEmailLanguage } from "./types.js";

/** The `Intl` locale that formats dates and numbers beside the copy of each email language. */
export const INTL_LOCALE: Record<TransactionalEmailLanguage, string> = { en: "en-GB", es: "es-ES", it: "it-IT", pt: "pt-PT" };

export function toDate(value: EmailDate, field: string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`${field} must be a valid date`);
  return date;
}

/** "20 November 2026", "20 de novembro de 2026": the calendar day in `timeZone`. */
export function formatLongDate(value: EmailDate, language: TransactionalEmailLanguage, timeZone = "UTC"): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[language], { day: "numeric", month: "long", timeZone, year: "numeric" }).format(toDate(value, "date"));
}
