import { repaymentComponentsMatchTotal } from '@wondermoney/shared/loan-repayment'
import { z } from 'zod'

import { keyedWriteEndpoint, readEndpoint, tolerantEnum, writeEndpoint } from '@/lib/api/runtime-schema'

const positiveSafeId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const finiteMoney = z.number().finite()
const optionalNullableMoney = finiteMoney.nullable().optional()
const optionalNullableString = z.string().nullable().optional()
// MikroORM may serialize SQL date columns as either date-only or midnight ISO timestamps.
const date = z.union([z.iso.date(), z.iso.datetime()])
const optionalNullableDate = date.nullable().optional()

const LOAN_TYPES = ['AUTO_LOAN', 'MORTGAGE', 'OTHER', 'PERSONAL_LOAN', 'STUDENT_LOAN'] as const
// Write side: the request bodies only ever carry a type this build knows.
export const loanTypeSchema = z.enum(LOAN_TYPES)
// Read side: values this build doesn't know fall back instead of failing the whole loan list. A new
// loan type reads as 'OTHER' (the edit form only sends `type` when the user changes it, so the
// fallback is never written back); the rest read as 'UNKNOWN' and render as "unavailable".
const loanTypeResponseSchema = tolerantEnum(LOAN_TYPES, 'OTHER')
const loanStatusSchema = tolerantEnum(['ACTIVE', 'CLOSED', 'PAID_OFF'], 'UNKNOWN')
const loanPaymentFrequencySchema = tolerantEnum(['MONTHLY'], 'UNKNOWN')
const loanRateTypeSchema = tolerantEnum(['FIXED', 'UNKNOWN', 'VARIABLE'], 'UNKNOWN')
const loanAllocationSourceSchema = tolerantEnum(['AMORTIZATION_ESTIMATE', 'AUTO_MATCHED', 'MANUAL'], 'UNKNOWN')

/**
 * The manual asset (a home, a car) the loan is secured against, as the API summarises it on the
 * loan. `value` is today's value in the asset's own `currency`, null once the asset is archived.
 * An API from before secured assets sends no field at all; that reads as "not linked".
 */
export const loanSecuredAssetSchema = z.object({
  key: positiveSafeId,
  name: z.string().min(1),
  currency: z.string().regex(/^[A-Z]{3}$/),
  value: finiteMoney.nullable(),
})

const amortizationSchema = z.enum(['FRENCH', 'CONSTANT_PRINCIPAL'])
const rateTypeSchema = z.enum(['FIXED', 'VARIABLE', 'UNKNOWN'])
export type AmortizationMethod = z.infer<typeof amortizationSchema>
export type LoanRateType = z.infer<typeof rateTypeSchema>

export const loanSchema = z.object({
  amortizationMethod: amortizationSchema.optional().catch(undefined),
  annualInterestRateBps: z.number().int().min(0).max(10_000).nullable().optional(),
  initialAnnualInterestRateBps: z.number().int().min(0).max(10_000).nullable().optional(),
  loanKey: positiveSafeId,
  currency: z.object({
    code: z.string().regex(/^[A-Z]{3}$/),
    currencyKey: positiveSafeId,
  }),
  includeInNetWorth: z.boolean(),
  maturityDate: optionalNullableDate,
  name: z.string().min(1),
  nextPaymentDate: z.iso.datetime().nullable(),
  notes: optionalNullableString,
  openingBalanceDate: date,
  openingPrincipalBalance: finiteMoney,
  originalPrincipal: optionalNullableMoney,
  outstandingPrincipal: finiteMoney,
  paymentDayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  paymentFrequency: loanPaymentFrequencySchema,
  progressBasis: tolerantEnum(['OPENING_BALANCE', 'ORIGINAL_PRINCIPAL'], 'UNKNOWN'),
  progressPercentage: z.number().finite(),
  providerName: optionalNullableString,
  rateType: loanRateTypeSchema,
  regularPaymentAmount: optionalNullableMoney,
  remainingTermMonthsEstimated: z.number().int().finite().nullable(),
  securedAsset: loanSecuredAssetSchema.nullable().default(null),
  status: loanStatusSchema,
  termMonths: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
  type: loanTypeResponseSchema,
})

