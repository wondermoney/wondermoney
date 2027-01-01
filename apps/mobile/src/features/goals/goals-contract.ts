import { currencyDecimals, roundToCurrency } from '@wondermoney/shared/budget-recurrence'
import { z } from 'zod'

import { keyedWriteEndpoint, readEndpoint, tolerantEnum, writeEndpoint } from '@/lib/api/runtime-schema'
import { transactionDisplayDate } from '@/lib/dates/transaction-date'
import { parseExactNumberInput, parseNumberInput } from '@/lib/formatters/decimal-input'

const finiteNullable = z.number().finite().nullable()

// A status this build doesn't know reads as 'unknown': the goal still lists, shows "status
// unavailable" and is not editable, instead of the whole goals list failing to load.
const goalStatusSchema = tolerantEnum(['active', 'archived', 'completed', 'paused'], 'unknown')
const goalSummaryStatusSchema = tolerantEnum(['behind', 'funded', 'on_track', 'paused'], 'unknown')

const accountLinksSchema = z.array(z.object({
  goalAccountLinkKey: z.number().int().positive(),
  accountKey: z.object({
    accountKey: z.number().int().positive(),
    accountName: z.string().nullable(),
  }),
}))

// Debt-paydown goals carry a payoff projection (web `DebtProjection`). Optional, and dropped
// rather than failing the goal when its shape is not what this build expects.
const debtProjectionSchema = z.object({
  currentBalance: z.number().finite(),
  monthlyPayment: z.number().finite(),
  months: z.number().int().nonnegative().nullable(),
  payoffDate: z.string().nullable(),
  paysOff: z.boolean(),
  progressPercentage: z.number().finite(),
  totalInterest: z.number().finite(),
}).optional().catch(undefined)

const goalSummarySchema = z.object({
  debtProjection: debtProjectionSchema,
  assignedThisMonth: z.number().finite(),
  availableAmount: z.number().finite(),
  fundedHistorically: z.number().finite(),
  monthlyShortfall: finiteNullable,
  progressPercentage: z.number().finite(),
  remainingToTarget: z.number().finite(),
  requiredMonthlyContribution: finiteNullable,
  spentAmount: z.number().finite(),
  status: goalSummaryStatusSchema,
})

export const goalListItemSchema = z.object({
  accountLinks: accountLinksSchema,
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  goalKey: z.number().int().positive(),
  monthlyContributionTarget: finiteNullable,
  name: z.string(),
  priority: z.number().int(),
  status: goalStatusSchema,
  summary: goalSummarySchema,
  targetAmount: z.number().finite(),
  targetDate: z.iso.datetime().nullable(),
  // Older servers omit goal type, description and debt figures. Keep these fields
  // tolerant: a goal never fails to list because one of them is missing or malformed.
  type: tolerantEnum(['debt_paydown', 'save_up'], 'unknown').optional().catch(undefined),
  description: z.string().nullable().optional().catch(undefined),
  currentBalance: finiteNullable.optional().catch(undefined),
  minimumPayment: finiteNullable.optional().catch(undefined),
  extraPayment: finiteNullable.optional().catch(undefined),
  annualInterestRateBps: z.number().finite().nullable().optional().catch(undefined),
})

export const goalsResponseSchema = z.object({ goals: z.array(goalListItemSchema) })

export type GoalListItemDto = z.infer<typeof goalListItemSchema>
export type GoalsResponseDto = z.infer<typeof goalsResponseSchema>

const goalDetailSchema = goalListItemSchema.omit({ summary: true }).extend({
  // Optional entity properties are omitted by JSON serialization when unset.
  monthlyContributionTarget: finiteNullable.optional().transform((value) => value ?? null),
})
export const goalDetailResponseSchema = z.object({
  goal: goalDetailSchema,
  summary: goalSummarySchema,
})

// An activity type this build doesn't know reads as 'unknown' ("Other activity").
const goalActivityTypeSchema = tolerantEnum([
  'archived',
  'assigned',
  'completed',
  'goal_created',
  'goal_updated',
  'manual_adjustment',
  'moved_in',
  'moved_out',
  'paused',
  'resumed',
  'spent_from_goal',
  'transaction_funding_reversed',
], 'unknown')

