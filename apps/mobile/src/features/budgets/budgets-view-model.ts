import { zeroIfUnshown } from '@wondermoney/shared/budget-recurrence'
import type { TFunction } from 'i18next'

import { parseSafeCategoryColor } from '@/features/categories/categories-view-model'
import { translateCategoryName } from '@/lib/formatters/category-name'
import type { BudgetCategoryRowDto, BudgetDto, BudgetPeriodDto, BudgetRecurrence, BudgetVisibility, BudgetYearDto, GoalContributionsDto } from './budgets-contract'

export type BudgetTotals = Readonly<{
  planned: number
  spent: number
  remaining: number
  progressPercentage: number | null
  meterPercentage: number
  overspent: boolean
}>

/**
 * The totals of a budget's month or year: `planned` is what it may spend, which is the plan alone
 * (`budgeted`), what rollover carried in and the adjustments.
 */
export type BudgetPlanTotals = BudgetTotals & Readonly<{ budgeted: number; rolledOver: number; adjustment: number }>

export type BudgetCategoryViewModel = Readonly<{
  id: number
  name: string
  /**
   * What the line may spend: its monthly plan plus what last month rolled over and this month's
   * adjustment. Remaining, the share of the plan and "over" all measure against this. Without
   * rollover it is the plan.
   */
  planned: number
  /** The line's own monthly plan, before any rollover. */
  budgeted: number
  /** What last month left over (negative when it overspent), or for a year the year before it; 0 when nothing carries. */
  rolledOver: number
  /** The amount set for this month on top of the plan, or a year's added up; negative when it takes out, 0 for none. */
  adjustment: number
  /** Rollover is on for the line (a parent: for any of its subcategories). */
  rolloverEnabled: boolean
  /** The carried amount rests on spending that could not be converted, so it may be too high. */
  rolloverIncomplete: boolean
  spent: number
  remaining: number
  recurrence: BudgetRecurrence | null
  progressPercentage: number | null
  meterPercentage: number
  overspent: boolean
  /** The category's icon name and swatch colours, as web's category chip draws them. */
  icon: string | null
  bgColor: string | null
  textColor: string | null
}>

export type BudgetCategoryGroupViewModel = BudgetCategoryViewModel & Readonly<{
  children: readonly BudgetCategoryChildViewModel[]
}>

export type BudgetCategoryChildViewModel = BudgetCategoryViewModel & Readonly<{
  rawAmount: number
}>

/** `amount` is the monthly equivalent. `id` is null on a server that does not send it: the income can then only be read. */
export type BudgetIncomeViewModel = Readonly<{
  id: number | null
  name: string
  amount: number
  recurrence: BudgetRecurrence | null
}>

export type BudgetViewModel = Readonly<{
  id: number
  name: string
  description: string | null
  currencyCode: string
  year: number
  month: number
  totals: BudgetPlanTotals
  categories: readonly BudgetCategoryGroupViewModel[]
  accounts: readonly Readonly<{ id: number; name: string | null }>[]
  incomes: readonly BudgetIncomeViewModel[]
  /** What the month takes off Left to plan for goals; null in a budget that doesn't count them. */
  goalContributions: GoalContributionsDto | null
  /** The day of the month the budget's months start on (1: the calendar month). */
  periodStartDay: number
  /** The days this month covers; null when the server does not say. */
  period: BudgetPeriodDto | null
  /** Off: only unspent money rolls over, an overspend is dropped. */
  rolloverCarriesOverspend: boolean
  /** Personal: only the member who created it sees it. */
  visibility: BudgetVisibility
  /** A carried amount rests on spending that could not be converted, so it may be too high. */
  rolloverIncomplete: boolean
}>

export type BudgetYearViewModel = Readonly<{
  id: number
  name: string
  description: string | null
  currencyCode: string
  year: number
  totalIncome: number
  totals: BudgetPlanTotals
  categories: readonly BudgetCategoryGroupViewModel[]
  accounts: readonly Readonly<{ id: number; name: string | null }>[]
  visibility: BudgetVisibility
  /** What the year before carried in rests on spending that could not be converted, so it may be too high. */
  rolloverIncomplete: boolean
}>

export const occurrencesPerYear: Readonly<Record<BudgetRecurrence, number>> = {
  MONTHLY_14: 14,
  MONTHLY: 12,
  QUARTERLY: 4,
  BI_ANNUALLY: 2,
  ANNUALLY: 1,
}

