import type { EntityManager } from '@mikro-orm/postgresql';
import Big from 'big.js';

import { DI } from '@app/database/di';
import { TENANT_FILTER, type TenantContext, withTenantContext } from '@app/database/filters/tenant-filter';
import { BUDGET_EMAIL_MAX_AGE_SECONDS, MONTHLY_STORY_EMAIL_MAX_AGE_SECONDS, WEEKLY_EMAIL_MAX_AGE_SECONDS } from '@app/jobs/financial-emails.queue';
import { Account } from '@entity/Account';
import { Appuser, type SupportedLanguages } from '@entity/Appuser';
import { Loan } from '@entity/Loan';
import { Portfolio } from '@entity/Portfolio';
import { isAiHidden } from '@service/ai/ai-availability';
import { recordCommsEmailSent } from '@service/analytics/service-events.service';
import { getLisbonWeeklyPeriod, type InstantRange, isLisbonFirstOfMonth, LISBON_TIME_ZONE, type LisbonWeeklyPeriod, monthlyStorySubjectPeriod } from '@service/budget/aggregation-periods';
import type { AggregationSuppressedResult, BudgetAggregationResult, MonthlyStoryAggregationResult, MonthlyStoryFacts, MonthlyStoryInsufficientResult, WeeklyAggregationResult, WeeklyInsightFacts, WeeklyTopCategory } from '@service/budget/aggregation-types';
import { householdsWithStoryActivity } from '@service/budget/monthly-story-activity';
import { type NarrativeLanguage, type NetWorthDriverInput } from '@service/budget/monthly-story-narrative-skeleton';
import { MonthlyStoryNarrativeService } from '@service/budget/monthly-story-narrative.service';
import { computeMonthlyRecurringChanges } from '@service/budget/monthly-story-recurring-changes';
import { TenantFinancialAggregationService } from '@service/budget/tenant-financial-aggregation.service';
import type { RenderedEmailInput } from '@service/email/email';
import { EmailNotificationPreferenceService } from '@service/email/email-notification-preference.service';
import { EmailCategory } from '@service/email/email-preferences';
import { budgetEnvelopeKey, FinancialEmailReservationService, monthlyEnvelopeKey, weeklyEnvelopeKey } from '@service/email/financial-email-delivery.service';
import { FinancialEmailOrchestrationService } from '@service/email/financial-email-orchestration.service';
import { FinancialEmailRenderingService } from '@service/email/financial-email-rendering.service';
import { isWithinOptionalEmailWeeklyCap } from '@service/email/recent-optional-email';
import { loadLoanHistory } from '@service/loan/loan-balance';
import { valueOn } from '@service/manual-asset/manual-asset-valuation';
import { loadVisibleManualAssets, toValuedAsset } from '@service/manual-asset/manual-asset.service';
import { loanCountsOn, NetWorthService } from '@service/net-worth/net-worth.service';
import { portfolioCountedInAccount } from '@service/portfolio/portfolio-account-link';
import type { BudgetPushNotifier } from '@service/push/budget-push';
import { transactionCalendarDay } from '@service/transaction/transaction-date-range';
import { copyLocale, INTL_LOCALE } from '@utils/account-language';

type FinancialEmailStream = 'budget' | 'monthlyStory' | 'weekly';

const PREFERENCE_STREAM_BY_INPUT_STREAM = { budget: 'budgetAlerts', monthlyStory: 'monthlyStory', weekly: 'weeklyInsights' } as const;
const MAX_AGE_SECONDS_BY_STREAM = { budget: BUDGET_EMAIL_MAX_AGE_SECONDS, monthlyStory: MONTHLY_STORY_EMAIL_MAX_AGE_SECONDS, weekly: WEEKLY_EMAIL_MAX_AGE_SECONDS } as const;
const STALE_REASON_BY_STREAM = { budget: 'stale_budget_job', monthlyStory: 'stale_monthly_story_job', weekly: 'stale_weekly_job' } as const;

function result(resultCode: 'dry_run' | 'suppressed', reason: string, counts: Record<string, number> = {}) {
  return { counts, reason, result: resultCode };
}