export const loansResponseSchema = z.object({ loans: z.array(loanSchema) })
export const loanResponseSchema = z.object({ loan: loanSchema })

// The API's amortization schedule supports at most 100 years.
export const MAX_LOAN_TERM_MONTHS = 1200

// Keep currency out of PATCH. Changing the currency of a loan with recorded
// history is not a safe relabel. Maturity is derived from the opening date and term.
const loanEditableFieldsSchema = z.object({
  amortizationMethod: amortizationSchema.optional(),
  originalPrincipal: finiteMoney.positive().optional(),
  rateType: rateTypeSchema.optional(),
  // Basis points, matching `loanSchema` above — the previous 0..100 bound
  // silently described a percentage and disagreed with what the API returns.
  annualInterestRateBps: z.number().int().min(0).max(10_000).optional(),
  includeInNetWorth: z.boolean().optional(),
  maturityDate: z.iso.date().optional(),
  name: z.string().min(1).max(255).optional(),
  notes: z.string().max(10_000).optional(),
  openingBalanceDate: date.optional(),
  openingPrincipalBalance: finiteMoney.refine((value) => value > 0).optional(),
  paymentDayOfMonth: z.number().int().min(1).max(31).optional(),
  providerName: z.string().max(255).optional(),
  regularPaymentAmount: finiteMoney.refine((value) => value > 0).optional(),
  // The manual asset the loan is secured against; on PATCH, null unlinks it and leaving it out
  // keeps the link as it is.
  securedAssetKey: positiveSafeId.nullable().optional(),
  termMonths: z.number().int().positive().max(MAX_LOAN_TERM_MONTHS).optional(),
  type: loanTypeSchema.optional(),
})

const validOriginal = ({ originalPrincipal, openingPrincipalBalance }: { originalPrincipal?: number; openingPrincipalBalance?: number }) =>
  originalPrincipal == null || openingPrincipalBalance == null || originalPrincipal >= openingPrincipalBalance

export const loanWriteSchema = loanEditableFieldsSchema
  // Reopening a closed or paid-off loan is the one status change either app offers.
  .extend({ status: z.literal('ACTIVE').optional() })
  .strict()
  .refine(validOriginal, { path: ['originalPrincipal'] })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one writable loan field is required.' })

export type LoanWrite = z.input<typeof loanWriteSchema>

export const loanCreateWriteSchema = loanEditableFieldsSchema
  .extend({
    currencyKey: positiveSafeId,
    includeInNetWorth: z.boolean(),
    name: z.string().min(1).max(255),
    openingBalanceDate: date,
    openingPrincipalBalance: finiteMoney.refine((value) => value > 0),
    type: loanTypeSchema,
  })
  .strict()
  .refine(validOriginal, { path: ['originalPrincipal'] })

export type LoanCreateWrite = z.input<typeof loanCreateWriteSchema>

const loanRepaymentTransactionSchema = z.object({
  description: optionalNullableString,
  merchantName: optionalNullableString,
  settlementAmount: optionalNullableMoney,
  transactionDate: z.iso.datetime().nullable().optional(),
  transactionKey: positiveSafeId,
})

export const loanRepaymentSchema = z.object({
  allocationSource: loanAllocationSourceSchema,
  loanRepaymentLinkKey: positiveSafeId,
  feeAmount: finiteMoney,
  interestAmount: finiteMoney,
  maximumPaymentAmount: optionalNullableMoney,
  needsReview: z.boolean(),
  notes: optionalNullableString,
  paymentDate: date,
  principalAmount: finiteMoney,
  totalPaymentAmount: finiteMoney,
  transaction: loanRepaymentTransactionSchema,
})

export const loanRepaymentsResponseSchema = z.object({ repayments: z.array(loanRepaymentSchema) })

