import type { EntityManager } from '@mikro-orm/postgresql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { currencyFor } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { FEED_RATES_ONLY, resolveExchangeRate } from '@service/currency/exchange-rate';
import service from '@service/market-data/exchange-rate-refresh.service';

const DAILY_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const HISTORY_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml';

type Day = [date: string, rates: Record<string, number>];

/** The ECB's XML, single-quoted as it publishes it. */
function ecbXml(days: Day[]) {
  const cubes = days.map(([date, rates]) => `    <Cube time='${date}'>\n${Object.entries(rates).map(([code, rate]) => `      <Cube currency='${code}' rate='${rate}'/>`).join('\n')}\n    </Cube>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gesmes:Envelope>\n  <Cube>\n${cubes.join('\n')}\n  </Cube>\n</gesmes:Envelope>`;
}

/** The ECB feed, answering the daily and the history URL; every request is recorded. */
function stubEcb(feed: { daily?: Day[]; history?: Day[] }) {
  const fetchMock = vi.fn((url: string) => {
    const days = url === DAILY_URL ? feed.daily : url === HISTORY_URL ? feed.history : undefined;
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
    await storeRate(db.em(), EUR, USD, 1.25, daysAgo(1));
    await storeRate(db.em(), EUR, PLN, 4, daysAgo(1));
    const fetchMock = stubEcb({ daily: [[daysAgo(0), { PLN: 4.2, USD: 1.3 }]], history: [] });

    const result = await service.refreshExchangeRates();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([DAILY_URL]);
    expect(result).toMatchObject({ backfilled: [], mode: 'daily', totalRows: 6 });
    expect(await rate(PLN, USD, daysAgo(0))).toBeCloseTo(1.3 / 4.2, 12);
  });

  it('refetches the full history after a gap of more than a few days', async () => {
    const { EUR, USD } = await currencies(db.em(), 'EUR', 'USD');
    await storeRate(db.em(), EUR, USD, 1.2, daysAgo(10));
    const fetchMock = stubEcb({ history: [[daysAgo(5), { USD: 1.22 }], [daysAgo(4), { USD: 1.24 }]] });

    const result = await service.refreshExchangeRates();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([HISTORY_URL]);
    expect(result).toMatchObject({ inserted: 4, mode: 'full-history' });
    expect(await rate(EUR, USD, daysAgo(5))).toBe(1.22);
  });

  it('does not store a rate twice when a run is repeated', async () => {
    await currencies(db.em(), 'EUR', 'USD', 'PLN');
    stubEcb({ history: [[daysAgo(2), { PLN: 4, USD: 1.25 }], [daysAgo(1), { PLN: 4.1, USD: 1.26 }]] });
    await service.refreshExchangeRates();
    stubEcb({ daily: [[daysAgo(1), { PLN: 4.1, USD: 1.26 }]] });

    const repeated = await service.refreshExchangeRates();

    expect(repeated).toMatchObject({ inserted: 0, mode: 'daily', skipped: 6 });
    expect(await db.em().count(ExchangeRate)).toBe(12);
  });

  it('fails when the response has no rate for any currency it knows besides the euro', async () => {
    await currencies(db.em(), 'EUR');
    stubEcb({ history: [[daysAgo(1), { USD: 1.25 }]] });

    await expect(service.refreshExchangeRates()).rejects.toThrow('ECB exchange rate response contained no parsable rows');
  });
});
