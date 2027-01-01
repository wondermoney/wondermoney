/**
 * This oracle owns the totals of a month in the net worth report: assets, liabilities and net worth in the
 * rows of `getNetWorthHistoryReport`.
 *
 * ```ts
 * const totals = async () => {
 *   const [month] = (await getNetWorthHistoryReport(input)).data
 *   return [month.breakdown.assets, month.breakdown.liabilities, month.netWorth]
 * }
 * totals() // → [2.15, 0, 2.15] when it has `accounts 2.01`, `portfolios 0.07` and `manualAssets 0.065`
 * totals() // → [1, 0.01, 1] when it has `accounts 1.0049` and `loans 0.0051`
 * totals() // → [null, 5, -5] when it has `accounts unknown` and `loans 5`: the assets are unknown, not zero
 * totals() // → [0, 0, 0] when it has `accounts unknown` and `manualAssets 0`: one known balance is enough
 * totals() // → [1, 1, 1] when it has, in `JPY`, `accounts 1.4` and `loans 0.6`: a yen has no decimals
 * totals() // → [0.017, 0, 0.017] when it has, in `KWD`, `accounts 0.0165`: a dinar has three
 * ```
 *
 * As doubles, 2.01, 0.07 and 0.065 add up to a hair less than 2.145, which rounds to 2.14.
 *
 * The laws:
 *
 * - Add, then round once. Account, portfolio and manual asset balances are added at ledger precision before
 *   the subtotal rounds to the decimals of the report's currency (none for yen, three for dinars), half
 *   away from zero. Liabilities and net worth round from their own ledger balances, so they can differ by
 *   the currency's smallest amount from the rounded parts.
 * - Unknown is not zero. A total of assets or of liabilities that counts something, none of it with a known
 *   balance, is unknown; one with nothing to count is zero. Issue #1851, the maintainer's decision there,
 *   2026-12-26.
 *
 * Limits. A kind of asset with no known balance adds nothing to the known ones. A month of which nothing is
 * known has no row (`net-worth-closing-point.oracle.ts`).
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

import { getNetWorthHistoryReport, type NetWorthHistoryRow } from '../netWorthHistory.service';

/** What a month has of one kind of item: its known balance, `null` when none of them has one, `'none'` when there are none. */
type Balance = 'none' | null | number;

interface ClosingPoint {
  accounts: Balance;
  currency: keyof typeof smallestAmounts;
  loans: Balance;
  manualAssets: Balance;
  month: string;
  portfolios: Balance;
}

/** The smallest amount of each currency in ten-thousandths, by ISO 4217: a cent, a yen and a fils. */
const smallestAmounts = { EUR: 100, JPY: 10_000, KWD: 10 };
const DECIMAL_ASSETS = 'reported assets round once after adding all asset balances';
const UNKNOWN_TOTAL = 'a total of which nothing is known is unknown, not zero';
const input = {
  filters: { includePending: false, includeTransfers: false, timezone: 'UTC' },
  tenant: entityFixture(Tenant, { tenantKey: 123 }),
  user: entityFixture(Appuser, { appuserKey: 1 }),
} as ReportServiceInput;

const ticksOf = (balance: Balance): number => typeof balance === 'number' ? balance : 0;
const assetBalances = ({ accounts, manualAssets, portfolios }: ClosingPoint): Balance[] => [accounts, manualAssets, portfolios];
const assets = (history: ClosingPoint): number => assetBalances(history).reduce<number>((sum, balance) => sum + ticksOf(balance), 0);
/** Something counts and none of it has a known balance. With nothing to count, the total is a known zero. */
const isUnknown = (balances: Balance[]): boolean => balances.includes(null) && !balances.some((balance) => typeof balance === 'number');
/** A kind of item with no known value leaves the closing incomplete. */
const isValued = (history: ClosingPoint): boolean => ![...assetBalances(history), history.loans].includes(null);
const amount = (balance: Balance): null | number => balance === null ? null : ticksOf(balance) / 10_000;
const date = (month: string): string => `${month}-01T00:00:00.000Z`;
/** `ticks` in the currency's smallest amounts, half away from zero, written as an amount. */
const reportAmount = (ticks: number, currency: ClosingPoint['currency']): number => {
  const smallest = smallestAmounts[currency];
  return Math.sign(ticks) * Math.floor((Math.abs(ticks) + smallest / 2) / smallest) / (10_000 / smallest) + 0;
};
const unsigned = (value: null | number): null | number => value === null ? null : value + 0;
/** Which totals of each row are unknown; a driver error has no rows. */
const unknownTotals = (rows: unknown): unknown => Array.isArray(rows)
  ? (rows as NetWorthHistoryRow[]).map(({ breakdown }) => ({ assets: breakdown.assets === null, liabilities: breakdown.liabilities === null }))
  : rows;
