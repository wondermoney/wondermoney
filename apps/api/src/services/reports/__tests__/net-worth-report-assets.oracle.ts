import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';
import { vi } from 'vitest';

import type { ReportServiceInput } from '../report-filters';

const historyService = vi.hoisted(() => ({ getNetWorthHistory: vi.fn() }));
vi.mock('@service/net-worth/net-worth.service', () => ({ default: historyService }));

import { getNetWorthHistoryReport, type NetWorthHistoryRow } from '../netWorthHistory.service';

interface ClosingPoint {
  accounts: null | number;
  loans: null | number;
  manualAssets: null | number;
  month: string;
  portfolios: null | number;
}

const DECIMAL_ASSETS = 'reported assets round once after adding all asset balances';
const input = {
  filters: { includePending: false, includeTransfers: false, timezone: 'UTC' },
  tenant: { tenantKey: 123 },
  user: { appuserKey: 1 },
} as ReportServiceInput;

const assets = ({ accounts, manualAssets, portfolios }: ClosingPoint): number =>
  (accounts ?? 0) + (manualAssets ?? 0) + (portfolios ?? 0);
/** A kind of item with no known value leaves the closing incomplete. */
const isValued = ({ accounts, loans, manualAssets, portfolios }: ClosingPoint): boolean =>
  [accounts, loans, manualAssets, portfolios].every((ticks) => ticks !== null);
const amount = (ticks: null | number): null | number => ticks === null ? null : ticks / 10_000;
const date = (month: string): string => `${month}-01T00:00:00.000Z`;
const reportAmount = (ticks: number): number =>
  Math.sign(ticks) * Math.floor((Math.abs(ticks) + 50) / 100) / 100 + 0;
const point = (fields: Partial<ClosingPoint> = {}): ClosingPoint => ({
  accounts: 20_100,
  loans: 0,
  manualAssets: 650,
  month: '2026-08',
  portfolios: 700,
  ...fields,
});

oracleProperty<ClosingPoint, NetWorthHistoryRow[]>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'monthly row'
        ? { ...item, value: [{ breakdown: { assets: 2.14, liabilities: 0 }, date: date('2026-08'), isComplete: true, netWorth: 2.15 }] }
        : item),
      history: { constructed: 'three assets add up to a halfway cent' },
      law: DECIMAL_ASSETS,
      name: 'binary addition moves an exact halfway cent down',
    },
  ],
  check: (_history, seen, expected) =>
    differs('monthly row', DECIMAL_ASSETS, seen.find((item) => item.checkpoint === 'monthly row')?.value, expected) ?? pass,
  driver: async (history, observe) => {
    const { accounts, loans, manualAssets, month, portfolios } = history;
    historyService.getNetWorthHistory.mockResolvedValue({
      points: [{
        accountsTotal: amount(accounts),
        date: `${month}-24`,
        isComplete: isValued(history),
        loansTotal: amount(loans),
        manualAssetsTotal: amount(manualAssets),
        portfoliosTotal: amount(portfolios),
        totalNetWorth: amount(assets(history) - (loans ?? 0)),
      }],
    });
    try {
      const { data: rows } = await getNetWorthHistoryReport(input);
      // The report's JSON representation writes either sign of zero as zero.
      observe('monthly row', rows.map((row) => ({
        ...row,
        breakdown: { assets: row.breakdown.assets + 0, liabilities: row.breakdown.liabilities + 0 },
        netWorth: row.netWorth + 0,
      })));
    } catch (error) {
      observe('monthly row', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      accounts: fc.option(fc.integer({ max: 1_000_000_000, min: -100_000 })),
      loans: fc.option(fc.nat(1_000_000_000)),
      manualAssets: fc.option(fc.nat(1_000_000_000)),
      month: fc.constantFrom('2025-12', '2026-01', '2026-08'),
      portfolios: fc.option(fc.nat(1_000_000_000)),
      // With nothing known at all the month has no closing.
    }).filter(({ accounts, loans, manualAssets, portfolios }) => [accounts, loans, manualAssets, portfolios].some((ticks) => ticks !== null)),
    constructed: [
      { build: () => point(), enters: ['halfway asset subtotal'], name: 'three assets add up to a halfway cent' },
      { build: () => point({ accounts: -20_100, manualAssets: null, portfolios: 50 }), enters: ['halfway asset subtotal'], name: 'overdrawn accounts can leave a negative asset subtotal' },
      { build: () => point({ accounts: 0, loans: 0, manualAssets: 0, portfolios: 0 }), enters: ['between asset ties'], name: 'unused sources contribute no value' },
      { build: () => point({ accounts: 10_049, loans: 51, manualAssets: 0, portfolios: 0 }), enters: ['between asset ties'], name: 'net worth is rounded from its own closing balance' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 32,
    states: ['between asset ties', 'halfway asset subtotal'],
  },
  id: 'net worth report adds asset balances in decimal',
  law: {
    authority: 'net-worth.service.ts defines assets as accounts, portfolios and manually valued assets at the ledger scale. The shared report rounding contract in csv.ts rounds ties away from zero.',
    limits: 'Monthly closings valued in the report currency at four decimal places. A source with no balance contributes zero.',
    statement: 'Add account, portfolio and manual asset balances at ledger precision before rounding the asset subtotal to cents. Round liabilities and net worth from their own ledger balances.',
  },
  model: (history) => [{
    breakdown: { assets: reportAmount(assets(history)), liabilities: reportAmount(history.loans ?? 0) },
    date: date(history.month),
    isComplete: isValued(history),
    netWorth: reportAmount(assets(history) - (history.loans ?? 0)),
  }],
  owns: ['src/services/reports/netWorthHistory.service.ts#summarizeClosingPoint'],
  reached: (history) => [Math.abs(assets(history)) % 100 === 50 ? 'halfway asset subtotal' : 'between asset ties'],
});
