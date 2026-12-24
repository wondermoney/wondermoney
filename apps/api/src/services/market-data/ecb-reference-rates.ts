import { isIsoCalendarDay } from '@utils/iso-date';

/**
 * The ECB's euro reference rates as this instance stores them: parsing the ECB's XML, and building
 * the `exchange_rate` rows of a day from it. Shared by the refresh and the seeder, so a seeded rate
 * is bit for bit the one the refresh would store and a refresh leaves it alone.
 */

export const BASE_CURRENCY = 'EUR';

/** The currencies the ECB publishes a rate for, the euro among them. */
export const ECB_CURRENCIES: ReadonlySet<string> = new Set([
  'AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JPY',
  'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'USD', 'ZAR',
]);

/** One day of the feed: units of each currency per euro. */
export interface EcbSeries { date: string; rates: Record<string, number> }
export interface ExchangeRateRow { date: Date; from_currency_key: number; rate: number; to_currency_key: number }

/**
 * The rate between every two currencies of `currencyKeyMap` (EUR among them) on `day`, for those
 * it has: EUR to each currency as the ECB publishes it, each currency to EUR, and every cross rate,
 * so a conversion between any two of them is one lookup. With `touching`, only the pairs with at
 * least one currency in it.
 */
export function rowsForDay(day: EcbSeries, currencyKeyMap: ReadonlyMap<string, number>, touching?: ReadonlySet<string>): ExchangeRateRow[] {
  if (!currencyKeyMap.has(BASE_CURRENCY)) return [];
  const date = new Date(`${day.date}T00:00:00Z`);
  const quoted: { code: string; key: number; perEuro: number }[] = [];
  for (const [code, key] of currencyKeyMap) {
    const perEuro = code === BASE_CURRENCY ? 1 : day.rates[code];
    if (perEuro !== undefined && perEuro > 0) quoted.push({ code, key, perEuro });
  }
  const rows: ExchangeRateRow[] = [];
  for (const from of quoted) {
    for (const to of quoted) {
      if (from === to || (touching && !touching.has(from.code) && !touching.has(to.code))) continue;
      rows.push({ date, from_currency_key: from.key, rate: from.code === BASE_CURRENCY ? to.perEuro : to.perEuro / from.perEuro, to_currency_key: to.key });
    }
  }
  return rows;
}

/**
 * {@link rowsForDay} for each day of `series`, in its order. Lazy: a full history across 30
 * currencies is about five million rows, which are stored as they are made rather than held in
 * memory.
 */
export function* buildRows(series: Iterable<EcbSeries>, currencyKeyMap: ReadonlyMap<string, number>, touching?: ReadonlySet<string>): Generator<ExchangeRateRow> {
  for (const day of series) yield* rowsForDay(day, currencyKeyMap, touching);
}

/** The days of the ECB's XML, in its order; a day listed twice keeps its last usable listing. */
export function parseEcbXml(xml: string): EcbSeries[] {
  const series = new Map<string, EcbSeries>();
  for (const match of xml.matchAll(/<Cube\s+time=(['"])([^'"]+)\1>([\s\S]*?)<\/Cube>/g)) {
    const date = match[2];
    if (!date || !isIsoCalendarDay(date)) continue;
    const rates: Record<string, number> = {};
    for (const rateMatch of (match[3] ?? '').matchAll(/<Cube\s+currency=(['"])([A-Z]{3})\1\s+rate=(['"])([0-9.]+)\3\s*\/>/g)) {
      const currency = rateMatch[2];
      const rate = Number(rateMatch[4]);
      if (currency && Number.isFinite(rate) && rate > 0) rates[currency] = rate;
    }
    if (Object.keys(rates).length === 0) continue;
    series.delete(date);
    series.set(date, { date, rates });
  }
  return [...series.values()];
}