export class FinancialEmailUserWorkerService {
  private readonly aggregation: TenantFinancialAggregationService;
  /** Budget alerts as push (`services/push/budget-push.ts`); absent, the budget stream is email only. */
  private readonly budgetPush: BudgetPushNotifier | undefined;
  private readonly em: EntityManager;
  /** The households where the person had activity in the story's month (`services/budget/monthly-story-activity.ts`). */
  private readonly householdsWithActivity: (appuserKey: number, tenantKeys: readonly number[], range: InstantRange) => Promise<number[]>;
  private readonly narrative: MonthlyStoryNarrativeService;
  private readonly now: () => Date;
  private readonly orchestration: FinancialEmailOrchestrationService;
  private readonly preferences: EmailNotificationPreferenceService;
  private readonly rendering: FinancialEmailRenderingService;
  private readonly reservations: FinancialEmailReservationService;
  /** Rolling 7-day optional-email cap (`services/email/recent-optional-email.ts`). */
  private readonly withinWeeklyCap: (appuserKey: number, now: Date, deliveryKey: string) => Promise<boolean>;

  constructor(deps: { aggregation?: TenantFinancialAggregationService; budgetPush?: BudgetPushNotifier; em?: EntityManager; householdsWithActivity?: (appuserKey: number, tenantKeys: readonly number[], range: InstantRange) => Promise<number[]>; narrative?: MonthlyStoryNarrativeService; now?: () => Date; orchestration?: FinancialEmailOrchestrationService; preferences?: EmailNotificationPreferenceService; rendering?: FinancialEmailRenderingService; reservations?: FinancialEmailReservationService; withinWeeklyCap?: (appuserKey: number, now: Date, deliveryKey: string) => Promise<boolean> } = {}) {
    this.em = deps.em ?? DI.em;
    this.aggregation = deps.aggregation ?? new TenantFinancialAggregationService();
    this.budgetPush = deps.budgetPush;
    this.householdsWithActivity = deps.householdsWithActivity ?? ((appuserKey, tenantKeys, range) => householdsWithStoryActivity(this.em, appuserKey, tenantKeys, range));
    this.narrative = deps.narrative ?? new MonthlyStoryNarrativeService();
    this.preferences = deps.preferences ?? new EmailNotificationPreferenceService(this.em);
    this.rendering = deps.rendering ?? new FinancialEmailRenderingService();
    this.reservations = deps.reservations ?? new FinancialEmailReservationService(this.em);
    this.now = deps.now ?? (() => new Date());
    // A worker retry may already own the third slot. The reservation checks the cap again
    // under the recipient lock and decides whether that envelope may actually be reclaimed.
    this.withinWeeklyCap = deps.withinWeeklyCap ?? ((appuserKey, now, deliveryKey) => isWithinOptionalEmailWeeklyCap(this.em, appuserKey, now, { excludeEmailType: deliveryKey }));
    const adapter = async (rendered: RenderedEmailInput) => (await import('@service/email/email')).sendRenderedEmail(rendered);
    this.orchestration = deps.orchestration ?? new FinancialEmailOrchestrationService(new FinancialEmailReservationService(this.em), this.rendering, adapter);
  }

