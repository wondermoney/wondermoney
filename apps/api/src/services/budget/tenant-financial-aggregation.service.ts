import Big from 'big.js';

import { calendarDateRange, isInTransactionDateRange } from '@service/transaction/transaction-date-range';
import { savingsRatePercent } from '@utils/savings-rate';

import {
  type ClassifiedTransactions,
  classifyBudgetThreshold,
  classifyTransactions,
  classifyWithTotals,
  createDiagnostics,
  floorMoney,
  money,
} from './aggregation-classifier';
import { getLisbonBudgetPeriod, getLisbonWeeklyPeriod, LISBON_TIME_ZONE, priorLisbonMonth } from './aggregation-periods';
import type { LisbonBudgetPeriod } from './aggregation-periods';
import type {
  AggregationSuppressedResult,
  BudgetAggregationResult,
  BudgetAllocationRow,
  BudgetRemainingResult,
  MonthlyAggregationResult,
  MonthlyStoryAggregationResult,
  MonthlyStoryCategoryDelta,
  MonthlyStoryInsufficientResult,
  MonthlyStoryMonthFacts,
  TenantAggregationInput,
  TenantAggregationRepository,
  WeeklyAggregationResult,
} from './aggregation-types';
import { availableForAllocation, buildBudgetPressure, classifyAvailableThreshold } from './budget-spending-projection';
import type { BudgetRowSpending } from './spending';
import { MikroOrmTenantAggregationRepository } from './tenant-aggregation.repository';
import { partitionByEligibility, uniqueAllocations } from './tenant-budget-eligibility';

/** How many categories the story names for a month it cannot compare yet. */
const STORY_TOP_CATEGORIES = 3;

export class TenantFinancialAggregationService {
  constructor(private readonly repository: TenantAggregationRepository = new MikroOrmTenantAggregationRepository()) {}

  async aggregateBudgetThresholds(input: TenantAggregationInput): Promise<AggregationSuppressedResult | BudgetAggregationResult> {
    const period = getLisbonBudgetPeriod(input.scheduledFor);
    const diagnostics = createDiagnostics();
    if (!(await this.repository.hasActiveMembership(input.appuserKey, input.tenantKey))) {
      return { appuserKey: input.appuserKey, diagnostics, facts: [], period, reason: 'inactive_membership', status: 'suppressed', tenantKey: input.tenantKey };
    }

    // Each budget in the budget month today is in, measured over that month's days so far.
    const allocationRows = await this.repository.loadBudgetAllocations(input.appuserKey, input.tenantKey, { day: localDay(period) });
    const allocations = partitionByEligibility(allocationRows, { tenantKey: input.tenantKey });
    const spending = await this.repository.loadBudgetSpending(allocations.rows, { ...input, before: period.scheduledFor });
    const facts = uniqueAllocations(allocations.rows).flatMap((allocation) => {
      const observed = spending.get(allocation.budgetTemplateCategoryKey);
      if (!observed?.complete || allocation.rolloverIncomplete) return [];
      const spent = new Big(observed.spent);
      // Measured against what the month may spend, rollover included. With nothing available
      // there is no percentage to put in an alert; the budget badge still shows it over.
      const budgeted = availableForAllocation(allocation);
      if (budgeted.lte(0)) return [];
      const threshold = classifyBudgetThreshold(spent, budgeted);
      if (!threshold) return [];
      return [{
        actualPercentage: spent.times(100).div(budgeted).toFixed(2),
        amountBudgeted: money(budgeted),
        amountSpent: money(spent),
        budgetKey: allocation.budgetKey,
        budgetName: allocation.budgetName,
        budgetTemplateCategoryKey: allocation.budgetTemplateCategoryKey,
        categoryKey: allocation.categoryKey,
        categoryName: allocation.categoryName,
        claimThresholds: threshold.claimThresholds,
        currencyCode: allocation.currencyCode,
        month: allocation.month,
        parentCategoryName: allocation.parentCategoryName,
        remainingOrOverAmount: money(threshold.state === 'over' ? spent.minus(budgeted) : budgeted.minus(spent)),
        state: threshold.state,
        threshold: threshold.threshold,
        year: allocation.year,
      }];
    });

    return { appuserKey: input.appuserKey, diagnostics, facts, period, status: 'ok', suppressedBudgets: allocations.suppressedBudgets, tenantKey: input.tenantKey };
  }

