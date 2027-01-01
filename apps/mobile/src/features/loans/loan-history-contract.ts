import { z } from 'zod'

import { keyedWriteEndpoint, readEndpoint } from '@/lib/api/runtime-schema'

import { isValidLoanId } from './loans-contract'

export const adjustmentTypes = ['BALANCE_CORRECTION', 'FEE', 'CAPITALIZED_INTEREST', 'PRINCIPAL_INCREASE', 'PRINCIPAL_DECREASE', 'WRITE_OFF'] as const
const adjustment = z.object({
  type: z.enum(adjustmentTypes),
  amount: z.number().finite().nonnegative(),
  effectiveDate: z.iso.date(),
  reason: z.string().max(1000).nullable().optional(),
})
export const loanAdjustmentWriteSchema = adjustment.strict().refine(
  ({ type, amount }) => type === 'BALANCE_CORRECTION' || amount > 0,
)
export const loanRateWriteSchema = z.object({
  effectiveDate: z.iso.date(),
  annualInterestRateBps: z.number().int().min(0).max(10_000),
}).strict()
export type LoanAdjustmentWrite = z.infer<typeof loanAdjustmentWriteSchema>
export type LoanRateWrite = z.infer<typeof loanRateWriteSchema>

const date = z.union([z.iso.datetime(), z.iso.date()])
const id = z.number().int().positive()
const adjustmentRow = adjustment.extend({ loanAdjustmentKey: id, effectiveDate: date })
const rateRow = loanRateWriteSchema.extend({ loanRatePeriodKey: id, effectiveDate: date }).strip()
const schedule = z.object({
  rows: z.array(z.object({
    number: id, date, paid: z.boolean(), payment: z.number().finite(),
    principal: z.number().finite(), interest: z.number().finite(), endingBalance: z.number().finite(),
  })),
  totalInterest: z.number().finite(),
  totalPaid: z.number().finite(),
})

export function loanHistoryEndpoints(loanId: number) {
  if (!isValidLoanId(loanId)) throw new Error('A positive safe loan id is required.')
  const base = `/v1/loan/${loanId}`
  return {
    schedule: readEndpoint({ method: 'GET', path: `${base}/schedule`, schema: z.object({ schedule }) }),
    rates: readEndpoint({ method: 'GET', path: `${base}/rate-periods`, schema: z.object({ ratePeriods: z.array(rateRow) }) }),
    adjustments: readEndpoint({ method: 'GET', path: `${base}/adjustments`, schema: z.object({ adjustments: z.array(adjustmentRow) }) }),
    addRate: keyedWriteEndpoint({ method: 'POST', path: `${base}/rate-periods`, schema: z.object({ ratePeriod: rateRow }), successStatuses: [201] }),
    addAdjustment: keyedWriteEndpoint({ method: 'POST', path: `${base}/adjustments`, schema: z.object({ adjustment: adjustmentRow }), successStatuses: [201] }),
  }
}
