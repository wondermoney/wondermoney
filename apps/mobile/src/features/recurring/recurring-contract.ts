import { z } from 'zod'

import { readEndpoint, tolerantEnum, writeEndpoint } from '@/lib/api/runtime-schema'

const recurringIdSchema = z.number().int().positive().safe()
const positiveId = recurringIdSchema
const finiteMoney = z.number().finite()
const optionalMoney = finiteMoney.nullish()
const optionalDate = z.iso.datetime().nullish()

const RECURRING_TYPES = ['bill', 'subscription'] as const
const RECURRING_CADENCES = ['biweekly', 'monthly', 'quarterly', 'weekly', 'yearly'] as const
const RECURRING_AMOUNT_TYPES = ['fixed', 'variable'] as const

// Write side: the metadata body only ever carries values this build knows.
const recurringTypeSchema = z.enum(RECURRING_TYPES)
const recurringCadenceSchema = z.enum(RECURRING_CADENCES)
const recurringAmountTypeSchema = z.enum(RECURRING_AMOUNT_TYPES)

// Read side: a value this build doesn't know reads as 'unknown' and renders as "unavailable" on
// that one row instead of failing the whole recurring list.
const recurringStatusSchema = tolerantEnum(['candidate', 'confirmed', 'dismissed', 'paused', 'ended'], 'unknown')
const recurringSourceSchema = tolerantEnum(['detected', 'user_created'], 'unknown')
const recurringTypeResponseSchema = tolerantEnum(RECURRING_TYPES, 'unknown')
const recurringCadenceResponseSchema = tolerantEnum(RECURRING_CADENCES, 'unknown')
const recurringAmountTypeResponseSchema = tolerantEnum(RECURRING_AMOUNT_TYPES, 'unknown')

const accountRelationSchema = z.object({ accountKey: positiveId })
const currencySchema = z.object({ currencyKey: positiveId, code: z.string().regex(/^[A-Z]{3}$/) })
const categorySchema = z.object({
  categoryKey: positiveId,
  name: z.string().min(1).max(255),
  isSystemCategory: z.boolean(),
  bgColor: z.string().nullish(),
  textColor: z.string().nullish(),
  icon: z.string().nullish(),
})

const settledCharge = z.object({ amount: finiteMoney.positive(), date: z.iso.datetime() })

