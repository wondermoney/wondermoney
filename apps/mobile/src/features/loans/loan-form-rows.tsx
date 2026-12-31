import { MAX_LOAN_TERM_MONTHS } from './loans-contract'

export function validPaymentDay(value: string) {
  return /^(0?[1-9]|[12]\d|3[01])$/.test(value.trim())
}

/** Web adds whole months to the opening date, clamping to the target month's last day. */
export function loanMaturityDate(openingBalanceDate: string, termMonths: number | null | undefined) {
  if (!termMonths || !Number.isInteger(termMonths) || termMonths < 1 || termMonths > MAX_LOAN_TERM_MONTHS) return undefined
  const date = new Date(openingBalanceDate)
  if (Number.isNaN(date.getTime())) return undefined
  const day = date.getUTCDate()
  date.setUTCMonth(date.getUTCMonth() + termMonths + 1, 0)
  date.setUTCDate(Math.min(day, date.getUTCDate()))
  return date.toISOString().slice(0, 10)
}

const positiveNumber = (raw: string) => { const value = Number(raw); return raw !== '' && Number.isFinite(value) && value > 0 }

/**
 * Which of a loan's typed numbers are entered and wrong. An empty field is
 * never wrong here: the required ones keep the ✓ disabled instead, and the
 * optional ones are simply left out.
 */
export function loanNumberErrors(fields: Readonly<{ openingPrincipalBalance: string; regularPaymentAmount: string; annualInterestRateBps: string; termMonths: string }>) {
  const principal = fields.openingPrincipalBalance.trim()
  const installment = fields.regularPaymentAmount.trim()
  const rate = fields.annualInterestRateBps.trim()
  const term = fields.termMonths.trim()
  const rateValue = Number(rate)
  const termValue = Number(term)
  return {
    principal: principal !== '' && !positiveNumber(principal),
    installment: installment !== '' && !positiveNumber(installment),
    rate: rate !== '' && !(Number.isFinite(rateValue) && rateValue >= 0 && rateValue <= 100),
    term: term !== '' && !(Number.isSafeInteger(termValue) && termValue > 0 && termValue <= MAX_LOAN_TERM_MONTHS),
  }
}