  async process(input: { appuserKey: number; dryRun?: boolean; scheduledFor: string; stream: FinancialEmailStream }) {
    const scheduledAt = new Date(input.scheduledFor);
    const maxAge = MAX_AGE_SECONDS_BY_STREAM[input.stream] * 1000;
    if (!Number.isFinite(scheduledAt.getTime())) return result('suppressed', 'invalid_scheduled_for');
    if (scheduledAt.getTime() - this.now().getTime() > 5 * 60 * 1000) return result('suppressed', 'future_scheduled_job');
    if (this.now().getTime() - scheduledAt.getTime() > maxAge) return result('suppressed', STALE_REASON_BY_STREAM[input.stream]);
    // When the 1st of the month in Lisbon time is a Monday, the monthly story is the only digest
    // sent that morning; skip Weekly insights so the two summaries never collide.
    if (input.stream === 'weekly' && isLisbonFirstOfMonth(input.scheduledFor)) {
      return result('suppressed', 'skipped_monthly_story_day');
    }
    const preference = await this.preferences.getFreshWorkerEligibility(input.appuserKey, PREFERENCE_STREAM_BY_INPUT_STREAM[input.stream]);
    if (!preference) return result('suppressed', 'user_unavailable');
    // Budget alerts also go out as push, on its own switch: a person with the email off but the
    // push on still needs the facts.
    const pushBudget = input.stream === 'budget' && !input.dryRun && this.budgetPush ? this.budgetPush : undefined;
    const wantsPush = pushBudget ? await pushBudget.wants(input.appuserKey) : false;
    if (!preference.effectiveEnabled && !wantsPush) return result('suppressed', 'preference_disabled');
    const tenantKeys = await this.loadTenantKeys(input.appuserKey);
    if (!tenantKeys.length) return result('suppressed', 'no_active_memberships');

    if (input.stream === 'budget') {
      const tenantResults = await Promise.all(tenantKeys.map((tenantKey) => this.aggregation.aggregateBudgetThresholds({ appuserKey: input.appuserKey, scheduledFor: input.scheduledFor, tenantKey })));
      const successfulBudget = tenantResults.filter((tenant): tenant is BudgetAggregationResult => tenant.status === 'ok');
      if (!budgetPeriodsAgree(successfulBudget)) return result('suppressed', 'period_mismatch', { memberships: tenantKeys.length, successfulTenants: successfulBudget.length });
      const facts = tenantResults.flatMap((tenant) => tenant.status === 'ok' ? tenant.facts.map((fact) => ({ ...fact, tenantKey: tenant.tenantKey })) : []);
      facts.sort((a, b) => a.tenantKey - b.tenantKey || a.budgetKey - b.budgetKey || a.budgetTemplateCategoryKey - b.budgetTemplateCategoryKey || a.threshold - b.threshold);
      if (!facts.length) return result('suppressed', 'no_facts', { memberships: tenantKeys.length, successfulTenants: 0 });
      const firstSuccess = tenantResults.find((tenant): tenant is BudgetAggregationResult => tenant.status === 'ok');
      if (!firstSuccess) return result('suppressed', 'no_facts');
      const localDate = firstSuccess.period.localDate;
      if (wantsPush && pushBudget) await pushBudget.notify(input.appuserKey, facts);
      if (!preference.effectiveEnabled) return result('suppressed', 'preference_disabled', { facts: facts.length, memberships: tenantKeys.length });
      // The weekly optional-email cap applies to the email only — never suppress budget push above.
      if (!(await this.withinWeeklyCap(input.appuserKey, this.now(), budgetEnvelopeKey(localDate)))) return result('suppressed', 'weekly_cap_reached', { facts: facts.length, memberships: tenantKeys.length });
      if (input.dryRun) {
        const fresh = await this.revalidate(input.appuserKey, 'budget', tenantKeys);
        if (!fresh) return result('suppressed', 'eligibility_changed');
        const crossings = facts.flatMap((fact) => fact.claimThresholds.map((threshold) => ({ budgetKey: fact.budgetKey, budgetTemplateCategoryKey: fact.budgetTemplateCategoryKey, month: fact.month, tenantKey: fact.tenantKey, threshold, year: fact.year })));
        const plan = await this.reservations.inspectBudgetClaims(input.appuserKey, crossings);
        if (plan.reason !== 'new_claims') return result('dry_run', plan.reason, { facts: 0, memberships: tenantKeys.length });
        const keys = new Set(plan.newCrossingKeys);
        const filtered = facts.filter((fact) => fact.claimThresholds.some((threshold) => keys.has(`ba:c:${fact.tenantKey}:${fact.budgetKey}:${fact.budgetTemplateCategoryKey}:${fact.year}${String(fact.month).padStart(2, '0')}:${threshold}`)));
        await this.rendering.renderBudget({ appuserKey: input.appuserKey, facts: filtered, firstName: fresh.firstName ?? undefined, language: fresh.language, recipient: fresh.emailAddress });
        return result('dry_run', 'renderable', { facts: filtered.length, memberships: tenantKeys.length });
      }
      const fresh = await this.revalidate(input.appuserKey, 'budget', tenantKeys);
      if (!fresh) return result('suppressed', 'eligibility_changed');
      const delivered = await this.orchestration.deliverBudget({ appuserKey: input.appuserKey, deliverySupported: fresh.deliverySupported, effectivelyEnabled: fresh.effectiveEnabled, facts, firstName: fresh.firstName ?? undefined, language: fresh.language, localDate, now: this.now(), recipient: fresh.emailAddress });
      if (delivered.result === 'accepted') {
        await recordCommsEmailSent(this.em, fresh, { campaign: 'budget_alert', category: EmailCategory.BUDGET_ALERTS, locale: fresh.language }, {
          deliveryKey: localDate,
        });
      }
      return { ...delivered, counts: { facts: facts.length, memberships: tenantKeys.length } };
    }

    if (input.stream === 'monthlyStory') {
      const subjectMonth = monthlyStorySubjectPeriod(input.scheduledFor);
      if (!(await this.withinWeeklyCap(input.appuserKey, this.now(), monthlyEnvelopeKey(subjectMonth.year, subjectMonth.month)))) return result('suppressed', 'weekly_cap_reached', { memberships: tenantKeys.length });
      // Only someone whose household had something they can see in the story's month gets a story:
      // checked first, because it is one cheap query and most of the aggregation's are not.
      const active = new Set(await this.householdsWithActivity(input.appuserKey, tenantKeys, subjectMonth.monthRange));
      const activeTenantKeys = tenantKeys.filter((tenantKey) => active.has(tenantKey));
      if (!activeTenantKeys.length) return result('suppressed', 'no_activity_this_month', { memberships: tenantKeys.length });
      const tenantResults = await Promise.all(activeTenantKeys.map((tenantKey) => this.aggregation.aggregateMonthlyStory({ appuserKey: input.appuserKey, scheduledFor: input.scheduledFor, tenantKey })));
      const combined = combineMonthlyStoryResults(tenantResults);
      const fresh = await this.revalidate(input.appuserKey, 'monthlyStory', tenantKeys);
      if (!fresh) return result('suppressed', 'eligibility_changed');

      if (combined.status === 'insufficient_data') {
        const delivered = await this.orchestration.deliverMonthlyStory({
          appuserKey: input.appuserKey,
          deliverySupported: fresh.deliverySupported,
          effectivelyEnabled: fresh.effectiveEnabled,
          firstName: fresh.firstName ?? undefined,
          language: fresh.language,
          month: combined.period.month,
          now: this.now(),
          recipient: fresh.emailAddress,
          render: () => this.rendering.renderMonthlyStoryInsufficient({ appuserKey: input.appuserKey, currencyCode: fresh.currencyCode, firstName: fresh.firstName ?? undefined, language: fresh.language, month: combined.month, monthLabel: monthLabelFor(combined.period, fresh.language), monthsAvailable: combined.monthsAvailable, monthsNeeded: monthsStillNeeded(combined), reason: combined.reason, recipient: fresh.emailAddress }),
          year: combined.period.year,
        });
        if (delivered.result === 'accepted') {
          await recordCommsEmailSent(this.em, fresh, { campaign: 'monthly_story', category: EmailCategory.MONTHLY_STORY, locale: fresh.language }, {
            deliveryKey: `${combined.period.year}-${combined.period.month}`,
          });
        }
        return { ...delivered, counts: { memberships: tenantKeys.length } };
      }

      // Everything below runs inside `render`, which the orchestration calls only once it holds this
      // month's `ms:m:` reservation and has no rendered email saved from an earlier attempt: a retry
      // or a re-queued job never calls the model again.
      //
      // It runs as the recipient sees the story's household, as the API would show it to them: the
      // tenant filter is armed for them (`withTenantContext`), so no figure counts another member's
      // private account that is not shared with them.
      const viewer = { appuserKey: input.appuserKey, tenantKey: combined.tenantKey };
      const render = () => withTenantContext(this.em, viewer, async (em) => {
        const appuser = await em.findOneOrFail(Appuser, { appuserKey: input.appuserKey });
        // Every figure comes from the household the story is about. Net worth is read from the
        // person's membership, so it is shown only when that is the story's household too.
        const netWorthInput = tenantKeys.length === 1 && tenantKeys[0] === combined.tenantKey ? await monthlyNetWorth(appuser, viewer, combined.period) : null;
        const recurringChanges = await computeMonthlyRecurringChanges(em, combined.tenantKey, input.appuserKey, combined.period.monthRange);
        const factsWithRecurring: MonthlyStoryFacts = { ...combined.facts, recurringChanges };
        const monthLabel = monthLabelFor(combined.period, fresh.language);
        const narrativeLanguage: NarrativeLanguage = copyLocale(fresh.language);
        const narrative = await this.narrative.generate(factsWithRecurring, netWorthInput, monthLabel, narrativeLanguage, fresh.currencyCode, { allowModel: !isAiHidden(appuser) });
        return this.rendering.renderMonthlyStory({ appuserKey: input.appuserKey, currencyCode: fresh.currencyCode, facts: factsWithRecurring, firstName: fresh.firstName ?? undefined, language: fresh.language, monthLabel, narrativeSentences: narrative.sentences, netWorth: netWorthInput ? { subject: netWorthInput.subject, tone: netWorthTone(netWorthInput) } : null, recipient: fresh.emailAddress });
      });

      const delivered = await this.orchestration.deliverMonthlyStory({
        appuserKey: input.appuserKey,
        deliverySupported: fresh.deliverySupported,
        effectivelyEnabled: fresh.effectiveEnabled,
        firstName: fresh.firstName ?? undefined,
        language: fresh.language,
        month: combined.period.month,
        now: this.now(),
        recipient: fresh.emailAddress,
        render,
        year: combined.period.year,
      });
      if (delivered.result === 'accepted') {
        await recordCommsEmailSent(this.em, fresh, { campaign: 'monthly_story', category: EmailCategory.MONTHLY_STORY, locale: fresh.language }, {
          deliveryKey: `${combined.period.year}-${combined.period.month}`,
        });
      }
      return { ...delivered, counts: { memberships: tenantKeys.length } };
    }

    const period = getLisbonWeeklyPeriod(input.scheduledFor);
    if (!(await this.withinWeeklyCap(input.appuserKey, this.now(), weeklyEnvelopeKey(period.isoWeekYear, period.isoWeek)))) return result('suppressed', 'weekly_cap_reached', { memberships: tenantKeys.length });
    const tenantResults = await Promise.all(tenantKeys.map((tenantKey) => this.aggregation.aggregateWeeklyInsights({ appuserKey: input.appuserKey, scheduledFor: input.scheduledFor, tenantKey })));
    const successful = tenantResults.filter((tenant): tenant is WeeklyAggregationResult => tenant.status === 'ok');
    const combined = combineWeeklyResults(tenantResults.filter((tenant) => tenant.status === 'ok' || tenant.weeklyComponents), tenantKeys.length);
    if (combined.status === 'suppressed') return result('suppressed', combined.reason, { memberships: tenantKeys.length, successfulTenants: successful.length });
    if (input.dryRun) {
      const fresh = await this.revalidate(input.appuserKey, 'weekly', tenantKeys);
      if (!fresh) return result('suppressed', 'eligibility_changed');
      const plan = await this.reservations.inspectWeeklyEnvelope(input.appuserKey, combined.facts.isoWeekYear, combined.facts.isoWeek);
      if (plan.reason === 'already_claimed') return result('dry_run', 'already_claimed', { memberships: tenantKeys.length, successfulTenants: successful.length });
      await this.rendering.renderWeekly({ appuserKey: input.appuserKey, currencyCode: fresh.currencyCode, facts: combined.facts, firstName: fresh.firstName ?? undefined, language: fresh.language, recipient: fresh.emailAddress, subjectWeek: combined.subjectWeek });
      return result('dry_run', 'renderable', { memberships: tenantKeys.length, successfulTenants: successful.length });
    }
    const fresh = await this.revalidate(input.appuserKey, 'weekly', tenantKeys);
    if (!fresh) return result('suppressed', 'eligibility_changed');
    const delivered = await this.orchestration.deliverWeekly({ appuserKey: input.appuserKey, currencyCode: fresh.currencyCode, deliverySupported: fresh.deliverySupported, effectivelyEnabled: fresh.effectiveEnabled, facts: combined.facts, firstName: fresh.firstName ?? undefined, isoWeek: combined.facts.isoWeek, isoWeekYear: combined.facts.isoWeekYear, language: fresh.language, now: this.now(), recipient: fresh.emailAddress, subjectWeek: combined.subjectWeek });
    if (delivered.result === 'accepted') {
      await recordCommsEmailSent(this.em, fresh, { campaign: 'weekly_insights', category: EmailCategory.WEEKLY_INSIGHTS, locale: fresh.language }, {
        deliveryKey: `${combined.facts.isoWeekYear}-W${combined.facts.isoWeek}`,
      });
    }
    return { ...delivered, counts: { memberships: tenantKeys.length, successfulTenants: successful.length } };
  }

