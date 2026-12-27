import { earliestReportRangeStart } from '@wondermoney/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

import { getNetWorthHistoryReport } from '../netWorthHistory.service';
import type { ReportServiceInput } from '../report-filters';
import { monthRange } from '../report-months';

/*
 * The net worth report has a row for every month of the range asked for, however long, up to the
 * longest range the API accepts ("All time"). Without a range (the home chart) it covers a year.
 */
describe('net worth history report range', () => {
  const db = useTestDatabase();

  const now = new Date();
  const monthKey = (date: Date) => date.toISOString().slice(0, 7);
  const monthsBetween = (from: Date, to: Date) => (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth();

  async function householdSince(since: Date) {
    const em = db.em();
    const seeded = await seedHousehold(em);
    await em.getConnection().execute(
      'update "account" set "created_at" = ?, "appuser_currency_balance" = 1000, "opening_balance" = 1000, "opening_balance_date" = ? where "account_key" = ?',
      [since, since, seeded.account.accountKey],
    );
    return seeded;
  }

  const report = async (seeded: Awaited<ReturnType<typeof seedHousehold>>, filters: Record<string, unknown>) =>
    (await getNetWorthHistoryReport({ filters: { timezone: 'UTC', ...filters }, tenant: seeded.tenant, user: seeded.appuser } as unknown as ReportServiceInput)).data;

  it('starts "Last 12 months" at the month a year ago, not the month after', async () => {
    const seeded = await householdSince(new Date(Date.UTC(now.getUTCFullYear() - 3, 0, 1)));
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, now.getUTCDate()));

    const rows = await report(seeded, { fromDate: from.toISOString(), toDate: now.toISOString() });

    expect(rows[0]?.date.slice(0, 7)).toBe(monthKey(from));
    expect(rows).toHaveLength(13);
    for (const row of rows) expect(row.netWorth).toBe(1000);
  });

  it('covers a custom range longer than a year', async () => {
    const seeded = await householdSince(new Date(Date.UTC(now.getUTCFullYear() - 3, 0, 1)));
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 24, 1));

    const rows = await report(seeded, { fromDate: from.toISOString(), toDate: now.toISOString() });

    expect(rows.map((row) => row.date.slice(0, 7))).toEqual(Array.from({ length: 25 }, (_, index) => monthKey(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + index, 1)))));
  });

  it('covers "All time", the longest range the API accepts', async () => {
    const from = earliestReportRangeStart(now);
    const seeded = await householdSince(new Date(Date.UTC(from.getUTCFullYear() - 1, 0, 1)));

    const rows = await report(seeded, { fromDate: from.toISOString(), toDate: now.toISOString() });

    expect(rows[0]?.date.slice(0, 7)).toBe(monthKey(from));
    expect(rows).toHaveLength(monthsBetween(from, now) + 1);
  });

  it('starts "All time" at the month the household began tracking, not ten years of zeros before it', async () => {
    const began = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 15));
    const seeded = await householdSince(began);

    const rows = await report(seeded, { fromDate: earliestReportRangeStart(now).toISOString(), toDate: now.toISOString() });

    expect(rows[0]?.date.slice(0, 7)).toBe(monthKey(began));
    expect(rows).toHaveLength(13);
    for (const row of rows) expect(row.netWorth).toBe(1000);
  });

  it('starts a range that begins inside the history where it was asked to', async () => {
    const seeded = await householdSince(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 15)));
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 6, 1));

    const rows = await report(seeded, { fromDate: from.toISOString(), toDate: now.toISOString() });

    expect(rows[0]?.date.slice(0, 7)).toBe(monthKey(from));
    expect(rows).toHaveLength(7);
  });

  it('covers a past range ending before today', async () => {
    const seeded = await householdSince(new Date(Date.UTC(now.getUTCFullYear() - 5, 0, 1)));
    const from = new Date(Date.UTC(now.getUTCFullYear() - 4, 0, 1));
    const to = new Date(Date.UTC(now.getUTCFullYear() - 2, 11, 31, 12));

    const rows = await report(seeded, { fromDate: from.toISOString(), toDate: to.toISOString() });

    expect(rows[0]?.date.slice(0, 7)).toBe(monthKey(from));
    expect(rows.at(-1)?.date.slice(0, 7)).toBe(monthKey(to));
    expect(rows).toHaveLength(36);
  });

  it('covers the last year without a range, as the home chart asks', async () => {
    const seeded = await householdSince(new Date(Date.UTC(now.getUTCFullYear() - 3, 0, 1)));

    const rows = await report(seeded, {});

    expect(rows).toHaveLength(12);
    expect(rows.at(-1)?.date.slice(0, 7)).toBe(monthKey(now));
  });
});

