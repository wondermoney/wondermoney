import { sql, type SqlBool } from 'kysely';

import { DI } from '@app/database/di';
import { sqlQuery, toDate } from '@app/database/sql';
import { Currency } from '@entity/Currency';
import { BASE_CURRENCY, buildRows, type EcbSeries, type ExchangeRateRow, parseEcbXml, rowsForDay } from '@service/market-data/ecb-reference-rates';

/**
 * How far a stored rate may be behind before the run reads more than the daily file, which holds
 * only the latest day: that is enough only when every day since the newest stored one is a
 * Saturday or a Sunday, the days the ECB never publishes. After a weekday it may have published
 * (a missed run, a holiday such as Easter) and up to {@link RECENT_GAP_DAYS}, the ECB's 90-day
 * file has every day missing; beyond that only the full history does.
 */
const RECENT_GAP_DAYS = 60;
/**
 * A currency whose own latest rate is this many days behind the newest stored rate is behind the
 * others (one the ECB publishes that this instance did not convert before, such as after an
 * upgrade that widened the list) and gets its full history.
 */
const BEHIND_DAYS = 3;
/** Days the run stores again on the stored side of an edge it extends, as a margin. */
const OVERLAP_DAYS = 3;
/** The first day of the ECB's reference rates: a table whose oldest rate is later lacks the start. */
const ECB_FIRST_DAY = '1999-01-04';
/**
 * The days the old seeder stored with every rate rounded to four decimals (2019-12-31 to
 * 2022-12-15, for the euro and 11 currencies). They are the only rates an instance holds that did
 * not come from the feed as published, and the one place {@link roundedRange} looks.
 */
const SEEDED_DAYS = { from: '2019-12-31', to: '2022-12-15' };
/** Rows per insert statement: four parameters each, well under Postgres's 65,535. */
const BATCH_SIZE = 2000;

interface DayRange { from: string; to: string }
type Feed = 'daily' | 'full-history' | 'recent';
/**
 * The file the latest days came from, or `backfill` when that was the daily or recent file and a
 * currency also got its full history (listed in `backfilled`).
 */
type Mode = 'backfill' | Feed;

const ECB_URLS: Record<Feed, string> = {
  daily: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml',
  'full-history': 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml',
  recent: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml',
};

/** `day` (YYYY-MM-DD) moved by `days`. */
function addDays(day: string, days: number) { return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10); }
function dayOf(value: Date | string) { return toDate(value).toISOString().slice(0, 10); }
function daysBetween(later: string, earlier: string) { return Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 86_400_000); }

async function fetchExchangeRates(feed: Feed): Promise<EcbSeries[]> { return parseEcbXml(await fetchXml(ECB_URLS[feed])); }

function newestDay(series: EcbSeries[]) { return series.reduce<EcbSeries | undefined>((found, day) => (!found || day.date > found.date ? day : found), undefined); }

/** Whether every day strictly between `earlier` and `later` is a Saturday or a Sunday. */
function onlyWeekendBetween(earlier: string, later: string) {
  for (let day = addDays(earlier, 1); day < later; day = addDays(day, 1)) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) return false;
  }
  return true;
}

/**
 * The currencies to convert: those the ECB publishes on the latest day of `series`, plus EUR. A
 * currency the ECB has stopped publishing (the kuna, the lev, the rouble) is left out rather than
 * converted at its last rate for ever.
 */
function publishedCurrencies(series: EcbSeries[]): string[] {
  return [BASE_CURRENCY, ...Object.keys(newestDay(series)?.rates ?? {}).filter((code) => code !== BASE_CURRENCY)];
}

/**
 * The ECB feed had no timeout: `fetch` with no signal waits forever, and this runs on a
 * `batchSize: 1` queue, so a stalled socket held the exchange-rate slot indefinitely
 * while multi-currency balances quietly went stale. The full-history XML is ~8 MB, so the
 * budget is generous by the standards of a rate feed and still bounded.
 */
const ECB_FETCH_TIMEOUT_MS = 30_000;
async function fetchXml(url: string): Promise<string> { const response = await fetch(url, { signal: AbortSignal.timeout(ECB_FETCH_TIMEOUT_MS) }) as unknown as { ok: boolean; status: number; text: () => Promise<string> }; if (!response.ok) throw new Error(`ECB fetch failed: ${response.status}`); const text: string = await response.text(); return text; }