  private async loadTenantKeys(appuserKey: number) {
    const rows = await this.em.getConnection().execute<{ tenantKey: number }[]>(
      `select distinct membership."tenant_key" as "tenantKey" from "appuser_tenant" membership
       join "tenant" tenant on tenant."tenant_key" = membership."tenant_key"
       where membership."appuser_key" = ? and membership."record_active" = true and membership."deleted_at" is null
         and tenant."record_active" = true and tenant."deleted_at" is null order by membership."tenant_key"`,
      [appuserKey],
    );
    return [...new Set(rows.map((row) => row.tenantKey))];
  }

  private async revalidate(appuserKey: number, stream: FinancialEmailStream, originalTenantKeys: number[]) {
    const preference = await this.preferences.getFreshWorkerEligibility(appuserKey, PREFERENCE_STREAM_BY_INPUT_STREAM[stream]);
    if (!preference?.effectiveEnabled) return null;
    const currentTenantKeys = await this.loadTenantKeys(appuserKey);
    return currentTenantKeys.length === originalTenantKeys.length && currentTenantKeys.every((key, index) => key === originalTenantKeys[index]) ? preference : null;
  }
}

/**
 * Callers only ever invoke this with one result per tenant membership, and
 * `FinancialEmailUserWorkerService.process()` already guards `tenantKeys.length === 0`
 * before reaching this branch, so `results` is never empty in practice — the explicit
 * throw makes that invariant checkable rather than silently fabricating a malformed
 * fallback result if it's ever violated.
 */
