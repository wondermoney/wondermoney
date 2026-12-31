/**
 * This oracle owns how sure the app is that a transaction is a loan's repayment: the confidence, score
 * and reasons that `scoreLoanRepaymentCandidate` returns.
 *
 * ```ts
 * const payment = { amount: 500, candidateAmount: -500, loanMerchantName: 'Wonder Bank', merchantName: 'WONDER   BANK',
 *   paymentDayOfMonth: 31, transactionDate: new Date('2026-02-28') }
 * scoreLoanRepaymentCandidate(payment)
 * // → { confidence: 'HIGH', reasons: ['amount_match', 'merchant_match', 'date_match'], score: 95 }
 * scoreLoanRepaymentCandidate({ ...payment, transactionDate: new Date('2024-02-26') })
 * // → { confidence: 'MEDIUM', reasons: ['amount_match', 'merchant_match'], score: 80 }: three days before leap day
 * scoreLoanRepaymentCandidate({ amount: 100.5, candidateAmount: 102.51 }).reasons // → ['amount_match']: exactly 2% more
 * scoreLoanRepaymentCandidate({ amount: 100.5, candidateAmount: 102.5101 }).reasons // → ['amount_mismatch']
 * scoreLoanRepaymentCandidate({ ...payment, amount: undefined }).confidence // → 'LOW': nothing to compare the amount with
 * scoreLoanRepaymentCandidate({ ...payment, transactionDirection: 'INFLOW' }).score // → 0
 * ```
 *
 * A payment due on the 31st and posted on 28 February is on time, not three days early. Subtracting day
 * numbers gets that wrong, and 1 March too.
 *
 * The law:
 *
 * - Evidence by decimal tolerance and real dates. For every outflow, the amount matches within the larger
 *   of one currency unit and two percent of the expected payment, inclusive, and the date matches within
 *   two days of a valid monthly due date. Confidence reflects the documented evidence for amount, date,
 *   lender and recurrence: "Track Repayments" and `loan-repayment-matching.service.test.ts`.
 *
 * Without a matching amount the confidence stays low, whatever else agrees. High confidence also needs
 * the lender, with the date or a monthly pattern.
 *
 * The model compares integer ledger units and looks up each calendar day within two days of the posting.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { type LoanRepaymentCandidateScore, scoreLoanRepaymentCandidate } from '../loan-repayment-matching.service';

interface Candidate {
  candidate: null | number;
  direction: 'INFLOW' | 'OUTFLOW' | null;
  expected: null | number;
  lender: null | string;
  merchant: null | string;
  paymentDay: null | number;
  posted: Day | null;
  recurring: boolean;
}

interface Day {
  day: number;
  month: number;
  year: number;
}

const EVIDENCE = 'confidence reflects the amount, lender and real calendar dates';
const UNIT = 10_000;
const merchantNames = ['', 'Wonder Bank', 'WONDER   BANK', 'Other Bank'] as const;
const candidate = (patch: Partial<Candidate> = {}): Candidate => ({
  candidate: 5_000_000,
  direction: 'OUTFLOW',
  expected: 5_000_000,
  lender: 'Wonder Bank',
  merchant: 'WONDER   BANK',
  paymentDay: 31,
  posted: { day: 28, month: 1, year: 2026 },
  recurring: false,
  ...patch,
});

function amountMatches({ candidate, expected }: Candidate): boolean | null {
  if (expected === null) return null;
  const magnitude = Math.abs(expected);
  const difference = Math.abs(Math.abs(candidate ?? expected) - magnitude);
  return difference * 50 <= Math.max(UNIT * 50, magnitude);
}

function calendarMatch({ paymentDay, posted }: Candidate): boolean {
  if (paymentDay === null || posted === null) return false;
  // Look at each calendar day within two days of the posting. A due date at month end
  // is the last day if the contracted day does not exist in that month.
  return [-2, -1, 0, 1, 2].some((offset) => {
    const date = new Date(Date.UTC(posted.year, posted.month, posted.day + offset));
    const day = date.getUTCDate();
    const tomorrow = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), day + 1));
    return day === paymentDay || (day < paymentDay && tomorrow.getUTCDate() === 1);
  });
}

const normalize = (name: string) => name.toLowerCase().trim().split(/\s+/).join(' ');

oracleProperty<Candidate, LoanRepaymentCandidateScore>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'repayment confidence'
        ? { ...item, value: { confidence: 'MEDIUM', reasons: ['amount_match', 'merchant_match'], score: 80 } }
        : item),
      history: { constructed: 'February closes on the contractual payment day' },
      law: EVIDENCE,
      name: 'measures February as though it had 31 days',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'repayment confidence'
        ? { ...item, value: { confidence: 'HIGH', reasons: ['amount_match', 'merchant_match', 'date_match'], score: 95 } }
        : item),
      history: { constructed: 'the lender and date match but the loan payment is unknown' },
      law: EVIDENCE,
      name: 'counts a payment as matching itself',
    },
  ],
  check: (_candidate, seen, expected) =>
    differs('repayment confidence', EVIDENCE, seen.find((item) => item.checkpoint === 'repayment confidence')?.value, expected) ?? pass,
  driver: (input, observe) => {
    const { candidate, direction, expected, lender, merchant, paymentDay, posted, recurring } = input;
    try {
      observe('repayment confidence', scoreLoanRepaymentCandidate({
        amount: expected === null ? undefined : expected / UNIT,
        candidateAmount: candidate === null ? undefined : candidate / UNIT,
        loanMerchantName: lender ?? undefined,
        merchantName: merchant ?? undefined,
        paymentDayOfMonth: paymentDay ?? undefined,
        recurringPatternEvidence: recurring,
        transactionDate: posted ? new Date(Date.UTC(posted.year, posted.month, posted.day, 17)) : undefined,
        transactionDirection: direction ?? undefined,
      }));
    } catch (error) {
      observe('repayment confidence', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      candidate: fc.option(fc.integer({ max: 50_000_000, min: -50_000_000 })),
      direction: fc.option(fc.constantFrom('INFLOW', 'OUTFLOW')),
      expected: fc.option(fc.integer({ max: 50_000_000, min: -50_000_000 })),
      lender: fc.option(fc.constantFrom(...merchantNames)),
      merchant: fc.option(fc.constantFrom(...merchantNames)),
      paymentDay: fc.option(fc.integer({ max: 31, min: 1 })),
      posted: fc.option(fc.record({
        day: fc.integer({ max: 31, min: 1 }),
        month: fc.integer({ max: 11, min: 0 }),
        year: fc.integer({ max: 2030, min: 2023 }),
      }).filter(({ day, month, year }) => day <= new Date(Date.UTC(year, month + 1, 0)).getUTCDate())),
      recurring: fc.boolean(),
    }),
    constructed: [
      { build: () => candidate(), enters: ['amount match'], name: 'February closes on the contractual payment day' },
      { build: () => candidate({ posted: { day: 1, month: 2, year: 2026 } }), enters: ['amount match'], name: 'a March payment is one day after February due date' },
      { build: () => candidate({ posted: { day: 26, month: 1, year: 2024 } }), enters: ['amount match'], name: 'a payment three days before leap day falls outside the window' },
      { build: () => candidate({ posted: { day: 26, month: 1, year: 2026 } }), enters: ['amount match'], name: 'two days before the last day of February still matches' },
      { build: () => candidate({ paymentDay: 1, posted: { day: 30, month: 3, year: 2026 } }), enters: ['amount match'], name: 'April ends one day before the next first-of-month payment' },
      { build: () => candidate({ candidate: 1_025_100, expected: 1_005_000 }), enters: ['amount match'], name: 'an exact two percent deviation still matches' },
      { build: () => candidate({ candidate: 1_025_101, expected: 1_005_000 }), enters: ['amount mismatch'], name: 'one ledger unit beyond two percent misses' },
      { build: () => candidate({ candidate: -110_200, expected: 100_200 }), enters: ['amount match'], name: 'the minimum one-unit tolerance includes an exact difference' },
      { build: () => candidate({ candidate: 110_201, expected: -100_200, lender: null, merchant: null, paymentDay: null, posted: null }), enters: ['amount mismatch'], name: 'a mismatch with no other evidence scores zero' },
      { build: () => candidate({ recurring: true }), enters: ['amount match'], name: 'combined evidence cannot score above one hundred' },
      { build: () => candidate({ direction: 'INFLOW', recurring: true }), enters: ['inflow'], name: 'an incoming transaction cannot be a repayment candidate' },
      { build: () => candidate({ candidate: null, lender: 'Other Bank', paymentDay: null, posted: null, recurring: true }), enters: ['amount match'], name: 'recurrence without a payment day does not earn credit' },
      { build: () => candidate({ expected: null }), enters: ['amount unavailable'], name: 'the lender and date match but the loan payment is unknown' },
      { build: () => candidate({ expected: null, lender: null, paymentDay: null }), enters: ['amount unavailable'], name: 'no expected payment or other evidence scores zero' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['amount match', 'amount mismatch', 'amount unavailable', 'inflow'],
  },
  id: 'repayment confidence uses decimal amount tolerance and calendar dates',
  law: {
    authority: 'Track Repayments describes candidate confidence from amount, date and merchant evidence. loan-repayment-matching.service.test.ts covers the existing weights, inflow exclusion and cross-month date proximity. Loan schedules clamp the due day in shorter months.',
    limits: 'Four-decimal amounts supplied in one currency, UTC payment days and the existing confidence grades.',
    statement: 'For every outflow, amount evidence is inclusive at the larger of one currency unit and two percent of the expected payment. Date evidence is a posting within two days of a valid monthly due date. Confidence reflects the documented evidence for amount, date, lender and recurrence.',
  },
  model: (input) => {
    if (input.direction === 'INFLOW') return { confidence: 'LOW', reasons: ['inflow_ineligible'], score: 0 };
    const amount = amountMatches(input);
    const lender = input.lender && input.merchant ? normalize(input.lender) === normalize(input.merchant) : false;
    const date = calendarMatch(input);
    const recurring = input.recurring && input.paymentDay !== null;
    const raw = (amount === null ? 0 : amount ? 60 : -30) + (lender ? 20 : 0) + (date ? 15 : 0) + (recurring ? 10 : 0);
    return {
      confidence: !amount ? 'LOW' : lender && (date || recurring) ? 'HIGH' : 'MEDIUM',
      reasons: [
        ...(amount === null ? [] : [amount ? 'amount_match' : 'amount_mismatch']),
        ...(lender ? ['merchant_match'] : []),
        ...(date ? ['date_match'] : []),
        ...(recurring ? ['monthly_pattern'] : []),
      ],
      score: Math.min(100, Math.max(0, raw)),
    };
  },
  owns: ['src/services/loan/loan-repayment-matching.service.ts#scoreLoanRepaymentCandidate'],
  reached: (input) => {
    if (input.direction === 'INFLOW') return ['inflow'];
    const amount = amountMatches(input);
    return [amount === null ? 'amount unavailable' : amount ? 'amount match' : 'amount mismatch'];
  },
});
