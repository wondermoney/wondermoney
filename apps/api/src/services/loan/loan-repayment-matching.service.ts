import { big } from '@utils/money';

import { addMonthsClamped } from './amortization-schedule';

const TWO_DAYS_MS = 2 * 86_400_000;

export interface LoanRepaymentCandidateInput {
  /** The loan's expected payment, when it is available in the candidate's currency. */
  amount?: number;
  candidateAmount?: number;
  loanMerchantName?: string;
  merchantName?: string;
  paymentDayOfMonth?: number;
  recurringPatternEvidence?: boolean;
  transactionDate?: Date;
  transactionDirection?: LoanRepaymentDirection;
}
export interface LoanRepaymentCandidateScore {
  confidence: LoanRepaymentConfidence;
  reasons: string[];
  score: number;
}

export type LoanRepaymentConfidence = 'HIGH' | 'LOW' | 'MEDIUM';

export type LoanRepaymentDirection = 'INFLOW' | 'OUTFLOW';

export function scoreLoanRepaymentCandidate(input: LoanRepaymentCandidateInput): LoanRepaymentCandidateScore {
  if (input.transactionDirection === 'INFLOW') {
    return { confidence: 'LOW', reasons: ['inflow_ineligible'], score: 0 };
  }

  const reasons: string[] = [];
  let score = 0;
  let amountMatch = false;
  if (input.amount !== undefined) {
    const expectedAmount = big(input.amount).abs();
    const candidateAmount = big(input.candidateAmount ?? input.amount).abs();
    const relativeTolerance = expectedAmount.times('0.02');
    amountMatch = candidateAmount.minus(expectedAmount).abs().lte(relativeTolerance.gt(1) ? relativeTolerance : 1);
    if (amountMatch) {
      score += 60;
      reasons.push('amount_match');
    } else {
      score -= 30;
      reasons.push('amount_mismatch');
    }
  }
  const merchantMatch = Boolean(input.loanMerchantName && input.merchantName && normalize(input.loanMerchantName) === normalize(input.merchantName));
  const dateMatch = Boolean(input.transactionDate && input.paymentDayOfMonth != null && isNearLoanPaymentDay(input.transactionDate, input.paymentDayOfMonth));
  const monthlyPatternMatch = Boolean(input.recurringPatternEvidence && input.paymentDayOfMonth != null);

  if (merchantMatch) {
    score += 20;
    reasons.push('merchant_match');
  }

  if (dateMatch) {
    score += 15;
    reasons.push('date_match');
  }

  if (monthlyPatternMatch) {
    score += 10;
    reasons.push('monthly_pattern');
  }

  score = Math.max(0, Math.min(100, score));
  const confidence: LoanRepaymentConfidence = amountMatch && merchantMatch && (dateMatch || monthlyPatternMatch) ? 'HIGH' : amountMatch ? 'MEDIUM' : 'LOW';
  return { confidence, reasons, score };
}

function isNearLoanPaymentDay(transactionDate: Date, paymentDayOfMonth: number): boolean {
  const postingDay = Date.UTC(transactionDate.getUTCFullYear(), transactionDate.getUTCMonth(), transactionDate.getUTCDate());
  return [0, -1, 1].some((monthOffset) => {
    const due = addMonthsClamped(transactionDate, monthOffset, paymentDayOfMonth);
    return Math.abs(due.getTime() - postingDay) <= TWO_DAYS_MS;
  });
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}