export function combineMonthlyStoryResults(results: (MonthlyStoryAggregationResult | MonthlyStoryInsufficientResult)[]): MonthlyStoryAggregationResult | MonthlyStoryInsufficientResult {
  const first = results[0];
  if (!first) throw new Error('combineMonthlyStoryResults requires at least one tenant result');
  const ok = results.find((r): r is MonthlyStoryAggregationResult => r.status === 'ok');
  if (ok) return ok;
  // No household can be compared yet: the one with figures to tell, before one with none.
  return results.find((r) => r.status === 'insufficient_data' && r.month) ?? first;
}

export function combineWeeklyResults(results: (AggregationSuppressedResult | WeeklyAggregationResult)[], expectedMemberships = results.length) {
  const first = results[0];
  if (!first) return { reason: 'no_facts', status: 'suppressed' } as const;
  const firstPeriod = weeklyPeriod(first.period);
  if (!firstPeriod) return { reason: 'period_mismatch', status: 'suppressed' } as const;
  if (results.some((result) => {
    const period = weeklyPeriod(result.period);
    return period?.isoWeek !== firstPeriod.isoWeek || period.isoWeekYear !== firstPeriod.isoWeekYear || period.subjectWeek.start.getTime() !== firstPeriod.subjectWeek.start.getTime() || period.subjectWeek.end.getTime() !== firstPeriod.subjectWeek.end.getTime();
  })) return { reason: 'period_mismatch', status: 'suppressed' } as const;
  const components = results.map((tenant) => tenant.weeklyComponents).filter((value) => value != null);
  if (components.length !== expectedMemberships) return { reason: 'no_facts', status: 'suppressed' } as const;
  const subjectTotal = components.reduce((sum, component) => sum.plus(component.subjectSpending), new Big(0));
  const comparisonTotal = components.reduce((sum, component) => sum.plus(component.comparisonSpending), new Big(0));
  const categories = new Map<number, Omit<WeeklyTopCategory, 'amount'> & { amount: Big }>();
  for (const component of components) for (const category of component.categoryTotals) {
    const current = categories.get(category.categoryKey);
    categories.set(category.categoryKey, { ...category, amount: (current?.amount ?? new Big(0)).plus(category.amount) });
  }
  const top = [...categories.values()].sort((a, b) => b.amount.cmp(a.amount) || a.categoryKey - b.categoryKey)[0];
  if (subjectTotal.eq(0)) return { reason: 'no_useful_sections', status: 'suppressed' } as const;
  const severity = components.some((component) => component.activeBudgetStatus === 'over') ? 'over' : components.some((component) => component.activeBudgetStatus === 'near') ? 'near' : components.some((component) => component.activeBudgetStatus === 'within_plan') ? 'within_plan' : null;
  const facts: WeeklyInsightFacts = {
    activeBudgetStatus: severity,
    comparisonPercentage: comparisonTotal.gt(0) ? subjectTotal.minus(comparisonTotal).times(100).div(comparisonTotal).toFixed(2) : null,
    comparisonWeekTotal: comparisonTotal.gt(0) ? comparisonTotal.toString() : null,
    isoWeek: firstPeriod.isoWeek,
    isoWeekYear: firstPeriod.isoWeekYear,
    subjectWeekTotal: subjectTotal.toString(),
    topCategory: top ? { ...top, amount: top.amount.toString() } : null,
  };
  return { facts, status: 'ok', subjectWeek: firstPeriod.subjectWeek } as const;
}