  /** Total remaining budget headroom this month, summed across all validated allocations (not just those crossing a threshold). */
  async aggregateBudgetRemaining(input: TenantAggregationInput): Promise<AggregationSuppressedResult | BudgetRemainingResult> {
    const period = getLisbonBudgetPeriod(input.scheduledFor);
    const diagnostics = createDiagnostics();
    if (!(await this.repository.hasActiveMembership(input.appuserKey, input.tenantKey))) {
      return { appuserKey: input.appuserKey, diagnostics, facts: [], period, reason: 'inactive_membership', status: 'suppressed', tenantKey: input.tenantKey };
    }

    const allocationRows = await this.repository.loadBudgetAllocations(input.appuserKey, input.tenantKey, { day: localDay(period) });
    const allocations = partitionByEligibility(allocationRows, { tenantKey: input.tenantKey });
    const uniqueRows = uniqueAllocations(allocations.rows);
    const spending = await this.repository.loadBudgetSpending(allocations.rows, input);
    const observed = uniqueRows.map((allocation) => spending.get(allocation.budgetTemplateCategoryKey));
    if (new Set(uniqueRows.map((allocation) => allocation.currencyCode)).size !== 1
      || uniqueRows.some((allocation) => allocation.rolloverIncomplete)
      || observed.some((row) => !row?.complete)) {
      return { appuserKey: input.appuserKey, diagnostics, facts: [], period, reason: 'no_useful_sections', status: 'suppressed', tenantKey: input.tenantKey };
    }

    const totalBudgeted = uniqueRows.reduce((total, allocation) => total.plus(availableForAllocation(allocation)), new Big(0));
    const totalSpent = observed.reduce((total, row) => total.plus(row?.spent ?? 0), new Big(0));
    const remaining = totalBudgeted.minus(totalSpent);

    return {
      appuserKey: input.appuserKey,
      diagnostics,
      facts: {
        remaining: money(remaining.lt(0) ? new Big(0) : remaining),
        spent: money(floorMoney(totalSpent)),
        totalBudgeted: money(floorMoney(totalBudgeted)),
      },
      period,
      status: 'ok',
      tenantKey: input.tenantKey,
    };
  }

  /** Whole-month total spend + top category, the monthly analog of `aggregateWeeklyInsights`'s subject-week facts. */
  async aggregateMonthlyInsights(input: TenantAggregationInput): Promise<AggregationSuppressedResult | MonthlyAggregationResult> {
    const period = getLisbonBudgetPeriod(input.scheduledFor);
    const diagnostics = createDiagnostics();
    if (!(await this.repository.hasActiveMembership(input.appuserKey, input.tenantKey))) {
      return { appuserKey: input.appuserKey, diagnostics, facts: [], period, reason: 'inactive_membership', status: 'suppressed', tenantKey: input.tenantKey };
    }

    const rows = await this.repository.loadTransactions(input.appuserKey, input.tenantKey, period.monthRange, LISBON_TIME_ZONE);
    const transactions = classifyTransactions(rows, input.tenantKey, diagnostics);
    if (transactions.length === 0) {
      return { appuserKey: input.appuserKey, diagnostics, facts: [], period, reason: 'no_uniquely_categorized_transactions', status: 'suppressed', tenantKey: input.tenantKey };
    }

    const monthTotal = floorMoney(transactions.reduce((sum, transaction) => sum.plus(transaction.amount), new Big(0)));
    const topCategory = topCategoryFor(transactions);

    return {
      appuserKey: input.appuserKey,
      diagnostics,
      facts: { monthTotal: money(monthTotal), topCategory },
      period,
      status: 'ok',
      tenantKey: input.tenantKey,
    };
  }