/**
 * Matches the month-detail API's recurrence CASE expression. A null recurrence
 * reaches its ELSE branch and is therefore treated as one occurrence per year.
 */
export const normalizePlannedMonthly = (rawAmount: number, recurrence: BudgetRecurrence | null): number => (
  rawAmount * (recurrence === null ? 1 : occurrencesPerYear[recurrence]) / 12
)

const metrics = (planned: number, spent: number, currency: string): BudgetTotals => {
  const remaining = zeroIfUnshown(planned - spent, currency)
  const progressPercentage = planned > 0 ? (spent / planned) * 100 : null
  return {
    planned,
    spent,
    remaining,
    progressPercentage,
    meterPercentage: progressPercentage === null ? 0 : Math.min(100, Math.max(0, progressPercentage)),
    overspent: remaining < 0,
  }
}

const swatch = (row: BudgetCategoryRowDto) => ({
  icon: row.category_icon,
  bgColor: parseSafeCategoryColor(row.category_bg_color),
  textColor: parseSafeCategoryColor(row.category_text_color),
})

/**
 * A subcategory's plan is its recurrence-normalized monthly amount (as web shows it), and what it
 * may spend adds last month's rollover and this month's adjustment on top. The API's `category_available` adds them to
 * the raw amount instead; the two agree for monthly lines, and this keeps the shown plan, the
 * carried line and the remaining figure adding up for the others.
 */
const mapChildRow = (row: BudgetCategoryRowDto, name: string, currency: string): BudgetCategoryChildViewModel => {
  const budgeted = normalizePlannedMonthly(row.category_budgeted_amount, row.category_recurrency)
  return {
    id: row.category_key,
    name,
    ...swatch(row),
    rawAmount: row.category_budgeted_amount,
    recurrence: row.category_recurrency,
    budgeted,
    rolledOver: row.category_rolled_over,
    adjustment: row.category_adjustment,
    rolloverEnabled: row.category_rollover_enabled,
    rolloverIncomplete: row.category_rollover_incomplete,
    ...metrics(budgeted + row.category_rolled_over + row.category_adjustment, row.category_amount, currency),
  }
}

/** Shared by month and year mapping — the year endpoints return pre-aggregated (summed-across-
 * months) category rows using the exact same field shape, so the same recurrence-normalized
 * planned/spent math applies unchanged. A system category arrives as its key and shows in the
 * person's language. */
function mapBudgetCategories(rows: readonly BudgetCategoryRowDto[], currency: string, t: TFunction): Readonly<{ categories: readonly BudgetCategoryGroupViewModel[]; totals: BudgetPlanTotals }> {
  const parentRows = rows.filter((row) => row.child_category_name === null)
  const childRows = rows.filter((row) => row.child_category_name !== null)
  const categories = parentRows.map((parent): BudgetCategoryGroupViewModel => {
    const children = childRows
      .filter((child) => child.parent_category_key == null
        ? child.parent_category_name === parent.parent_category_name
        : child.parent_category_key === parent.category_key)
      .map((child) => mapChildRow(child, translateCategoryName(child.child_category_name!, t, child.category_is_system_category), currency))
    const planned = children.reduce((sum, child) => sum + child.planned, 0)
    return {
      id: parent.category_key,
      name: translateCategoryName(parent.parent_category_name, t, parent.category_is_system_category),
      recurrence: null,
      ...swatch(parent),
      children,
      budgeted: children.reduce((sum, child) => sum + child.budgeted, 0),
      // A parent's rollover and adjustment are its subcategories' (the API sums them the same way).
      rolledOver: children.reduce((sum, child) => sum + child.rolledOver, 0),
      adjustment: children.reduce((sum, child) => sum + child.adjustment, 0),
      rolloverEnabled: children.some((child) => child.rolloverEnabled),
      rolloverIncomplete: children.some((child) => child.rolloverIncomplete),
      ...metrics(planned, parent.category_amount, currency),
    }
  })
  const planned = categories.reduce((sum, category) => sum + category.planned, 0)
  // Parent spent values already aggregate their children. Never sum both levels.
  const spent = parentRows.reduce((sum, parent) => sum + parent.category_amount, 0)
  const sumOf = (figure: 'adjustment' | 'budgeted' | 'rolledOver') => categories.reduce((sum, category) => sum + category[figure], 0)
  return { categories, totals: { ...metrics(planned, spent, currency), budgeted: sumOf('budgeted'), rolledOver: sumOf('rolledOver'), adjustment: sumOf('adjustment') } }
}