const loanProjectionPointSchema = z.object({
  baselineBalance: finiteMoney,
  date: z.iso.datetime(),
  month: z.number().int().nonnegative(),
  withExtraBalance: finiteMoney,
})

export const loanProjectionSchema = z.object({
  aheadOrBehindMonths: z.number().int().nullable(),
  contractInterest: finiteMoney,
  contractMonths: z.number().int().nonnegative(),
  interestSaved: finiteMoney,
  months: z.number().int().nonnegative().nullable(),
  monthsSaved: z.number().int().nonnegative(),
  payoffDate: z.iso.date().nullable(),
  paysOff: z.boolean(),
  reason: z.string().nullable(),
  series: z.array(loanProjectionPointSchema),
  totalInterest: finiteMoney,
})

export const loanProjectionResponseSchema = z.object({ projection: loanProjectionSchema })

export type LoanProjectionDto = z.infer<typeof loanProjectionSchema>

export const loanRepaymentAllocationSchema = z.object({
  feeAmount: z.number().finite().nonnegative(),
  interestAmount: z.number().finite().nonnegative(),
  principalAmount: z.number().finite().positive(),
  totalPaymentAmount: z.number().finite().positive(),
}).strict().superRefine((value, context) => {
  if (!repaymentComponentsMatchTotal(value)) {
    context.addIssue({ code: 'custom', message: 'Allocation components must reconcile to the total.', path: ['totalPaymentAmount'] })
  }
})

const suggestedAllocationSchema = z.object({
  feeAmount: z.number().finite().nonnegative(),
  interestAmount: z.number().finite().nonnegative(),
  principalAmount: z.number().finite().nonnegative(),
  totalPaymentAmount: z.number().finite().positive(),
  needsReview: z.boolean(),
  negativeAmortization: z.boolean(),
}).superRefine((value, context) => {
  const componentTotal = +(value.principalAmount + value.interestAmount + value.feeAmount).toFixed(2)
  if (Math.abs(componentTotal - value.totalPaymentAmount) > 0.01) context.addIssue({ code: 'custom', message: 'Suggested allocation does not reconcile.', path: ['totalPaymentAmount'] })
})

export const loanRepaymentCandidateSchema = z.object({
  amount: z.number().finite().positive(),
  candidateScore: z.number().finite(),
  confidence: tolerantEnum(['HIGH', 'LOW', 'MEDIUM'], 'UNKNOWN'),
  maximumPaymentAmount: optionalNullableMoney,
  outstandingPrincipal: z.number().finite(),
  reasons: z.array(z.string()),
  suggestedAllocation: suggestedAllocationSchema.nullable(),
  transaction: loanRepaymentTransactionSchema.extend({
    accountName: optionalNullableString,
    currencyCode: z.string().regex(/^[A-Z]{3}$/).nullable().optional().catch(null),
  }),
})

export const loanRepaymentCandidatesResponseSchema = z.object({
  candidates: z.array(loanRepaymentCandidateSchema),
})

// Linking and editing a repayment answer it as the repayment list shows it.
export const loanRepaymentMutationResponseSchema = z.object({ repayment: loanRepaymentSchema })

export type LoanType = z.infer<typeof loanTypeSchema>
export type LoanDto = z.infer<typeof loanSchema>
export type LoanSecuredAssetDto = z.infer<typeof loanSecuredAssetSchema>
export type LoanRepaymentDto = z.infer<typeof loanRepaymentSchema>
export type LoanRepaymentCandidateDto = z.infer<typeof loanRepaymentCandidateSchema>
export type LoanRepaymentAllocation = z.infer<typeof loanRepaymentAllocationSchema>

export const loansEndpoint = readEndpoint({ method: 'GET', path: '/v1/loan', schema: loansResponseSchema })

