import { roundDownToCurrency, roundUpToCurrency } from '@wondermoney/shared/budget-recurrence'

import type { GoalListItemDto } from './goals-contract'

export type GoalEffectiveStatus =
  | 'on-track'
  | 'behind'
  | 'funded'
  | 'paused'
  | 'completed'
  | 'archived'
  | 'progress-unavailable'
  | 'unknown'

export type GoalListItemViewModel = Readonly<{
  goalId: number
  name: string
  currencyCode: string
  effectiveStatus: GoalEffectiveStatus
  /** Rounded down to the currency's decimals: never more than can be moved out. */
  availableAmount: number
  targetAmount: number
  remainingToTarget: number
  assignedThisMonth: number
  /** What this month should set aside to reach the target in time; null when unknown. */
  neededThisMonth: number | null
  spentAmount: number
  linkedAccounts: readonly Readonly<{ accountId: number; name: string | null }>[]
  monthlyContributionTarget: number | null
  targetDate: string | null
  progressAvailable: boolean
  progressPercentage: number
  meterPercentage: number
  overTarget: boolean
  /** The goal's own lifecycle status, which web's status chip shows ("Active"). */
  lifecycleStatus: GoalListItemDto['status']
  /** Web's `goal.type === 'debt_paydown'`: a "Pay off debt" chip, the debt balance as the figure. */
  isDebt: boolean
  /** Web's `goalProgress`: the API's progress percentage, clamped 0..100; null when unknowable. */
  displayProgress: number | null
  fundedHistorically: number
  /** What this month still lacks of the goal's contribution; null when unknown. */
  monthlyShortfall: number | null
  /** The outstanding debt on a debt goal (projection, then the goal's own balance). */
  debtBalance: number | null
  /** The payoff projection on a debt goal, or null when the API sent none. */
  payoff: Readonly<{ paysOff: boolean; payoffDate: string | null }> | null
}>

/** Web's `lib/goals/progress.ts`: the API figure, else available ÷ target, clamped. */
export function goalDisplayProgress(targetAmount: number, summary: { progressPercentage?: number | null; availableAmount?: number | null }): number | null {
  const clamp = (value: number) => Math.max(0, Math.min(100, value))
  if (typeof summary.progressPercentage === 'number' && Number.isFinite(summary.progressPercentage)) return clamp(summary.progressPercentage)
  if (typeof summary.availableAmount !== 'number' || !(targetAmount > 0)) return null
  return clamp((summary.availableAmount / targetAmount) * 100)
}

export function mapGoalListItem(dto: GoalListItemDto): GoalListItemViewModel {
  const progressAvailable = dto.targetAmount > 0
  const actualProgressPercentage = progressAvailable
    ? (dto.summary.availableAmount / dto.targetAmount) * 100
    : 0
  const summaryStatus = dto.summary.status === 'on_track' ? 'on-track' : dto.summary.status
  const effectiveStatus: GoalEffectiveStatus = dto.status !== 'active'
    ? dto.status
    : progressAvailable
      ? summaryStatus
      : 'progress-unavailable'

  return {
    goalId: dto.goalKey,
    name: dto.name,
    currencyCode: dto.currencyCode,
    effectiveStatus,
    availableAmount: roundDownToCurrency(dto.summary.availableAmount, dto.currencyCode),
    targetAmount: dto.targetAmount,
    remainingToTarget: Math.max(dto.targetAmount - dto.summary.availableAmount, 0),
    assignedThisMonth: roundDownToCurrency(dto.summary.assignedThisMonth, dto.currencyCode),
    neededThisMonth: dto.summary.requiredMonthlyContribution === null ? null : roundUpToCurrency(dto.summary.requiredMonthlyContribution, dto.currencyCode),
    spentAmount: dto.summary.spentAmount,
    linkedAccounts: dto.accountLinks.map((link) => ({
      accountId: link.accountKey.accountKey,
      name: link.accountKey.accountName,
    })),
    monthlyContributionTarget: dto.monthlyContributionTarget,
    targetDate: dto.targetDate,
    progressAvailable,
    progressPercentage: actualProgressPercentage,
    meterPercentage: progressAvailable
      ? Math.min(100, Math.max(0, actualProgressPercentage))
      : 0,
    overTarget: progressAvailable && dto.summary.availableAmount > dto.targetAmount,
    lifecycleStatus: dto.status,
    isDebt: dto.type === 'debt_paydown',
    displayProgress: goalDisplayProgress(dto.targetAmount, dto.summary),
    fundedHistorically: dto.summary.fundedHistorically,
    monthlyShortfall: dto.summary.monthlyShortfall,
    debtBalance: dto.summary.debtProjection?.currentBalance ?? dto.currentBalance ?? null,
    payoff: dto.summary.debtProjection
      ? { paysOff: dto.summary.debtProjection.paysOff, payoffDate: dto.summary.debtProjection.payoffDate }
      : null,
  }
}

/**
 * The words for how a goal is doing. "Behind" also covers a debt its payment never pays off; that
 * one says the payment is too low, as several languages use their word for behind for an overdue bill.
 */
export function goalProgressLabelKey(status: GoalEffectiveStatus, payoff: Readonly<{ paysOff: boolean }> | null | undefined): string {
  return status === 'behind' && payoff?.paysOff === false ? 'goals.payoffTooLow' : `goals.status.${status}`
}

export const mapGoals = (response: { goals: GoalListItemDto[] }): GoalListItemViewModel[] => (
  response.goals.map(mapGoalListItem)
)

/**
 * Web's `goalsTotal`: what is set aside across the goals being saved for, against their targets.
 * A debt goal counts down, not up, so it is not in the sum. Null when there is nothing to add or
 * the goals are in more than one currency.
 */
export function goalsTotal(goals: readonly GoalListItemViewModel[]): Readonly<{ available: number; target: number; percent: number; neededThisMonth: number; assignedThisMonth: number; currency: string }> | null {
  const saving = goals.filter((goal) => !goal.isDebt)
  const currency = saving[0]?.currencyCode
  if (!currency || saving.some((goal) => goal.currencyCode !== currency)) return null
  const sum = (pick: (goal: GoalListItemViewModel) => number | null) => saving.reduce((total, goal) => total + (pick(goal) ?? 0), 0)
  const target = sum((goal) => goal.targetAmount)
  // Progress is clamped per goal, so one past its target does not fill in for another.
  const filled = sum((goal) => (goal.targetAmount * (goal.displayProgress ?? 0)) / 100)
  return {
    available: sum((goal) => goal.availableAmount),
    target,
    percent: target > 0 ? (filled / target) * 100 : 0,
    neededThisMonth: sum((goal) => goal.neededThisMonth),
    assignedThisMonth: sum((goal) => goal.assignedThisMonth),
    currency,
  }
}