  /**
   * Monthly Money Story: income/spending vs. a 3-month trailing average,
   * category deltas ranked by absolute € delta, savings rate. Net worth and recurring
   * changes are NOT computed here — net worth needs the appuser-scoped NetWorthService
   * (fetched by the caller, see FinancialEmailUserWorkerService) and recurring changes
   * are computed by a separate helper (Task 12) since they query RecurringSeries/
   * RecurringOccurrence directly rather than TransactionAggregationRow.
   */
  async aggregateMonthlyStory(
    input: TenantAggregationInput,
  ): Promise<MonthlyStoryAggregationResult | MonthlyStoryInsufficientResult> {
    // The monthly cron fires on the 1st at 9am, so `getLisbonBudgetPeriod(scheduledFor)` is the
    // month that just STARTED (the trigger month), not the just-closed month the email narrates.
    // Mirror getLisbonWeeklyPeriod's "current period minus one full period = the just-closed
    // period" convention: subject = one month before the trigger month, baselines = the 3 months
    // before the subject (i.e. 2/3/4 months before the trigger month).
    const currentPeriod = getLisbonBudgetPeriod(input.scheduledFor);
    const subjectPeriod = this.priorMonthPeriod(currentPeriod, 1);
    const baselinePeriods = [2, 3, 4].map((monthsBack) => this.priorMonthPeriod(currentPeriod, monthsBack));

    if (!(await this.repository.hasActiveMembership(input.appuserKey, input.tenantKey))) {
      return {
        appuserKey: input.appuserKey,
        monthsAvailable: 0,
        monthsNeeded: 3,
        period: subjectPeriod,
        reason: 'insufficient_history',
        status: 'insufficient_data',
        tenantKey: input.tenantKey,
      };
    }

    const [subjectRows, ...baselineRowSets] = await Promise.all([
      this.repository.loadTransactions(input.appuserKey, input.tenantKey, subjectPeriod.monthRange, LISBON_TIME_ZONE),
      ...baselinePeriods.map((period) => this.repository.loadTransactions(input.appuserKey, input.tenantKey, period.monthRange, LISBON_TIME_ZONE)),
    ]);

    const diagnostics = createDiagnostics();
    const subject = classifyWithTotals(subjectRows, input.tenantKey, diagnostics);
    const subjectTotals = storyMonthTotals(subject);

    const monthsAvailable = baselineRowSets.filter((rows) => rows.length > 0).length;
    if (monthsAvailable < 3) {
      return {
        appuserKey: input.appuserKey,
        ...(subject.amounts.length > 0 ? { month: storyMonthFacts(subjectTotals) } : {}),
        monthsAvailable,
        monthsNeeded: 3,
        period: subjectPeriod,
        reason: 'insufficient_history',
        status: 'insufficient_data',
        tenantKey: input.tenantKey,
      };
    }

    if (subject.amounts.length === 0) {
      return {
        appuserKey: input.appuserKey,
        monthsAvailable,
        monthsNeeded: 3,
        period: subjectPeriod,
        reason: 'zero_activity',
        status: 'insufficient_data',
        tenantKey: input.tenantKey,
      };
    }
    const baselineTotalsSets = baselineRowSets.map((rows) => storyMonthTotals(classifyWithTotals(rows, input.tenantKey, diagnostics)));
    const average = (values: Big[]) => values.reduce((sum, value) => sum.plus(value), new Big(0)).div(values.length || 1);
    const incomeBaseline = average(baselineTotalsSets.map((totals) => totals.income));
    const spendingBaseline = average(baselineTotalsSets.map((totals) => totals.spending));

    const allCategoryKeys = new Set([
      ...subjectTotals.byCategory.keys(),
      ...baselineTotalsSets.flatMap((totals) => [...totals.byCategory.keys()]),
    ]);
    const categoryDeltas: MonthlyStoryCategoryDelta[] = [...allCategoryKeys]
      .map((categoryKey) => {
        const subjectAmount = subjectTotals.byCategory.get(categoryKey)?.amount ?? new Big(0);
        const baselineAmount = average(
          baselineTotalsSets.map((totals) => totals.byCategory.get(categoryKey)?.amount ?? new Big(0)),
        );
        const displayName =
          subjectTotals.byCategory.get(categoryKey)?.displayName ??
          baselineTotalsSets.find((totals) => totals.byCategory.has(categoryKey))?.byCategory.get(categoryKey)?.displayName ??
          '';
        return {
          baselineAmount: money(baselineAmount),
          categoryKey,
          direction: subjectAmount.gte(baselineAmount) ? ('increase' as const) : ('decrease' as const),
          displayName,
          percentOfBaseline: baselineAmount.gt(0)
            ? subjectAmount.minus(baselineAmount).div(baselineAmount).times(100).toFixed(2)
            : null,
          subjectAmount: money(subjectAmount),
        };
      })
      .sort(
        (left, right) =>
          Number(new Big(right.subjectAmount).minus(right.baselineAmount).abs()) -
          Number(new Big(left.subjectAmount).minus(left.baselineAmount).abs()),
      );

    // The same helper the cash-flow report uses, so the email and the dashboard
    // state the same rate for the same month.
    const savingsRateSubject = savingsRatePercent(subjectTotals.income, subjectTotals.spending);
    const savingsRateBaseline = savingsRatePercent(incomeBaseline, spendingBaseline);

    const budgetPressure = await this.monthlyBudgetPressure(
      input.appuserKey,
      input.tenantKey,
      subjectPeriod.month,
      subjectPeriod.year,
    );

    return {
      appuserKey: input.appuserKey,
      diagnostics,
      facts: {
        budgetPressure,
        categoryDeltas,
        incomeBaseline: money(incomeBaseline),
        incomeSubject: money(subjectTotals.income),
        recurringChanges: [],
        savingsRateBaseline,
        savingsRateSubject,
        spendingBaseline: money(spendingBaseline),
        spendingSubject: money(subjectTotals.spending),
      },
      period: subjectPeriod,
      status: 'ok',
      tenantKey: input.tenantKey,
    };
  }