// Servers before the activity named its currency by code sent the stored currency reference.
const legacyActivityCurrencySchema = z.union([
  z.number().int().positive(),
  z.object({
    code: z.string().regex(/^[A-Z]{3}$/).optional(),
    currencyKey: z.number().int().positive().optional(),
  }).refine((currency) => currency.code !== undefined || currency.currencyKey !== undefined),
]).nullable().optional()

export const goalActivitySchema = z.object({
  goalActivityKey: z.number().int().positive(),
  type: goalActivityTypeSchema,
  amount: finiteNullable.optional(),
  occurredAt: z.iso.datetime(),
  note: z.string().nullable().optional(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  currencyKey: legacyActivityCurrencySchema,
  // Set on a spent_from_goal entry whose transaction the bank has since dropped while this goal
  // still pays for it. Optional: older servers never send it.
  transactionExpired: z.boolean().optional(),
  // On a spent_from_goal entry: the payment, for undoing it. Null once it is undone and to someone
  // who can't change the payment's account, and never sent by older servers.
  goalTransactionFundingKey: z.number().int().positive().nullable().optional(),
  transactionKey: z.number().int().nullable().optional(),
}).transform(({ currencyCode, currencyKey, ...activity }) => ({
  ...activity,
  currencyCode: currencyCode ?? (typeof currencyKey === 'object' && currencyKey !== null ? currencyKey.code : undefined),
}))

export const goalActivityResponseSchema = z.object({
  activities: z.array(goalActivitySchema),
  limit: z.number().int().min(1).max(100),
  offset: z.number().int().min(0).max(100000),
  total: z.number().int().nonnegative(),
})

export type GoalDetailResponseDto = z.infer<typeof goalDetailResponseSchema>
export type GoalActivityDto = z.infer<typeof goalActivitySchema>
export type GoalActivityResponseDto = z.infer<typeof goalActivityResponseSchema>

const positiveMoneySchema = z.number().finite().positive().refine((value) => (
  Math.round(value * 10000) / 10000 === value
), 'Money supports at most four fractional digits.')

const futureGoalDateSchema = z.iso.datetime().refine((value) => new Date(value).getTime() > Date.now(), {
  message: 'Target date must be in the future.',
})

const prioritySchema = z.int().min(0).max(2)
const interestSchema = z.number().min(0).max(1000)
const nonnegativeMoneySchema = z.union([z.literal(0), positiveMoneySchema])
const commonGoalFields = {
  name: z.string().trim().min(1).max(100),
  description: z.string().max(500).optional(),
  priority: prioritySchema.optional(),
  targetDate: futureGoalDateSchema.optional(),
}

export const goalCreateWriteSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...commonGoalFields,
    type: z.literal('save_up').optional(),
    targetAmount: positiveMoneySchema,
    monthlyContributionTarget: positiveMoneySchema.optional(),
  }),
  z.strictObject({
    ...commonGoalFields,
    type: z.literal('debt_paydown'),
    currentBalance: positiveMoneySchema,
    annualInterestRatePercent: interestSchema,
    minimumPayment: positiveMoneySchema,
    extraPayment: nonnegativeMoneySchema.optional(),
  }),
])

export type GoalCreateWrite = z.infer<typeof goalCreateWriteSchema>

/** Whether every amount of a new goal can be typed in the selected currency. */
export function goalCreateFitsCurrency(goal: GoalCreateWrite, currency: string): boolean {
  const values = goal.type === 'debt_paydown'
    ? [goal.currentBalance, goal.minimumPayment, goal.extraPayment]
    : [goal.targetAmount, goal.monthlyContributionTarget]
  return values.every((amount) => amount === undefined || roundToCurrency(amount, currency) === amount)
}

/**
 * What was typed for an existing debt, read in the app's language; `null` unless the field takes it.
 * A rate takes any decimals and is rounded to basis points, as the API stores it.
 */