const mapBudgetAccounts = (accounts: readonly { accountKey: number; accountName: string | null | undefined }[]) => Array.from(
  new Map(accounts.map((account) => [account.accountKey, {
    id: account.accountKey,
    name: account.accountName ?? null,
  }])).values(),
)

export function mapBudget(dto: BudgetDto & { rolloverComplete?: boolean }, t: TFunction, authoritativePeriod?: { year: number; month: number }): BudgetViewModel {
  const { categories, totals } = mapBudgetCategories(dto.categories, dto.currencyCode, t)
  return {
    id: dto.budgetKey,
    name: dto.name,
    description: dto.description ?? null,
    currencyCode: dto.currencyCode,
    year: authoritativePeriod?.year ?? dto.year,
    month: authoritativePeriod?.month ?? dto.month,
    totals,
    categories,
    accounts: mapBudgetAccounts(dto.accounts),
    incomes: dto.incomes.map((income) => ({ id: income.budgetTemplateIncomeKey ?? null, name: income.name, amount: income.amount, recurrence: income.recurrency })),
    goalContributions: dto.goalContributions ?? null,
    periodStartDay: dto.periodStartDay,
    period: dto.period ?? null,
    rolloverCarriesOverspend: dto.rolloverCarriesOverspend,
    visibility: dto.visibility,
    rolloverIncomplete: dto.rolloverComplete === false,
  }
}

export const mapBudgets = (response: { budgets: (BudgetDto & { rolloverComplete?: boolean })[] }, t: TFunction): BudgetViewModel[] => (
  response.budgets.map((budget) => mapBudget(budget, t))
)

/** Each stored income amount is already the monthly-equivalent value (submitted normalized by
 * the create wizard), so recurrence is not applied again here — just annualized. */
const calculateAnnualIncome = (incomes: readonly { amount: number }[]): number => (
  incomes.reduce((sum, income) => sum + income.amount * 12, 0)
)

export function mapBudgetYear(dto: BudgetYearDto & { rolloverComplete?: boolean }, t: TFunction, authoritativeYear?: number): BudgetYearViewModel {
  const { categories, totals } = mapBudgetCategories(dto.categories, dto.currencyCode, t)
  return {
    id: dto.budgetKey,
    name: dto.name,
    description: dto.description ?? null,
    currencyCode: dto.currencyCode,
    year: authoritativeYear ?? dto.year,
    totalIncome: calculateAnnualIncome(dto.incomes),
    totals,
    categories,
    accounts: mapBudgetAccounts(dto.accounts),
    visibility: dto.visibility,
    rolloverIncomplete: dto.rolloverComplete === false,
  }
}

export type BudgetGroup = Readonly<{
  /** The group's heading; null when every budget is the same kind and the list needs none. */
  visibility: BudgetVisibility | null
  budgets: readonly BudgetViewModel[]
}>

/**
 * The budgets list in a Household group then a Personal one, each in the API's order, when both
 * kinds exist. With one kind the list is a single group without a heading (each personal row
 * still carries its own label).
 */
export function groupBudgetsByVisibility(budgets: readonly BudgetViewModel[]): readonly BudgetGroup[] {
  if (budgets.length === 0) return []
  const household = budgets.filter((budget) => budget.visibility !== 'personal')
  const personal = budgets.filter((budget) => budget.visibility === 'personal')
  if (household.length === 0 || personal.length === 0) return [{ visibility: null, budgets }]
  return [{ visibility: 'household', budgets: household }, { visibility: 'personal', budgets: personal }]
}

/**
 * The accounts a budget may link: a household budget only accounts the household shares (the API
 * refuses a private one), a personal budget every account the member sees, their private ones too.
 */
export const linkableBudgetAccounts = <Account extends Readonly<{ isPrivate: boolean }>>(accounts: readonly Account[], visibility: BudgetVisibility): Account[] => (
  visibility === 'personal' ? [...accounts] : accounts.filter((account) => !account.isPrivate)
)

/** A budget month: `month` 1 to 12 of `year`. */
export type BudgetMonth = Readonly<{ year: number; month: number }>

/**
 * The budget month `date` is in, as the API reads it (`budget-period.ts`) and web's `budgetMonthOf`:
 * the month of its UTC day, or the next one from the budget's start day on. With start day 25,
 * 25 November is in December. A server without month start days (`undefined`) means the 1st.
 */
