import { describe, expect, it } from 'vitest';

import { firstShortfall } from '../lib/account-shortfall';

const now = new Date('2028-02-28T23:59:59Z');
const window = { days: 30, from: '2028-02-28' };
const account = {
  accountKey: 7,
  accountType: 'CHECKING',
  source: 'manual',
  closed: false,
  balance: 100,
  currencyKey: { code: 'USD' },
  accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } },
  appuserCurrencyBalance: 90,
  fxStatus: 'exact',
};
const points = Array.from({ length: 30 }, (_, i) => ({
  date: new Date(Date.UTC(2028, 1, 28 + i)).toISOString().slice(0, 10),
  balance: [0, -5, -12][i] ?? 10,
}));
const item = { accountKey: 7, currency: 'USD', date: '2028-02-29', amount: 5 };
const series = {
  accountKey: 7,
  currency: 'USD',
  complete: true,
  openingBalance: 100,
  points,
  lowPoint: points[2],
  projected: [{ ...item, date: window.from, amount: 100 }, item, { ...item, date: '2028-03-01', amount: 7 }],
};

describe('account shortfall', () => {
  it('uses the first negative daily balance after exact zero, even when it later dips further and recovers', () => {
    expect(firstShortfall(account, window, series, now)?.point).toEqual({ date: '2028-02-29', balance: -5 });
    const zero = points.map((p) => ({ ...p, balance: 0 }));
    expect(firstShortfall(account, window, { ...series, points: zero, lowPoint: zero[0] }, now)).toBeNull();
  });

  it('accepts a zero opening and a bill or installment today without subtracting it again', () => {
    const today = points.map((p) => ({ ...p, balance: -5 }));
    const due = { ...item, date: window.from };
    for (const projected of [[], [due]]) {
      const result = firstShortfall(
        { ...account, accountType: 'CASH', balance: 0 },
        window,
        {
          ...series,
          openingBalance: 0,
          points: today,
          lowPoint: today[0],
          projected,
          projectedInstallments: projected.length ? [] : [due],
        },
        now,
      );
      expect(result?.point).toEqual(today[0]);
    }
  });

  it('requires an open, known cash account, matching balance and usable currency', () => {
    for (const change of [
      { closed: true },
      { creditCard: {} },
      { accountKey: 8 },
      { balance: null },
      { balance: 99 },
      { fxStatus: 'missing' },
      { appuserCurrencyBalance: null },
      { currencyKey: { code: 'EUR' } },
      { balanceDerivedAt: now.toISOString() },
      { bankUnavailableSince: now.toISOString() },
      { source: 'unknown' },
      ...['CREDIT_CARD', 'MORTGAGE', 'LOAN', 'INVESTMENT', 'OTHER', null].map((accountType) => ({ accountType })),
    ])
      expect(firstShortfall({ ...account, ...change }, window, series, now)).toBeNull();
    expect(firstShortfall({ ...account, balance: -1 }, window, { ...series, openingBalance: -1 }, now)).toBeNull();
  });

  it('requires recent confirmed bank balances and successful sync, without applying that rule to manual accounts', () => {
    const bank = { ...account, accountType: 'SAVINGS', source: 'open_banking', refreshedAt: now.toISOString() };
    const syncStatus = { staleness: 'fresh', lastSyncedAt: now.toISOString() };
    expect(firstShortfall({ ...bank, syncStatus }, window, series, now)?.point).toEqual(points[1]);
    for (const stale of [undefined, 'stale', 'very_stale', 'error']) {
      expect(
        firstShortfall(
          { ...bank, syncStatus: stale ? { ...syncStatus, staleness: stale } : null },
          window,
          series,
          now,
        ),
      ).toBeNull();
    }
    for (const date of [null, 'invalid', '2028-02-27T23:59:59Z']) {
      expect(firstShortfall({ ...bank, syncStatus, refreshedAt: date }, window, series, now)).toBeNull();
      expect(
        firstShortfall({ ...bank, syncStatus: { ...syncStatus, lastSyncedAt: date } }, window, series, now),
      ).toBeNull();
    }
  });

  it('rejects stale UTC windows, incomplete points, missing FX and missing or unrelated contributors', () => {
    expect(firstShortfall(account, window, series, new Date('2028-02-29T00:00:00Z'))).toBeNull();
    expect(firstShortfall(account, { ...window, days: 90 }, series, now)).toBeNull();
    for (const change of [
      { complete: false },
      { lowPoint: null },
      { openingBalance: null },
      { accountKey: 8 },
      { points: points.slice(1) },
      { points: [points[1]!, ...points.slice(1)] },
      { points: [...points.slice(0, 29), { ...points[29]!, balance: NaN }] },
      { projected: [] },
      { projected: [series.projected[0]!] },
      { projected: [{ ...item, accountKey: 8 }] },
      { projected: [{ ...item, currency: 'EUR' }] },
    ])
      expect(firstShortfall(account, window, { ...series, ...change }, now)).toBeNull();
  });
});
