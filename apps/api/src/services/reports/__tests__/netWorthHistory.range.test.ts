import { earliestReportRangeStart } from '@wondermoney/shared';
import { describe, expect, it } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

import { getNetWorthHistoryReport } from '../netWorthHistory.service';
import type { ReportServiceInput } from '../report-filters';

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
