import { z } from 'zod';

import {
  addMonthsClamped,
  isLoanDateInRange,
  isLoanTermWithinHorizon,
  MAX_LOAN_HORIZON_YEAR,
  MAX_LOAN_TERM_MONTHS,
  MIN_LOAN_YEAR,
} from '@service/loan/amortization-schedule';
import { validateRepaymentAllocation } from '@service/loan/loan-calculation.service';
import { LoanAdjustmentType, LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { finiteAmount, positiveIntId, validDate, viewerTimeZone } from '@validators/shared';

// Loan terms, rates and adjustments are stored as calendar days.
const loanCalendarDate = validDate.transform((value) => {
  const day = new Date(value);
  day.setUTCHours(0, 0, 0, 0);
  return day;
});

const loanDateSchema = loanCalendarDate.refine(isLoanDateInRange, {
  error: `Date must fall between ${MIN_LOAN_YEAR} and ${MAX_LOAN_HORIZON_YEAR}`,
});

const booleanLike = z.union([
  z.boolean(),
  z.string().toLowerCase().pipe(z.enum(['true', 'false'])).describe('The text "true" or "false", case-insensitive.'),
]).transform((value) => value === true || value === 'true');

const annualInterestRateBps = finiteAmount.pipe(z.number().int().min(0).max(10_000));

const baseLoanSchema = z.object({
  amortizationMethod: z.enum(LoanAmortizationMethod).optional(),
  annualInterestRateBps: annualInterestRateBps.optional(),
  currencyKey: positiveIntId,
  firstPaymentDate: loanDateSchema.optional(),
  includeInNetWorth: booleanLike.optional(),
  maturityDate: loanDateSchema.optional(),
  name: z.string().min(1).max(255),
  notes: z.string().max(10_000).optional(),
  openingBalanceDate: loanDateSchema,
  openingPrincipalBalance: finiteAmount.refine((value) => value > 0),
  originalPrincipal: finiteAmount.optional(),
  paymentDayOfMonth: finiteAmount.pipe(z.number().int().min(1).max(31)).optional(),
  paymentFrequency: z.enum(LoanPaymentFrequency).optional(),
  providerName: z.string().max(255).optional(),
  rateType: z.enum(LoanRateType).optional(),
  regularPaymentAmount: finiteAmount.refine((value) => value > 0).optional(),
  /** The household asset the loan finances; null unlinks it. */
  securedAssetKey: positiveIntId.nullable().optional(),
  status: z.enum(LoanStatus).optional(),
  termMonths: finiteAmount.pipe(z.number().int().positive().max(MAX_LOAN_TERM_MONTHS)).optional(),
  type: z.enum(LoanType),
});

function checkScheduleHorizon(
  data: {
    firstPaymentDate?: Date;
    openingBalanceDate?: Date;
    paymentDayOfMonth?: number;
    termMonths?: number;
  },
  ctx: z.RefinementCtx,
) {
  if (data.termMonths == null) return;
  const firstPaymentDate = data.firstPaymentDate
    ?? (data.openingBalanceDate
      ? addMonthsClamped(data.openingBalanceDate, 1, data.paymentDayOfMonth ?? data.openingBalanceDate.getUTCDate())
      : undefined);
  if (firstPaymentDate && !isLoanTermWithinHorizon(firstPaymentDate, data.termMonths)) {
    ctx.addIssue({
      code: 'custom',
      message: `Loan schedule must fall between ${MIN_LOAN_YEAR} and ${MAX_LOAN_HORIZON_YEAR}`,
      path: [data.firstPaymentDate ? 'firstPaymentDate' : 'termMonths'],
    });
  }
}

export const createLoanSchema = z.object({
  body: baseLoanSchema
    .extend({
      includeInNetWorth: booleanLike.optional().default(true),
    })
    .superRefine((data, ctx) => {
      if (data.originalPrincipal != null && data.originalPrincipal < data.openingPrincipalBalance) {
        ctx.addIssue({ code: 'custom', message: 'originalPrincipal must be greater than or equal to openingPrincipalBalance', path: ['originalPrincipal'] });
      }
      if (data.maturityDate && data.maturityDate <= data.openingBalanceDate) {
        ctx.addIssue({ code: 'custom', message: 'maturityDate must be after openingBalanceDate', path: ['maturityDate'] });
      }
      checkScheduleHorizon(data, ctx);
    }),
});

export const updateLoanSchema = z.object({
  body: baseLoanSchema
    .partial()
    .superRefine((data, ctx) => {
      if (data.originalPrincipal != null && data.openingPrincipalBalance != null && data.originalPrincipal < data.openingPrincipalBalance) {
        ctx.addIssue({ code: 'custom', message: 'originalPrincipal must be greater than or equal to openingPrincipalBalance', path: ['originalPrincipal'] });
      }
      if (data.maturityDate && data.openingBalanceDate && data.maturityDate <= data.openingBalanceDate) {
        ctx.addIssue({ code: 'custom', message: 'maturityDate must be after openingBalanceDate', path: ['maturityDate'] });
      }
      checkScheduleHorizon(data, ctx);
    }),
  params: z.object({
    loanId: positiveIntId,
  }),
});

export const loanIdParamSchema = z.object({
  params: z.object({
    loanId: positiveIntId,
  }),
});

/** On any loan request: the calendar its repayments' days are read on (`repaymentLedgerDay`). UTC days without it, as app versions that send none expect. */
export const loanViewerSchema = z.object({ query: z.object({ timezone: viewerTimeZone }) });
/** {@link loanIdParamSchema} with it, as one loan's request is documented. */
export const loanRequestSchema = loanIdParamSchema.extend(loanViewerSchema.shape);

const adjustmentTypeSchema = z.enum(LoanAdjustmentType);
const adjustmentShape = z.object({
  amount: finiteAmount,
  effectiveDate: loanCalendarDate,
  reason: z.string().max(1000).nullable().optional(),
  type: adjustmentTypeSchema,
});
const adjustmentFields = adjustmentShape.superRefine((input, ctx) => {
  if (input.type === LoanAdjustmentType.BALANCE_CORRECTION ? input.amount < 0 : input.amount <= 0) {
    ctx.addIssue({ code: 'custom', message: input.type === LoanAdjustmentType.BALANCE_CORRECTION ? 'Balance correction must be nonnegative' : 'Amount must be greater than zero', path: ['amount'] });
  }
});

export const loanAdjustmentListSchema = loanIdParamSchema;
export const createLoanAdjustmentSchema = z.object({ body: adjustmentFields, params: loanIdParamSchema.shape.params });
export const updateLoanAdjustmentSchema = z.object({
  body: adjustmentShape.partial().superRefine((input, ctx) => {
    if (input.type === LoanAdjustmentType.BALANCE_CORRECTION && input.amount != null && input.amount < 0) ctx.addIssue({ code: 'custom', message: 'Balance correction must be nonnegative', path: ['amount'] });
    if (input.type != null && input.type !== LoanAdjustmentType.BALANCE_CORRECTION && input.amount != null && input.amount <= 0) ctx.addIssue({ code: 'custom', message: 'Amount must be greater than zero', path: ['amount'] });
  }),
  params: z.object({ adjustmentId: positiveIntId, loanId: positiveIntId }),
});
export const deleteLoanAdjustmentSchema = z.object({ params: z.object({ adjustmentId: positiveIntId, loanId: positiveIntId }) });

const ratePeriodFields = z.object({
  annualInterestRateBps,
  effectiveDate: loanCalendarDate,
});
export const loanRatePeriodsSchema = loanIdParamSchema;
export const createLoanRatePeriodSchema = z.object({ body: ratePeriodFields, params: loanIdParamSchema.shape.params });
export const updateLoanRatePeriodSchema = z.object({ body: ratePeriodFields.partial(), params: z.object({ loanId: positiveIntId, ratePeriodId: positiveIntId }) });
export const deleteLoanRatePeriodSchema = z.object({ params: z.object({ loanId: positiveIntId, ratePeriodId: positiveIntId }) });

export const loanProjectionSchema = z.object({
  params: z.object({
    loanId: positiveIntId,
  }),
  query: z.object({
    extra: finiteAmount.refine((value) => value >= 0).optional().default(0),
    frequency: z.enum(['monthly', 'one-off']).optional().default('monthly'),
    startDate: validDate.optional(),
    timezone: viewerTimeZone,
  }),
});

const repaymentAllocationSchema = z.object({
  feeAmount: finiteAmount.refine((value) => value >= 0),
  interestAmount: finiteAmount.refine((value) => value >= 0),
  principalAmount: finiteAmount.refine((value) => value > 0),
  totalPaymentAmount: finiteAmount.refine((value) => value > 0),
});

const repaymentFilterInstant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const repaymentFilterStart = z.union([z.iso.date().transform((value) => new Date(value)), repaymentFilterInstant]);
const repaymentFilterEnd = z.union([
  z.iso.date().transform((value) => new Date(`${value}T23:59:59.999Z`)),
  repaymentFilterInstant,
]);

export const repaymentCandidatesSchema = z.object({
  params: z.object({
    loanId: positiveIntId,
  }),
  query: z.object({
    accountKey: positiveIntId.optional().describe('A positive integer account ID.'),
    amount: finiteAmount.pipe(z.number().positive()).optional().describe('A positive decimal amount.'),
    endDate: repaymentFilterEnd.optional().describe('Inclusive end time. A date without a time includes the entire UTC day.'),
    includeUnpriced: booleanLike.optional().describe('Include foreign-currency payments without a loan-currency estimate. Their suggested allocation is null.'),
    search: z.string().min(1).optional(),
    startDate: repaymentFilterStart.optional().describe('Inclusive start time. A date without a time starts at UTC midnight.'),
    timezone: viewerTimeZone,
  }).refine(({ endDate, startDate }) => !startDate || !endDate || startDate <= endDate, {
    error: 'End date must be on or after start date',
    path: ['endDate'],
  }),
});

export const linkLoanRepaymentSchema = z.object({
  body: repaymentAllocationSchema.superRefine((data, ctx) => {
    const validation = validateRepaymentAllocation(data);
    if (!validation.valid) {
      ctx.addIssue({ code: 'custom', message: validation.reason, path: ['totalPaymentAmount'] });
    }
  }),
  params: z.object({
    loanId: z.coerce.number().int().positive(),
  }),
  query: z.object({
    transactionKey: positiveIntId,
  }),
});

export const updateLoanRepaymentSchema = z.object({
  body: repaymentAllocationSchema.partial().superRefine((data, ctx) => {
    if (data.principalAmount == null || data.totalPaymentAmount == null || data.interestAmount == null || data.feeAmount == null) return;
    const validation = validateRepaymentAllocation({
      feeAmount: data.feeAmount,
      interestAmount: data.interestAmount,
      principalAmount: data.principalAmount,
      totalPaymentAmount: data.totalPaymentAmount,
    });
    if (!validation.valid) {
      ctx.addIssue({ code: 'custom', message: validation.reason, path: ['totalPaymentAmount'] });
    }
  }),
  params: z.object({
    loanId: positiveIntId,
    repaymentLinkId: positiveIntId,
  }),
});

export const deleteLoanRepaymentSchema = z.object({
  params: z.object({
    loanId: positiveIntId,
    repaymentLinkId: positiveIntId,
  }),
});