// Web's `useLoanOverview` (GET /v1/loan/overview): the Loans page's headline totals, already
// converted into the user's currency by the API.
export const loanOverviewResponseSchema = z.object({
  overview: z.object({
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    interestFeesThisMonth: finiteMoney,
    monthlyRepaymentTotal: finiteMoney,
    netWorthImpact: finiteMoney,
    repaymentsNeedingReviewCount: z.number().int().nonnegative(),
    totalOutstandingDebt: finiteMoney,
    totalOutstandingAmount: finiteMoney.optional(),
    unconvertedLoanCount: z.number().int().nonnegative().optional(),
  }),
})

export type LoanOverviewDto = z.infer<typeof loanOverviewResponseSchema>['overview']

export const loanOverviewEndpoint = readEndpoint({ method: 'GET', path: '/v1/loan/overview', schema: loanOverviewResponseSchema })

export const loanCreateEndpoint = keyedWriteEndpoint({ method: 'POST', path: '/v1/loan', schema: loanResponseSchema, successStatuses: [201] })

export const isValidLoanId = (value: number): boolean => Number.isSafeInteger(value) && value > 0

export function parseLoanId(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null
  const parsed = Number(value)
  return isValidLoanId(parsed) ? parsed : null
}

export function createLoanEndpoint(loanId: number) {
  if (!isValidLoanId(loanId)) throw new Error('A positive safe loan id is required.')
  return readEndpoint({ method: 'GET', path: `/v1/loan/${loanId}`, schema: loanResponseSchema })
}

export function createLoanWriteEndpoint(loanId: number) {
  if (!isValidLoanId(loanId)) throw new Error('A positive safe loan id is required.')
  return writeEndpoint({ method: 'PATCH', path: `/v1/loan/${loanId}`, schema: loanResponseSchema })
}

export function createLoanRepaymentsEndpoint(loanId: number) {
  if (!isValidLoanId(loanId)) throw new Error('A positive safe loan id is required.')
  return readEndpoint({ method: 'GET', path: `/v1/loan/${loanId}/repayments`, schema: loanRepaymentsResponseSchema })
}

export function createLoanProjectionEndpoint(loanId: number, extra?: number) {
  if (!isValidLoanId(loanId)) throw new Error('A positive safe loan id is required.')
  const query = extra !== undefined && extra > 0 ? `?extra=${extra}` : ''
  return readEndpoint({ method: 'GET', path: `/v1/loan/${loanId}/projection${query}`, schema: loanProjectionResponseSchema })
}

export function createLoanRepaymentCandidatesEndpoint(loanId: number) {
  if (!isValidLoanId(loanId)) throw new Error('A positive safe loan id is required.')
  return readEndpoint({ method: 'GET', path: `/v1/loan/${loanId}/repayment-candidates?includeUnpriced=true`, schema: loanRepaymentCandidatesResponseSchema })
}

export function createLinkLoanRepaymentEndpoint(loanId: number, transactionKey: number) {
  if (!isValidLoanId(loanId) || !positiveSafeId.safeParse(transactionKey).success) throw new Error('Positive persisted loan and transaction ids are required.')
  return writeEndpoint({ method: 'POST', path: `/v1/loan/${loanId}/repayments/link?transactionKey=${transactionKey}`, schema: loanRepaymentMutationResponseSchema, successStatuses: [201] })
}

export function createUpdateLoanRepaymentEndpoint(loanId: number, repaymentLinkId: number) {
  if (!isValidLoanId(loanId) || !positiveSafeId.safeParse(repaymentLinkId).success) throw new Error('Positive persisted loan and repayment ids are required.')
  return writeEndpoint({ method: 'PATCH', path: `/v1/loan/${loanId}/repayments/${repaymentLinkId}`, schema: loanRepaymentMutationResponseSchema, successStatuses: [200] })
}

export function createDeleteLoanRepaymentEndpoint(loanId: number, repaymentLinkId: number) {
  if (!isValidLoanId(loanId) || !positiveSafeId.safeParse(repaymentLinkId).success) throw new Error('Positive persisted loan and repayment ids are required.')
  return writeEndpoint({ method: 'DELETE', path: `/v1/loan/${loanId}/repayments/${repaymentLinkId}`, schema: z.undefined(), successStatuses: [204] })
}
