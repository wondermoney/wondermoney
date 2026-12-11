import { DI } from '@app/database/di';
import { sqlQuery, toDate } from '@app/database/sql';
import { Currency } from '@entity/Currency';

/**
 * A stored rate this many days behind is a gap: the whole table (the worker was down) refetches
 * the full history, and so does a currency that is behind the others (one the ECB publishes that
 * this instance did not convert before, such as after an upgrade that widened the list).
 */
const HISTORY_GAP_DAYS = 3;
/** Rows per insert statement: four parameters each, well under Postgres's 65,535. */
const BATCH_SIZE = 2000;
const BASE_CURRENCY = 'EUR';

interface EcbSeries { date: string; rates: Record<string, number> }
interface ExchangeRateRow { date: Date; from_currency_key: number; rate: number; to_currency_key: number }
/**
 * `full-history`: nothing stored yet, or a gap; every rate since 1999. `daily`: the latest day.
 * `backfill`: the latest day, plus the full history of the currencies listed in `backfilled`.
 */
type Mode = 'backfill' | 'daily' | 'full-history';

const ECB_URLS: Record<'daily' | 'full-history', string> = {
  daily: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml',
  'full-history': 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml',
};

/**
 * The rate between every two currencies of `currencyKeyMap` (EUR among them) on each day of
 * `series` that has both: EUR to each currency as the ECB publishes it, each currency to EUR, and
 * every cross rate, so a conversion between any two of them is one lookup. With `touching`, only
 * the pairs with at least one currency in it. Lazy: a full history across 30 currencies is about
 * five million rows, which are inserted as they are made rather than held in memory.
 */
function* buildRows(series: EcbSeries[], currencyKeyMap: ReadonlyMap<string, number>, touching?: ReadonlySet<string>): Generator<ExchangeRateRow> {
  if (!currencyKeyMap.has(BASE_CURRENCY)) return;
  for (const day of series) {
    const date = new Date(`${day.date}T00:00:00Z`);
    const quoted: { code: string; key: number; perEuro: number }[] = [];
    for (const [code, key] of currencyKeyMap) {
      const perEuro = code === BASE_CURRENCY ? 1 : day.rates[code];
      if (perEuro !== undefined && perEuro > 0) quoted.push({ code, key, perEuro });
    }
    for (const from of quoted) {
      for (const to of quoted) {
        if (from === to || (touching && !touching.has(from.code) && !touching.has(to.code))) continue;
        yield { date, from_currency_key: from.key, rate: from.code === BASE_CURRENCY ? to.perEuro : to.perEuro / from.perEuro, to_currency_key: to.key };
      }
    }
  }
}

function differenceInDaysUtc(later: Date, earlier: Date) { return Math.floor((toDateOnly(later).getTime() - toDateOnly(earlier).getTime()) / 86_400_000); }

async function fetchExchangeRates(mode: 'daily' | 'full-history'): Promise<EcbSeries[]> { return parseEcbXml(await fetchXml(ECB_URLS[mode])); }

/**
 * The currencies to convert: those the ECB publishes on the latest day of `series`, plus EUR. A
 * currency the ECB has stopped publishing (the kuna, the lev, the rouble) is left out rather than
 * converted at its last rate for ever.
 */
function publishedCurrencies(series: EcbSeries[]): string[] {
  const latest = series.reduce<EcbSeries | undefined>((found, day) => (!found || day.date > found.date ? day : found), undefined);
  return [BASE_CURRENCY, ...Object.keys(latest?.rates ?? {}).filter((code) => code !== BASE_CURRENCY)];
}

/**
 * The ECB feed had no timeout: `fetch` with no signal waits forever, and this runs on a
 * `batchSize: 1` queue, so a stalled socket held the exchange-rate slot indefinitely
 * while multi-currency balances quietly went stale. The full-history XML is ~8 MB, so the
 * budget is generous by the standards of a rate feed and still bounded.
 */
const ECB_FETCH_TIMEOUT_MS = 30_000;
async function fetchXml(url: string): Promise<string> { const response = await fetch(url, { signal: AbortSignal.timeout(ECB_FETCH_TIMEOUT_MS) }) as unknown as { ok: boolean; status: number; text: () => Promise<string> }; if (!response.ok) throw new Error(`ECB fetch failed: ${response.status}`); const text: string = await response.text(); return text; }
async function getLastExchangeRateDate() { const row = await sqlQuery(DI.em).selectFrom('exchange_rate').select('date').orderBy('date', 'desc').limit(1).executeTakeFirst(); return row?.date == null ? null : toDate(row.date as Date | string); }

/**
 * The currencies of `currencyKeyMap` whose own latest EUR rate is more than
 * {@link HISTORY_GAP_DAYS} behind `lastDate`, the newest rate stored for any currency, or that
 * have none at all.
 */
