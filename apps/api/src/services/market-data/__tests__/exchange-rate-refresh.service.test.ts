import { beforeEach, describe, expect, it, vi } from 'vitest';

const em = vi.hoisted(() => ({ find: vi.fn(), getKysely: vi.fn() }));
vi.mock('@app/database/di', () => ({ DI: { em } }));

import { kyselyDouble } from '@app/__tests__/__helpers__/kysely-double';
import service from '@service/market-data/exchange-rate-refresh.service';

beforeEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

/** The 29 currencies the ECB publishes besides the euro (December 2026). */
const ECB_CURRENCIES = ['USD', 'JPY', 'CZK', 'DKK', 'GBP', 'HUF', 'PLN', 'RON', 'SEK', 'CHF', 'ISK', 'NOK', 'TRY', 'AUD', 'BRL', 'CAD', 'CNY', 'HKD', 'IDR', 'ILS', 'INR', 'KRW', 'MXN', 'MYR', 'NZD', 'PHP', 'SGD', 'THB', 'ZAR'];

describe('exchange rate rows', () => {
  const keys = new Map([['EUR', 1], ['GBP', 3], ['PLN', 4], ['USD', 2]]);

  it('builds the ECB rate, its inverse and every cross rate', () => {
    const rows = [...service.buildRows([{ date: '2026-06-05', rates: { GBP: 0.8, PLN: 4, USD: 1.2 } }], keys)];

    expect(rows).toHaveLength(12);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ from_currency_key: 1, rate: 1.2, to_currency_key: 2 }),
      expect.objectContaining({ from_currency_key: 2, rate: 1 / 1.2, to_currency_key: 1 }),
      expect.objectContaining({ from_currency_key: 3, rate: 1 / 0.8, to_currency_key: 1 }),
      expect.objectContaining({ from_currency_key: 2, rate: 0.8 / 1.2, to_currency_key: 3 }),
      expect.objectContaining({ from_currency_key: 4, rate: 1.2 / 4, to_currency_key: 2 }),
    ]));
  });

  it('skips a currency on a day the ECB has no rate for it', () => {
    const rows = [...service.buildRows([{ date: '2026-06-05', rates: { USD: 1.2 } }], keys)];

    expect(rows.map((row) => [row.from_currency_key, row.to_currency_key])).toEqual([[1, 2], [2, 1]]);
  });

  it('keeps only the pairs with a currency being backfilled', () => {
    const rows = [...service.buildRows([{ date: '2026-06-05', rates: { GBP: 0.8, PLN: 4, USD: 1.2 } }], keys, new Set(['PLN']))];

    expect(rows).toHaveLength(6);
    expect(rows.every((row) => row.from_currency_key === 4 || row.to_currency_key === 4)).toBe(true);
  });

  it('builds nothing without the euro', () => {
    expect([...service.buildRows([{ date: '2026-06-05', rates: { USD: 1.2 } }], new Map([['USD', 2]]))]).toEqual([]);
  });
});

describe('ECB XML', () => {
  it('imports valid rate days without rolling impossible dates into a different day', () => {
    const xml = "<Cube><Cube time='2026-02-29'><Cube currency='USD' rate='1.5'/></Cube><Cube time='2028-02-29'><Cube currency='USD' rate='1.2'/></Cube></Cube>";
    const rows = [...service.buildRows(service.parseEcbXml(xml), new Map([['EUR', 1], ['USD', 2]]))];

    expect(rows.map((row) => [row.date.toISOString(), row.from_currency_key])).toEqual([
      ['2028-02-29T00:00:00.000Z', 1],
      ['2028-02-29T00:00:00.000Z', 2],
    ]);
  });

  it('retains the valid observation when a duplicate day has no usable rates', () => {
    const series = service.parseEcbXml("<Cube><Cube time='2026-06-05'><Cube currency='USD' rate='1.2'/></Cube><Cube time='2026-06-05'><Cube currency='USD' rate='1.2.3'/><Cube currency='GBP' rate='0'/></Cube></Cube>");

    expect(series).toEqual([{ date: '2026-06-05', rates: { USD: 1.2 } }]);
  });

  it('keeps one entry per day, the last one listed, so no statement stores a pair twice', () => {
    const series = service.parseEcbXml("<Cube><Cube time='2026-06-05'><Cube currency='USD' rate='1.2'/></Cube><Cube time='2026-06-04'><Cube currency='USD' rate='1.1'/></Cube><Cube time='2026-06-05'><Cube currency='USD' rate='1.25'/></Cube></Cube>");

    expect(series).toEqual([{ date: '2026-06-04', rates: { USD: 1.1 } }, { date: '2026-06-05', rates: { USD: 1.25 } }]);
  });
});

describe('exchange rate refresh inserts', () => {
  it('stores a full history of every ECB currency in statements Postgres accepts, each day in one of them', async () => {
    const database = kyselyDouble((query) => (query.sql.startsWith('insert') ? Array.from({ length: query.parameters.length / 4 }, () => ({ created: true })) : []));
    em.getKysely.mockReturnValue(database.db);
    em.find.mockResolvedValue(['EUR', ...ECB_CURRENCIES].map((code, index) => ({ code, currencyKey: index + 1 })));
    const days = ['2026-06-01', '2026-06-02', '2026-06-03'].map((date) => `<Cube time='${date}'>${ECB_CURRENCIES.map((code, index) => `<Cube currency='${code}' rate='${index + 1}.5'/>`).join('')}</Cube>`);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(`<Cube>${days.join('')}</Cube>`) }));

    const result = await service.refreshExchangeRates();

    const inserts = database.queries.filter((query) => query.sql.startsWith('insert'));
    expect(result).toMatchObject({ currencies: 30, inserted: 3 * 30 * 29, mode: 'full-history', totalRows: 3 * 30 * 29 });
    expect(inserts.length).toBeGreaterThan(1);
    expect(inserts.every((query) => query.parameters.length <= 65_535)).toBe(true);
    expect(inserts.every((query) => (query.parameters.length / 4) % (30 * 29) === 0)).toBe(true);
  });
});