export const recurringItemSchema = z.object({
  chargeChange: z.object({
    id: z.string().regex(/^[a-f0-9]{64}$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
    previous: settledCharge,
    latest: settledCharge,
  }).optional().catch(undefined),
  recurringSeriesKey: positiveId,
  type: recurringTypeResponseSchema,
  status: recurringStatusSchema,
  source: recurringSourceSchema,
  confidenceScore: z.number().finite().min(0).max(100),
  displayName: z.string().min(1).max(255),
  normalizedMerchantKey: z.string().min(1).max(255),
  cadence: recurringCadenceResponseSchema,
  cadenceConfidence: z.number().finite().min(0).max(100),
  amountType: recurringAmountTypeResponseSchema,
  expectedAmount: optionalMoney,
  expectedAmountMin: optionalMoney,
  expectedAmountMax: optionalMoney,
  averageAmount: optionalMoney,
  lastAmount: optionalMoney,
  nextExpectedAt: optionalDate,
  lastSeenAt: optionalDate,
  occurrenceCount: z.number().int().nonnegative(),
  accountKey: accountRelationSchema.nullish(),
  category: categorySchema.nullish(),
  currency: currencySchema.nullish(),
})

export const recurringItemsResponseSchema = z.object({ items: z.array(recurringItemSchema) })

const summaryTotalsSchema = z.object({
  billMaxTotal: finiteMoney,
  billMinTotal: finiteMoney,
  count: z.number().int().nonnegative(),
  fixedTotal: finiteMoney,
  monthlyMaxTotal: finiteMoney,
  monthlyMinTotal: finiteMoney,
  monthlyTotal: finiteMoney,
  subscriptionMaxTotal: finiteMoney,
  subscriptionMinTotal: finiteMoney,
  variableMaxTotal: finiteMoney,
  variableMinTotal: finiteMoney,
})

export const recurringSummarySchema = z.object({
  billMaxTotal: finiteMoney,
  billMinTotal: finiteMoney,
  currencyTotals: z.record(z.string().min(1), summaryTotalsSchema),
  detectedIncludedCount: z.number().int().nonnegative(),
  fixedTotal: finiteMoney,
  lastDetectedAt: optionalDate,
  monthlyMaxTotal: finiteMoney,
  monthlyMinTotal: finiteMoney,
  monthlyTotal: finiteMoney,
  needsReviewCount: z.number().int().nonnegative(),
  subscriptionMaxTotal: finiteMoney,
  subscriptionMinTotal: finiteMoney,
  variableMaxTotal: finiteMoney,
  variableMinTotal: finiteMoney,
})

export type RecurringItemDto = z.infer<typeof recurringItemSchema>
export type RecurringSummaryDto = z.infer<typeof recurringSummarySchema>

const RECURRING_OCCURRENCE_STATUSES = ['due', 'overdue', 'paid', 'projected'] as const
const recurringOccurrenceStatusSchema = tolerantEnum(RECURRING_OCCURRENCE_STATUSES, 'unknown')

export const recurringOccurrenceSchema = z.object({
  seriesKey: positiveId,
  name: z.string().min(1).max(255),
  date: z.iso.datetime(),
  expectedAmount: optionalMoney,
  status: recurringOccurrenceStatusSchema,
  currency: z.string().regex(/^[A-Z]{3}$/).nullish(),
})

const installmentOccurrenceSchema = z.object({
  amount: finiteMoney,
  currency: z.string().regex(/^[A-Z]{3}$/),
  date: z.iso.date(),
  installmentCount: positiveId,
  installmentNumber: positiveId,
  installmentPlanKey: positiveId,
  name: z.string().min(1).max(255),
  status: recurringOccurrenceStatusSchema,
})

export const recurringOccurrencesResponseSchema = z.object({
  items: z.array(recurringOccurrenceSchema),
  installments: z.array(installmentOccurrenceSchema).optional(),
})

export type RecurringOccurrenceDto = z.infer<typeof recurringOccurrenceSchema>
export type InstallmentOccurrenceDto = z.infer<typeof installmentOccurrenceSchema>
export type RecurringOccurrenceStatusDto = RecurringOccurrenceDto['status']

export const recurringMetadataSchema = z.object({
  amountType: recurringAmountTypeSchema.optional(),
  cadence: recurringCadenceSchema.optional(),
  categoryKey: positiveId.nullable().optional(),
  displayName: z.string().min(1).max(255).optional(),
  expectedAmount: z.number().finite().nonnegative().nullable().optional(),
  expectedAmountMax: z.number().finite().nonnegative().nullable().optional(),
  expectedAmountMin: z.number().finite().nonnegative().nullable().optional(),
  // A correction to a candidate also confirms it: detection rewrites a candidate, correction and all.
  status: z.literal('confirmed').optional(),
  type: recurringTypeSchema.optional(),
}).strict().refine(
  (body) => body.expectedAmountMin == null || body.expectedAmountMax == null || body.expectedAmountMin <= body.expectedAmountMax,
  { message: 'Minimum amount must not exceed maximum amount.', path: ['expectedAmountMin'] },
)

export type RecurringMetadataInput = z.infer<typeof recurringMetadataSchema>

// Mirrors web's onRestore, which reuses the update endpoint rather than a dedicated restore route
// (see recurring-client.tsx handleRecurringAction's "restore" case). As confirmed, not as a
// candidate: detection would rewrite what was corrected before the payment was dismissed.
export const recurringRestoreSchema = z.object({ status: z.literal('confirmed') }).strict()

const detectionCountSchema = z.number().int().nonnegative().safe()
export const recurringDetectionResponseSchema = z.object({
  created: detectionCountSchema,
  updated: detectionCountSchema,
  skipped: detectionCountSchema,
})
export type RecurringDetectionResult = z.infer<typeof recurringDetectionResponseSchema>

const emptyResponseSchema = z.undefined()
export const createConfirmRecurringEndpoint = (id: number) => {
  recurringIdSchema.parse(id)
  return writeEndpoint({ method: 'POST', path: `/v1/recurring/${id}/confirm`, schema: emptyResponseSchema })
}
export const createDismissRecurringEndpoint = (id: number) => {
  recurringIdSchema.parse(id)
  return writeEndpoint({ method: 'POST', path: `/v1/recurring/${id}/dismiss`, schema: emptyResponseSchema })
}
export const createUpdateRecurringEndpoint = (id: number) => {
  recurringIdSchema.parse(id)
  return writeEndpoint({
    method: 'PATCH',
    path: `/v1/recurring/${id}`,
    schema: z.object({ recurringSeries: recurringItemSchema }),
  })
}

export const recurringDetectionEndpoint = writeEndpoint({
  method: 'POST',
  path: '/v1/recurring/detect',
  schema: recurringDetectionResponseSchema,
})

export const recurringItemsEndpoint = readEndpoint({ method: 'GET', path: '/v1/recurring', schema: recurringItemsResponseSchema })
export const recurringChargesEndpoint = readEndpoint({ method: 'GET', path: '/v1/recurring?includeChargeChanges=true', schema: recurringItemsResponseSchema })
export const recurringSummaryEndpoint = readEndpoint({ method: 'GET', path: '/v1/recurring/summary', schema: recurringSummarySchema })

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** The occurrences in a calendar range. Both days are `YYYY-MM-DD`, as the API takes them. */
export const createRecurringOccurrencesEndpoint = (from: string, to: string) => {
  if (!DAY_PATTERN.test(from) || !DAY_PATTERN.test(to)) throw new Error('Recurring occurrences need YYYY-MM-DD days')
  return readEndpoint({
    method: 'GET',
    path: `/v1/recurring/occurrences?from=${from}&to=${to}`,
    schema: recurringOccurrencesResponseSchema,
  })
}