/*
 * The months a row stands for are those of the viewer's own calendar that the range touches, on
 * either side of UTC, and each closes on the last of that month's money, not the next one's.
 */
describe('net worth history report months on the viewer\'s calendar', () => {
  const db = useTestDatabase();

  afterEach(() => {
    vi.useRealTimers();
  });

  const ZONES = ['UTC', 'America/Sao_Paulo', 'America/New_York', 'America/St_Johns', 'Pacific/Pago_Pago', 'Europe/Lisbon', 'Asia/Kolkata', 'Asia/Tokyo', 'Pacific/Kiritimati'];

  /** An account opened with 1000 on `since`; every running balance is the caller's to add. */
  async function household(since = new Date('2026-01-01T00:00:00Z')) {
    const em = db.em();
    const seeded = await seedHousehold(em);
    await em.getConnection().execute(
      'update "account" set "created_at" = ?, "appuser_currency_balance" = 500, "opening_balance" = 1000, "opening_balance_date" = ? where "account_key" = ?',
      [since, since, seeded.account.accountKey],
    );
    const report = async (filters: Record<string, unknown>) =>
      (await getNetWorthHistoryReport({ filters, tenant: seeded.tenant, user: seeded.appuser } as unknown as ReportServiceInput)).data;
    return {
      add: (date: string, balance: number, { amount = -1, status = 'BOOKED' }: { amount?: number; status?: 'BOOKED' | 'PENDING' } = {}) =>
        addTransaction(em, seeded, { amount, appuserCurrencyBalance: balance, date: new Date(date), status }),
      report,
      rows: async (filters: Record<string, unknown>) => (await report(filters)).map((row) => [row.date.slice(0, 7), row.netWorth]),
    };
  }

  const clock = (now: string) => vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });

  it.each(ZONES)('has one row for August in %s, without the bookings of 1 September', async (timezone) => {
    const { add, rows } = await household();
    await add('2026-08-31T00:00:00Z', 900);
    await add('2026-09-01T00:00:00Z', 500);

    expect(await rows({ timezone, ...monthRange('2026-08', timezone) })).toEqual([['2026-08', 900]]);
  });

  it.each(ZONES)('has every month from March to November in %s, across the clock changes', async (timezone) => {
    const { rows } = await household();

    const found = await rows({ fromDate: monthRange('2026-03', timezone).fromDate, timezone, toDate: monthRange('2026-11', timezone).toDate });

    expect(found.map(([month]) => month)).toEqual(['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
  });

  it('has both months of a range of two days across a month end', async () => {
    const { rows } = await household();

    // 31 July and 1 August in São Paulo.
    expect(await rows({ fromDate: '2026-07-31T03:00:00.000Z', timezone: 'America/Sao_Paulo', toDate: '2026-08-02T02:59:59.999Z' })).toEqual([['2026-07', 1000], ['2026-08', 1000]]);
  });

  it('closes August west of UTC on an entry made on its last evening', async () => {
    const { add, rows } = await household();
    // 31 August, 22:00 in São Paulo.
    await add('2026-09-01T01:00:00Z', 800);

    expect(await rows({ timezone: 'America/Sao_Paulo', ...monthRange('2026-08', 'America/Sao_Paulo') })).toEqual([['2026-08', 800]]);
  });

  describe.each([
    ['Pacific/Honolulu', '2026-09-01T08:00:00Z'],
    ['America/St_Johns', '2026-09-01T00:30:00Z'],
    ['UTC', '2026-08-31T22:00:00Z'],
    ['Asia/Kolkata', '2026-08-31T16:30:00Z'],
    ['Pacific/Tongatapu', '2026-08-31T09:00:00Z'],
  ])('an entry at 22:00 on 31 August in %s with bookings on 1 September', (timezone, evening) => {
    const august = monthRange('2026-08', timezone);

    /** Rows with the running balances the chain stores: 1000 less every amount up to each, in date order. */
    const store = async (add: Awaited<ReturnType<typeof household>>['add'], amounts: [date: string, amount: number][]) => {
      let balance = 1000;
      for (const [date, amount] of amounts.toSorted(([a], [b]) => Date.parse(a) - Date.parse(b))) {
        balance += amount;
        await add(date, balance, { amount });
      }
    };

    it('counts in August, and the bookings do not', async () => {
      const { add, rows } = await household();
      await store(add, [['2026-08-31T00:00:00Z', -100], [evening, -30], ['2026-09-01T00:00:00Z', -400], ['2026-09-01T00:00:00Z', 50]]);

      expect(await rows({ timezone, ...august })).toEqual([['2026-08', 870]]);
    });

    it('counts in August with nothing recorded before it', async () => {
      const { add, rows } = await household();
      await store(add, [[evening, -30], ['2026-09-01T00:00:00Z', -400]]);

      expect(await rows({ timezone, ...august })).toEqual([['2026-08', 970]]);
    });

    it('leaves the close alone for a pending row, a deleted one and another household\'s on 1 September', async () => {
      const { add, rows } = await household();
      await store(add, [['2026-08-31T00:00:00Z', -100], [evening, -30], ['2026-09-01T00:00:00Z', -400]]);
      const pending = await add('2026-09-01T00:00:00Z', 0, { amount: -7, status: 'PENDING' });
      const deleted = await add('2026-09-01T00:00:00Z', 0, { amount: -11 });
      const stray = await add('2026-09-01T00:00:00Z', 0, { amount: -13 });
      const neighbour = await seedHousehold(db.em());
      const connection = db.em().getConnection();
      await connection.execute('update "transaction" set "appuser_currency_balance" = null where "transaction_key" = ?', [pending.transactionKey]);
      await connection.execute('update "transaction" set "deleted_at" = now() where "transaction_key" = ?', [deleted.transactionKey]);
      await connection.execute('update "transaction" set "tenant_key" = ? where "transaction_key" = ?', [neighbour.tenant.tenantKey, stray.transactionKey]);

      expect(await rows({ timezone, ...august })).toEqual([['2026-08', 870]]);
    });
  });

  it('starts from the opening balance when no balance is stored before such a booking', async () => {
    const { add, rows } = await household();
    const unknown = await add('2026-09-01T00:00:00Z', 550);
    // 31 August, 22:00 in São Paulo.
    await add('2026-09-01T01:00:00Z', 600, { amount: -400 });
    const other = await household();
    await other.add('2026-09-01T01:00:00Z', 7, { amount: -3 });
    const forgetAmount = (transactionKey: number) => db.em().getConnection().execute('update "transaction" set "appuser_settlement_amount" = null, "fx_status" = \'missing\' where "transaction_key" = ?', [transactionKey]);
    await forgetAmount(unknown.transactionKey);

    const august = { timezone: 'America/Sao_Paulo', ...monthRange('2026-08', 'America/Sao_Paulo') };
    expect(await rows(august)).toEqual([['2026-08', 600]]);
  });

  it('keeps the opening balance of an account whose owner was deleted', async () => {
    const { add, rows } = await household();
    const unknown = await add('2026-09-01T00:00:00Z', 550);
    await add('2026-09-01T01:00:00Z', 600, { amount: -400 });
    const connection = db.em().getConnection();
    await connection.execute('update "transaction" set "appuser_settlement_amount" = null, "settlement_amount" = null, "fx_status" = \'missing\' where "transaction_key" = ?', [unknown.transactionKey]);
    await connection.execute('update "account" set "account_owner_appuser_key" = null where "account_key" = (select "account_key" from "transaction" where "transaction_key" = ?)', [unknown.transactionKey]);

    expect(await rows({ timezone: 'America/Sao_Paulo', ...monthRange('2026-08', 'America/Sao_Paulo') })).toEqual([['2026-08', 1000]]);
  });

  it('marks an evening with neither an amount nor a running balance incomplete even without a midnight booking', async () => {
    const { add, report } = await household();
    const payment = await add('2026-09-01T01:00:00Z', 600, { amount: -400 });
    const connection = db.em().getConnection();
    await connection.execute('update "transaction" set "appuser_settlement_amount" = null, "appuser_currency_balance" = null, "fx_status" = ? where "transaction_key" = ?', ['missing', payment.transactionKey]);
    const timezone = 'America/Sao_Paulo';
    const august = { timezone, ...monthRange('2026-08', timezone) };
    expect(await report(august)).toMatchObject([{ isComplete: false, netWorth: 1000 }]);

    // A later running balance already includes the payment.
    await add('2026-09-01T02:00:00Z', 570, { amount: -30 });
    expect(await report(august)).toMatchObject([{ isComplete: true, netWorth: 570 }]);
  });

  it('marks the close on the opening balance incomplete when the evening\'s amount is not known either', async () => {
    const { add, report } = await household();
    const unknown = [await add('2026-09-01T00:00:00Z', 550), await add('2026-09-01T01:00:00Z', 600, { amount: -400 })];
    for (const { transactionKey } of unknown) {
      await db.em().getConnection().execute('update "transaction" set "appuser_settlement_amount" = null, "fx_status" = \'missing\' where "transaction_key" = ?', [transactionKey]);
    }

    for (const timezone of ['America/Sao_Paulo', 'UTC', 'Europe/Lisbon']) {
      const august = await report({ timezone, ...monthRange('2026-08', timezone) });
      expect(august).toMatchObject([{ isComplete: timezone !== 'America/Sao_Paulo', netWorth: 1000 }]);
    }
  });

  it('leaves out a 1 September booking whose amount is not known and keeps the evening of 31 August', async () => {
    const { add, report } = await household();
    await add('2026-08-31T00:00:00Z', 900);
    const unknown = await add('2026-09-01T00:00:00Z', 500);
    // 31 August, 22:00 and 23:00 in São Paulo.
    const evening = await add('2026-09-01T01:00:00Z', 400, { amount: -100 });
    await add('2026-09-01T02:00:00Z', 380, { amount: -20 });
    // 1 September, 01:00 there.
    await add('2026-09-01T04:00:00Z', 330, { amount: -50 });
    const other = await household();
    await other.add('2026-09-01T01:00:00Z', 7, { amount: -3 });
    const forgetAmount = (transactionKey: number) => db.em().getConnection().execute('update "transaction" set "appuser_settlement_amount" = null, "fx_status" = \'missing\' where "transaction_key" = ?', [transactionKey]);
    await forgetAmount(unknown.transactionKey);

    const august = { timezone: 'America/Sao_Paulo', ...monthRange('2026-08', 'America/Sao_Paulo') };
    expect(await report(august)).toMatchObject([{ isComplete: true, netWorth: 780 }]);
    // An evening amount that is not known either cannot be counted: never a balance that holds the booking.
    await forgetAmount(evening.transactionKey);
    expect(await report(august)).toMatchObject([{ isComplete: false, netWorth: 900 }]);
  });

  it('closes on the household\'s own rows, whatever another household holds on the same days', async () => {
    const { add, rows } = await household();
    // 31 August, 22:00 in São Paulo.
    await add('2026-09-01T01:00:00Z', 800);
    const other = await household();
    await other.add('2026-09-01T00:00:00Z', 7);
    await other.add('2026-09-01T02:00:00Z', 9);

    expect(await rows({ timezone: 'America/Sao_Paulo', ...monthRange('2026-08', 'America/Sao_Paulo') })).toEqual([['2026-08', 800]]);
  });

  it('leaves an entry made on the morning of 1 September out of August east of UTC', async () => {
    const { add, rows } = await household();
    await add('2026-08-31T00:00:00Z', 900);
    // 1 September, 08:00 in Tokyo.
    await add('2026-08-31T23:00:00Z', 500);

    expect(await rows({ timezone: 'Asia/Tokyo', ...monthRange('2026-08', 'Asia/Tokyo') })).toEqual([['2026-08', 900]]);
  });

  it('starts the current month east of UTC while UTC is still in the month before', async () => {
    const { rows } = await household();
    clock('2026-08-31T23:00:00Z');

    expect(await rows({ timezone: 'Asia/Tokyo', ...monthRange('2026-09', 'Asia/Tokyo') })).toEqual([['2026-09', 500]]);
  });

  it('stays in the current month west of UTC once UTC is in the month after, at today\'s balance', async () => {
    const { rows } = await household();
    clock('2026-09-01T01:00:00Z');

    expect(await rows({ fromDate: '2026-08-01T03:00:00.000Z', timezone: 'America/Sao_Paulo', toDate: '2026-09-01T01:00:00.000Z' })).toEqual([['2026-08', 500]]);
  });

  it('counts an account added this evening west of UTC', async () => {
    const { rows } = await household(new Date('2026-09-01T00:30:00Z'));
    clock('2026-09-01T01:00:00Z');

    expect(await rows({ timezone: 'America/Sao_Paulo', ...monthRange('2026-08', 'America/Sao_Paulo') })).toEqual([['2026-08', 500]]);
  });

  it('reads the end of the range in UTC when the request names no time zone', async () => {
    const { rows } = await household();

    expect(await rows({ fromDate: '2026-08-01T00:00:00.000Z', toDate: '2026-08-31T23:59:59.999Z' })).toEqual([['2026-08', 1000]]);
    expect(await rows({ fromDate: '2026-08-01T03:00:00.000Z', toDate: '2026-09-01T02:59:59.999Z' })).toEqual([['2026-08', 1000], ['2026-09', 1000]]);
  });
});