export function parseDebtInput(field: 'annualInterestRatePercent' | 'extraPayment' | 'currentBalance' | 'minimumPayment', value: string, locale: string, currency?: string): number | null {
  if (field === 'annualInterestRatePercent') {
    const rate = interestSchema.safeParse(parseNumberInput(value, locale))
    return rate.success ? Math.round(rate.data * 100) / 100 : null
  }
  if (field === 'extraPayment' && !value.trim()) return 0
  const amount = parseExactNumberInput(value, locale, currency ? currencyDecimals(currency) : 4)
  return (field === 'minimumPayment' ? positiveMoneySchema : nonnegativeMoneySchema).safeParse(amount).data ?? null
}

const goalCreateResponseSchema = z.object({
  goal: z.object({ goalKey: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }).passthrough(),
}).transform(({ goal }) => ({ goalId: goal.goalKey }))

export const createGoalEndpoint = keyedWriteEndpoint({
  method: 'POST',
  path: '/v1/goals',
  schema: goalCreateResponseSchema,
  successStatuses: [201],
})

export function parseGoalTargetDate(value: string, now = new Date()): string | null {
  const trimmed = value.trim()
  if (!z.iso.date().safeParse(trimmed).success) return null
  const localStart = transactionDisplayDate(trimmed)
  if (localStart.getTime() <= now.getTime()) return null
  // The goal stores the selected calendar day in UTC. West of UTC, that day's
  // UTC midnight can already have passed while local midnight is still ahead.
  const utcStart = new Date(`${trimmed}T00:00:00.000Z`)
  return (utcStart.getTime() > now.getTime() ? utcStart : localStart).toISOString()
}

