import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';
import { vi } from 'vitest';

import type { ReportServiceInput } from '../report-filters';

const historyService = vi.hoisted(() => ({ getNetWorthHistory: vi.fn() }));
vi.mock('@service/net-worth/net-worth.service', () => ({ default: historyService }));

import { getNetWorthHistoryReport } from '../netWorthHistory.service';

interface ClosingValue {
  date: string;
  netWorth: number;
}

interface Point {
  day: number;
  status: 'complete' | 'missing' | 'partial';
  value: number;
}

const CLOSING_VALUE = 'each reported month uses its latest complete valuation';
const input = {
  filters: { includePending: false, includeTransfers: false, timezone: 'UTC' },
  tenant: { tenantKey: 123 },
  user: { appuserKey: 1 },
} as ReportServiceInput;
const point = (day: number, status: Point['status'], value: number): Point => ({ day, status, value });
const asDate = (day: number) => new Date(Date.UTC(2026, 3, day));

oracleProperty<Point[], ClosingValue[]>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'monthly closes'
        ? { ...item, value: [{ date: '2026-04-01T00:00:00.000Z', netWorth: 1750 }] }
        : item),
      history: { constructed: 'a partial point follows the complete close' },
      law: CLOSING_VALUE,
      name: 'replaces a complete close with a partial valuation',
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
      observe('monthly closes', report.map(({ date, netWorth }) => ({ date, netWorth })));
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
    ],
    fixedSeeds: [1, 2, 3],
    runs: 32,
    states: ['complete', 'missing', 'partial'],
  },
  id: 'net worth history closes on complete valuations',
  law: {
    authority: 'The monthly closing rule in netWorthHistory.service.ts and the documented completeness distinction in currentNetWorthHistoryPoint.',
    limits: 'Monthly snapshots and live history points, including live points that have a numeric subtotal with incomplete data.',
    statement: 'For each month with a complete valuation, report the latest complete value. A month without a complete valuation has no closing value.',
  },
  model: (history) => {
    const closes = new Map<number, ClosingValue>();
    for (const { day, value } of history.filter(({ status }) => status === 'complete').toSorted((a, b) => b.day - a.day)) {
      const month = asDate(day).getUTCMonth();
      if (!closes.has(month)) closes.set(month, { date: new Date(Date.UTC(2026, month, 1)).toISOString(), netWorth: value });
    }
    return [...closes.values()].reverse();
  },
  owns: ['src/services/reports/netWorthHistory.service.ts#closingPointPerMonth'],
  reached: (history) => [...new Set(history.map(({ status }) => status))],
});