const point = (fields: Partial<ClosingPoint> = {}): ClosingPoint => ({
  accounts: 20_100,
  currency: 'EUR',
  loans: 0,
  manualAssets: 650,
  month: '2026-08',
  portfolios: 700,
  ...fields,
});

const balance = (known: fc.Arbitrary<number>): fc.Arbitrary<Balance> =>
  fc.oneof({ arbitrary: known, weight: 4 }, { arbitrary: fc.constant(null), weight: 1 }, { arbitrary: fc.constant('none' as const), weight: 1 });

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
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'monthly row'
        ? { ...item, value: [{ breakdown: { assets: 0, liabilities: 5 }, date: date('2026-08'), isComplete: false, netWorth: -5 }] }
        : item),
      history: { constructed: 'no asset has a known balance' },
      law: UNKNOWN_TOTAL,
      name: 'reports assets of which nothing is known as zero',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'monthly row'
        ? { ...item, value: [{ breakdown: { assets: 2.15, liabilities: 0 }, date: date('2026-08'), isComplete: false, netWorth: 2.15 }] }
        : item),
      history: { constructed: 'no loan has a known balance' },
      law: UNKNOWN_TOTAL,
      name: 'reports loans of which nothing is known as zero',
    },
  ],
  check: (_history, seen, expected) => {
    const rows = seen.find((item) => item.checkpoint === 'monthly row')?.value;
    return differs('monthly row', UNKNOWN_TOTAL, unknownTotals(rows), unknownTotals(expected))
      ?? differs('monthly row', DECIMAL_ASSETS, rows, expected)
      ?? pass;
  },
  driver: async (history, observe) => {
    const { accounts, currency, loans, manualAssets, month, portfolios } = history;
    historyService.getNetWorthHistory.mockResolvedValue({
      currencyCode: currency,
      points: [{
        accountsTotal: amount(accounts),
        date: `${month}-24`,
        isComplete: isValued(history),
        loansTotal: amount(loans),
        manualAssetsTotal: amount(manualAssets),
        portfoliosTotal: amount(portfolios),
        totalNetWorth: amount(assets(history) - ticksOf(loans)),
        uncounted: Object.entries({ accounts, loans, manualAssets, portfolios }).filter(([, balance]) => balance === 'none').map(([kind]) => kind),
      }],
    });
    try {
      const { data: rows } = await getNetWorthHistoryReport(input);
      // The report's JSON representation writes either sign of zero as zero.
      observe('monthly row', rows.map((row) => ({
        ...row,
        breakdown: { assets: unsigned(row.breakdown.assets), liabilities: unsigned(row.breakdown.liabilities) },
        netWorth: row.netWorth + 0,
      })));
    } catch (error) {
      observe('monthly row', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      accounts: balance(fc.integer({ max: 1_000_000_000, min: -100_000 })),
      currency: fc.constantFrom('EUR', 'JPY', 'KWD'),
      loans: balance(fc.nat(1_000_000_000)),
      manualAssets: balance(fc.nat(1_000_000_000)),
      month: fc.constantFrom('2025-12', '2026-01', '2026-08'),
      portfolios: balance(fc.nat(1_000_000_000)),
      // With nothing known at all the month has no closing.
    }).filter((history) => [...assetBalances(history), history.loans].some((ticks) => ticks !== null)),
    constructed: [
      { build: () => point(), enters: ['halfway asset subtotal'], name: 'three assets add up to a halfway cent' },
      { build: () => point({ accounts: -20_100, manualAssets: null, portfolios: 50 }), enters: ['halfway asset subtotal'], name: 'overdrawn accounts can leave a negative asset subtotal' },
      { build: () => point({ accounts: 0, loans: 0, manualAssets: 0, portfolios: 0 }), enters: ['between asset ties'], name: 'unused sources contribute no value' },
      { build: () => point({ accounts: 10_049, loans: 51, manualAssets: 0, portfolios: 0 }), enters: ['between asset ties'], name: 'net worth is rounded from its own closing balance' },
      { build: () => point({ accounts: null, loans: 50_000, manualAssets: 'none', portfolios: null }), enters: ['assets unknown', 'between asset ties'], name: 'no asset has a known balance' },
      { build: () => point({ accounts: null, loans: 'none', manualAssets: 0, portfolios: 'none' }), enters: ['between asset ties'], name: 'an asset known to be worth nothing makes the total known' },
      { build: () => point({ loans: null }), enters: ['halfway asset subtotal', 'liabilities unknown'], name: 'no loan has a known balance' },
      { build: () => point({ accounts: 'none', loans: 'none', manualAssets: 'none', portfolios: 'none' }), enters: ['between asset ties'], name: 'with nothing to count both totals are a known zero' },
      { build: () => point({ accounts: 19_000, currency: 'JPY', manualAssets: 3000, portfolios: 3000 }), enters: ['halfway asset subtotal', 'no decimals'], name: 'three assets add up to half a yen' },
      { build: () => point({ accounts: -25_000, currency: 'JPY', manualAssets: 'none', portfolios: 'none' }), enters: ['halfway asset subtotal', 'no decimals'], name: 'an overdraft of half a yen rounds away from zero' },
      { build: () => point({ accounts: 14_000, currency: 'JPY', loans: 6000, manualAssets: 0, portfolios: 0 }), enters: ['between asset ties', 'no decimals'], name: 'net worth in yen is rounded from its own closing balance' },
      { build: () => point({ accounts: 5, currency: 'KWD', manualAssets: 95, portfolios: 5 }), enters: ['halfway asset subtotal', 'three decimals'], name: 'three assets add up to half a fils' },
      { build: () => point({ accounts: 10_004, currency: 'KWD', loans: 6, manualAssets: 0, portfolios: 0 }), enters: ['between asset ties', 'three decimals'], name: 'net worth in dinars is rounded from its own closing balance' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 64,
    states: ['assets unknown', 'between asset ties', 'halfway asset subtotal', 'liabilities unknown', 'no decimals', 'three decimals'],
  },
  id: 'net worth report adds asset balances in decimal',
  law: {
    authority: 'net-worth.service.ts defines assets as accounts, portfolios and manually valued assets at the ledger scale. The shared report rounding contract in csv.ts rounds ties away from zero. Issue #1851, the maintainer\'s decision there (2026-12-26): a total of which nothing is known is reported as unknown, not zero. ISO 4217 for the decimals of each currency.',
    limits: 'Monthly closings valued at four decimal places in a report currency with none, two or three decimals. A kind of asset with no known balance adds nothing to the known ones.',
    statement: 'Add account, portfolio and manual asset balances at ledger precision before rounding the asset subtotal to the decimals of the report currency. Round liabilities and net worth from their own ledger balances. A total of assets or of liabilities that counts something, none of it with a known balance, is unknown; one with nothing to count is zero.',
  },
  model: (history) => [{
    breakdown: {
      assets: isUnknown(assetBalances(history)) ? null : reportAmount(assets(history), history.currency),
      liabilities: isUnknown([history.loans]) ? null : reportAmount(ticksOf(history.loans), history.currency),
    },
    date: date(history.month),
    isComplete: isValued(history),
    netWorth: reportAmount(assets(history) - ticksOf(history.loans), history.currency),
  }],
  owns: ['src/services/reports/netWorthHistory.service.ts#summarizeClosingPoint'],
  reached: (history) => [
    Math.abs(assets(history)) % smallestAmounts[history.currency] === smallestAmounts[history.currency] / 2 ? 'halfway asset subtotal' : 'between asset ties',
    ...(isUnknown(assetBalances(history)) ? ['assets unknown' as const] : []),
    ...(isUnknown([history.loans]) ? ['liabilities unknown' as const] : []),
    ...(history.currency === 'JPY' ? ['no decimals' as const] : []),
    ...(history.currency === 'KWD' ? ['three decimals' as const] : []),
  ],
});