export function budgetMonthOf(periodStartDay: number | undefined, date: Date): BudgetMonth {
  const startDay = periodStartDay ?? 1
  const shift = startDay > 1 && date.getUTCDate() >= startDay ? 1 : 0
  const index = date.getUTCFullYear() * 12 + date.getUTCMonth() + shift
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

/**
 * The last month the "Year to date" comparison of budget year `year` covers, the rule web's
 * `budgetYearToDateMonth` follows: every month of a past year, the months through the current
 * budget month (its start day decides which) in the current year, and none of a year that has not
 * started (`null`: there is no year to date to show).
 */
export function budgetYearToDateMonth(year: number, periodStartDay: number | undefined, today: Date = new Date()): number | null {
  const current = budgetMonthOf(periodStartDay, today)
  if (year < current.year) return 12
  if (year > current.year) return null
  return current.month
}

/**
 * The month "View month" on budget year `year` opens: the current budget month (its start day
 * decides which, so with start day 25 it is December from 25 November on) when `year` is the year
 * that month is in, and today's calendar month of `year` for any other year.
 */
export function budgetYearViewMonth(year: number, periodStartDay: number | undefined, today: Date = new Date()): number {
  const current = budgetMonthOf(periodStartDay, today)
  return year === current.year ? current.month : today.getMonth() + 1
}

export function adjacentBudgetPeriod(year: number, month: number, direction: -1 | 1) {
  if (direction === -1 && month === 1) return { year: year - 1, month: 12 }
  if (direction === 1 && month === 12) return { year: year + 1, month: 1 }
  return { year, month: month + direction }
}

/**
 * Web's `overPlanLines(rows).length`: the most specific lines that spent past their plan. A
 * subcategory counts on its own; a parent counts only when none of its children is over.
 */
export function overPlanLineCount(categories: readonly BudgetCategoryGroupViewModel[]): number {
  return categories.reduce((count, category) => {
    const overChildren = category.children.filter((child) => child.overspent).length
    if (overChildren > 0) return count + overChildren
    return count + (category.overspent ? 1 : 0)
  }, 0)
}

/** Web's `countBudgetedCategories`: a leaf where a parent has children, the parent where it has none. */
export const budgetedLineCount = (categories: readonly BudgetCategoryGroupViewModel[]): number => (
  categories.reduce((total, category) => total + (category.children.length > 0 ? category.children.length : 1), 0)
)

/** Stored income amounts are already monthly equivalents (see `calculateAnnualIncome`). */
export const monthlyIncome = (incomes: readonly { amount: number }[]): number => (
  incomes.reduce((total, income) => total + income.amount, 0)
)

export type MeasureGeometry = Readonly<{ plan: number; fill: number; over: number }>

const clampPercent = (value: number) => Math.min(100, Math.max(0, value))

/** Web's `measureGeometry` (`lib/home/month-overview.ts`), in percentages of `scaleMax`. */
export function measureGeometry(spent: number, planned: number, scaleMax: number): MeasureGeometry {
  if (!(scaleMax > 0)) return { plan: 0, fill: 0, over: 0 }
  const safeSpent = Math.max(0, spent)
  const safePlanned = Math.max(0, planned)
  const plan = clampPercent((safePlanned / scaleMax) * 100)
  const fill = clampPercent((Math.min(safeSpent, safePlanned) / scaleMax) * 100)
  const over = Math.min(100 - plan, clampPercent((Math.max(0, safeSpent - safePlanned) / scaleMax) * 100))
  return { plan, fill, over }
}

/**
 * The days a budget month covers, for under its name ("Oct 25 – Nov 24"), or null when it is its
 * calendar month (start day 1) and the name says it all. The year shows only when the month spans
 * two. The days are calendar days, read in UTC so no time zone moves them.
 */
export function budgetPeriodLabel(budget: Pick<BudgetViewModel, 'period' | 'periodStartDay'>, locale: string): string | null {
  if (budget.periodStartDay === 1 || !budget.period) return null
  const first = new Date(`${budget.period.firstDay}T00:00:00Z`)
  const last = new Date(`${budget.period.lastDay}T00:00:00Z`)
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime())) return null
  const spansYears = first.getUTCFullYear() !== last.getUTCFullYear()
  // Each day on its own: Hermes's Intl has no formatRange.
  const format = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(spansYears ? { year: 'numeric' } : {}), timeZone: 'UTC' })
  return `${format.format(first)} – ${format.format(last)}`
}