/**
 * The oldest and newest day stored from the euro to each currency, by currency key. Every day the
 * refresh stores goes in whole, the euro's rates with it, so these bound what is stored.
 */
async function storedDays(): Promise<Map<number, DayRange>> {
  const rows = await sqlQuery(DI.em).selectFrom('exchange_rate as rate')
    .innerJoin('currency as base', 'base.currency_key', 'rate.from_currency_key')
    .select((eb) => ['rate.to_currency_key', eb.fn.min('rate.date').as('earliest'), eb.fn.max('rate.date').as('latest')])
    .where('base.code', '=', BASE_CURRENCY)
    .groupBy('rate.to_currency_key')
    .execute();
  return new Map(rows.map((row) => [Number(row['to_currency_key']), { from: dayOf(row.earliest as Date | string), to: dayOf(row.latest as Date | string) }] as const));
}

/**
 * The currencies of `currencyKeyMap` whose own latest EUR rate is more than {@link BEHIND_DAYS}
 * behind `latest`, the newest rate stored for any currency, or that have none at all.
 */
function currenciesBehind(currencyKeyMap: ReadonlyMap<string, number>, stored: ReadonlyMap<number, DayRange>, latest: string): Set<string> {
  return new Set([...currencyKeyMap].filter(([code, key]) => {
    if (code === BASE_CURRENCY) return false;
    const own = stored.get(key);
    return !own || daysBetween(latest, own.to) > BEHIND_DAYS;
  }).map(([code]) => code));
}

/**
 * The first and last of the {@link SEEDED_DAYS} on which a rate from the euro and its inverse do not
 * multiply to one, which no pair the refresh stored does: what is left of the old seeder's rounded
 * rates. Only currencies the feed still publishes count, so the run that replaces them finds none
 * afterwards. A rate stored at any time but midnight UTC, which no refresh would replace, is left
 * out for the same reason.
 */
async function roundedRange(currencyKeyMap: ReadonlyMap<string, number>): Promise<DayRange | null> {
  const eurKey = currencyKeyMap.get(BASE_CURRENCY);
  const others = [...currencyKeyMap].filter(([code]) => code !== BASE_CURRENCY).map(([, key]) => key);
  if (eurKey === undefined || others.length === 0) return null;
  const { rows: [found] } = await sql<{ from: Date | null | string; to: Date | null | string }>`
    select min(rate.date) as "from", max(rate.date) as "to"
    from exchange_rate rate
    join exchange_rate inverse on inverse.from_currency_key = rate.to_currency_key
      and inverse.to_currency_key = rate.from_currency_key and inverse.date = rate.date
    where rate.from_currency_key = ${eurKey} and rate.to_currency_key = any(${others})
      and rate.date between ${new Date(`${SEEDED_DAYS.from}T00:00:00Z`)} and ${new Date(`${SEEDED_DAYS.to}T00:00:00Z`)}
      and mod(extract(epoch from rate.date), 86400) = 0
      and abs(rate.rate * inverse.rate - 1) > 1e-9`.execute(sqlQuery(DI.em));
  return found?.from && found.to ? { from: dayOf(found.from), to: dayOf(found.to) } : null;
}

/**
 * Store each day's rows, in the order given: a new rate is inserted, a stored rate the feed now
 * gives differently is replaced, and an equal one is left as it is. A day never spans two
 * statements, so a run that stops part-way leaves each day whole or absent.
 */
function byDate(a: EcbSeries, b: EcbSeries) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }

async function upsertDays(days: Iterable<ExchangeRateRow[]>) {
  const db = sqlQuery(DI.em);
  let inserted = 0;
  let updated = 0;
  let total = 0;
  let batch: ExchangeRateRow[] = [];
  const flush = async () => {
    const written = await db.insertInto('exchange_rate').values(batch.map((row) => ({ ...row })))
      .onConflict((conflict) => conflict.columns(['from_currency_key', 'to_currency_key', 'date'])
        .doUpdateSet({ rate: sql.ref('excluded.rate') })
        .where(sql<SqlBool>`exchange_rate.rate is distinct from excluded.rate`))
      // `xmax` is zero on a row this statement inserted, and set on one it updated.
      .returning(sql<boolean>`xmax = 0`.as('created'))
      .execute();
    for (const row of written) {
      if (row.created) inserted += 1;
      else updated += 1;
    }
    total += batch.length;
    batch = [];
  };
  for (const day of days) {
    if (day.length === 0) continue;
    if (batch.length > 0 && batch.length + day.length > BATCH_SIZE) await flush();
    batch.push(...day);
  }
  if (batch.length > 0) await flush();
  return { inserted, skipped: total - inserted - updated, total, updated };
}