  private priorMonthPeriod(fromPeriod: LisbonBudgetPeriod, monthsBack: number): LisbonBudgetPeriod {
    return priorLisbonMonth(fromPeriod, monthsBack);
  }

  /**
   * Reuses the same loadBudgetAllocations + classifyBudgetThreshold pair
   * aggregateBudgetThresholds already uses, and the same over > near > within_plan
   * severity-picking convention combineWeeklyResults already uses for
   * activeBudgetStatus — so a single over-budget category is enough to report 'over'
   * for the whole month, matching existing behavior exactly rather than inventing a
   * new severity rule.
   */
  async aggregateWeeklyInsights(input: TenantAggregationInput): Promise<AggregationSuppressedResult | WeeklyAggregationResult> {
    const period = getLisbonWeeklyPeriod(input.scheduledFor);
    const diagnostics = createDiagnostics();
    if (!(await this.repository.hasActiveMembership(input.appuserKey, input.tenantKey))) {
      return { appuserKey: input.appuserKey, diagnostics, facts: [], period, reason: 'inactive_membership', status: 'suppressed', tenantKey: input.tenantKey };
    }

    // The active budget badge reads each budget's current budget month, over that month's days.
    const allocationRows = await this.repository.loadBudgetAllocations(input.appuserKey, input.tenantKey, { day: localDay(getLisbonBudgetPeriod(input.scheduledFor)) });
    const allocations = partitionByEligibility(allocationRows, { tenantKey: input.tenantKey });
    const [rows, spending] = await Promise.all([
      this.repository.loadTransactions(input.appuserKey, input.tenantKey, { end: period.subjectWeek.end, start: period.comparisonWeek.start }, LISBON_TIME_ZONE),
      this.repository.loadBudgetSpending(allocations.rows, { ...input, before: period.scheduledFor }),
    ]);
    const transactions = classifyTransactions(rows, input.tenantKey, diagnostics);
    const subject = transactions.filter((transaction) => inRange(transaction.transactionDate, period.subjectWeek));
    const comparison = transactions.filter((transaction) => inRange(transaction.transactionDate, period.comparisonWeek));

    const subjectSignedTotal = subject.reduce((sum, transaction) => sum.plus(transaction.amount), new Big(0));
    const subjectTotal = floorMoney(subjectSignedTotal);
    const comparisonSignedTotal = comparison.reduce((sum, transaction) => sum.plus(transaction.amount), new Big(0));
    const comparisonTotal = floorMoney(comparison.reduce((sum, transaction) => sum.plus(transaction.amount), new Big(0)));
    const topCategory = subject.length ? topCategoryFor(subject) : { amount: '0', categoryKey: 0, displayName: '' };
    const activeStatus = activeBudgetStatus(allocations.rows, spending);
    const comparisonAvailable = comparison.length > 0 && comparisonTotal.gt(0);
    const weeklyComponents = { activeBudgetStatus: activeStatus, categoryTotals: signedCategoryTotalsFor(subject), comparisonSignedTotal: comparisonAvailable ? money(comparisonSignedTotal) : null, hasSubjectTransactions: subject.length > 0, subjectSignedTotal: money(subjectSignedTotal) };
    if (subject.length === 0) return { appuserKey: input.appuserKey, diagnostics, facts: [], period, reason: 'no_uniquely_categorized_transactions', status: 'suppressed', tenantKey: input.tenantKey, weeklyComponents };
    if (subjectTotal.eq(0) && topCategory.amount === '0') {
      return { appuserKey: input.appuserKey, diagnostics, facts: [], period, reason: 'no_useful_sections', status: 'suppressed', tenantKey: input.tenantKey, weeklyComponents };
    }

    return {
      appuserKey: input.appuserKey,
      diagnostics,
      facts: {
        activeBudgetStatus: activeStatus,
        categoryTotals: categoryTotalsFor(subject),
        comparisonPercentage: comparisonAvailable
          ? subjectTotal.minus(comparisonTotal).times(100).div(comparisonTotal).toFixed(2)
          : null,
        comparisonWeekTotal: comparisonAvailable ? money(comparisonTotal) : null,
        isoWeek: period.isoWeek,
        isoWeekYear: period.isoWeekYear,
        subjectWeekTotal: money(subjectTotal),
        topCategory,
      },
      period,
      status: 'ok',
      suppressedBudgets: allocations.suppressedBudgets,
      tenantKey: input.tenantKey,
      weeklyComponents,
    };
  }

