import { z } from 'zod'

import { amountsCompletenessSchema } from '@/lib/api/completeness'
import { readEndpoint, tolerantEnum } from '@/lib/api/runtime-schema'

import { isValidBudgetId } from './budgets-contract'

const money = z.number().finite()
const currencyCode = z.string().regex(/^[A-Z]{3}$/)

/** How many months a forecast covers, this one included: web's three choices. */
export const BUDGET_FORECAST_MONTHS = [3, 6, 12] as const
export type BudgetForecastMonths = (typeof BUDGET_FORECAST_MONTHS)[number]

export const BUDGET_FORECAST_CADENCES = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'] as const

/** Every figure is the API's (`services/budget/budget-forecast.ts`), shown as it comes. */
export const budgetForecastMonthSchema = z.object({
  /** The adjustments set for the month, net; an older server sends none. */
  adjustment: money.default(0),
  budgeted: money,
  /** What rollover carries in; in a later month, what the month before is expected to leave or overspend. */
  carriedIn: money,
  /** False when some spending, carry or recurring item could not be converted. */
  complete: z.boolean(),
  expectedSpend: money,
  /** What is planned for goals, in the budget that counts them. Never spending; an older server sends none. */
  goals: money.default(0),
  income: money,
  /** `current` has actual spending so far; `future` is projected only. */
  kind: z.enum(['current', 'future']),
  month: z.number().int().min(1).max(12),
  /** Planned income less expected spending and goals. */
  net: money,
  /** What recurring items are expected to take for the rest of the month. */
  projectedSpend: money,
  /** Null for a future month, which has no spending. */
  spent: money.nullable(),
  year: z.number().int(),
})

export const budgetForecastResponseSchema = z.object({
  /** The day the forecast was made: actual up to it, projected after. */
  asOf: z.iso.date(),
  basis: z.object({
    recurringItems: z.array(z.object({
      /** One occurrence, in the budget's currency. */
      amount: money,
      cadence: tolerantEnum(BUDGET_FORECAST_CADENCES, null),
      name: z.string(),
      recurringSeriesKey: z.number().int().positive(),
    })),
  }),
  completeness: amountsCompletenessSchema.optional().catch(undefined),
  currencyCode,
  months: z.array(budgetForecastMonthSchema),
})

export type BudgetForecastDto = z.infer<typeof budgetForecastResponseSchema>
export type BudgetForecastMonthDto = z.infer<typeof budgetForecastMonthSchema>

export function createBudgetForecastEndpoint(budgetId: number, months: BudgetForecastMonths) {
  if (!isValidBudgetId(budgetId)) throw new Error('A positive safe budget id is required.')
  return readEndpoint({ method: 'GET', path: `/v1/budget/${budgetId}/forecast?months=${months}`, schema: budgetForecastResponseSchema })
}