export default {
  buildRows,
  fetchExchangeRates,
  parseEcbXml,
  /**
   * Store the ECB's reference rates for every currency it publishes that this instance knows,
   * with the cross rates between them: the days after the newest one stored, from the smallest
   * file that has them. In the same run, from the full history, a currency with no history yet or
   * one behind the others gets its own, a table that does not reach back to the ECB's first day
   * (the seeder stores only 2020 to 2022) gets the days before, and the old seeder's rounded rates
   * are replaced, so none of it needs a manual step.
   */
  async refreshExchangeRates() {
    const stored = await storedDays();
    const ranges = [...stored.values()];
    const earliest = ranges.reduce<string | undefined>((found, range) => (!found || range.from < found ? range.from : found), undefined);
    const latest = ranges.reduce<string | undefined>((found, range) => (!found || range.to > found ? range.to : found), undefined);
    const today = dayOf(new Date());
    const feed: Feed = latest === undefined ? 'full-history' : onlyWeekendBetween(latest, today) ? 'daily' : daysBetween(today, latest) <= RECENT_GAP_DAYS ? 'recent' : 'full-history';
    const series = await fetchExchangeRates(feed);
    const currencies = await DI.em.find(Currency, { code: { $in: publishedCurrencies(series) } });
    const currencyKeyMap = new Map(currencies.map((currency) => [currency.code, currency.currencyKey] as const));
    const newest = newestDay(series);
    if (!newest || rowsForDay(newest, currencyKeyMap).length === 0) throw new Error('ECB exchange rate response contained no parsable rows');

    const behind = latest === undefined ? new Set<string>() : currenciesBehind(currencyKeyMap, stored, latest);
    const extendBackThrough = earliest !== undefined && earliest > ECB_FIRST_DAY ? addDays(earliest, OVERLAP_DAYS) : undefined;
    const rounded = latest === undefined ? null : await roundedRange(currencyKeyMap);
    const history = feed === 'full-history' ? series : behind.size > 0 || extendBackThrough || rounded ? await fetchExchangeRates('full-history') : undefined;
    // Every day from here on gets all its pairs; earlier ones are stored already.
    const appendFrom = latest === undefined ? '' : addDays(latest, -OVERLAP_DAYS);
    const historyEnd = history && newestDay(history)?.date;
    const timeline = history
      ? [...history.toSorted(byDate), ...series.filter((day) => historyEnd === undefined || day.date > historyEnd).toSorted(byDate)]
      : series.toSorted(byDate);

    // Each statement commits on its own, so the days go in an order that leaves what is stored
    // contiguous when a run stops part-way (a failed batch, a lost worker): the days before the
    // stored history newest first, then the rest oldest first, the latest day last. The next run
    // then finds the table still short at whichever edge it was extending, and carries on.
    const { inserted, skipped, total, updated } = await upsertDays((function* () {
      if (extendBackThrough) {
        for (const day of timeline.toReversed()) if (day.date <= extendBackThrough) yield rowsForDay(day, currencyKeyMap);
      }
      for (const day of timeline) {
        if (extendBackThrough && day.date <= extendBackThrough) continue;
        if (day.date >= appendFrom || (rounded && day.date >= rounded.from && day.date <= rounded.to)) yield rowsForDay(day, currencyKeyMap);
        else if (behind.size > 0) yield rowsForDay(day, currencyKeyMap, behind);
      }
    })());
    const mode: Mode = feed === 'full-history' || behind.size === 0 ? feed : 'backfill';
    return { backfilled: [...behind].sort(), currencies: currencyKeyMap.size, extendedBack: extendBackThrough !== undefined, failed: 0, inserted, mode, replacedRounded: rounded, skipped, totalRows: total, updated };
  },
};
