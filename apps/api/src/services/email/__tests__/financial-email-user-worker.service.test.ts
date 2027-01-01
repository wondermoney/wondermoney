import type { EntityManager, PostgreSqlConnection } from '@mikro-orm/postgresql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import { mockEm } from '@app/__tests__/__helpers__/mock-em';
import { DI } from '@app/database/di';
import { SupportedLanguages } from '@entity/Appuser';
import type { MonthlyStoryAggregationResult, MonthlyStoryFacts, MonthlyStoryInsufficientResult, WeeklyAggregationResult } from '@service/budget/aggregation-types';
import type { MonthlyStoryNarrativeService } from '@service/budget/monthly-story-narrative.service';
import type { TenantFinancialAggregationService } from '@service/budget/tenant-financial-aggregation.service';
import type { EmailNotificationPreferenceService } from '@service/email/email-notification-preference.service';
import type { FinancialEmailReservationService } from '@service/email/financial-email-delivery.service';
import type { FinancialEmailRenderingService } from '@service/email/financial-email-rendering.service';
import type { BudgetPushNotifier } from '@service/push/budget-push';
import logger from '@utils/logger';

const netWorthMocks = vi.hoisted(() => ({ getNetWorthHistory: vi.fn() }));
vi.mock('@service/net-worth/net-worth.service', () => ({
  NetWorthService: vi.fn().mockImplementation(function NetWorthService() { return netWorthMocks; }),
}));

import { FinancialEmailOrchestrationService } from '../financial-email-orchestration.service';
import { combineMonthlyStoryResults, combineWeeklyResults, FinancialEmailUserWorkerService } from '../financial-email-user-worker.service';

type WeeklyInput = Parameters<typeof combineWeeklyResults>[0][number];

const range = { end: new Date('2026-07-13T00:00:00Z'), start: new Date('2026-07-06T00:00:00Z') };
const weekly = (tenantKey: number, overrides: Partial<WeeklyAggregationResult['facts']> = {}): WeeklyAggregationResult => ({
  appuserKey: 7,
  diagnostics: { ambiguousCategoryAssignments: 0, duplicateTransactionRows: 0, excludedNonSpending: 0, excludedTransfers: 0, invalidAccounts: 0, invalidLoanLinks: 0, invalidTransactionDates: 0, missingConvertedAmounts: 0, uncategorizedTransactions: 0 },
  facts: { activeBudgetStatus: 'within_plan', categoryTotals: [{ amount: '10', categoryKey: tenantKey, displayName: `Category ${tenantKey}` }], comparisonPercentage: '0', comparisonWeekTotal: '5', isoWeek: 28, isoWeekYear: 2026, subjectWeekTotal: '10', topCategory: { amount: '10', categoryKey: tenantKey, displayName: `Category ${tenantKey}` }, ...overrides },
  period: { comparisonWeek: range, isoWeek: 28, isoWeekYear: 2026, month: 7, monthRange: range, scheduledFor: new Date('2026-07-13T08:00:00Z'), subjectWeek: range, year: 2026 },
  status: 'ok',
  suppressedBudgets: [],
  tenantKey,
  weeklyComponents: { activeBudgetStatus: overrides.activeBudgetStatus ?? 'within_plan', categoryTotals: overrides.categoryTotals ?? [{ amount: '10', categoryKey: tenantKey, displayName: `Category ${tenantKey}` }], comparisonSpending: overrides.comparisonWeekTotal ?? '5', subjectSpending: overrides.subjectWeekTotal ?? '10' },
});