  private async monthlyBudgetPressure(
    appuserKey: number,
    tenantKey: number,
    month: number,
    year: number,
  ): Promise<'near' | 'over' | 'within_plan' | null> {
    // The budget month named like the month the story narrates, over the days its start day gives it.
    const allocationRows = await this.repository.loadBudgetAllocations(appuserKey, tenantKey, { month, year });
    const allocations = partitionByEligibility(allocationRows, { tenantKey });
    const spending = await this.repository.loadBudgetSpending(allocations.rows, { appuserKey, tenantKey });
    return activeBudgetStatus(allocations.rows, spending);
  }
}

function activeBudgetStatus(
  allocations: BudgetAllocationRow[],
  spending: ReadonlyMap<number, BudgetRowSpending>,
): 'near' | 'over' | 'within_plan' | null {
  const rows = uniqueAllocations(allocations);
  if (rows.some((allocation) => allocation.rolloverIncomplete || !spending.get(allocation.budgetTemplateCategoryKey)?.complete)) return null;
  const thresholds = rows.map((allocation) => {
    const spent = new Big(spending.get(allocation.budgetTemplateCategoryKey)!.spent);
    return classifyAvailableThreshold(spent, availableForAllocation(allocation));
  });
  return buildBudgetPressure(thresholds);
}

