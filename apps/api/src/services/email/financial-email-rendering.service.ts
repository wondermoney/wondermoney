import { renderBudgetThresholdAlert, renderMonthlyStory, renderWeeklyInsights } from '@wondermoney/react-email';
import type { BudgetThresholdItem } from '@wondermoney/react-email';

import { FINANCIAL_EMAIL_TIME_ZONE } from '@app/jobs/financial-emails.queue';
import { instanceName } from '@config/instance-name';
import type { SupportedLanguages } from '@entity/Appuser';
import type { BudgetThresholdFact, MonthlyStoryFacts, MonthlyStoryMonthFacts, WeeklyInsightFacts, WeeklyTopCategory } from '@service/budget/aggregation-types';
import { categoryLabel } from '@service/budget/category-label';
import type { RenderedEmailInput, RenderedEmailOutcome } from '@service/email/email';
import { EmailGlobalOptOutService } from '@service/email/email-global-opt-out.service';
import { EmailCategory } from '@service/email/email-preferences';
import { notificationUnsubscribe, type NotificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { accountLocale, copyLocale, formatEmailMoney, INTL_LOCALE } from '@utils/account-language';
import { FRONTEND_URL, privacyPolicyUrl } from '@utils/constants';

export interface FinancialRendererDeps {
  budgetRenderer?: typeof renderBudgetThresholdAlert;
  monthlyStoryRenderer?: typeof renderMonthlyStory;
  optOutService?: EmailGlobalOptOutService;
  weeklyRenderer?: typeof renderWeeklyInsights;
}

export type RenderedEmailAdapter = (input: RenderedEmailInput) => Promise<RenderedEmailOutcome>;

type FinancialLanguage = SupportedLanguages;

/**
 * The financial emails ship in EN, PT, ES and IT; an account language outside that list reads
 * English. Each renderer keeps three things apart: the copy language (`lang`, which the
 * react-email template and the formatting follow), its `Intl` locale, and the account's own web
 * locale (`link`), which every link into the app carries. The templates write every word; this
 * service passes the facts, with money already formatted in the copy language.
 */
const COPY_LOCALES = ['en', 'pt', 'es', 'it'] as const;
type CopyLang = (typeof COPY_LOCALES)[number];
const languagesFor = (language: FinancialLanguage) => {
  const lang: CopyLang = copyLocale(language, COPY_LOCALES);
  return { lang, link: accountLocale(language), locale: INTL_LOCALE[lang] };
};

export class FinancialEmailRenderingService {
  private readonly budgetRenderer: typeof renderBudgetThresholdAlert;
  private readonly monthlyStoryRenderer: typeof renderMonthlyStory;
  private readonly optOutService: EmailGlobalOptOutService;
  private readonly weeklyRenderer: typeof renderWeeklyInsights;

  constructor(deps: FinancialRendererDeps = {}) {
    this.budgetRenderer = deps.budgetRenderer ?? renderBudgetThresholdAlert;
    this.monthlyStoryRenderer = deps.monthlyStoryRenderer ?? renderMonthlyStory;
    this.optOutService = deps.optOutService ?? new EmailGlobalOptOutService();
    this.weeklyRenderer = deps.weeklyRenderer ?? renderWeeklyInsights;
  }

  async renderBudget(input: { appuserKey: number; facts: BudgetThresholdFact[]; firstName?: string; language: FinancialLanguage; recipient: string }): Promise<RenderedEmailInput> {
    const frontendUrl = FRONTEND_URL;
    const { lang, link, locale } = languagesFor(input.language);
    const unsubscribe = this.unsubscribe(input.appuserKey, EmailCategory.BUDGET_ALERTS, input.language);
    const rendered = await this.budgetRenderer({
      appLocale: link,
      brandName: instanceName(),
      ctaUrl: `${frontendUrl}/${link}/budgets`,
      firstName: input.firstName,
      items: input.facts.map((fact): BudgetThresholdItem => {
        const values = {
          budgetName: fact.budgetName,
          categoryName: categoryLabel(fact.categoryName, fact.isSystemCategory, lang),
          formattedBudgeted: formatMoney(fact.amountBudgeted, fact.currencyCode, locale),
          formattedPercentageUsed: formatPercentage(fact.actualPercentage, locale),
          formattedRemainingOrOver: formatMoney(fact.remainingOrOverAmount, fact.currencyCode, locale),
          formattedSpent: formatMoney(fact.amountSpent, fact.currencyCode, locale),
        };
        if (fact.state === 'near') return { ...values, state: 'near', threshold: 80 };
        return { ...values, state: fact.state, threshold: 100 };
      }),
      language: lang,
      periodLabel: formatMonthYear(input.facts[0]?.month, input.facts[0]?.year, locale),
      privacyUrl: privacyPolicyUrl(link),
      settingsUrl: `${frontendUrl}/${link}/settings?tab=notifications`,
      unsubscribeUrl: unsubscribe.url,
    });
    return renderedInput(input.recipient, rendered, unsubscribe);
  }

  async renderMonthlyStory(input: { appuserKey: number; currencyCode: string; facts: MonthlyStoryFacts; firstName?: string; language: FinancialLanguage; monthLabel: string; narrativeSentences: string[]; netWorth: null | { subject: string; tone: 'negative' | 'neutral' | 'positive' }; recipient: string }): Promise<RenderedEmailInput> {
    const frontendUrl = FRONTEND_URL;
    const { lang, link, locale } = languagesFor(input.language);
    const unsubscribe = this.unsubscribe(input.appuserKey, EmailCategory.MONTHLY_STORY, input.language);
    // Only surface the budget-pressure panel when there's something worth flagging (over/near) —
    // `within_plan`, like `null`, conveys "nothing to flag" and is treated the same as absent,
    // mirroring renderBudget/BudgetThresholdAlert, which never fires an "on track" alert either.
    const budgetPressure = input.facts.budgetPressure === 'over' || input.facts.budgetPressure === 'near' ? input.facts.budgetPressure : undefined;
    const rendered = await this.monthlyStoryRenderer({
      appLocale: link,
      brandName: instanceName(),
      budgetPressure,
      categoryDeltas: input.facts.categoryDeltas.map((delta) => ({
        categoryName: categoryLabel(delta.displayName, delta.isSystemCategory, lang),
        direction: delta.direction,
        formattedBaselineAmount: formatMoney(delta.baselineAmount, input.currencyCode, locale),
        formattedDelta: formatMoney(String(Math.abs(Number(delta.subjectAmount) - Number(delta.baselineAmount))), input.currencyCode, locale),
        formattedSubjectAmount: formatMoney(delta.subjectAmount, input.currencyCode, locale),
      })),
      ctaUrl: `${frontendUrl}/${link}/reports`,
      firstName: input.firstName,
      formattedIncomeBaseline: formatMoney(input.facts.incomeBaseline, input.currencyCode, locale),
      formattedIncomeSubject: formatMoney(input.facts.incomeSubject, input.currencyCode, locale),
      formattedSpendingBaseline: formatMoney(input.facts.spendingBaseline, input.currencyCode, locale),
      formattedSpendingSubject: formatMoney(input.facts.spendingSubject, input.currencyCode, locale),
      language: lang,
      monthLabel: input.monthLabel,
      narrativeSentences: input.narrativeSentences,
      netWorthMetric: input.netWorth ? { formattedValue: formatMoney(input.netWorth.subject, input.currencyCode, locale), tone: input.netWorth.tone } : undefined,
      privacyUrl: privacyPolicyUrl(link),
      recurringChanges: input.facts.recurringChanges.map((change) => {
        const currencyCode = change.currencyCode ?? input.currencyCode;
        return {
          displayName: change.displayName,
          formattedNewAmount: formatMoney(change.newAmount, currencyCode, locale),
          formattedPreviousAmount: change.previousAmount ? formatMoney(change.previousAmount, currencyCode, locale) : undefined,
          kind: change.kind,
        };
      }),
      // `formattedBaseline` is only set when a baseline exists — `savingsRateBaseline` can be null
      // (baseline-period income was non-positive) even when the subject rate is present; omitting
      // the optional field avoids rendering a literal "null%".
      savingsRateMetric: input.facts.savingsRateSubject != null ? { ...(input.facts.savingsRateBaseline != null ? { formattedBaseline: `${input.facts.savingsRateBaseline}%` } : {}), formattedValue: `${input.facts.savingsRateSubject}%`, tone: Number(input.facts.savingsRateSubject) >= Number(input.facts.savingsRateBaseline ?? 0) ? 'positive' : 'negative' } : undefined,
      settingsUrl: `${frontendUrl}/${link}/settings?tab=notifications`,
      status: 'sufficient',
      unsubscribeUrl: unsubscribe.url,
    });
    return renderedInput(input.recipient, rendered, unsubscribe);
  }

  async renderWeekly(input: { appuserKey: number; currencyCode: string; facts: WeeklyInsightFacts; firstName?: string; language: FinancialLanguage; recipient: string; subjectWeek: { end: Date; start: Date } }): Promise<RenderedEmailInput> {
    const frontendUrl = FRONTEND_URL;
    const { lang, link, locale } = languagesFor(input.language);
    const unsubscribe = this.unsubscribe(input.appuserKey, EmailCategory.WEEKLY_INSIGHTS, input.language);
    const rendered = await this.weeklyRenderer({
      appLocale: link,
      brandName: instanceName(),
      budgetSummary: input.facts.activeBudgetStatus ? { status: input.facts.activeBudgetStatus } : undefined,
      ctaUrl: `${frontendUrl}/${link}`,
      firstName: input.firstName,
      formattedTotalSpending: formatMoney(input.facts.subjectWeekTotal, input.currencyCode, locale),
      language: lang,
      ...(input.facts.comparisonPercentage != null && input.facts.comparisonWeekTotal != null ? { previousWeekChangePercent: Number(input.facts.comparisonPercentage) } : {}),
      privacyUrl: privacyPolicyUrl(link),
      settingsUrl: `${frontendUrl}/${link}/settings?tab=notifications`,
      ...(input.facts.topCategory ? { formattedTopCategoryAmount: formatMoney(input.facts.topCategory.amount, input.currencyCode, locale), topCategoryDisplay: weeklyCategoryLabel(input.facts.topCategory, lang) } : {}),
      unsubscribeUrl: unsubscribe.url,
      week: { end: input.subjectWeek.end, start: input.subjectWeek.start, timeZone: FINANCIAL_EMAIL_TIME_ZONE },
    });
    return renderedInput(input.recipient, rendered, unsubscribe);
  }

  /**
   * Renders the low-data monthly story variant (< 3 months of history, or a
   * subject month with zero activity). With `month`, it tells the month itself:
   * income, spending and the largest categories. Without it there is nothing to
   * tell, and the email says what is missing.
   */
  async renderMonthlyStoryInsufficient(input: { appuserKey: number; currencyCode: string; firstName?: string; language: FinancialLanguage; month?: MonthlyStoryMonthFacts; monthLabel: string; monthsAvailable: number; monthsNeeded: number; reason: 'insufficient_history' | 'zero_activity'; recipient: string }): Promise<RenderedEmailInput> {
    const frontendUrl = FRONTEND_URL;
    const { lang, link, locale } = languagesFor(input.language);
    const unsubscribe = this.unsubscribe(input.appuserKey, EmailCategory.MONTHLY_STORY, input.language);
    const rendered = await this.monthlyStoryRenderer({
      appLocale: link,
      brandName: instanceName(),
      ctaUrl: `${frontendUrl}/${link}/reports`,
      firstName: input.firstName,
      language: lang,
      month: input.month
        ? {
            formattedIncome: formatMoney(input.month.incomeSubject, input.currencyCode, locale),
            formattedSpending: formatMoney(input.month.spendingSubject, input.currencyCode, locale),
            topCategories: input.month.topCategories.map((category) => ({ categoryName: categoryLabel(category.displayName, category.isSystemCategory, lang), formattedAmount: formatMoney(category.amount, input.currencyCode, locale) })),
          }
        : undefined,
      monthLabel: input.monthLabel,
      monthsAvailable: input.monthsAvailable,
      monthsNeeded: input.monthsNeeded,
      privacyUrl: privacyPolicyUrl(link),
      reason: input.reason,
      settingsUrl: `${frontendUrl}/${link}/settings?tab=notifications`,
      status: 'insufficient',
      unsubscribeUrl: unsubscribe.url,
    });
    return renderedInput(input.recipient, rendered, unsubscribe);
  }

  /** Each financial email unsubscribes from its own kind only: budget alerts, weekly insights or the monthly story. */
  private unsubscribe(appuserKey: number, category: EmailCategory.BUDGET_ALERTS | EmailCategory.MONTHLY_STORY | EmailCategory.WEEKLY_INSIGHTS, language: FinancialLanguage) {
    return notificationUnsubscribe(appuserKey, category, language, this.optOutService);
  }
}

function formatMoney(value: string, currencyCode: string, locale: string) {
  return formatEmailMoney(value, currencyCode, locale);
}

function formatMonthYear(month: number | undefined, year: number | undefined, locale = 'pt-PT') {
  if (!month || !year) throw new Error('Budget period is required');
  return new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC', year: 'numeric' }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function formatPercentage(value: string, locale = 'pt-PT') {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2, minimumFractionDigits: 0, style: 'percent' }).format(Number(value) / 100);
}

function renderedInput(recipient: string, rendered: { html: string; preheader?: string; subject: string; text: string }, unsubscribe: NotificationUnsubscribe): RenderedEmailInput {
  return {
    headers: unsubscribe.headers,
    html: rendered.html,
    preheader: rendered.preheader,
    subject: rendered.subject,
    text: rendered.text,
    to: { email: recipient },
  };
}

function weeklyCategoryLabel(category: WeeklyTopCategory, language: CopyLang): string {
  const name = categoryLabel(category.displayName, category.isSystemCategory, language);
  if (!category.parentCategoryName) return name;
  const parent = categoryLabel(category.parentCategoryName, category.parentIsSystemCategory, language);
  return `${parent} / ${name}`;
}
