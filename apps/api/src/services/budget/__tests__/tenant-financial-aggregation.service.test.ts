import { beforeEach, describe, expect, it, vi } from 'vitest';

import { savingsRatePercent } from '@utils/savings-rate';

import { getLisbonBudgetPeriod } from '../aggregation-periods';
import type { BudgetAllocationRow, TransactionAggregationRow } from '../aggregation-types';
import { TenantFinancialAggregationService } from '../tenant-financial-aggregation.service';

const input = { appuserKey: 7, scheduledFor: '2026-07-13T08:00:00Z', tenantKey: 11 };

const allocation = (overrides: Partial<BudgetAllocationRow> = {}): BudgetAllocationRow => ({
  accountDeleted: false,
  accountKey: 3,
  accountTenantKey: 11,
  amountBudgeted: '100',
  budgetKey: 1,
  budgetName: 'July plan',
  budgetTemplateCategoryKey: 2,
  categoryKey: 10,
  categoryName: 'Groceries',
  currencyCode: 'EUR',
  month: 7,
  parentCategoryKey: 9,
  parentCategoryName: 'Food',
  period: { end: new Date('2026-08-01T00:00:00Z'), start: new Date('2026-07-01T00:00:00Z') },
  year: 2026,
  ...overrides,
});

const transaction = (overrides: Partial<TransactionAggregationRow> = {}): TransactionAggregationRow => ({
  accountDeleted: false,
  accountKey: 3,
  accountTenantKey: 11,
  assignmentDeleted: false,
  assignmentKey: 100,
  categoryDeleted: false,
  categoryKey: 10,
  categoryName: 'Groceries',
  effectiveAmount: '-80',
  loanCostAmount: null,
  loanLinkDeleted: null,
  loanLinkKey: null,
  loanLinkTenantKey: null,
  parentCategoryDeleted: false,
  parentCategoryKey: 9,
  parentCategoryName: 'Food',
  tenantKey: 11,
  transactionDate: new Date('2026-07-07T12:00:00Z'),
  transactionKey: 50,
  transactionType: 'CARD_PAYMENT',
  ...overrides,
});