function categoryTotalsFor(transactions: ReturnType<typeof classifyTransactions>) {
  const totals = new Map<number, { amount: Big; categoryKey: number; displayName: string }>();
  for (const transaction of transactions) {
    const current = totals.get(transaction.categoryKey);
    const displayName = transaction.parentCategoryName
      ? `${transaction.parentCategoryName} / ${transaction.categoryName}`
      : transaction.categoryName;
    totals.set(transaction.categoryKey, {
      amount: (current?.amount ?? new Big(0)).plus(transaction.amount),
      categoryKey: transaction.categoryKey,
      displayName,
    });
  }
  const sorted = [...totals.values()]
    .map((value) => ({ ...value, amount: floorMoney(value.amount) }))
    .sort((left, right) => right.amount.cmp(left.amount) || left.categoryKey - right.categoryKey);
  return sorted.map((value) => ({ amount: money(value.amount), categoryKey: value.categoryKey, displayName: value.displayName }));
}

/** Whether a transaction is on one of the period's days in Lisbon: a bank booking by its own date. */
function inRange(date: Date, range: { end: Date; start: Date }): boolean {
  return isInTransactionDateRange(date, calendarDateRange(range, LISBON_TIME_ZONE));
}

/** UTC midnight of the period's Lisbon calendar day: the day budget months are looked up by. */
function localDay(period: LisbonBudgetPeriod): Date {
  return new Date(`${period.localDate}T00:00:00.000Z`);
}

function signedCategoryTotalsFor(transactions: ReturnType<typeof classifyTransactions>) {
  const totals = new Map<number, { amount: Big; categoryKey: number; displayName: string }>();
  for (const transaction of transactions) {
    const current = totals.get(transaction.categoryKey);
    totals.set(transaction.categoryKey, { amount: (current?.amount ?? new Big(0)).plus(transaction.amount), categoryKey: transaction.categoryKey, displayName: transaction.parentCategoryName ? `${transaction.parentCategoryName} / ${transaction.categoryName}` : transaction.categoryName });
  }
  return [...totals.values()].map((value) => ({ amount: money(value.amount), categoryKey: value.categoryKey, displayName: value.displayName }));
}

/** The figures a story tells of a month that has no earlier ones to be compared with. */
function storyMonthFacts(totals: ReturnType<typeof storyMonthTotals>): MonthlyStoryMonthFacts {
  return {
    incomeSubject: money(totals.income),
    spendingSubject: money(totals.spending),
    topCategories: [...totals.byCategory.values()]
      .sort((left, right) => right.amount.cmp(left.amount) || left.displayName.localeCompare(right.displayName))
      .slice(0, STORY_TOP_CATEGORIES)
      .map(({ amount, displayName }) => ({ amount: money(amount), displayName })),
  };
}

/**
 * One month as the monthly story tells it. Income and spending count every transaction the cash
 * flow report counts, uncategorized ones included, and pending ones, which the report leaves out
 * unless asked; only the category rows need a category.
 */
function storyMonthTotals({ amounts, categorized }: ClassifiedTransactions) {
  const total = (values: Big[]) => floorMoney(values.reduce((sum, value) => sum.plus(value), new Big(0)));
  const byCategory = new Map<number, { amount: Big; displayName: string }>();
  for (const transaction of categorized.filter(({ amount }) => amount.gt(0))) {
    const current = byCategory.get(transaction.categoryKey);
    byCategory.set(transaction.categoryKey, {
      amount: (current?.amount ?? new Big(0)).plus(transaction.amount),
      displayName: current?.displayName ?? transaction.categoryName,
    });
  }
  return {
    byCategory,
    income: total(amounts.filter((amount) => amount.lt(0)).map((amount) => amount.neg())),
    spending: total(amounts.filter((amount) => amount.gt(0))),
  };
}

function topCategoryFor(transactions: ReturnType<typeof classifyTransactions>) {
  return categoryTotalsFor(transactions)[0]!;
}