export const goalMetadataWriteSchema = z.object({
  description: z.string().max(500).nullable().optional(),
  priority: prioritySchema.optional(),
  targetDate: futureGoalDateSchema.nullable().optional(),
  currentBalance: nonnegativeMoneySchema.optional(),
  minimumPayment: positiveMoneySchema.optional(),
  annualInterestRatePercent: interestSchema.optional(),
  extraPayment: nonnegativeMoneySchema.optional(),
  name: z.string().trim().min(1).max(100).optional(),
  targetAmount: positiveMoneySchema.optional(),
  monthlyContributionTarget: positiveMoneySchema.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one changed field is required.')

export type GoalMetadataWrite = z.infer<typeof goalMetadataWriteSchema>

export const goalReserveWriteSchema = z.object({ amount: positiveMoneySchema, currency: z.string().optional(), note: z.string().min(1).max(200).optional() }).strict()

/**
 * A typed goal amount, read in the app's language; `null` unless it is valid goal money. With
 * `currency`, `null` too for more decimals than it has: they would be saved but never shown.
 */
export function parseLocalizedGoalMoney(value: string, locale: string, currency?: string): number | null {
  const amount = parseExactNumberInput(value, locale, currency === undefined ? 4 : currencyDecimals(currency))
  if (amount === null) return null
  return goalReserveWriteSchema.safeParse({ amount }).success ? amount : null
}

const rawGoalWriteResponseSchema = z.object({
  goal: z.object({ goalKey: z.number().int().positive() }).passthrough(),
})

const rawGoalLinkResponseSchema = z.object({
  link: z.object({
    goalAccountLinkKey: z.number().int().positive(),
  }).passthrough(),
})

const rawGoalReserveResponseSchema = z.object({
  goal: z.object({ goalKey: z.number().int().positive() }).passthrough(),
  summary: goalSummarySchema,
})

export const isValidGoalId = (goalId: number): boolean => Number.isSafeInteger(goalId) && goalId > 0

export function parseGoalId(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null
  const parsed = Number(value)
  return isValidGoalId(parsed) ? parsed : null
}

export function createGoalDetailEndpoint(goalId: number) {
  if (!isValidGoalId(goalId)) throw new Error('A positive safe goal id is required.')
  return readEndpoint({
    method: 'GET',
    path: `/v1/goals/${goalId}`,
    schema: goalDetailResponseSchema.refine((response) => response.goal.goalKey === goalId),
  })
}

export function createGoalMetadataEndpoint(goalId: number) {
  if (!isValidGoalId(goalId)) throw new Error('A positive safe goal id is required.')
  return writeEndpoint({
    method: 'PATCH',
    path: `/v1/goals/${goalId}`,
    schema: rawGoalWriteResponseSchema.refine((response) => response.goal.goalKey === goalId),
  })
}

export function createGoalAccountLinkEndpoint(goalId: number, accountId: number) {
  if (!isValidGoalId(goalId)) throw new Error('A positive safe goal id is required.')
  if (!Number.isSafeInteger(accountId) || accountId <= 0) throw new Error('A positive safe account id is required.')
  return writeEndpoint({
    method: 'POST',
    path: `/v1/goals/${goalId}/accounts`,
    schema: rawGoalLinkResponseSchema,
  })
}

export function createGoalAccountUnlinkEndpoint(goalId: number, accountId: number) {
  if (!isValidGoalId(goalId)) throw new Error('A positive safe goal id is required.')
  if (!Number.isSafeInteger(accountId) || accountId <= 0) throw new Error('A positive safe account id is required.')
  return writeEndpoint({
    method: 'DELETE',
    path: `/v1/goals/${goalId}/accounts/${accountId}`,
    schema: z.undefined(),
  })
}

export function createGoalAssignEndpoint(goalId: number) {
  if (!isValidGoalId(goalId)) throw new Error('A positive safe goal id is required.')
  return keyedWriteEndpoint({
    method: 'POST',
    path: `/v1/goals/${goalId}/assign`,
    schema: rawGoalReserveResponseSchema.refine(({ goal }) => goal.goalKey === goalId),
  })
}

export function createGoalMoveOutEndpoint(goalId: number) {
  if (!isValidGoalId(goalId)) throw new Error('A positive safe goal id is required.')
  return keyedWriteEndpoint({
    method: 'POST',
    path: `/v1/goals/${goalId}/move-out`,
    schema: rawGoalReserveResponseSchema.refine(({ goal }) => goal.goalKey === goalId),
  })
}

const fundingResponseSchema = z.object({
  funding: z.object({ goalKey: z.number().int().positive(), goalTransactionFundingKey: z.number().int().positive() }).passthrough(),
})

/** Pays for a transaction from the goal, in the goal's currency. */
export function createGoalFundTransactionEndpoint(goalId: number) {
  if (!isValidGoalId(goalId)) throw new Error('A positive safe goal id is required.')
  return keyedWriteEndpoint({
    method: 'POST',
    path: `/v1/goals/${goalId}/fund-transaction`,
    schema: fundingResponseSchema.refine(({ funding }) => funding.goalKey === goalId),
  })
}

/** Gives the goal back what it paid toward a transaction. The API refuses a second time. */
export function createGoalUndoFundingEndpoint(goalId: number, fundingId: number) {
  if (!isValidGoalId(goalId) || !isValidGoalId(fundingId)) throw new Error('A positive safe goal id and payment id are required.')
  return writeEndpoint({
    method: 'DELETE',
    path: `/v1/goals/${goalId}/fund-transaction/${fundingId}`,
    schema: fundingResponseSchema.refine(({ funding }) => funding.goalKey === goalId && funding.goalTransactionFundingKey === fundingId),
  })
}

/** The most goals can still pay toward a transaction, by currency: each is the whole of what is left. */
const goalLeftToPaySchema = z.object({
  amounts: z.array(z.object({ currency: z.string(), max: z.number().finite().nonnegative() })),
  /** False when what a goal paid can't be told any longer: nothing more can be paid then. */
  isComplete: z.boolean(),
})
export type GoalLeftToPayDto = z.infer<typeof goalLeftToPaySchema>

export function createGoalLeftToPayEndpoint(transactionId: number) {
  if (!isValidGoalId(transactionId)) throw new Error('A positive safe transaction id is required.')
  return readEndpoint({
    method: 'GET',
    path: `/v1/goals/left-to-pay?transactionKey=${transactionId}`,
    schema: goalLeftToPaySchema,
  })
}

const GOAL_ACTIVITY_PAGE_SIZE = 25

export function createGoalActivityEndpoint(goalId: number, offset: number) {
  if (!isValidGoalId(goalId)) throw new Error('A positive safe goal id is required.')
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) {
    throw new Error('A valid goal activity offset is required.')
  }
  return readEndpoint({
    method: 'GET',
    path: `/v1/goals/${goalId}/activity?limit=${GOAL_ACTIVITY_PAGE_SIZE}&offset=${offset}`,
    schema: goalActivityResponseSchema.refine((response) => (
      response.limit === GOAL_ACTIVITY_PAGE_SIZE
      && response.offset === offset
      && response.activities.length <= GOAL_ACTIVITY_PAGE_SIZE
      && response.total >= response.activities.length
    )),
  })
}

// Beside the available amount, never taken off it. Servers up to v1.48.0 send none.
const heldInBudgetSchema = z.object({ amount: z.number().finite(), isComplete: z.boolean() })
export type HeldInBudgetDto = z.infer<typeof heldInBudgetSchema>

const availableToAssignSchema = z.object({
  heldInBudget: heldInBudgetSchema.nullish(),
  availableToAssign: z.number().finite(),
  isComplete: z.boolean(),
  unconvertedAccounts: z.number().int().nonnegative(),
})

export const availableToAssignEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/goals/available-to-assign',
  schema: availableToAssignSchema,
})

