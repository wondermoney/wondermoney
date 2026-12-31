import { type LoanProjectionState, loanTerm, type LoanTerm } from '@wondermoney/shared/loan-term'

import type { LoanDto, LoanProjectionDto, LoanRepaymentDto } from './loans-contract'

export type LoanViewModel = Readonly<{
  id: number
  name: string
  type: LoanDto['type']
  status: LoanDto['status']
  currencyCode: string
  outstanding: number
  openingBalance: number
  originalPrincipal: number | null
  regularPayment: number | null
  paymentFrequency: LoanDto['paymentFrequency']
  paymentDay: number | null
  annualRatePercent: number | null
  rateType: LoanDto['rateType']
  termMonths: number | null
  /** What is left to run, and what is wrong with a payment that doesn't clear the loan in that time (`loanTerm`). */
  remainingTerm: LoanTerm['remainingTerm']
  payoffBeyondContractMonths: LoanTerm['payoffBeyondContractMonths']
  paymentBelowInterest: LoanTerm['paymentBelowInterest']
  progressPercentage: number
  meterPercentage: number
  progressBasis: LoanDto['progressBasis']
  nextPaymentDate: string | null
  maturityDate: string | null
  openingBalanceDate: string
  providerName: string | null
  notes: string | null
  /** The name of the manual asset the loan is secured against, or null. */
  securedAssetName: string | null
}>

export type LoanProjectionViewModel = Readonly<{
  paysOff: boolean
  payoffDate: string | null
  /** Whole months sooner than the contract maturity; 0 when on schedule or behind. */
  monthsSaved: number
  /** Interest the contract would still charge minus the projected interest; 0 when not lower. */
  interestSaved: number
}>

export type LoanRepaymentViewModel = Readonly<{
  id: number
  paymentDate: string
  principal: number
  interest: number
  fee: number
  total: number
  maximumPaymentAmount?: number | null
  allocationSource: LoanRepaymentDto['allocationSource']
  needsReview: boolean
  notes: string | null
  transaction: Readonly<{
    id: number
    description: string | null
    merchantName: string | null
    settlementAmount: number | null
    date: string | null
  }>
}>

/** Without its projection, as in the list, a loan says nothing about its payment. */
export const mapLoan = (dto: LoanDto, projection: LoanProjectionState = 'loading', now: Date = new Date()): LoanViewModel => ({
  id: dto.loanKey,
  name: dto.name,
  type: dto.type,
  status: dto.status,
  currencyCode: dto.currency.code,
  outstanding: dto.outstandingPrincipal,
  openingBalance: dto.openingPrincipalBalance,
  originalPrincipal: dto.originalPrincipal ?? null,
  regularPayment: dto.regularPaymentAmount ?? null,
  paymentFrequency: dto.paymentFrequency,
  paymentDay: dto.paymentDayOfMonth ?? null,
  annualRatePercent: dto.annualInterestRateBps == null ? null : dto.annualInterestRateBps / 100,
  rateType: dto.rateType,
  termMonths: dto.termMonths ?? null,
  ...loanTerm(dto, projection, now),
  progressPercentage: dto.progressPercentage,
  meterPercentage: Math.min(100, Math.max(0, dto.progressPercentage)),
  progressBasis: dto.progressBasis,
  nextPaymentDate: dto.nextPaymentDate,
  maturityDate: dto.maturityDate ?? null,
  openingBalanceDate: dto.openingBalanceDate,
  providerName: dto.providerName ?? null,
  notes: dto.notes ?? null,
  securedAssetName: dto.securedAsset?.name ?? null,
})

export const mapLoans = (response: { loans: LoanDto[] }): LoanViewModel[] => response.loans.map((dto) => mapLoan(dto))

/**
 * Mobile has no extra-payment input, so the two savings figures compare the projection
 * with the contract: months sooner than maturity, and interest the contract would still
 * charge minus the projected interest. Both are 0 when the loan is on schedule or behind.
 */
export const mapLoanProjection = (dto: LoanProjectionDto): LoanProjectionViewModel => ({
  paysOff: dto.paysOff,
  payoffDate: dto.payoffDate,
  monthsSaved: dto.paysOff ? Math.max(0, dto.aheadOrBehindMonths ?? 0) : 0,
  interestSaved: dto.paysOff ? Math.max(0, +(dto.contractInterest - dto.totalInterest).toFixed(2)) : 0,
})

export const mapRepayments = (response: { repayments: LoanRepaymentDto[] }): LoanRepaymentViewModel[] => (
  response.repayments.map((dto) => ({
    id: dto.loanRepaymentLinkKey,
    paymentDate: dto.paymentDate,
    principal: dto.principalAmount,
    interest: dto.interestAmount,
    fee: dto.feeAmount,
    total: dto.totalPaymentAmount,
    maximumPaymentAmount: dto.maximumPaymentAmount,
    allocationSource: dto.allocationSource,
    needsReview: dto.needsReview,
    notes: dto.notes ?? null,
    transaction: {
      id: dto.transaction.transactionKey,
      description: dto.transaction.description ?? null,
      merchantName: dto.transaction.merchantName ?? null,
      settlementAmount: dto.transaction.settlementAmount ?? null,
      date: dto.transaction.transactionDate ?? null,
    },
  })).sort((a, b) => Date.parse(b.paymentDate) - Date.parse(a.paymentDate))
)

/**
 * Web's `loansProgress`: how much of the active loans is repaid, together. Null when they cannot
 * be added up, because a loan is in another currency than the page's totals.
 */
export function loansProgress(loans: readonly LoanViewModel[], currency: string | null): { borrowed: number; repaid: number; percent: number } | null {
  const active = loans.filter((loan) => loan.status === 'ACTIVE')
  if (active.some((loan) => loan.currencyCode !== currency)) return null
  const borrowed = active.reduce((sum, loan) => sum + (loan.originalPrincipal ?? loan.openingBalance), 0)
  const owed = active.reduce((sum, loan) => sum + loan.outstanding, 0)
  if (!(borrowed > 0)) return null
  // Interest or fees added to the balance can leave more owed than was borrowed.
  const repaid = Math.max(0, borrowed - owed)
  return { borrowed, repaid, percent: (repaid / borrowed) * 100 }
}