/**
 * The month navigator's title in the person's language, as the locale writes it: "November 2026",
 * "novembro de 2026", "noviembre de 2026". Left as `Intl` gives it, like every other month title
 * in the app, so a preposition never comes out capitalised ("Novembro De 2026").
 */
export function budgetMonthTitle(year: number, month: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 15)))
}

export type BudgetLeadTotals = Readonly<{
  /** The plan alone. */
  planned: number
  /** Plan plus what rollover carried in: what is left is measured against it. */
  available: number
  spent: number
}>

/**
 * Web's `budgetsTotals`: the month of every budget as one, or null when adding them up would be
 * wrong: in different currencies, over different days, or watching the same account, whose
 * spending would then count twice.
 */
export function budgetsLead(budgets: readonly BudgetViewModel[]): BudgetLeadTotals | null {
  const [first] = budgets
  if (!first) return null
  const days = (budget: BudgetViewModel) => (budget.period ? `${budget.period.firstDay}/${budget.period.lastDay}` : `${budget.year}-${budget.month}`)
  const accounts = budgets.flatMap((budget) => budget.accounts.map((account) => account.id))
  if (
    new Set(accounts).size !== accounts.length
    || budgets.some((budget) => budget.currencyCode !== first.currencyCode || days(budget) !== days(first))
  ) return null
  return budgets.reduce<BudgetLeadTotals>((sum, { totals }) => ({
    planned: sum.planned + totals.budgeted,
    available: sum.available + totals.planned,
    spent: sum.spent + totals.spent,
  }), { planned: 0, available: 0, spent: 0 })
}

/** Where today falls in a budget period: `passed` is 0 to 1, today included. */
export type BudgetPace = Readonly<{ daysLeft: number; passed: number; today: Date }>

const DAY = 86_400_000

/** Web's `budgetPace`: null when today is not in the period. Days are UTC days, as the API counts them. */
export function budgetPace(period: BudgetPeriodDto | null | undefined, today: Date = new Date()): BudgetPace | null {
  if (!period) return null
  const first = Date.parse(`${period.firstDay}T00:00:00Z`)
  const last = Date.parse(`${period.lastDay}T00:00:00Z`)
  const now = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
  if (!(first <= now && now <= last)) return null
  const days = Math.round((last - first) / DAY) + 1
  const gone = Math.round((now - first) / DAY) + 1
  return { daysLeft: days - gone, passed: gone / days, today: new Date(now) }
}

export type LimitLine = Readonly<{ budget: BudgetViewModel; line: BudgetCategoryViewModel; progress: number | null }>

/**
 * Web's `closestToLimit`: the lines with the least room left, those over their plan first. A
 * category with subcategories is judged by them: one can be over while the parent still has room.
 */
export function closestToLimit(budgets: readonly BudgetViewModel[], count: number): LimitLine[] {
  return budgets
    .flatMap((budget) => budget.categories
      .flatMap((category): readonly BudgetCategoryViewModel[] => (category.children.length > 0 ? category.children : [category]))
      .map((line) => ({ budget, line, progress: line.progressPercentage === null ? null : line.progressPercentage / 100 })))
    .filter(({ line, progress }) => line.overspent || (progress ?? 0) > 0)
    .sort((a, b) => Number(b.line.overspent) - Number(a.line.overspent) || (b.progress ?? Infinity) - (a.progress ?? Infinity))
    .slice(0, count)
}

/** Web's `isUnplanned`: nothing planned, carried, adjusted or spent, in the category or anything under it. */
export const isUnplanned = (category: BudgetCategoryGroupViewModel): boolean => (
  [category, ...category.children].every((line) => !line.budgeted && !line.rolledOver && !line.adjustment && !line.spent)
)

/**
 * The rows a budget table shows, and the ones it sets aside at the end because nothing is planned
 * or spent in them. With no plan anywhere there is nothing to set aside: every row shows.
 */
export function setUnplannedAside(categories: readonly BudgetCategoryGroupViewModel[], shown: boolean) {
  const rows = categories.filter(isUnplanned)
  const unplanned = rows.length < categories.length ? rows : []
  return { unplanned, visible: shown || unplanned.length === 0 ? categories : categories.filter((category) => !isUnplanned(category)) }
}