// Servers up to v1.48.0 ignore the currency query and answer in the person's own currency without
// naming it. Such a figure is unknown (`null`), never shown as the goal's.
export function availableForGoalEndpoint(currency: string) {
  return readEndpoint({
    method: 'GET',
    path: `/v1/goals/available-to-assign?currency=${encodeURIComponent(currency)}`,
    schema: availableToAssignSchema.extend({ currency: z.string().optional(), exchangeRateMissing: z.boolean().optional() })
      .transform((answer) => (answer.currency === currency
        ? { amount: answer.availableToAssign, exchangeRateMissing: answer.exchangeRateMissing === true, heldInBudget: answer.heldInBudget ?? null }
        : null)),
  })
}

export const goalsEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/goals',
  schema: goalsResponseSchema,
})

// Archived goals are excluded by default (API defaults includeArchived=false); this variant is
// used for the Archived tab, matching web's client-side filter-after-fetch approach.
export const archivedGoalsEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/goals?includeArchived=true',
  schema: goalsResponseSchema,
})

export function createGoalArchiveEndpoint(goalId: number) {
  if (!isValidGoalId(goalId)) throw new Error('A positive safe goal id is required.')
  return writeEndpoint({
    method: 'DELETE',
    path: `/v1/goals/${goalId}`,
    schema: rawGoalWriteResponseSchema.refine((response) => response.goal.goalKey === goalId),
  })
}

export function createGoalRestoreEndpoint(goalId: number) {
  if (!isValidGoalId(goalId)) throw new Error('A positive safe goal id is required.')
  return writeEndpoint({
    method: 'POST',
    path: `/v1/goals/${goalId}/restore`,
    schema: rawGoalWriteResponseSchema.refine((response) => response.goal.goalKey === goalId),
  })
}

// Mirrors web's useDebtStrategy (lib/api/goals/useDebtStrategy.ts) and its DebtStrategyResponse
// shape (lib/api/goals/types.ts): a read-only avalanche/snowball comparison for the tenant's
// debt-paydown goals, computed server-side. `avalanche`/`snowball` are null when there are fewer
// than two debts to compare (mirrors DebtStrategySection's own eligibility gate).
const debtStrategyDebtSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  balance: z.number().finite(),
  minimumPayment: z.number().finite(),
  annualInterestRateBps: z.number().int(),
})

export const debtStrategyResultSchema = z.object({
  order: z.array(z.number().int().positive()),
  months: z.number().int().nonnegative(),
  totalInterest: z.number().finite(),
  perDebt: z.array(z.object({
    id: z.number().int().positive(),
    months: z.number().int().nonnegative().nullable(),
    totalInterest: z.number().finite(),
  })),
})

export const debtStrategyResponseSchema = z.object({
  currencyCode: z.string().regex(/^[A-Z]{3}$/u).optional(),
  debts: z.array(debtStrategyDebtSchema),
  extraBudget: z.number().finite(),
  avalanche: debtStrategyResultSchema.nullable(),
  snowball: debtStrategyResultSchema.nullable(),
  unconvertedCurrencies: z.array(z.string()).optional(),
})

export type DebtStrategyResultDto = z.infer<typeof debtStrategyResultSchema>
export type DebtStrategyResponseDto = z.infer<typeof debtStrategyResponseSchema>

export const debtStrategyEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/goals/debt-strategy',
  schema: debtStrategyResponseSchema,
})