function budgetPeriodsAgree(results: BudgetAggregationResult[]) {
  const first = results[0];
  if (!first) return true;
  return results.every((result) => result.period.localDate === first.period.localDate && result.period.month === first.period.month && result.period.year === first.period.year && result.period.day.start.getTime() === first.period.day.start.getTime() && result.period.day.end.getTime() === first.period.day.end.getTime() && result.period.monthRange.start.getTime() === first.period.monthRange.start.getTime() && result.period.monthRange.end.getTime() === first.period.monthRange.end.getTime());
}

/**
 * Net worth at the close of the story's month and of the month before it, for the story's net-worth
 * line, as `viewer` sees it: both by date, so a late send or a retry tells the same, and none when
 * either close is only partly known. The baseline is null, and no change told, when the two closes do
 * not count the same things ({@link countedDiffers}). `NetWorthService` leaves account privacy to the tenant filter
 * on `DI.em`, so it must run inside `withTenantContext` for that viewer; anywhere else it would
 * count every member's private accounts, and this refuses rather than do that.
 */
async function monthlyNetWorth(appuser: Appuser, viewer: TenantContext, month: { month: number; year: number }): Promise<NetWorthDriverInput | null> {
  // Unset until `setTenantContext` runs, whatever MikroORM's return type says.
  const armed = DI.em.getFilterParams(TENANT_FILTER) as Partial<TenantContext> | undefined;
  if (armed?.appuserKey !== viewer.appuserKey || armed.tenantKey !== viewer.tenantKey) throw new Error('monthly_story_net_worth_unscoped');
  // Noon of each month's last day, the same day in Lisbon, whose calendar the story keeps.
  const close = new Date(Date.UTC(month.year, month.month, 0, 12));
  const closeBefore = new Date(Date.UTC(month.year, month.month - 1, 0, 12));
  const { points } = await new NetWorthService().getNetWorthHistory(appuser, { months: 2, timeZone: LISBON_TIME_ZONE, toDate: close });
  const [baseline, subject] = [closeBefore, close].map((day) => {
    const point = points.find((candidate) => candidate.date === day.toISOString().slice(0, 10));
    return point?.isComplete ? point.totalNetWorth : null;
  });
  if (baseline == null || subject == null) return null;
  return { baseline: await countedDiffers(appuser, viewer, closeBefore, close) ? null : String(baseline), subject: String(subject) };
}

