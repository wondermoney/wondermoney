/**
 * Dates and durations for the retirement date tool, in the page's language: "15 de março de
 * 2027", "66 anos e 11 meses". Durations use Intl.DurationFormat, which handles plurals and
 * the list's conjunction; where a browser lacks it, each unit is formatted on its own
 * (Intl.NumberFormat's year, month and day units) and joined with Intl.ListFormat.
 */
import type { Lang } from "@/lib/i18nLocale";
import { toIntlLocale, numberFormatter } from "@/lib/numberFormat";

export interface DurationParts {
  years?: number;
  months?: number;
  days?: number;
}

type DurationFormatter = { format(duration: DurationParts): string };
type DurationFormatConstructor = new (locale: string, options: { style: "long" }) => DurationFormatter;

export function formatLongDate(lang: Lang, iso: string): string {
  return new Intl.DateTimeFormat(toIntlLocale(lang), { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
}

export function formatDuration(lang: Lang, parts: DurationParts): string {
  const locale = toIntlLocale(lang);
  const present = Object.fromEntries(Object.entries(parts).filter(([, value]) => value)) as DurationParts;
  const DurationFormat = (Intl as unknown as { DurationFormat?: DurationFormatConstructor }).DurationFormat;
  if (DurationFormat) return new DurationFormat(locale, { style: "long" }).format(present);
  return joinUnits(lang, present);
}

/** Each unit written out with its plural, joined by the language's "and": "66 years and 1 month". */
function joinUnits(lang: Lang, parts: DurationParts): string {
  const units = { years: "year", months: "month", days: "day" } as const;
  const pieces = (Object.keys(units) as (keyof DurationParts)[])
    .filter((key) => parts[key])
    .map((key) => numberFormatter(lang, { style: "unit", unit: units[key], unitDisplay: "long" }).format(parts[key]!));
  return new Intl.ListFormat(toIntlLocale(lang), { type: "conjunction" }).format(pieces);
}

/** An age given in months, as years and months: "66 anos e 9 meses", "67 anos". */
export function formatAgeMonths(lang: Lang, months: number): string {
  return formatDuration(lang, { years: Math.floor(months / 12), months: months % 12 });
}

/** The same age for the middle of a sentence, always with its "and": "66 years and 9 months". */
export function formatAgeInText(lang: Lang, months: number): string {
  return joinUnits(lang, { years: Math.floor(months / 12), months: months % 12 });
}