describe('TenantFinancialAggregationService', () => {
  const hasActiveMembership = vi.fn();
  const loadBudgetAllocations = vi.fn();
  const loadBudgetSpending = vi.fn();
  const loadTransactions = vi.fn();
  const service = new TenantFinancialAggregationService({ hasActiveMembership, loadBudgetAllocations, loadBudgetSpending, loadTransactions });

  const spend = (spent: number) => loadBudgetSpending.mockResolvedValue(new Map([[2, { complete: true, spent }]]));

  beforeEach(() => {
    vi.clearAllMocks();
    hasActiveMembership.mockResolvedValue(true);
    loadBudgetAllocations.mockResolvedValue([allocation()]);
    loadTransactions.mockResolvedValue([transaction()]);
    spend(80);
  });

  it('requires an active undeleted membership before loading tenant facts', async () => {
    hasActiveMembership.mockResolvedValue(false);
    await expect(service.aggregateBudgetThresholds(input)).resolves.toMatchObject({ reason: 'inactive_membership', status: 'suppressed' });
    expect(loadBudgetAllocations).not.toHaveBeenCalled();
  });

  it.each([
    [{ accountTenantKey: 99 }, 'budget_account_tenant_mismatch'],
    [{ accountDeleted: true }, 'budget_account_unavailable'],
    [{ accountKey: null }, 'budget_no_accounts'],
  ])('suppresses the entire budget for an invalid linked account', async (changes, reason) => {
    loadBudgetAllocations.mockResolvedValue([allocation(changes)]);
    const result = await service.aggregateBudgetThresholds(input);
    expect(result).toMatchObject({ facts: [], suppressedBudgets: [{ budgetKey: 1, reason }] });
  });

  it('considers only positive child-category allocations', async () => {
    loadBudgetAllocations.mockResolvedValue([
      allocation({ budgetTemplateCategoryKey: 1, parentCategoryKey: null }),
      allocation({ amountBudgeted: '0', budgetTemplateCategoryKey: 2 }),
    ]);
    await expect(service.aggregateBudgetThresholds(input)).resolves.toMatchObject({ facts: [], suppressedBudgets: [] });
  });

  it('uses distinct transactions, excludes transfers/missing amounts/ambiguous assignments, and preserves diagnostics', async () => {
    loadTransactions.mockResolvedValue([
      transaction({ transactionKey: 1, transactionType: 'TRANSFER_OUT' }),
      transaction({ effectiveAmount: null, transactionKey: 2 }),
      transaction({ assignmentKey: 301, categoryKey: 10, transactionKey: 3 }),
      transaction({ assignmentKey: 302, categoryKey: 20, transactionKey: 3 }),
      transaction({ assignmentKey: 401, effectiveAmount: '-80', transactionKey: 4 }),
      transaction({ assignmentKey: 401, effectiveAmount: '-80', transactionKey: 4 }),
    ]);
    const result = await service.aggregateMonthlyInsights(input);
    expect(result).toMatchObject({
      diagnostics: {
        ambiguousCategoryAssignments: 1,
        duplicateTransactionRows: 2,
        excludedTransfers: 1,
        missingConvertedAmounts: 1,
      },
      facts: { monthTotal: '80' },
    });
  });

  it('applies signed refunds and floors a refund greater than expense at zero', async () => {
    loadTransactions.mockResolvedValue([
      transaction({ effectiveAmount: '-50', transactionKey: 1 }),
      transaction({ effectiveAmount: '60', transactionKey: 2 }),
    ]);
    await expect(service.aggregateMonthlyInsights(input)).resolves.toMatchObject({ facts: { monthTotal: '0' } });

    loadTransactions.mockResolvedValue([
      transaction({ effectiveAmount: '-100', transactionKey: 1 }),
      transaction({ effectiveAmount: '20', transactionKey: 2 }),
    ]);
    await expect(service.aggregateMonthlyInsights(input)).resolves.toMatchObject({ facts: { monthTotal: '80' } });
  });

  it('does not count soft-deleted category assignments', async () => {
    loadTransactions.mockResolvedValue([transaction({ assignmentDeleted: true })]);
    await expect(service.aggregateMonthlyInsights(input)).resolves.toMatchObject({
      diagnostics: { uncategorizedTransactions: 1 },
      facts: [],
    });
  });

  it('fails closed and diagnoses an invalid transaction timestamp', async () => {
    loadTransactions.mockResolvedValue([transaction({ transactionDate: null })]);
    await expect(service.aggregateMonthlyInsights(input)).resolves.toMatchObject({
      diagnostics: { invalidTransactionDates: 1 },
      facts: [],
    });
  });

  it('excludes loan principal and includes only interest plus fee', async () => {
    loadTransactions.mockResolvedValue([
      transaction({
        effectiveAmount: '-1000',
        loanCostAmount: '12',
        loanLinkDeleted: false,
        loanLinkKey: 70,
        loanLinkTenantKey: 11,
      }),
    ]);
    await expect(service.aggregateMonthlyInsights(input)).resolves.toMatchObject({
      facts: { monthTotal: '12' },
    });
  });

  describe('with rollover', () => {
    it('measures spend against the month\'s available amount, last month\'s surplus included', async () => {
      loadBudgetAllocations.mockResolvedValue([allocation({ amountAvailable: '140', amountBudgeted: '100' })]);
      spend(100);
      // 100 of 100 budgeted, but only 71% of the 140 available.
      await expect(service.aggregateBudgetThresholds(input)).resolves.toMatchObject({ facts: [] });

      spend(120);
      await expect(service.aggregateBudgetThresholds(input)).resolves.toMatchObject({
        facts: [{ actualPercentage: '85.71', amountBudgeted: '140', amountSpent: '120', remainingOrOverAmount: '20', state: 'near' }],
      });
    });

    it('alerts sooner when last month\'s overspend was carried in', async () => {
      loadBudgetAllocations.mockResolvedValue([allocation({ amountAvailable: '50', amountBudgeted: '100' })]);
      spend(60);
      await expect(service.aggregateBudgetThresholds(input)).resolves.toMatchObject({
        facts: [{ amountBudgeted: '50', remainingOrOverAmount: '10', state: 'over' }],
      });
    });

    it('reports a month the carried overspend left nothing for as over once it spends, without an alert email', async () => {
      loadBudgetAllocations.mockResolvedValue([allocation({ amountAvailable: '-10', amountBudgeted: '100' })]);
      loadTransactions.mockResolvedValue([transaction({ effectiveAmount: '-5' })]);
      spend(5);
      // There is no percentage of nothing to put in an alert; the budget badge still says over.
      await expect(service.aggregateBudgetThresholds(input)).resolves.toMatchObject({ facts: [] });
      await expect(service.aggregateWeeklyInsights(input)).resolves.toMatchObject({ facts: { activeBudgetStatus: 'over' } });
    });

    it('counts the available amount in the remaining headroom', async () => {
      loadBudgetAllocations.mockResolvedValue([allocation({ amountAvailable: '140', amountBudgeted: '100' })]);
      spend(100);
      await expect(service.aggregateBudgetRemaining(input)).resolves.toMatchObject({ facts: { remaining: '40', spent: '100', totalBudgeted: '140' } });
    });
  });

  it('returns a positive overage amount', async () => {
    spend(125);
    await expect(service.aggregateBudgetThresholds(input)).resolves.toMatchObject({
      facts: [{ remainingOrOverAmount: '25', state: 'over' }],
    });
  });

  it('sums distinct valid loan links despite assignment Cartesian rows and rejects any invalid active link', async () => {
    const first = transaction({ loanCostAmount: '5', loanLinkDeleted: false, loanLinkKey: 1, loanLinkTenantKey: 11 });
    const second = transaction({ loanCostAmount: '5', loanLinkDeleted: false, loanLinkKey: 2, loanLinkTenantKey: 11 });
    loadTransactions.mockResolvedValue([first, first, second, second]);
    await expect(service.aggregateMonthlyInsights(input)).resolves.toMatchObject({ facts: { monthTotal: '10' } });
    loadTransactions.mockResolvedValue([first, transaction({ ...second, loanLinkTenantKey: 99 })]);
    await expect(service.aggregateMonthlyInsights(input)).resolves.toMatchObject({ diagnostics: { invalidLoanLinks: 1 }, facts: [] });
  });

  it('returns weekly deterministic facts, tie-breaks top category, omits zero comparison, and reports budget status', async () => {
    loadBudgetAllocations.mockResolvedValue([allocation({ amountBudgeted: '10' })]);
    loadTransactions.mockResolvedValue([
      transaction({ categoryKey: 20, categoryName: 'Transport', effectiveAmount: '-12', transactionKey: 1 }),
      transaction({ categoryKey: 10, effectiveAmount: '-12', transactionKey: 2 }),
      transaction({ categoryKey: 20, categoryName: 'Transport', effectiveAmount: '0', transactionDate: new Date('2026-07-01T12:00:00Z'), transactionKey: 3 }),
    ]);

    await expect(service.aggregateWeeklyInsights(input)).resolves.toMatchObject({
      facts: {
        activeBudgetStatus: 'over',
        comparisonPercentage: null,
        comparisonWeekTotal: null,
        subjectWeekTotal: '24',
        topCategory: { amount: '12', categoryKey: 10, displayName: 'Food / Groceries' },
      },
      status: 'ok',
    });
  });

  it('gives a week with no category its total and comparison, and names no top category', async () => {
    const uncategorized = { assignmentKey: null, categoryKey: null, categoryName: null, parentCategoryKey: null, parentCategoryName: null };
    const lastWeek = { transactionDate: new Date('2026-07-01T12:00:00Z') };
    loadTransactions.mockResolvedValue([
      transaction({ ...uncategorized, effectiveAmount: '-30', transactionKey: 1 }),
      transaction({ ...uncategorized, effectiveAmount: '1500', transactionKey: 2 }),
      transaction({ ...uncategorized, ...lastWeek, effectiveAmount: '-20', transactionKey: 3 }),
      transaction({ ...uncategorized, ...lastWeek, effectiveAmount: '1500', transactionKey: 4 }),
    ]);
    await expect(service.aggregateWeeklyInsights(input)).resolves.toMatchObject({
      facts: { comparisonPercentage: '50.00', comparisonWeekTotal: '20', subjectWeekTotal: '30', topCategory: null },
      status: 'ok',
    });
  });

  it('counts the week\'s spending whole, whatever came in, in its total and its top category', async () => {
    loadTransactions.mockResolvedValue([
      transaction({ effectiveAmount: '-100', transactionKey: 1 }),
      transaction({ effectiveAmount: '40', transactionKey: 2 }),
      transaction({ categoryKey: 20, categoryName: 'Salary', effectiveAmount: '1500', transactionKey: 3 }),
    ]);
    await expect(service.aggregateWeeklyInsights(input)).resolves.toMatchObject({
      facts: { subjectWeekTotal: '100', topCategory: { amount: '100', categoryKey: 10 } },
      status: 'ok',
    });
  });

  it('sends nothing for a week with no transactions', async () => {
    loadTransactions.mockResolvedValue([transaction({ transactionDate: new Date('2026-07-01T12:00:00Z') })]);
    await expect(service.aggregateWeeklyInsights(input)).resolves.toMatchObject({ reason: 'no_useful_sections', status: 'suppressed' });
  });

  it('sends nothing for a week with money in and no spending', async () => {
    loadTransactions.mockResolvedValue([transaction({ effectiveAmount: '50' })]);
    await expect(service.aggregateWeeklyInsights(input)).resolves.toMatchObject({ reason: 'no_useful_sections', status: 'suppressed' });
  });

  describe('aggregateMonthlyInsights', () => {
    it('requires an active membership', async () => {
      hasActiveMembership.mockResolvedValue(false);
      await expect(service.aggregateMonthlyInsights(input)).resolves.toMatchObject({ reason: 'inactive_membership', status: 'suppressed' });
      expect(loadTransactions).not.toHaveBeenCalled();
    });

    it('totals month spend and picks the top category', async () => {
      loadTransactions.mockResolvedValue([
        transaction({ categoryKey: 20, categoryName: 'Transport', effectiveAmount: '-30', transactionKey: 1 }),
        transaction({ effectiveAmount: '-80', transactionKey: 2 }),
      ]);
      await expect(service.aggregateMonthlyInsights(input)).resolves.toMatchObject({
        facts: { monthTotal: '110', topCategory: { amount: '80', categoryKey: 10, displayName: 'Food / Groceries' } },
        status: 'ok',
      });
    });

    it('suppresses with no uniquely categorized transactions', async () => {
      loadTransactions.mockResolvedValue([transaction({ transactionType: 'TRANSFER_OUT' })]);
      await expect(service.aggregateMonthlyInsights(input)).resolves.toMatchObject({
        reason: 'no_uniquely_categorized_transactions',
        status: 'suppressed',
      });
    });
  });

  describe('aggregateBudgetRemaining', () => {
    it('requires an active membership', async () => {
      hasActiveMembership.mockResolvedValue(false);
      await expect(service.aggregateBudgetRemaining(input)).resolves.toMatchObject({ reason: 'inactive_membership', status: 'suppressed' });
      expect(loadBudgetAllocations).not.toHaveBeenCalled();
    });

    it('suppresses when no valid allocations exist', async () => {
      loadBudgetAllocations.mockResolvedValue([]);
      await expect(service.aggregateBudgetRemaining(input)).resolves.toMatchObject({ reason: 'no_useful_sections', status: 'suppressed' });
    });

    it('sums headroom across allocations regardless of threshold', async () => {
      await expect(service.aggregateBudgetRemaining(input)).resolves.toMatchObject({
        facts: { remaining: '20', spent: '80', totalBudgeted: '100' },
        status: 'ok',
      });
    });

    it('floors total remaining at zero when overspent', async () => {
      spend(150);
      await expect(service.aggregateBudgetRemaining(input)).resolves.toMatchObject({
        facts: { remaining: '0', spent: '150', totalBudgeted: '100' },
        status: 'ok',
      });
    });
  });

  describe('aggregateMonthlyStory', () => {
    // input.scheduledFor is '2026-07-13T08:00:00Z' (the trigger month, July 2026 Lisbon local) ->
    // the subject month is the just-closed month, June 2026. The baseline months are the 3 months
    // before the subject: May, April, March 2026.
    const subjectRange = getLisbonBudgetPeriod('2026-06-15T12:00:00Z').monthRange;
    const aprilRange = getLisbonBudgetPeriod('2026-04-15T12:00:00Z').monthRange;

    it('requires an active membership', async () => {
      hasActiveMembership.mockResolvedValue(false);
      await expect(service.aggregateMonthlyStory(input)).resolves.toMatchObject({
        monthsAvailable: 0,
        monthsNeeded: 3,
        reason: 'insufficient_history',
        status: 'insufficient_data',
      });
      expect(loadTransactions).not.toHaveBeenCalled();
    });

    it('reports insufficient_history when fewer than 3 prior months have any transactions', async () => {
      // all 3 baseline months empty -> monthsAvailable: 0
      loadTransactions.mockImplementation((_appuserKey, _tenantKey, range) =>
        range.start.getTime() === subjectRange.start.getTime() ? [transaction()] : [],
      );
      await expect(service.aggregateMonthlyStory(input)).resolves.toMatchObject({
        monthsAvailable: 0,
        monthsNeeded: 3,
        reason: 'insufficient_history',
        status: 'insufficient_data',
      });

      // May and March have transactions, April doesn't -> only 2 of 3 baseline months qualify
      loadTransactions.mockImplementation((_appuserKey, _tenantKey, range) => {
        if (range.start.getTime() === subjectRange.start.getTime()) return [transaction()];
        if (range.start.getTime() === aprilRange.start.getTime()) return [];
        return [transaction()];
      });
      await expect(service.aggregateMonthlyStory(input)).resolves.toMatchObject({
        monthsAvailable: 2,
        monthsNeeded: 3,
        reason: 'insufficient_history',
        status: 'insufficient_data',
      });
    });

    it('gives the month itself, its three largest spending categories first, when history is too short to compare', async () => {
      const spend = (transactionKey: number, categoryKey: number, categoryName: string, effectiveAmount: string) =>
        transaction({ assignmentKey: transactionKey, categoryKey, categoryName, effectiveAmount, transactionKey });
      loadTransactions.mockImplementation((_appuserKey, _tenantKey, range) =>
        range.start.getTime() === subjectRange.start.getTime()
          ? [
              transaction({ categoryKey: 1, categoryName: 'Salary', effectiveAmount: '2000', transactionKey: 1 }),
              spend(2, 2, 'Groceries', '-100'),
              spend(3, 3, 'Rent', '-700'),
              spend(4, 4, 'Fuel', '-50'),
              spend(5, 2, 'Groceries', '-20'),
              spend(6, 5, 'Coffee', '-5'),
              transaction({ assignmentKey: null, categoryKey: null, categoryName: null, effectiveAmount: '-30', transactionKey: 7 }),
            ]
          : [],
      );

      await expect(service.aggregateMonthlyStory(input)).resolves.toMatchObject({
        month: {
          incomeSubject: '2000',
          spendingSubject: '905',
          topCategories: [
            { amount: '700', displayName: 'Rent' },
            { amount: '120', displayName: 'Groceries' },
            { amount: '50', displayName: 'Fuel' },
          ],
        },
        reason: 'insufficient_history',
      });
    });

    it('gives no figures for a month that holds only transfers and what other people owe', async () => {
      loadTransactions.mockImplementation((_appuserKey, _tenantKey, range) =>
        range.start.getTime() === subjectRange.start.getTime()
          ? [transaction({ transactionType: 'TRANSFER_OUT' }), transaction({ assignmentKey: null, categoryKey: null, effectiveAmount: '0', hasSpendingLine: false, transactionKey: 51 })]
          : [],
      );
      const story = await service.aggregateMonthlyStory(input);
      expect(story).toMatchObject({ reason: 'insufficient_history' });
      expect(story).not.toHaveProperty('month');
    });

    it('reports zero_activity when the subject month has no classified transactions but baseline months do', async () => {
      loadTransactions.mockImplementation((_appuserKey, _tenantKey, range) =>
        range.start.getTime() === subjectRange.start.getTime() ? [] : [transaction()],
      );
      await expect(service.aggregateMonthlyStory(input)).resolves.toMatchObject({
        monthsAvailable: 3,
        monthsNeeded: 3,
        reason: 'zero_activity',
        status: 'insufficient_data',
      });
    });

    it('computes income/spending vs. the 3-month trailing average, sign-based (positive effectiveAmount = income, negative = spending)', async () => {
      loadTransactions.mockImplementation((_appuserKey, _tenantKey, range) =>
        range.start.getTime() === subjectRange.start.getTime()
          ? [
              transaction({ effectiveAmount: '2000', transactionKey: 1 }), // income
              transaction({ effectiveAmount: '-500', transactionKey: 2 }), // spend
            ]
          : [
              transaction({ effectiveAmount: '1800', transactionKey: 1 }), // income
              transaction({ effectiveAmount: '-400', transactionKey: 2 }), // spend
            ],
      );
      await expect(service.aggregateMonthlyStory(input)).resolves.toMatchObject({
        facts: {
          incomeBaseline: '1800',
          incomeSubject: '2000',
          spendingBaseline: '400',
          spendingSubject: '500',
        },
        status: 'ok',
      });
    });

    it('ranks category deltas by absolute € delta, not percentage', async () => {
      loadTransactions.mockImplementation((_appuserKey, _tenantKey, range) =>
        range.start.getTime() === subjectRange.start.getTime()
          ? [
              transaction({ categoryKey: 10, effectiveAmount: '-550', transactionKey: 1 }), // category A: baseline 500 -> subject 550, delta 50 (10%)
              transaction({ categoryKey: 20, categoryName: 'Transport', effectiveAmount: '-60', transactionKey: 2 }), // category B: baseline 20 -> subject 60, delta 40 (200%)
            ]
          : [
              transaction({ categoryKey: 10, effectiveAmount: '-500', transactionKey: 1 }),
              transaction({ categoryKey: 20, categoryName: 'Transport', effectiveAmount: '-20', transactionKey: 2 }),
            ],
      );
      await expect(service.aggregateMonthlyStory(input)).resolves.toMatchObject({
        facts: {
          // category A (delta 50) ranks above category B (delta 40) despite B's much larger percentage swing
          categoryDeltas: [
            { baselineAmount: '500', categoryKey: 10, subjectAmount: '550' },
            { baselineAmount: '20', categoryKey: 20, subjectAmount: '60' },
          ],
        },
        status: 'ok',
      });
    });

    it('computes savings rate as a percentage-point delta, and omits it when income is zero', async () => {
      loadTransactions.mockImplementation((_appuserKey, _tenantKey, range) =>
        range.start.getTime() === subjectRange.start.getTime()
          ? [transaction({ effectiveAmount: '-300', transactionKey: 1 })] // spend only, zero income
          : [
              transaction({ effectiveAmount: '1000', transactionKey: 1 }),
              transaction({ effectiveAmount: '-400', transactionKey: 2 }),
            ],
      );
      await expect(service.aggregateMonthlyStory(input)).resolves.toMatchObject({
        facts: {
          // The email states the same rate the cash-flow report does, through one helper.
          savingsRateBaseline: savingsRatePercent('1000', '400'),
          savingsRateSubject: null, // income is zero -> savings rate is undefined, not Infinity/NaN
        },
        status: 'ok',
      });
    });

    it('applies floorMoney/money formatting consistent with existing aggregations (no negative totals)', async () => {
      // Refund-only subject month: a positive effectiveAmount is income/refund (never spend), so the
      // spending total has nothing to sum and must format as a clean '0', not '-0' or an empty string.
      loadTransactions.mockImplementation((_appuserKey, _tenantKey, range) =>
        range.start.getTime() === subjectRange.start.getTime()
          ? [transaction({ effectiveAmount: '200', transactionKey: 1 })]
          : [transaction({ effectiveAmount: '-100', transactionKey: 1 })],
      );
      await expect(service.aggregateMonthlyStory(input)).resolves.toMatchObject({
        facts: { spendingSubject: '0' },
        status: 'ok',
      });
    });

    it('computes budgetPressure by reusing loadBudgetAllocations/classifyBudgetThreshold, over taking priority over near', async () => {
      // The June budget month, as the repository reads it for the June story.
      const june = { month: 6, period: { end: new Date('2026-07-01T00:00:00Z'), start: new Date('2026-06-01T00:00:00Z') } };
      loadBudgetAllocations.mockResolvedValue([
        allocation({ amountBudgeted: '100', categoryKey: 10, ...june }),
        allocation({ amountBudgeted: '50', budgetTemplateCategoryKey: 3, categoryKey: 20, categoryName: 'Transport', ...june }),
      ]);
      loadBudgetSpending.mockResolvedValue(new Map([
        [2, { complete: true, spent: 90 }],
        [3, { complete: true, spent: 60 }],
      ]));
      const inJune = new Date('2026-06-10T12:00:00Z');
      loadTransactions.mockImplementation((_appuserKey, _tenantKey, range) =>
        range.start.getTime() === subjectRange.start.getTime() || range.start.getTime() === june.period.start.getTime()
          ? [
              transaction({ categoryKey: 10, effectiveAmount: '-90', transactionDate: inJune, transactionKey: 1 }), // 90/100 = 90% -> near
              transaction({ categoryKey: 20, categoryName: 'Transport', effectiveAmount: '-60', transactionDate: inJune, transactionKey: 2 }), // 60/50 = 120% -> over
            ]
          : [transaction({ effectiveAmount: '-30' })],
      );
      await expect(service.aggregateMonthlyStory(input)).resolves.toMatchObject({
        facts: { budgetPressure: 'over' },
        status: 'ok',
      });
    });

    it('returns budgetPressure null when there are no valid budget allocations for the month', async () => {
      loadBudgetAllocations.mockResolvedValue([]);
      await expect(service.aggregateMonthlyStory(input)).resolves.toMatchObject({
        facts: { budgetPressure: null },
        status: 'ok',
      });
    });

    it('narrates the JUST-CLOSED month, not the trigger month, when the cron fires on the 1st', async () => {
      // The production cron ('0 9 1 * *') fires on the 1st at 9am. For a 1st-of-September trigger,
      // the subject month must be August (the month that just closed), not September (the month that
      // just started). Baselines are the 3 months before August: May, June, July.
      const septemberRange = getLisbonBudgetPeriod('2026-09-01T08:00:00Z').monthRange;
      loadTransactions.mockResolvedValue([transaction()]);
      const result = await service.aggregateMonthlyStory({ appuserKey: 7, scheduledFor: '2026-09-01T08:00:00Z', tenantKey: 11 });
      expect(result).toMatchObject({ period: { month: 8, year: 2026 }, status: 'ok' });
      // The subject transaction load must NOT be for September (the trigger month).
      const loadedRangeStarts = loadTransactions.mock.calls.map((call) => (call[2] as { start: Date }).start.getTime());
      expect(loadedRangeStarts).not.toContain(septemberRange.start.getTime());
    });
  });
});