async function currenciesBehind(currencyKeyMap: ReadonlyMap<string, number>, lastDate: Date): Promise<Set<string>> {
  const eurKey = currencyKeyMap.get(BASE_CURRENCY);
  const others = [...currencyKeyMap].filter(([code]) => code !== BASE_CURRENCY);
  if (eurKey === undefined || others.length === 0) return new Set();
  const latest = await sqlQuery(DI.em).selectFrom('exchange_rate')
    .select((eb) => ['to_currency_key', eb.fn.max('date').as('latest')])
    .where('from_currency_key', '=', eurKey)
    .where('to_currency_key', 'in', others.map(([, key]) => key))
    .groupBy('to_currency_key')
    .execute();
  const latestByKey = new Map(latest.map((row) => [Number(row['to_currency_key']), toDate(row.latest as Date | string)] as const));
  return new Set(others.filter(([, key]) => {
    const own = latestByKey.get(key);
    return !own || differenceInDaysUtc(lastDate, own) > HISTORY_GAP_DAYS;
  }).map(([code]) => code));
}

async function insertRows(rows: Iterable<ExchangeRateRow>) {
  const db = sqlQuery(DI.em);
  let inserted = 0;
  let total = 0;
  let batch: ExchangeRateRow[] = [];
  const flush = async () => {
    const result = await db.insertInto('exchange_rate').values(batch.map((row) => ({ ...row }))).onConflict((conflict) => conflict.columns(['from_currency_key', 'to_currency_key', 'date']).doNothing()).returning(['exchange_rate_key']).execute();
    inserted += result.length;
    total += batch.length;
    batch = [];
  };
  for (const row of rows) {
    batch.push(row);
    if (batch.length >= BATCH_SIZE) await flush();
  }
  if (batch.length > 0) await flush();
  return { inserted, skipped: total - inserted, total };
}

/** The series by date, oldest first; the ECB lists the newest day first. */
function oldestFirst(series: EcbSeries[]): EcbSeries[] {
  return [...series].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function parseEcbXml(xml: string): EcbSeries[] { const series: EcbSeries[] = []; for (const match of xml.matchAll(/<Cube\s+time=(['"])([^'"]+)\1>([\s\S]*?)<\/Cube>/g)) { const rates: Record<string, number> = {}; for (const rateMatch of (match[3] ?? '').matchAll(/<Cube\s+currency=(['"])([A-Z]{3})\1\s+rate=(['"])([0-9.]+)\3\s*\/>/g)) { const currency = rateMatch[2]; const rate = rateMatch[4]; if (!currency || !rate) continue; rates[currency] = Number(rate); } const date = match[2]; if (!date) continue; series.push({ date, rates }); } return series; }

function toDateOnly(value: Date) { return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())); }

export default {
  buildRows,
  fetchExchangeRates,
  parseEcbXml,
  /**
   * Store the ECB's reference rates for every currency it publishes that this instance knows,
   * with the cross rates between them. A currency with no history yet, or one behind the others,
   * gets its full history in the same run, so widening the list needs no manual step.
   */
  async refreshExchangeRates() {
    const lastDate = await getLastExchangeRateDate();
    const fullHistory = !lastDate || differenceInDaysUtc(new Date(), lastDate) > HISTORY_GAP_DAYS;
    const series = await fetchExchangeRates(fullHistory ? 'full-history' : 'daily');
    if (series.length === 0) throw new Error('ECB exchange rate response contained no parsable rows');
    const currencies = await DI.em.find(Currency, { code: { $in: publishedCurrencies(series) } });
    const currencyKeyMap = new Map(currencies.map((currency) => [currency.code, currency.currencyKey] as const));
    const behind = fullHistory ? new Set<string>() : await currenciesBehind(currencyKeyMap, lastDate);
    const history = behind.size > 0 ? await fetchExchangeRates('full-history') : [];
    const mode: Mode = fullHistory ? 'full-history' : behind.size > 0 ? 'backfill' : 'daily';
    // Each batch commits on its own, so the rows go in oldest day first and the latest day last.
    // A run that stops part-way (a failed batch, a lost worker) leaves each currency's newest
    // stored rate as old as the history reached: a full history still finds the table behind, and
    // a backfill still finds its currencies behind, so the next run starts them again.
    const { inserted, skipped, total } = await insertRows((function* () {
      if (behind.size > 0) yield* buildRows(oldestFirst(history), currencyKeyMap, behind);
      yield* buildRows(oldestFirst(series), currencyKeyMap);
    })());
    if (total === 0) throw new Error('ECB exchange rate response contained no parsable rows');
    return { backfilled: [...behind].sort(), currencies: currencyKeyMap.size, failed: 0, inserted, mode, skipped, totalRows: total };
  },
};