describe('financial email per-user fan-in', () => {
  it.each([
    ['budget', 'stale_budget_job', '2026-07-17T08:59:59Z'],
    ['weekly', 'stale_weekly_job', '2026-07-15T08:59:59Z'],
    ['budget', 'future_scheduled_job', '2026-07-18T09:05:01Z'],
  ] as const)('suppresses stale %s jobs before eligibility or aggregation', async (stream, reason, scheduledFor) => {
    const preferences = { getFreshWorkerEligibility: vi.fn() };
    const service = new FinancialEmailUserWorkerService({ em: mockEm(), now: () => new Date('2026-07-18T09:00:00Z'), preferences: mock<EmailNotificationPreferenceService>(preferences) });
    await expect(service.process({ appuserKey: 7, scheduledFor, stream })).resolves.toMatchObject({ reason, result: 'suppressed' });
    expect(preferences.getFreshWorkerEligibility).not.toHaveBeenCalled();
  });
  it('combines global category totals, comparison and budget severity deterministically', () => {
    const combined = combineWeeklyResults([
      weekly(1, { activeBudgetStatus: 'near', categoryTotals: [{ amount: '20', categoryKey: 5, displayName: 'Shared' }] }),
      weekly(2, { activeBudgetStatus: 'over', categoryTotals: [{ amount: '20', categoryKey: 4, displayName: 'Winner', isSystemCategory: false, parentCategoryName: 'FOOD', parentIsSystemCategory: true }] }),
    ]);
    expect(combined).toMatchObject({ facts: { activeBudgetStatus: 'over', comparisonWeekTotal: '10', subjectWeekTotal: '20', topCategory: { categoryKey: 4, displayName: 'Winner', isSystemCategory: false, parentCategoryName: 'FOOD', parentIsSystemCategory: true } }, status: 'ok' });
  });

  it('compares with what the households spent the week before, one with none included, and rejects period mismatch', () => {
    expect(combineWeeklyResults([weekly(1), weekly(2, { comparisonWeekTotal: '0' })])).toMatchObject({ facts: { comparisonPercentage: '300.00', comparisonWeekTotal: '5' }, status: 'ok' });
    expect(combineWeeklyResults([weekly(1, { comparisonWeekTotal: '0' }), weekly(2, { comparisonWeekTotal: '0' })])).toMatchObject({ facts: { comparisonPercentage: null, comparisonWeekTotal: null }, status: 'ok' });
    const mismatched = weekly(2);
    mismatched.period.isoWeek = 29;
    expect(combineWeeklyResults([weekly(1), mismatched])).toEqual({ reason: 'period_mismatch', status: 'suppressed' });
  });

  it('adds the spending of every household, and includes the budget severity of one with none', () => {
    const spender = weekly(1);
    spender.weeklyComponents = { activeBudgetStatus: 'within_plan', categoryTotals: [{ amount: '60', categoryKey: 5, displayName: 'Shared' }], comparisonSpending: '40', subjectSpending: '100' };
    const other = weekly(2);
    other.weeklyComponents = { activeBudgetStatus: null, categoryTotals: [{ amount: '30', categoryKey: 5, displayName: 'Shared' }], comparisonSpending: '10', subjectSpending: '50' };
    expect(combineWeeklyResults([spender, other])).toMatchObject({ facts: { activeBudgetStatus: 'within_plan', comparisonPercentage: '200.00', comparisonWeekTotal: '50', subjectWeekTotal: '150', topCategory: { amount: '90', categoryKey: 5 } }, status: 'ok' });
    other.weeklyComponents = { activeBudgetStatus: 'over', categoryTotals: [], comparisonSpending: '10', subjectSpending: '0' };
    expect(combineWeeklyResults([spender, other])).toMatchObject({ facts: { activeBudgetStatus: 'over', subjectWeekTotal: '100', topCategory: { amount: '60' } }, status: 'ok' });
  });

  it('sends the total of a week without a category, and nothing for a week without spending', () => {
    const uncategorized = weekly(1, { categoryTotals: [] });
    expect(combineWeeklyResults([uncategorized])).toMatchObject({ facts: { subjectWeekTotal: '10', topCategory: null }, status: 'ok' });
    expect(combineWeeklyResults([weekly(1, { categoryTotals: [], subjectWeekTotal: '0' })])).toEqual({ reason: 'no_useful_sections', status: 'suppressed' });
  });

  it('distinguishes missing tenant components from no useful global content', () => {
    const { weeklyComponents: _weeklyComponents, ...missing } = weekly(2);
    expect(combineWeeklyResults([weekly(1), missing as unknown as WeeklyInput], 2)).toEqual({ reason: 'no_facts', status: 'suppressed' });
    expect(combineWeeklyResults([], 2)).toEqual({ reason: 'no_facts', status: 'suppressed' });
  });

  it('deduplicates memberships and dry-run renders without delivery orchestration', async () => {
    const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }, { tenantKey: 1 }, { tenantKey: 2 }]).mockResolvedValueOnce([{ tenantKey: 1 }, { tenantKey: 2 }]);
    const aggregation = { aggregateBudgetThresholds: vi.fn().mockImplementation(({ tenantKey }) => Promise.resolve(tenantKey === 1 ? { appuserKey: 7, diagnostics: {}, facts: [{ actualPercentage: '80', amountBudgeted: '100', amountSpent: '80', budgetKey: 1, budgetName: 'B', budgetTemplateCategoryKey: 2, categoryKey: 3, categoryName: 'C', claimThresholds: [80], currencyCode: 'EUR', month: 7, parentCategoryName: 'P', remainingOrOverAmount: '20', state: 'near', threshold: 80, year: 2026 }], period: { day: range, localDate: '2026-07-18', month: 7, monthRange: range, scheduledFor: new Date('2026-07-18T08:00:00Z'), year: 2026 }, status: 'ok', suppressedBudgets: [], tenantKey } : { facts: [], reason: 'no_facts', status: 'suppressed' })) };
    const rendering = { renderBudget: vi.fn().mockResolvedValue({}) };
    const orchestration = { deliverBudget: vi.fn() };
    const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: 'User' }) };
    const reservations = { inspectBudgetClaims: vi.fn().mockResolvedValue({ newCrossingKeys: ['ba:c:1:1:2:202607:80'], reason: 'new_claims' }) };
    const service = new FinancialEmailUserWorkerService({
      aggregation: mock<TenantFinancialAggregationService>(aggregation),
      em: mock<EntityManager>({ count: vi.fn().mockResolvedValue(1), getConnection: () => mock<PostgreSqlConnection>({ execute }) }),
      now: () => new Date('2026-07-18T09:00:00Z'),
      orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
      preferences: mock<EmailNotificationPreferenceService>(preferences),
      rendering: mock<FinancialEmailRenderingService>(rendering),
      reservations: mock<FinancialEmailReservationService>(reservations),
      withinWeeklyCap: () => Promise.resolve(true),
    });
    await expect(service.process({ appuserKey: 7, dryRun: true, scheduledFor: '2026-07-18T08:00:00Z', stream: 'budget' })).resolves.toMatchObject({ reason: 'renderable', result: 'dry_run' });
    expect(aggregation.aggregateBudgetThresholds).toHaveBeenCalledTimes(2);
    expect(rendering.renderBudget).toHaveBeenCalledOnce();
    expect(orchestration.deliverBudget).not.toHaveBeenCalled();
  });

  it('suppresses when consent changes during aggregation before reservation', async () => {
    const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }]);
    const aggregation = { aggregateBudgetThresholds: vi.fn().mockResolvedValue({ appuserKey: 7, diagnostics: {}, facts: [{ actualPercentage: '80', amountBudgeted: '100', amountSpent: '80', budgetKey: 1, budgetName: 'B', budgetTemplateCategoryKey: 2, categoryKey: 3, categoryName: 'C', claimThresholds: [80], currencyCode: 'EUR', month: 7, parentCategoryName: 'P', remainingOrOverAmount: '20', state: 'near', threshold: 80, year: 2026 }], period: { day: range, localDate: '2026-07-18', month: 7, monthRange: range, scheduledFor: new Date('2026-07-18T08:00:00Z'), year: 2026 }, status: 'ok', suppressedBudgets: [], tenantKey: 1 }) };
    const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValueOnce({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'old@example.com', firstName: null }).mockResolvedValueOnce({ currencyCode: 'EUR', deliverySupported: false, effectiveEnabled: false, emailAddress: 'changed@example.com', firstName: null }) };
    const orchestration = { deliverBudget: vi.fn() };
    const service = new FinancialEmailUserWorkerService({
      aggregation: mock<TenantFinancialAggregationService>(aggregation),
      em: mock<EntityManager>({ count: vi.fn().mockResolvedValue(1), getConnection: () => mock<PostgreSqlConnection>({ execute }) }),
      now: () => new Date('2026-07-18T09:00:00Z'),
      orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
      preferences: mock<EmailNotificationPreferenceService>(preferences),
      withinWeeklyCap: () => Promise.resolve(true),
    });
    await expect(service.process({ appuserKey: 7, scheduledFor: '2026-07-18T08:00:00Z', stream: 'budget' })).resolves.toMatchObject({ reason: 'eligibility_changed', result: 'suppressed' });
    expect(orchestration.deliverBudget).not.toHaveBeenCalled();
  });

  it('suppresses when an active tenant deactivates during aggregation', async () => {
    const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }]).mockResolvedValueOnce([]);
    const aggregation = { aggregateBudgetThresholds: vi.fn().mockResolvedValue({ appuserKey: 7, diagnostics: {}, facts: [{ actualPercentage: '80', amountBudgeted: '100', amountSpent: '80', budgetKey: 1, budgetName: 'B', budgetTemplateCategoryKey: 2, categoryKey: 3, categoryName: 'C', claimThresholds: [80], currencyCode: 'EUR', month: 7, parentCategoryName: 'P', remainingOrOverAmount: '20', state: 'near', threshold: 80, year: 2026 }], period: { day: range, localDate: '2026-07-18', month: 7, monthRange: range, scheduledFor: new Date('2026-07-18T08:00:00Z'), year: 2026 }, status: 'ok', suppressedBudgets: [], tenantKey: 1 }) };
    const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: null }) };
    const orchestration = { deliverBudget: vi.fn() };
    const service = new FinancialEmailUserWorkerService({
      aggregation: mock<TenantFinancialAggregationService>(aggregation),
      em: mock<EntityManager>({ count: vi.fn().mockResolvedValue(1), getConnection: () => mock<PostgreSqlConnection>({ execute }) }),
      now: () => new Date('2026-07-18T09:00:00Z'),
      orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
      preferences: mock<EmailNotificationPreferenceService>(preferences),
      withinWeeklyCap: () => Promise.resolve(true),
    });
    await expect(service.process({ appuserKey: 7, scheduledFor: '2026-07-18T08:00:00Z', stream: 'budget' })).resolves.toMatchObject({ reason: 'eligibility_changed', result: 'suppressed' });
    expect(orchestration.deliverBudget).not.toHaveBeenCalled();
  });

  it('skips Weekly insights on Monday 2027-02-01 (1st of the month in Lisbon) before reading eligibility or aggregating', async () => {
    const preferences = { getFreshWorkerEligibility: vi.fn() };
    const aggregation = { aggregateWeeklyInsights: vi.fn() };
    const service = new FinancialEmailUserWorkerService({
      aggregation: mock<TenantFinancialAggregationService>(aggregation),
      em: mockEm(),
      now: () => new Date('2027-02-01T09:00:00Z'),
      preferences: mock<EmailNotificationPreferenceService>(preferences),
    });
    await expect(service.process({ appuserKey: 7, scheduledFor: '2027-02-01T09:00:00Z', stream: 'weekly' })).resolves.toMatchObject({
      reason: 'skipped_monthly_story_day',
      result: 'suppressed',
    });
    expect(preferences.getFreshWorkerEligibility).not.toHaveBeenCalled();
    expect(aggregation.aggregateWeeklyInsights).not.toHaveBeenCalled();
  });

  it('suppresses budget email when weekly cap is reached while still sending budget push', async () => {
    const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }]);
    const facts = [{ actualPercentage: '85', amountBudgeted: '100', amountSpent: '85', budgetKey: 1, budgetName: 'B', budgetTemplateCategoryKey: 2, categoryKey: 3, categoryName: 'C', claimThresholds: [80], currencyCode: 'EUR', month: 7, parentCategoryName: 'P', remainingOrOverAmount: '15', state: 'near', threshold: 80, year: 2026 }];
    const aggregation = { aggregateBudgetThresholds: vi.fn().mockResolvedValue({ appuserKey: 7, diagnostics: {}, facts, period: { day: range, localDate: '2026-07-18', month: 7, monthRange: range, scheduledFor: new Date('2026-07-18T08:00:00Z'), year: 2026 }, status: 'ok', suppressedBudgets: [], tenantKey: 1 }) };
    const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: null }) };
    const orchestration = { deliverBudget: vi.fn() };
    const budgetPush = { notify: vi.fn().mockResolvedValue(undefined), wants: vi.fn().mockResolvedValue(true) };
    const service = new FinancialEmailUserWorkerService({
      aggregation: mock<TenantFinancialAggregationService>(aggregation),
      budgetPush: mock<BudgetPushNotifier>(budgetPush),
      em: mock<EntityManager>({ getConnection: () => mock<PostgreSqlConnection>({ execute }) }),
      now: () => new Date('2026-07-18T09:00:00Z'),
      orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
      preferences: mock<EmailNotificationPreferenceService>(preferences),
      withinWeeklyCap: () => Promise.resolve(false),
    });

    await expect(service.process({ appuserKey: 7, scheduledFor: '2026-07-18T08:00:00Z', stream: 'budget' })).resolves.toMatchObject({
      reason: 'weekly_cap_reached',
      result: 'suppressed',
    });
    expect(budgetPush.notify).toHaveBeenCalledOnce();
    expect(orchestration.deliverBudget).not.toHaveBeenCalled();
  });

  it.each(['weekly', 'monthlyStory'] as const)('suppresses %s before aggregating when weekly cap is reached', async (stream) => {
    const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }]);
    const aggregation = { aggregateMonthlyStory: vi.fn(), aggregateWeeklyInsights: vi.fn() };
    const householdsWithActivity = vi.fn();
    const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: null }) };
    const orchestration = { deliverMonthlyStory: vi.fn(), deliverWeekly: vi.fn() };
    const service = new FinancialEmailUserWorkerService({
      aggregation: mock<TenantFinancialAggregationService>(aggregation),
      em: mock<EntityManager>({ getConnection: () => mock<PostgreSqlConnection>({ execute }) }),
      householdsWithActivity,
      now: () => new Date('2026-07-20T09:00:00Z'),
      orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
      preferences: mock<EmailNotificationPreferenceService>(preferences),
      withinWeeklyCap: () => Promise.resolve(false),
    });

    await expect(service.process({ appuserKey: 7, scheduledFor: '2026-07-20T08:00:00Z', stream })).resolves.toMatchObject({
      reason: 'weekly_cap_reached',
      result: 'suppressed',
    });
    expect(aggregation.aggregateWeeklyInsights).not.toHaveBeenCalled();
    expect(aggregation.aggregateMonthlyStory).not.toHaveBeenCalled();
    expect(householdsWithActivity).not.toHaveBeenCalled();
    expect(orchestration.deliverWeekly).not.toHaveBeenCalled();
    expect(orchestration.deliverMonthlyStory).not.toHaveBeenCalled();
  });

  describe('monthlyStory', () => {
    const activeHousehold = vi.fn((_appuserKey: number, tenantKeys: readonly number[]) => Promise.resolve([...tenantKeys]));
    const monthlyPeriod = { day: range, localDate: '2026-08-01', month: 8, monthRange: range, scheduledFor: new Date('2026-08-01T09:00:00Z'), year: 2026 };
    const diagnostics = { ambiguousCategoryAssignments: 0, duplicateTransactionRows: 0, excludedNonSpending: 0, excludedTransfers: 0, invalidAccounts: 0, invalidLoanLinks: 0, invalidTransactionDates: 0, missingConvertedAmounts: 0, uncategorizedTransactions: 0 };
    const monthlyFacts: MonthlyStoryFacts = {
      budgetPressure: 'within_plan',
      categoryDeltas: [{ baselineAmount: '50', categoryKey: 9, direction: 'decrease', displayName: 'Groceries', percentOfBaseline: '-10.00', subjectAmount: '45' }],
      incomeBaseline: '1000',
      incomeSubject: '1100',
      recurringChanges: [],
      savingsRateBaseline: '10.00',
      savingsRateSubject: '15.00',
      spendingBaseline: '800',
      spendingSubject: '750',
    };

    /**
     * The story renders on a fork of the worker's EntityManager armed for the recipient, which the
     * net-worth read checks through `DI.em`. This stand-in forks to itself and keeps the tenant
     * context it is armed with (unless `ignoresTenantContext`), and stands in for `DI.em` too.
     */
    function scopableEm<T extends object>(em: T, options: { ignoresTenantContext?: boolean } = {}) {
      let params: unknown;
      const scopable = Object.assign(mockEm(), em, { fork: () => scopable, getFilterParams: () => params, isInTransaction: () => false, name: 'default', setFilterParams: (_name: string, value: unknown) => { if (!options.ignoresTenantContext) params = value; } });
      DI.em = scopable;
      return scopable;
    }

    let workerEm: typeof DI.em;
    beforeEach(() => { workerEm = DI.em; });
    afterEach(() => { DI.em = workerEm; });

    it('processes a sufficient-data monthlyStory result end to end', async () => {
      netWorthMocks.getNetWorthHistory.mockResolvedValue({ points: [{ date: '2026-07-31', isComplete: true, totalNetWorth: 1000 }, { date: '2026-08-31', isComplete: true, totalNetWorth: 1500 }] });
      const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }]).mockResolvedValueOnce([{ tenantKey: 1 }]);
      const aggregation = { aggregateMonthlyStory: vi.fn().mockResolvedValue({ appuserKey: 7, diagnostics, facts: monthlyFacts, period: monthlyPeriod, status: 'ok', tenantKey: 1 } satisfies MonthlyStoryAggregationResult) };
      const rendering = { renderMonthlyStory: vi.fn().mockResolvedValue({ headers: {}, html: '<html/>', subject: 'Your August story', text: 'text' }) };
      const orchestration = { deliverMonthlyStory: vi.fn().mockImplementation(async (input: { render: () => Promise<unknown> }) => { await input.render(); return { result: 'accepted' }; }) };
      const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: 'User', language: SupportedLanguages.EN }) };
      const narrative = { generate: vi.fn().mockResolvedValue({ sentences: ['You spent less than usual this month.'], source: 'skeleton' }) };
      const findOneOrFail = vi.fn().mockResolvedValue({ appuserKey: 7 });
      const em = scopableEm({ count: vi.fn().mockResolvedValue(1), find: vi.fn().mockResolvedValue([]), findOneOrFail, getConnection: () => mock<PostgreSqlConnection>({ execute }) });
      const service = new FinancialEmailUserWorkerService({
        aggregation: mock<TenantFinancialAggregationService>(aggregation),
        em,
        householdsWithActivity: activeHousehold,
        narrative: mock<MonthlyStoryNarrativeService>(narrative),
        now: () => new Date('2026-08-01T09:00:00Z'),
        orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
        preferences: mock<EmailNotificationPreferenceService>(preferences),
        rendering: mock<FinancialEmailRenderingService>(rendering),
        withinWeeklyCap: () => Promise.resolve(true),
      });

      const outcome = await service.process({ appuserKey: 7, scheduledFor: '2026-08-01T09:00:00Z', stream: 'monthlyStory' });

      expect(outcome).toMatchObject({ counts: { memberships: 1 }, result: 'accepted' });
      expect(findOneOrFail).toHaveBeenCalledWith(expect.anything(), { appuserKey: 7 });
      expect(narrative.generate).toHaveBeenCalledWith(expect.objectContaining({ ...monthlyFacts, recurringChanges: [] }), { baseline: '1000', subject: '1500' }, 'August 2026', 'en', 'EUR', { allowModel: true });
      expect(rendering.renderMonthlyStory).toHaveBeenCalledWith(expect.objectContaining({
        currencyCode: 'EUR',
        monthLabel: 'August 2026',
        narrativeSentences: ['You spent less than usual this month.'],
        netWorth: { subject: '1500', tone: 'positive' },
      }));
    });

    it('still delivers the story with the deterministic text when the person hid AI', async () => {
      netWorthMocks.getNetWorthHistory.mockResolvedValue({ points: [{ date: '2026-07-31', isComplete: true, totalNetWorth: 1000 }, { date: '2026-08-31', isComplete: true, totalNetWorth: 1500 }] });
      const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }]).mockResolvedValueOnce([{ tenantKey: 1 }]);
      const aggregation = { aggregateMonthlyStory: vi.fn().mockResolvedValue({ appuserKey: 7, diagnostics, facts: monthlyFacts, period: monthlyPeriod, status: 'ok', tenantKey: 1 } satisfies MonthlyStoryAggregationResult) };
      const rendering = { renderMonthlyStory: vi.fn().mockResolvedValue({ headers: {}, html: '<html/>', subject: 'Your August story', text: 'text' }) };
      const orchestration = { deliverMonthlyStory: vi.fn().mockImplementation(async (input: { render: () => Promise<unknown> }) => { await input.render(); return { result: 'accepted' }; }) };
      const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: 'User', language: SupportedLanguages.EN }) };
      const narrative = { generate: vi.fn().mockResolvedValue({ sentences: ['You spent less than usual this month.'], source: 'skeleton' }) };
      const em = scopableEm({ count: vi.fn().mockResolvedValue(1), find: vi.fn().mockResolvedValue([]), findOneOrFail: vi.fn().mockResolvedValue({ appuserKey: 7, preferences: { aiHidden: true } }), getConnection: () => mock<PostgreSqlConnection>({ execute }) });
      const service = new FinancialEmailUserWorkerService({
        aggregation: mock<TenantFinancialAggregationService>(aggregation),
        em,
        householdsWithActivity: activeHousehold,
        narrative: mock<MonthlyStoryNarrativeService>(narrative),
        now: () => new Date('2026-08-01T09:00:00Z'),
        orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
        preferences: mock<EmailNotificationPreferenceService>(preferences),
        rendering: mock<FinancialEmailRenderingService>(rendering),
        withinWeeklyCap: () => Promise.resolve(true),
      });

      const outcome = await service.process({ appuserKey: 7, scheduledFor: '2026-08-01T09:00:00Z', stream: 'monthlyStory' });

      expect(outcome).toMatchObject({ result: 'accepted' });
      expect(narrative.generate).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'August 2026', 'en', 'EUR', { allowModel: false });
      expect(rendering.renderMonthlyStory).toHaveBeenCalledWith(expect.objectContaining({ narrativeSentences: ['You spent less than usual this month.'] }));
    });

    it('routes to the low-data path when aggregateMonthlyStory reports insufficient_data', async () => {      const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }]).mockResolvedValueOnce([{ tenantKey: 1 }]);
      const aggregation = { aggregateMonthlyStory: vi.fn().mockResolvedValue({ appuserKey: 7, monthsAvailable: 1, monthsNeeded: 3, period: monthlyPeriod, reason: 'insufficient_history', status: 'insufficient_data', tenantKey: 1 } satisfies MonthlyStoryInsufficientResult) };
      const rendering = { renderMonthlyStory: vi.fn(), renderMonthlyStoryInsufficient: vi.fn().mockResolvedValue({ headers: {}, html: '<html/>', subject: 'Almost there', text: 'text' }) };
      const orchestration = { deliverMonthlyStory: vi.fn().mockImplementation(async (input: { render: () => Promise<unknown> }) => { await input.render(); return { result: 'accepted' }; }) };
      const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: 'User', language: SupportedLanguages.EN }) };
      const narrative = { generate: vi.fn() };
      const findOneOrFail = vi.fn();
      const em = mock<EntityManager>({ count: vi.fn().mockResolvedValue(1), find: vi.fn(), findOneOrFail, getConnection: () => mock<PostgreSqlConnection>({ execute }) });
      const service = new FinancialEmailUserWorkerService({
        aggregation: mock<TenantFinancialAggregationService>(aggregation),
        em,
        householdsWithActivity: activeHousehold,
        narrative: mock<MonthlyStoryNarrativeService>(narrative),
        now: () => new Date('2026-08-01T09:00:00Z'),
        orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
        preferences: mock<EmailNotificationPreferenceService>(preferences),
        rendering: mock<FinancialEmailRenderingService>(rendering),
        withinWeeklyCap: () => Promise.resolve(true),
      });

      const outcome = await service.process({ appuserKey: 7, scheduledFor: '2026-08-01T09:00:00Z', stream: 'monthlyStory' });

      expect(outcome).toMatchObject({ result: 'accepted' });
      // The email says how many MORE months it needs: one of three is there, so two to go.
      expect(rendering.renderMonthlyStoryInsufficient).toHaveBeenCalledWith(expect.objectContaining({ monthsAvailable: 1, monthsNeeded: 2, reason: 'insufficient_history' }));
      expect(rendering.renderMonthlyStory).not.toHaveBeenCalled();
      expect(narrative.generate).not.toHaveBeenCalled();
      expect(findOneOrFail).not.toHaveBeenCalled();
    });

    it('sends nothing, not even the low-data story, when no household had activity that month', async () => {
      const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }]).mockResolvedValueOnce([{ tenantKey: 1 }]);
      const aggregation = { aggregateMonthlyStory: vi.fn().mockResolvedValue({ appuserKey: 7, monthsAvailable: 0, monthsNeeded: 3, period: monthlyPeriod, reason: 'insufficient_history', status: 'insufficient_data', tenantKey: 1 } satisfies MonthlyStoryInsufficientResult) };
      const orchestration = { deliverMonthlyStory: vi.fn() };
      const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: 'User', language: SupportedLanguages.EN }) };
      const idle = vi.fn().mockResolvedValue([]);
      const em = mock<EntityManager>({ getConnection: () => mock<PostgreSqlConnection>({ execute }) });
      const service = new FinancialEmailUserWorkerService({
        aggregation: mock<TenantFinancialAggregationService>(aggregation),
        em,
        householdsWithActivity: idle,
        now: () => new Date('2026-08-01T09:00:00Z'),
        orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
        preferences: mock<EmailNotificationPreferenceService>(preferences),
        withinWeeklyCap: () => Promise.resolve(true),
      });

      await expect(service.process({ appuserKey: 7, scheduledFor: '2026-08-01T09:00:00Z', stream: 'monthlyStory' })).resolves.toMatchObject({ reason: 'no_activity_this_month', result: 'suppressed' });
      // July in Lisbon, the month a run on 1 August tells; checked before any aggregation.
      expect(idle).toHaveBeenCalledWith(7, [1], { end: new Date('2026-07-31T23:00:00Z'), start: new Date('2026-06-30T23:00:00Z') });
      expect(aggregation.aggregateMonthlyStory).not.toHaveBeenCalled();
      expect(orchestration.deliverMonthlyStory).not.toHaveBeenCalled();
    });

    it('tells the story of the household that had activity, not of an idle one listed first', async () => {
      const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }, { tenantKey: 2 }]).mockResolvedValueOnce([{ tenantKey: 1 }, { tenantKey: 2 }]);
      const aggregation = { aggregateMonthlyStory: vi.fn().mockImplementation(({ tenantKey }: { tenantKey: number }) => Promise.resolve({ appuserKey: 7, monthsAvailable: tenantKey === 1 ? 0 : 1, monthsNeeded: 3, period: monthlyPeriod, reason: 'insufficient_history', status: 'insufficient_data', tenantKey } satisfies MonthlyStoryInsufficientResult)) };
      const rendering = { renderMonthlyStoryInsufficient: vi.fn().mockResolvedValue({ headers: {}, html: '<html/>', subject: 'Almost there', text: 'text' }) };
      const orchestration = { deliverMonthlyStory: vi.fn().mockImplementation(async (input: { render: () => Promise<unknown> }) => { await input.render(); return { result: 'accepted' }; }) };
      const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: 'User', language: SupportedLanguages.EN }) };
      const em = mock<EntityManager>({ getConnection: () => mock<PostgreSqlConnection>({ execute }) });
      const service = new FinancialEmailUserWorkerService({
        aggregation: mock<TenantFinancialAggregationService>(aggregation),
        em,
        householdsWithActivity: vi.fn().mockResolvedValue([2]),
        now: () => new Date('2026-08-01T09:00:00Z'),
        orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
        preferences: mock<EmailNotificationPreferenceService>(preferences),
        rendering: mock<FinancialEmailRenderingService>(rendering),
        withinWeeklyCap: () => Promise.resolve(true),
      });

      await expect(service.process({ appuserKey: 7, scheduledFor: '2026-08-01T09:00:00Z', stream: 'monthlyStory' })).resolves.toMatchObject({ result: 'accepted' });
      expect(aggregation.aggregateMonthlyStory).toHaveBeenCalledTimes(1);
      expect(aggregation.aggregateMonthlyStory).toHaveBeenCalledWith(expect.objectContaining({ tenantKey: 2 }));
      expect(rendering.renderMonthlyStoryInsufficient).toHaveBeenCalledWith(expect.objectContaining({ monthsAvailable: 1, monthsNeeded: 2 }));
    });

    // The model is called only while rendering, which the orchestration does only once it holds
    // the month's reservation: a retry that already has the email, or a second job, calls nothing.
    it('calls no model, and reads no net worth, when the month is already claimed', async () => {
      const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }]).mockResolvedValueOnce([{ tenantKey: 1 }]);
      const aggregation = { aggregateMonthlyStory: vi.fn().mockResolvedValue({ appuserKey: 7, diagnostics, facts: monthlyFacts, period: monthlyPeriod, status: 'ok', tenantKey: 1 } satisfies MonthlyStoryAggregationResult) };
      const orchestration = { deliverMonthlyStory: vi.fn().mockResolvedValue({ reason: 'reservation_blocked', result: 'suppressed' }) };
      const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: 'User', language: SupportedLanguages.EN }) };
      const narrative = { generate: vi.fn() };
      const find = vi.fn();
      const em = mock<EntityManager>({ find, findOneOrFail: vi.fn(), getConnection: () => mock<PostgreSqlConnection>({ execute }) });
      netWorthMocks.getNetWorthHistory.mockClear();
      const service = new FinancialEmailUserWorkerService({
        aggregation: mock<TenantFinancialAggregationService>(aggregation),
        em,
        householdsWithActivity: activeHousehold,
        narrative: mock<MonthlyStoryNarrativeService>(narrative),
        now: () => new Date('2026-08-01T09:00:00Z'),
        orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
        preferences: mock<EmailNotificationPreferenceService>(preferences),
        withinWeeklyCap: () => Promise.resolve(true),
      });

      await expect(service.process({ appuserKey: 7, scheduledFor: '2026-08-01T09:00:00Z', stream: 'monthlyStory' })).resolves.toMatchObject({ reason: 'reservation_blocked' });
      expect(narrative.generate).not.toHaveBeenCalled();
      expect(netWorthMocks.getNetWorthHistory).not.toHaveBeenCalled();
      expect(find).not.toHaveBeenCalled();
    });

    it('takes every figure from the household the story is about', async () => {
      const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }, { tenantKey: 2 }]).mockResolvedValueOnce([{ tenantKey: 1 }, { tenantKey: 2 }]);
      const aggregation = { aggregateMonthlyStory: vi.fn().mockResolvedValue({ appuserKey: 7, diagnostics, facts: monthlyFacts, period: monthlyPeriod, status: 'ok', tenantKey: 2 } satisfies MonthlyStoryAggregationResult) };
      const rendering = { renderMonthlyStory: vi.fn().mockResolvedValue({ headers: {}, html: '<html/>', subject: 'Your August story', text: 'text' }) };
      const orchestration = { deliverMonthlyStory: vi.fn().mockImplementation(async (input: { render: () => Promise<unknown> }) => { await input.render(); return { result: 'accepted' }; }) };
      const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: 'User', language: SupportedLanguages.EN }) };
      const narrative = { generate: vi.fn().mockResolvedValue({ sentences: ['You spent less than usual this month.'], source: 'skeleton' }) };
      const find = vi.fn().mockResolvedValue([]);
      const em = scopableEm({ find, findOneOrFail: vi.fn().mockResolvedValue({ appuserKey: 7 }), getConnection: () => mock<PostgreSqlConnection>({ execute }) });
      netWorthMocks.getNetWorthHistory.mockClear();
      const service = new FinancialEmailUserWorkerService({
        aggregation: mock<TenantFinancialAggregationService>(aggregation),
        em,
        householdsWithActivity: vi.fn().mockResolvedValue([2]),
        narrative: mock<MonthlyStoryNarrativeService>(narrative),
        now: () => new Date('2026-08-01T09:00:00Z'),
        orchestration: mock<FinancialEmailOrchestrationService>(orchestration),
        preferences: mock<EmailNotificationPreferenceService>(preferences),
        rendering: mock<FinancialEmailRenderingService>(rendering),
        withinWeeklyCap: () => Promise.resolve(true),
      });

      await expect(service.process({ appuserKey: 7, scheduledFor: '2026-08-01T09:00:00Z', stream: 'monthlyStory' })).resolves.toMatchObject({ result: 'accepted' });
      expect(find).toHaveBeenCalledTimes(1);
      expect(find).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tenantKey: 2 }));
      // Net worth is read from the person's membership, which is not this household for certain.
      expect(netWorthMocks.getNetWorthHistory).not.toHaveBeenCalled();
      expect(rendering.renderMonthlyStory).toHaveBeenCalledWith(expect.objectContaining({ netWorth: null }));
    });

    it('sends no story, and reads no net worth, when the render cannot be scoped to the recipient', async () => {
      netWorthMocks.getNetWorthHistory.mockClear();
      const execute = vi.fn().mockResolvedValueOnce([{ tenantKey: 1 }]).mockResolvedValueOnce([{ tenantKey: 1 }]);
      const aggregation = { aggregateMonthlyStory: vi.fn().mockResolvedValue({ appuserKey: 7, diagnostics, facts: monthlyFacts, period: monthlyPeriod, status: 'ok', tenantKey: 1 } satisfies MonthlyStoryAggregationResult) };
      const rendering = { renderMonthlyStory: vi.fn() };
      const reservations = { failBeforeProvider: vi.fn().mockResolvedValue(undefined), loadRetrySnapshot: vi.fn().mockResolvedValue(null), reserveMonthly: vi.fn().mockResolvedValue({ deliveryKey: 'ms:m:202607', result: 'reserved', snapshot: {} }) };
      const send = vi.fn();
      const orchestration = new FinancialEmailOrchestrationService(mock<FinancialEmailReservationService>(reservations), mock<FinancialEmailRenderingService>(rendering), send, () => false);
      const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'user@example.com', firstName: 'User', language: SupportedLanguages.EN }) };
      const narrative = { generate: vi.fn() };
      const em = scopableEm({ find: vi.fn().mockResolvedValue([]), findOneOrFail: vi.fn().mockResolvedValue({ appuserKey: 7 }), getConnection: () => mock<PostgreSqlConnection>({ execute }) }, { ignoresTenantContext: true });
      const service = new FinancialEmailUserWorkerService({
        aggregation: mock<TenantFinancialAggregationService>(aggregation),
        em,
        householdsWithActivity: activeHousehold,
        narrative: mock<MonthlyStoryNarrativeService>(narrative),
        now: () => new Date('2026-08-01T09:00:00Z'),
        orchestration,
        preferences: mock<EmailNotificationPreferenceService>(preferences),
        rendering: mock<FinancialEmailRenderingService>(rendering),
        withinWeeklyCap: () => Promise.resolve(true),
      });

      const logged = vi.spyOn(logger, 'error').mockImplementation(() => undefined);

      await expect(service.process({ appuserKey: 7, scheduledFor: '2026-08-01T09:00:00Z', stream: 'monthlyStory' })).resolves.toMatchObject({ reason: 'render_failed', result: 'suppressed' });
      // The failure reaches the log rather than vanishing into a suppressed delivery.
      expect(logged).toHaveBeenCalledWith(expect.objectContaining({ error: expect.any(Error) }), expect.any(String));
      logged.mockRestore();
      expect(netWorthMocks.getNetWorthHistory).not.toHaveBeenCalled();
      expect(narrative.generate).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    });

    it('combines tenant results by preferring the first ok result, falling back to insufficient_data, and rejecting an empty list', () => {
      const ok = { appuserKey: 7, diagnostics, facts: monthlyFacts, period: monthlyPeriod, status: 'ok', tenantKey: 1 } satisfies MonthlyStoryAggregationResult;
      const insufficient = { appuserKey: 7, monthsAvailable: 1, monthsNeeded: 3, period: monthlyPeriod, reason: 'insufficient_history', status: 'insufficient_data', tenantKey: 2 } satisfies MonthlyStoryInsufficientResult;
      expect(combineMonthlyStoryResults([insufficient, ok])).toBe(ok);
      expect(combineMonthlyStoryResults([insufficient])).toBe(insufficient);
      const withFigures = { ...insufficient, month: { incomeSubject: '1200', spendingSubject: '830', topCategories: [] }, tenantKey: 2 };
      expect(combineMonthlyStoryResults([insufficient, withFigures])).toBe(withFigures);
      expect(() => combineMonthlyStoryResults([])).toThrow('combineMonthlyStoryResults requires at least one tenant result');
    });
  });
});
