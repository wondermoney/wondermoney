import type { EntityManager } from '@mikro-orm/postgresql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { currencyFor } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { ExchangeRateSeeder } from '@app/database/seeders/ExchangeRateSeeder';
import { sqlQuery } from '@app/database/sql';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { FEED_RATES_ONLY, resolveExchangeRate } from '@service/currency/exchange-rate';
import { rowsForDay } from '@service/market-data/ecb-reference-rates';
import service from '@service/market-data/exchange-rate-refresh.service';

const DAILY_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const RECENT_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml';
const HISTORY_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml';
/** The first day of the ECB's reference rates. */
const ECB_FIRST_DAY = '1999-01-04';

// Two days of the seeder's rates, as the ECB published them, instead of three years.
vi.mock('@app/database/seeders/ecb_reference_rates_20191231_20221215.json', () => ({
  default: [
    { date: '2021-06-01', rates: { HUF: 346.46, USD: 1.2223 } },
    { date: '2021-06-02', rates: { HUF: 346.85, USD: 1.2212 } },
  ],
}));

type Day = [date: string, rates: Record<string, number>];

/** The ECB's XML, single-quoted as it publishes it. */
function ecbXml(days: Day[]) {
  const cubes = days.map(([date, rates]) => `    <Cube time='${date}'>\n${Object.entries(rates).map(([code, rate]) => `      <Cube currency='${code}' rate='${rate}'/>`).join('\n')}\n    </Cube>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gesmes:Envelope>\n  <Cube>\n${cubes.join('\n')}\n  </Cube>\n</gesmes:Envelope>`;
}

/** The ECB feed, answering the daily, the 90-day and the history URL; every request is recorded. */
function stubEcb(feed: { daily?: Day[]; history?: Day[]; recent?: Day[] }) {
  const fetchMock = vi.fn((url: string) => {
    const days = url === DAILY_URL ? feed.daily : url === RECENT_URL ? feed.recent : url === HISTORY_URL ? feed.history : undefined;
    return Promise.resolve(days ? { ok: true, status: 200, text: () => Promise.resolve(ecbXml(days)) } : { ok: false, status: 404, text: () => Promise.resolve('') });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** `n` days before today (UTC), as the ECB writes a date. */
function daysAgo(n: number) {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - n)).toISOString().slice(0, 10);
}

const at = (date: string) => new Date(`${date}T00:00:00Z`);

describe('exchange rate refresh', () => {
  const db = useTestDatabase();
  afterEach(() => { vi.unstubAllGlobals(); });

  async function currencies<Code extends string>(em: EntityManager, ...codes: Code[]): Promise<Record<Code, Currency>> {
    const found = new Map<Code, Currency>();
    for (const code of codes) found.set(code, await currencyFor(em, code));
    return Object.fromEntries(found) as Record<Code, Currency>;
  }

  async function storeRate(em: EntityManager, from: Currency, to: Currency, rate: number, date: string) {
    em.create(ExchangeRate, { date: at(date), fromCurrency: from, rate, toCurrency: to }, { partial: true });
    await em.flush();
  }

  /** An instance whose stored history reaches back to the ECB's first day. */
  async function storeHistoryStart(em: EntityManager, eur: Currency, usd: Currency) {
    await storeRate(em, eur, usd, 1.1789, ECB_FIRST_DAY);
  }

  /** Every pair of `currencies` on each of `days`, as the refresh stores them. */
  async function storeDays(em: EntityManager, currencies: Currency[], days: Day[]) {
    const keys = new Map(currencies.map((currency) => [currency.code, currency.currencyKey] as const));
    const rows = days.flatMap(([date, rates]) => rowsForDay({ date, rates }, keys));
    await sqlQuery(em).insertInto('exchange_rate').values(rows.map((row) => ({ ...row }))).execute();
  }

  async function rowVersion(from: Currency, to: Currency, date: string) {
    const [row] = await db.em().getConnection().execute<{ xmin: string }[]>('select xmin::text as xmin from exchange_rate where from_currency_key = ? and to_currency_key = ? and date = ?', [from.currencyKey, to.currencyKey, at(date)]);
    return row?.xmin;
  }

  async function rate(from: Currency, to: Currency, date: string) {
    return (await resolveExchangeRate(db.em(), from, to, at(date), { ...FEED_RATES_ONLY, staleAfterDays: 0 }))?.rate ?? null;
  }

  async function rateOn(from: Currency, to: Currency, date: string) {
    const row = await db.em().findOne(ExchangeRate, { date: at(date), fromCurrency: from, toCurrency: to });
    return row ? row.rate : null;
  }

  it('converts every currency the ECB publishes, with a cross rate between each two of them', async () => {
    const { CZK, EUR, PLN, USD } = await currencies(db.em(), 'EUR', 'USD', 'PLN', 'CZK');
    const latest = daysAgo(1);
    stubEcb({ history: [[latest, { CZK: 25, PLN: 4, USD: 1.25 }]] });

    const result = await service.refreshExchangeRates();

    expect(result).toMatchObject({ mode: 'full-history', totalRows: 12 });
    expect(await rate(EUR, PLN, latest)).toBe(4);
    expect(await rate(CZK, EUR, latest)).toBeCloseTo(1 / 25, 12);
    expect(await rate(PLN, CZK, latest)).toBeCloseTo(6.25, 12);
    expect(await rate(CZK, USD, latest)).toBeCloseTo(0.05, 12);
    expect(await rate(USD, PLN, latest)).toBeCloseTo(3.2, 12);
  });

  it('leaves out a currency the ECB no longer publishes, and one this instance does not know', async () => {
    const { EUR, HRK, USD } = await currencies(db.em(), 'EUR', 'USD', 'HRK');
    const old = daysAgo(400);
    const latest = daysAgo(1);
    stubEcb({ history: [[old, { HRK: 7.5, USD: 1.1 }], [latest, { ISK: 140, USD: 1.25 }]] });

    const result = await service.refreshExchangeRates();

    expect(result).toMatchObject({ totalRows: 4 });
    expect(await rate(EUR, USD, old)).toBe(1.1);
    expect(await rate(EUR, HRK, old)).toBeNull();
    expect(await rate(HRK, USD, latest)).toBeNull();
  });

  it('backfills the history of a currency it had no rates for, on an instance that already has the others', async () => {
    const { EUR, PLN, USD } = await currencies(db.em(), 'EUR', 'USD', 'PLN');
    await storeHistoryStart(db.em(), EUR, USD);
    await storeRate(db.em(), EUR, USD, 1.2, daysAgo(30));
    await storeRate(db.em(), USD, EUR, 1 / 1.2, daysAgo(30));
    await storeRate(db.em(), EUR, USD, 1.25, daysAgo(1));
    await storeRate(db.em(), USD, EUR, 0.8, daysAgo(1));
    const fetchMock = stubEcb({
      daily: [[daysAgo(0), { PLN: 4.2, USD: 1.3 }]],
      history: [[daysAgo(31), { PLN: 4.3, USD: 1.12 }], [daysAgo(30), { PLN: 4.4, USD: 1.2 }], [daysAgo(1), { PLN: 4, USD: 1.25 }], [daysAgo(0), { PLN: 4.2, USD: 1.3 }]],
    });

    const result = await service.refreshExchangeRates();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([DAILY_URL, HISTORY_URL]);
    expect(result).toMatchObject({ backfilled: ['PLN'], mode: 'backfill' });
    expect(await rate(EUR, USD, daysAgo(0))).toBe(1.3);
    expect(await rate(EUR, PLN, daysAgo(31))).toBe(4.3);
    expect(await rate(PLN, USD, daysAgo(31))).toBeCloseTo(1.12 / 4.3, 12);
    expect(await rate(USD, PLN, daysAgo(1))).toBeCloseTo(3.2, 12);
    // The currencies it already had keep their history as it was: nothing is rewritten.
    expect(await rateOn(EUR, USD, daysAgo(31))).toBeNull();
  });

  it('backfills a currency whose stored rates stopped long before the others', async () => {
    const { EUR, HUF, USD } = await currencies(db.em(), 'EUR', 'USD', 'HUF');
    await storeHistoryStart(db.em(), EUR, USD);
    await storeRate(db.em(), EUR, HUF, 400, daysAgo(700));
    await storeRate(db.em(), EUR, USD, 1.25, daysAgo(1));
    stubEcb({
      daily: [[daysAgo(0), { HUF: 380, USD: 1.3 }]],
      history: [[daysAgo(200), { HUF: 390, USD: 1.1 }], [daysAgo(0), { HUF: 380, USD: 1.3 }]],
    });

    const result = await service.refreshExchangeRates();

    expect(result).toMatchObject({ backfilled: ['HUF'], mode: 'backfill' });
    expect(await rateOn(HUF, USD, daysAgo(200))).toBeCloseTo(1.1 / 390, 12);
  });

  /** Make every insert of a row dated `condition` fail, as a crash part-way through a run would. */
  async function interruptInserts(condition: string) {
    const connection = db.em().getConnection();
    await connection.execute(`create function reject_exchange_rate() returns trigger language plpgsql as $$ begin if new.date ${condition} then raise exception 'interrupted'; end if; return new; end $$`);
    await connection.execute('create trigger reject_exchange_rate before insert on exchange_rate for each row execute function reject_exchange_rate()');
    return async () => {
      await connection.execute('drop trigger if exists reject_exchange_rate on exchange_rate');
      await connection.execute('drop function if exists reject_exchange_rate()');
    };
  }

  // About 4 800 rows of history: three insert batches, of which the first or the last fails.
  it.each([
    ['its oldest rows', `< '${daysAgo(1000)}'`],
    ['its newest history rows', `= '${daysAgo(100)}'`],
  ])('resumes a backfill whose run failed on %s', async (_, condition) => {
    const { EUR, PLN, USD } = await currencies(db.em(), 'EUR', 'USD', 'PLN');
    await storeHistoryStart(db.em(), EUR, USD);
    await storeRate(db.em(), EUR, USD, 1.25, daysAgo(1));
    const history: Day[] = Array.from({ length: 1201 }, (_, n) => [daysAgo(n), { PLN: 4 + n / 10_000, USD: 1.2 + n / 10_000 }]);
    stubEcb({ daily: history.slice(0, 1), history });
    const restore = await interruptInserts(condition);
    try {
      await expect(service.refreshExchangeRates()).rejects.toThrow();
    } finally {
      await restore();
    }

    const retry = await service.refreshExchangeRates();

    expect(retry).toMatchObject({ backfilled: ['PLN'], mode: 'backfill' });
    expect(await db.em().count(ExchangeRate, { fromCurrency: EUR, toCurrency: PLN })).toBe(1201);
    expect(await rateOn(PLN, USD, daysAgo(1200))).toBeCloseTo(1.32 / 4.12, 12);
  });

  it.each([
    ['its oldest rows', `< '${daysAgo(1000)}'`],
    ['its newest rows', `= '${daysAgo(100)}'`],
  ])('resumes a full history whose run failed on %s', async (_, condition) => {
    const { EUR, PLN, USD } = await currencies(db.em(), 'EUR', 'USD', 'PLN');
    const history: Day[] = Array.from({ length: 1201 }, (_, n) => [daysAgo(n), { PLN: 4 + n / 10_000, USD: 1.2 + n / 10_000 }]);
    stubEcb({ daily: history.slice(0, 1), history });
    const restore = await interruptInserts(condition);
    try {
      await expect(service.refreshExchangeRates()).rejects.toThrow();
    } finally {
      await restore();
    }

    const retry = await service.refreshExchangeRates();

    expect(retry).toMatchObject({ mode: 'full-history' });
    expect(await db.em().count(ExchangeRate, { fromCurrency: EUR, toCurrency: PLN })).toBe(1201);
    expect(await rateOn(USD, PLN, daysAgo(1200))).toBeCloseTo(4.12 / 1.32, 12);
  });

  it('fetches only the latest day once every currency has its history', async () => {
    const { EUR, PLN, USD } = await currencies(db.em(), 'EUR', 'USD', 'PLN');
    await storeHistoryStart(db.em(), EUR, USD);
    await storeRate(db.em(), EUR, USD, 1.25, daysAgo(1));
    await storeRate(db.em(), EUR, PLN, 4, daysAgo(1));
    const fetchMock = stubEcb({ daily: [[daysAgo(0), { PLN: 4.2, USD: 1.3 }]], history: [] });

    const result = await service.refreshExchangeRates();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([DAILY_URL]);
    expect(result).toMatchObject({ backfilled: [], mode: 'daily', totalRows: 6 });
    expect(await rate(PLN, USD, daysAgo(0))).toBeCloseTo(1.3 / 4.2, 12);
  });

  it('fills a holiday gap from the 90-day file, storing only the days after the newest one stored', async () => {
    const { EUR, PLN, USD } = await currencies(db.em(), 'EUR', 'USD', 'PLN');
    await storeHistoryStart(db.em(), EUR, USD);
    await storeDays(db.em(), [EUR, PLN, USD], [[daysAgo(6), { PLN: 4, USD: 1.2 }]]);
    const fetchMock = stubEcb({ recent: [[daysAgo(20), { PLN: 4.5, USD: 1.5 }], [daysAgo(6), { PLN: 4, USD: 1.2 }], [daysAgo(1), { PLN: 4.1, USD: 1.22 }], [daysAgo(0), { PLN: 4.2, USD: 1.24 }]] });

    const result = await service.refreshExchangeRates();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([RECENT_URL]);
    expect(result).toMatchObject({ inserted: 12, mode: 'recent', skipped: 6, updated: 0 });
    expect(await rate(EUR, USD, daysAgo(1))).toBe(1.22);
    expect(await rateOn(PLN, USD, daysAgo(0))).toBeCloseTo(1.24 / 4.2, 12);
    expect(await rateOn(EUR, USD, daysAgo(20))).toBeNull();
  });

  it('reads the 90-day file after a missed weekday run, so the day it missed is stored', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T17:30:00Z'));
    try {
      const { EUR, USD } = await currencies(db.em(), 'EUR', 'USD');
      await storeHistoryStart(db.em(), EUR, USD);
      await storeDays(db.em(), [EUR, USD], [['2026-12-09', { USD: 1.08 }]]);
      const fetchMock = stubEcb({
        daily: [['2026-12-11', { USD: 1.082 }]],
        recent: [['2026-12-09', { USD: 1.08 }], ['2026-12-10', { USD: 1.081 }], ['2026-12-11', { USD: 1.082 }]],
      });

      const result = await service.refreshExchangeRates();

      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([RECENT_URL]);
      expect(result).toMatchObject({ mode: 'recent' });
      expect(await rateOn(EUR, USD, '2026-12-10')).toBe(1.081);
      expect(await rateOn(EUR, USD, '2026-12-11')).toBe(1.082);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads only the daily file after a weekend', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T17:30:00Z'));
    try {
      const { EUR, USD } = await currencies(db.em(), 'EUR', 'USD');
      await storeHistoryStart(db.em(), EUR, USD);
      await storeDays(db.em(), [EUR, USD], [['2026-12-11', { USD: 1.082 }]]);
      const fetchMock = stubEcb({ daily: [['2026-12-14', { USD: 1.083 }]] });

      const result = await service.refreshExchangeRates();

      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([DAILY_URL]);
      expect(result).toMatchObject({ inserted: 2, mode: 'daily' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('after a long gap, reads the full history but stores only the days after the newest one stored', async () => {
    const { EUR, USD } = await currencies(db.em(), 'EUR', 'USD');
    await storeHistoryStart(db.em(), EUR, USD);
    await storeDays(db.em(), [EUR, USD], [[daysAgo(100), { USD: 1.2 }]]);
    const fetchMock = stubEcb({ history: [[ECB_FIRST_DAY, { USD: 1.1789 }], [daysAgo(200), { USD: 1.1 }], [daysAgo(100), { USD: 1.2 }], [daysAgo(50), { USD: 1.22 }], [daysAgo(1), { USD: 1.24 }]] });

    const result = await service.refreshExchangeRates();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([HISTORY_URL]);
    expect(result).toMatchObject({ inserted: 4, mode: 'full-history', skipped: 2, totalRows: 6 });
    expect(await rate(EUR, USD, daysAgo(50))).toBe(1.22);
    expect(await rateOn(EUR, USD, daysAgo(200))).toBeNull();
    expect(await rateOn(USD, EUR, ECB_FIRST_DAY)).toBeNull();
  });

  it('replaces a stored rate the feed gives differently, and leaves an equal one as it was', async () => {
    const { EUR, PLN, USD } = await currencies(db.em(), 'EUR', 'USD', 'PLN');
    await storeHistoryStart(db.em(), EUR, USD);
    await storeRate(db.em(), EUR, USD, 1.2, daysAgo(1));
    await storeRate(db.em(), EUR, PLN, 4, daysAgo(1));
    const untouched = await rowVersion(EUR, PLN, daysAgo(1));
    stubEcb({ daily: [[daysAgo(1), { PLN: 4, USD: 1.25 }]] });

    const result = await service.refreshExchangeRates();

    expect(result).toMatchObject({ inserted: 4, skipped: 1, updated: 1 });
    expect(await rateOn(EUR, USD, daysAgo(1))).toBe(1.25);
    expect(await rowVersion(EUR, PLN, daysAgo(1))).toBe(untouched);
  });

  it('replaces the rates the old seeder rounded to four decimals with the feed\'s, once', async () => {
    const { EUR, HUF, USD } = await currencies(db.em(), 'EUR', 'USD', 'HUF');
    await storeHistoryStart(db.em(), EUR, USD);
    // As the old seeder stored 2021-06-01: the euro's rates as published, every other one rounded.
    const rounded: [Currency, Currency, number][] = [[EUR, HUF, 346.46], [EUR, USD, 1.2223], [HUF, EUR, 0.0029], [USD, EUR, 0.8181], [HUF, USD, 0.0035], [USD, HUF, 283.4492]];
    for (const [from, to, value] of rounded) await storeRate(db.em(), from, to, value, '2021-06-01');
    await storeDays(db.em(), [EUR, HUF, USD], [['2021-06-02', { HUF: 346.85, USD: 1.2212 }], [daysAgo(1), { HUF: 380, USD: 1.25 }]]);
    const untouched = await rowVersion(HUF, EUR, '2021-06-02');
    stubEcb({
      daily: [[daysAgo(0), { HUF: 381, USD: 1.26 }]],
      history: [[ECB_FIRST_DAY, { USD: 1.1789 }], ['2021-06-01', { HUF: 346.46, USD: 1.2223 }], ['2021-06-02', { HUF: 346.85, USD: 1.2212 }], [daysAgo(1), { HUF: 380, USD: 1.25 }], [daysAgo(0), { HUF: 381, USD: 1.26 }]],
    });

    const result = await service.refreshExchangeRates();

    expect(result).toMatchObject({ replacedRounded: { from: '2021-06-01', to: '2021-06-01' }, updated: 4 });
    expect(await rateOn(HUF, EUR, '2021-06-01')).toBe(1 / 346.46);
    expect(await rateOn(USD, EUR, '2021-06-01')).toBe(1 / 1.2223);
    expect(await rateOn(HUF, USD, '2021-06-01')).toBe(1.2223 / 346.46);
    expect(await rateOn(USD, HUF, '2021-06-01')).toBe(346.46 / 1.2223);
    expect(await rowVersion(HUF, EUR, '2021-06-02')).toBe(untouched);

    const fetchMock = stubEcb({ daily: [[daysAgo(0), { HUF: 381, USD: 1.26 }]] });
    const next = await service.refreshExchangeRates();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([DAILY_URL]);
    expect(next).toMatchObject({ mode: 'daily', replacedRounded: null, updated: 0 });
  });

  it('seeds the rates as the refresh stores them, so a refresh rewrites none', async () => {
    const seeded = await currencies(db.em(), 'EUR', 'USD', 'HUF');
    const em = db.em();
    await new ExchangeRateSeeder().run(em, { currencies: Object.values(seeded) });
    await em.flush();
    stubEcb({ history: [[ECB_FIRST_DAY, { USD: 1.1789 }], ['2021-06-01', { HUF: 346.46, USD: 1.2223 }], ['2021-06-02', { HUF: 346.85, USD: 1.2212 }], [daysAgo(1), { HUF: 380, USD: 1.25 }]] });

    const result = await service.refreshExchangeRates();

    expect(await rateOn(seeded.HUF, seeded.EUR, '2021-06-01')).toBe(1 / 346.46);
    expect(result).toMatchObject({ extendedBack: true, replacedRounded: null, skipped: 12, updated: 0 });
    expect(await rateOn(seeded.EUR, seeded.USD, ECB_FIRST_DAY)).toBe(1.1789);
  });

  it('stores the days before a history that starts late newest first, so a failed run resumes without a hole', async () => {
    const { EUR, PLN, USD } = await currencies(db.em(), 'EUR', 'USD', 'PLN');
    const history: Day[] = Array.from({ length: 1201 }, (_, n) => [daysAgo(n), { PLN: 4 + n / 10_000, USD: 1.2 + n / 10_000 }]);
    // What a fresh instance has: the seeder's days in the middle of the history.
    await storeDays(db.em(), [EUR, PLN, USD], history.slice(400, 501));
    stubEcb({ history });
    const restore = await interruptInserts(`< '${daysAgo(1100)}'`);
    try {
      await expect(service.refreshExchangeRates()).rejects.toThrow();
    } finally {
      await restore();
    }
    const kept = await db.em().count(ExchangeRate, { fromCurrency: EUR, toCurrency: PLN });

    const retry = await service.refreshExchangeRates();

    expect(kept).toBeGreaterThan(101);
    expect(retry).toMatchObject({ extendedBack: true, mode: 'full-history' });
    expect(await db.em().count(ExchangeRate, { fromCurrency: EUR, toCurrency: PLN })).toBe(1201);
    expect(await rateOn(USD, PLN, daysAgo(1200))).toBeCloseTo(4.12 / 1.32, 12);
  });

  it('does not store a rate twice when a run is repeated', async () => {
    await currencies(db.em(), 'EUR', 'USD', 'PLN');
    stubEcb({ history: [[ECB_FIRST_DAY, { PLN: 4.0712, USD: 1.1789 }], [daysAgo(2), { PLN: 4, USD: 1.25 }], [daysAgo(1), { PLN: 4.1, USD: 1.26 }]] });
    await service.refreshExchangeRates();
    stubEcb({ daily: [[daysAgo(1), { PLN: 4.1, USD: 1.26 }]] });

    const repeated = await service.refreshExchangeRates();

    expect(repeated).toMatchObject({ inserted: 0, mode: 'daily', skipped: 6, updated: 0 });
    expect(await db.em().count(ExchangeRate)).toBe(18);
  });

  it('fails when the response has no rate for any currency it knows besides the euro', async () => {
    await currencies(db.em(), 'EUR');
    stubEcb({ history: [[daysAgo(1), { USD: 1.25 }]] });

    await expect(service.refreshExchangeRates()).rejects.toThrow('ECB exchange rate response contained no parsable rows');
  });
});