/**
 * Whether something is worth something at one of the closes and not counted at the other, so that its
 * whole worth would read as a gain or a loss. It goes by the days the history counts each thing on,
 * not by when a row was typed: a home counted at both closes and valued again in between did change.
 * Something bought or borrowed in the month counts as new too, since nothing recorded tells it from
 * something the person already had. Read as `monthlyNetWorth` reads, under its viewer's tenant filter.
 */
async function countedDiffers(appuser: Appuser, viewer: TenantContext, closeBefore: Date, close: Date): Promise<boolean> {
  return await addedAccountOrPortfolio(viewer.tenantKey, closeBefore, close)
    || await manualAssetCountedOnce(viewer, closeBefore, close)
    || await loanCountedOnce(appuser, viewer.tenantKey, closeBefore, close);
}

/** Whether an asset has a value at one close (none before its first valuation, nor once archived) and none at the other. */
async function manualAssetCountedOnce(viewer: TenantContext, closeBefore: Date, close: Date): Promise<boolean> {
  return (await loadVisibleManualAssets(DI.em, viewer)).some((loaded) => {
    const asset = toValuedAsset(loaded);
    const [before, after] = [valueOn(asset, closeBefore), valueOn(asset, close)];
    return (before == null) !== (after == null) && (before ?? after) !== 0;
  });
}

