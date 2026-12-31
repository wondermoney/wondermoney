/**
 * This oracle owns which valuation closes each month in the net worth report, and whether the month is
 * marked complete: the rows of `getNetWorthHistoryReport`.
 *
 * ```ts
 * const closes = async () => (await getNetWorthHistoryReport(input)).data.map((row) => [row.netWorth, row.isComplete])
 * closes() // → [[20000, false]] when April has `2026-04-03 20000 complete` and `2026-04-30 1750 partial`
 * closes() // → [[0, true]] when April has `2026-04-03 900 complete` and `2026-04-30 0 complete`
 * closes() // → [[50, false]] when April has `2026-04-03 900 partial` and `2026-04-20 50 partial`
 * closes() // → [] when all that is known of April is `2026-04-20 unknown`
 * ```
 *
 * A portfolio added on the 20th and not priced yet leaves the last total of the month short. Closing on
 * that total shows a drop that never happened; calling the earlier one complete hides that something is
 * missing.
 *
 * The law:
 *
 * - Latest complete value, else the latest known. A month with a complete valuation reports the latest
 *   one, and is complete only when no later valuation in it is partial or missing. A month without one
 *   reports its latest known total, marked incomplete, and a month in which nothing is known has no
 *   closing value. Issue #1822, the maintainer's decision there, 2026-12-24: partly known months show the
 *   known total, marked as incomplete.
 *
 * The model looks each month up afresh, newest valuation first. Histories give the points in any order
 * over five months.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';
import { vi } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';
import { Appuser } from '@entity/Appuser';
import { Tenant } from '@entity/Tenant';

import type { ReportServiceInput } from '../report-filters';

const historyService = vi.hoisted(() => ({ getNetWorthHistory: vi.fn() }));
vi.mock('@service/net-worth/net-worth.service', () => ({ default: historyService }));

import { getNetWorthHistoryReport } from '../netWorthHistory.service';

interface ClosingValue {
  date: string;
  isComplete: boolean;
  netWorth: number;
}

interface Point {
  day: number;
  status: 'complete' | 'missing' | 'partial';
  value: number;
}

const CLOSING_VALUE = 'each month closes on its latest complete valuation, else on its latest known total, and is complete only when its last valuation is';
const input = {
  filters: { includePending: false, includeTransfers: false, timezone: 'UTC' },
  tenant: entityFixture(Tenant, { tenantKey: 123 }),
  user: entityFixture(Appuser, { appuserKey: 1 }),
} as ReportServiceInput;
const point = (day: number, status: Point['status'], value: number): Point => ({ day, status, value });
const asDate = (day: number) => new Date(Date.UTC(2026, 3, day));

oracleProperty<Point[], ClosingValue[]>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'monthly closes'
        ? { ...item, value: [{ date: '2026-04-01T00:00:00.000Z', isComplete: false, netWorth: 1750 }] }
        : item),
      history: { constructed: 'a partial point follows the complete close' },
      law: CLOSING_VALUE,
      name: 'replaces a complete close with a partial valuation',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'monthly closes'
        ? { ...item, value: [{ date: '2026-04-01T00:00:00.000Z', isComplete: true, netWorth: 200 }] }
        : item),
      history: { constructed: 'a month has only partial or missing valuations' },
      law: CLOSING_VALUE,
      name: 'leaves out a month known only in part',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'monthly closes'
        ? { ...item, value: [{ date: '2026-04-01T00:00:00.000Z', isComplete: true, netWorth: 3000 }, { date: '2026-05-01T00:00:00.000Z', isComplete: true, netWorth: 23_000 }] }
        : item),
      history: { constructed: 'a portfolio is added within a month and first priced in the next' },
      law: CLOSING_VALUE,
      name: 'calls a month complete although a later valuation in it is partial',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'monthly closes'
        ? { ...item, value: [{ date: '2026-05-01T00:00:00.000Z', isComplete: true, netWorth: 60 }] }
        : item),
      history: { constructed: 'a later partial total replaces an earlier one' },
      law: CLOSING_VALUE,
      name: 'does not say that a month is known only in part',
    },
  ],
  check: (_history, seen, expected) =>
    differs('monthly closes', CLOSING_VALUE, seen.find((item) => item.checkpoint === 'monthly closes')?.value, expected) ?? pass,
  driver: async (history, observe) => {
    historyService.getNetWorthHistory.mockResolvedValue({
      points: history.map(({ day, status, value }) => ({
        accountsTotal: status === 'missing' ? null : value,
        date: asDate(day).toISOString().slice(0, 10),
        isComplete: status === 'complete',
        loansTotal: 0,
        manualAssetsTotal: 0,
        portfoliosTotal: 0,
        totalNetWorth: status === 'missing' ? null : value,
      })),
    });
    try {
      const { data: report } = await getNetWorthHistoryReport(input);
      observe('monthly closes', report.map(({ date, isComplete, netWorth }) => ({ date, isComplete, netWorth })));
    } catch (error) {
      observe('monthly closes', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.uniqueArray(fc.record({
      day: fc.integer({ max: 150, min: 1 }),
      status: fc.constantFrom('complete', 'missing', 'partial'),
      value: fc.integer({ max: 500_000, min: -50_000 }),
    }), { maxLength: 24, selector: (entry) => entry.day }),
    constructed: [
      { build: () => [point(3, 'complete', 20_000), point(30, 'partial', 1750)], enters: ['complete', 'partial'], name: 'a partial point follows the complete close' },
      { build: () => [point(30, 'complete', 200), point(45, 'partial', 50), point(60, 'missing', 0)], enters: ['complete', 'missing', 'partial'], name: 'a month has only partial or missing valuations' },
      { build: () => [point(30, 'complete', 0), point(16, 'complete', 750), point(3, 'complete', 900)], enters: ['complete'], name: 'an out-of-order full valuation can close at zero' },
      { build: () => [point(45, 'partial', 60), point(35, 'partial', 50), point(50, 'missing', 0)], enters: ['missing', 'partial'], name: 'a later partial total replaces an earlier one' },
      { build: () => [point(3, 'complete', 3000), point(20, 'partial', 3000), point(30, 'partial', 3000), point(50, 'complete', 23_000)], enters: ['complete', 'partial'], name: 'a portfolio is added within a month and first priced in the next' },
      { build: () => [point(3, 'complete', 900), point(20, 'missing', 0)], enters: ['complete', 'missing'], name: 'nothing is known after the complete close' },
      { build: () => [point(10, 'missing', 0), point(20, 'missing', 0)], enters: ['missing'], name: 'nothing is known in a month' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 32,
    states: ['complete', 'missing', 'partial'],
  },
  id: 'net worth history closes on complete valuations, else on known totals',
  law: {
    authority: 'Issue #1822, the maintainer\'s decision there (option A, 2026-12-24): partly known months show the known total, marked as incomplete.',
    limits: 'Monthly snapshots and live history points, including live points that have a numeric subtotal with incomplete data.',
    statement: 'For each month with a complete valuation, report the latest complete value. Mark the month complete only when no later valuation in it is partial or missing. A month without a complete valuation reports its latest known total, marked incomplete. A month in which nothing is known has no closing value.',
  },
  model: (history) => {
    const months = [...new Set(history.map(({ day }) => asDate(day).getUTCMonth()))].toSorted((a, b) => a - b);
    return months.flatMap((month): ClosingValue[] => {
      const newestFirst = history.filter((entry) => asDate(entry.day).getUTCMonth() === month).toSorted((a, b) => b.day - a.day);
      // A complete valuation gives the value even when a later one is not complete; the mark follows the later one.
      const close = newestFirst.find(({ status }) => status === 'complete') ?? newestFirst.find(({ status }) => status === 'partial');
      return close ? [{ date: new Date(Date.UTC(2026, month, 1)).toISOString(), isComplete: newestFirst[0]?.status === 'complete', netWorth: close.value }] : [];
    });
  },
  owns: ['src/services/reports/netWorthHistory.service.ts#closingPointPerMonth'],
  reached: (history) => [...new Set(history.map(({ status }) => status))],
});