/**
 * Whether an account or portfolio that counts at `close` was added after `closeBefore`. The history
 * counts one only from the day it was added, so what it already held would read as a gain. Removing
 * one needs no such care: it then counts at neither close.
 */
async function addedAccountOrPortfolio(tenantKey: number, closeBefore: Date, close: Date): Promise<boolean> {
  const [accounts, portfolios] = await Promise.all([
    DI.em.find(Account, { deletedAt: undefined, tenantKey: { tenantKey } }),
    DI.em.find(Portfolio, { deletedAt: undefined, tenantKey: { tenantKey } }),
  ]);
  const [dayBefore, day] = [closeBefore, close].map((date) => date.toISOString().slice(0, 10)) as [string, string];
  const addedBetween = (addedOn: string) => addedOn > dayBefore && addedOn <= day;
  // Each by the day the history counts it from.
  const accountDay = (account: Account) => transactionCalendarDay(account.createdAt, LISBON_TIME_ZONE);
  if (accounts.some((account) => addedBetween(accountDay(account)))) return true;
  const counted = new Set(accounts.filter((account) => accountDay(account) <= day).map((account) => account.accountKey));
  return portfolios.some((portfolio) => addedBetween(portfolio.createdAt.toISOString().slice(0, 10)) && portfolioCountedInAccount(portfolio, counted) == null);
}

/** Whether one of the person's loans opened, or was closed with money still owed, between the closes. One paid off is worth zero at the later close all the same. */
async function loanCountedOnce(appuser: Appuser, tenantKey: number, closeBefore: Date, close: Date): Promise<boolean> {
  const loans = await DI.em.find(Loan, { deletedAt: undefined, includeInNetWorth: true, ownerAppuserKey: appuser, tenantKey: { tenantKey } });
  const balances = await loadLoanHistory(DI.em, loans, LISBON_TIME_ZONE);
  return loans.some((loan) => loanCountsOn(loan, closeBefore, balances) !== loanCountsOn(loan, close, balances)
    && balances.outstandingPrincipal(loan, close) !== 0);
}

function netWorthTone({ baseline, subject }: NetWorthDriverInput): 'negative' | 'neutral' | 'positive' {
  if (baseline == null) return 'neutral';
  return Number(subject) >= Number(baseline) ? 'positive' : 'negative';
}

/** In the monthly story's copy language, like the rest of the email. */
function monthLabelFor(period: { month: number; year: number }, language: SupportedLanguages): string {
  const locale = INTL_LOCALE[copyLocale(language)];
  return new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC', year: 'numeric' }).format(new Date(Date.UTC(period.year, period.month - 1, 1)));
}

/**
 * How many more months of history the low-data story asks for: the aggregation reports the
 * months it needs in all (3) and those it has, and the email says "N more months". At least one,
 * for a month with no activity after enough history.
 */
function monthsStillNeeded(result: MonthlyStoryInsufficientResult): number {
  return Math.max(result.monthsNeeded - result.monthsAvailable, 1);
}

function weeklyPeriod(period: BudgetAggregationResult['period'] | WeeklyAggregationResult['period']): LisbonWeeklyPeriod | null {
  return 'isoWeek' in period ? period : null;
}
