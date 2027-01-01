import type { EntityManager, FilterQuery, RequiredEntityData } from '@mikro-orm/core';
import { LoadStrategy, LockMode, QueryOrder, raw, UniqueConstraintViolationException } from '@mikro-orm/core';
import type { Request, Response } from 'express';

import { DI } from '@app/app';
import type { TenantContext } from '@app/database/filters/tenant-filter';
import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { escapeLike } from '@app/database/sql';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { Currency } from '@entity/Currency';
import { ExpenseGroupSettlement } from '@entity/ExpenseGroupSettlement';
import { Loan } from '@entity/Loan';
import { LoanAdjustment } from '@entity/LoanAdjustment';
import { LoanRatePeriod } from '@entity/LoanRatePeriod';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { accountActor, assertTransactionWritable, onlyWritableTransactions } from '@service/account/account-access';
import { convertAtLatestRate, loadRateTable, rateScope } from '@service/currency/exchange-rate';
import { liveGroupSettlementSql, liveSplitLineSql } from '@service/expense-group/expense-group-sql';
import {
  addMonthsClamped,
  buildAmortizationSchedule,
  isLoanTermWithinHorizon,
  isValidLoanTerm,
  MAX_LOAN_HORIZON_YEAR,
  MIN_LOAN_YEAR,
  scheduledLoanPaymentDate,
} from '@service/loan/amortization-schedule';
import { appliedLoanRepaymentWhere, liveLoanRepaymentWhere, loadLoanBalances, loadLoanLedger, loanToday, repaymentDateOf, repaymentLedgerDay, repaymentQueryEnd } from '@service/loan/loan-balance';
import { keepLoanBalancesCovered, principalExceeded } from '@service/loan/loan-balance-guard';
import {
  calculateLoanProgress,
  calculateNextPaymentDate,
  calculateRemainingTermMonths,
  estimateRepaymentAllocation,
  exceedsRepaymentLimit,
  validateRepaymentAllocation,
} from '@service/loan/loan-calculation.service';
import { isLoanRepayment, isLoanRepaymentSql } from '@service/loan/loan-link';
import { buildLoanProjection } from '@service/loan/loan-projection.service';
import { scoreLoanRepaymentCandidate } from '@service/loan/loan-repayment-matching.service';
import { fundingSettlementAmount, repaymentApplies, repaymentPaymentMaximum } from '@service/loan/loan-repayment-validity';
import { findSecurableAsset, type SecuredAssetDto, securedAssetsOf } from '@service/loan/loan-secured-asset';
import { LoanAdjustmentType, LoanAllocationSource, LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus } from '@service/loan/loan-types';
import { type LoanRatePeriodInput, resolveLoanRate } from '@service/loan/rate-resolver';
import { effectiveSettlementAmount, isSplit } from '@service/transaction/transaction-split.service';
import { excludeExpired, isPostedStatusName, notExpiredTransactionSql } from '@service/transaction/transaction-status';
import { accountNameOrNull } from '@utils/account-name';
import { BadRequestError, ConflictError, ERROR_CODE, UnprocessableEntityError } from '@utils/errors';
import { big, convertMoney, roundDisplay } from '@utils/money';
import {
  createLoanAdjustmentSchema,
  createLoanRatePeriodSchema,
  createLoanSchema,
  deleteLoanAdjustmentSchema,
  deleteLoanRatePeriodSchema,
  deleteLoanRepaymentSchema,
  linkLoanRepaymentSchema,
  loanIdParamSchema,
  loanProjectionSchema,
  loanViewerSchema,
  repaymentCandidatesSchema,
  updateLoanAdjustmentSchema,
  updateLoanRatePeriodSchema,
  updateLoanRepaymentSchema,
  updateLoanSchema,
} from '@validators/loan';
import { zParse } from '@validators/parser';

/** Hiding a transaction never takes it off its loan. Who may see its account still applies. */
const HIDDEN_TOO = { filters: { [HIDDEN_FILTER]: false } };

interface LoanPatchInput {
  amortizationMethod?: LoanAmortizationMethod;
  annualInterestRateBps?: number;
  firstPaymentDate?: Date;
  includeInNetWorth?: boolean;
  maturityDate?: Date;
  name?: string;
  notes?: null | string;
  openingBalanceDate?: Date;
  openingPrincipalBalance?: number;
  originalPrincipal?: null | number;
  paymentDayOfMonth?: number;
  paymentFrequency?: LoanPaymentFrequency;
  providerName?: string;
  rateType?: LoanRateType;
  regularPaymentAmount?: number;
  status?: LoanStatus;
  termMonths?: number;
  type?: string;
}

export function assertAllocationWithinTransactionAmount(totalPaymentAmount: number, maximumPaymentAmount: null | number) {
  if (maximumPaymentAmount !== null && exceedsRepaymentLimit(totalPaymentAmount, maximumPaymentAmount)) {
    throw new BadRequestError('totalPaymentAmount exceeds transaction amount', ERROR_CODE.LOAN_REPAYMENT_EXCEEDS_TRANSACTION);
  }
}

export function assertPrincipalWithinOutstanding(principalAmount: number, outstandingPrincipal: number) {
  if (exceedsRepaymentLimit(principalAmount, outstandingPrincipal)) {
    throw principalExceeded();
  }
}

export function buildLoanUpdatePatch(body: LoanPatchInput) {
  const patch: Record<string, unknown> = {};
  for (const key of [
    'amortizationMethod', 'annualInterestRateBps', 'firstPaymentDate', 'includeInNetWorth', 'maturityDate', 'name', 'notes', 'openingBalanceDate',
    'openingPrincipalBalance', 'originalPrincipal', 'paymentDayOfMonth', 'paymentFrequency', 'providerName',
    'rateType', 'regularPaymentAmount', 'status', 'termMonths', 'type',
  ]) {
    const value = (body as Record<string, unknown>)[key];
    if (value !== undefined) patch[key] = value;
  }
  return patch;
}

export async function createLoan(req: Request, res: Response) {
  const { body } = await zParse(createLoanSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const currency = await DI.em.findOne(Currency, { currencyKey: body.currencyKey });
  if (!currency) throw new BadRequestError('Currency not found');
  const securedAsset = body.securedAssetKey == null ? null : await findSecurableAsset(DI.em, loanViewer(appuser, tenant), body.securedAssetKey);
  const loan = DI.em.create(Loan, {
    amortizationMethod: body.amortizationMethod ?? LoanAmortizationMethod.FRENCH,
    annualInterestRateBps: body.annualInterestRateBps,
    currencyKey: currency,
    firstPaymentDate: body.firstPaymentDate,
    includeInNetWorth: body.includeInNetWorth,
    maturityDate: body.maturityDate,
    name: body.name,
    notes: body.notes,
    openingBalanceDate: body.openingBalanceDate,
    openingPrincipalBalance: body.openingPrincipalBalance,
    originalPrincipal: body.originalPrincipal,
    ownerAppuserKey: appuser,
    paymentDayOfMonth: body.paymentDayOfMonth,
    paymentFrequency: body.paymentFrequency ?? LoanPaymentFrequency.MONTHLY,
    providerName: body.providerName,
    rateType: body.rateType ?? LoanRateType.UNKNOWN,
    regularPaymentAmount: body.regularPaymentAmount,
    securedAssetKey: securedAsset,
    status: body.status ?? LoanStatus.ACTIVE,
    tenantKey: tenant,
    termMonths: body.termMonths,
    type: body.type,
  } as RequiredEntityData<Loan>);
  await DI.em.persist(loan).flush();
  return res.status(201).json({ loan: await describeLoan(loan, appuser, tenant, timeZone) });
}

export async function createLoanAdjustment(req: Request, res: Response) {
  // #swagger.responses[400] = { description: 'Code `loan_balance_below_zero`: the adjustment would take the balance below zero on some date. Code `bad_request`: a value is not valid.' }
  // #swagger.responses[409] = { description: 'Code `loan_closed`: the loan is closed or paid off.' }
  const { body, params: { loanId } } = await zParse(createLoanAdjustmentSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const saved = await DI.em.transactional(async (em) => {
    const loan = await loadOwnedLoan(loanId, appuser, tenant, { em, lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!loan) return null;
    assertLoanActive(loan);
    const adjustment = em.create(LoanAdjustment, { ...body, createdByAppuserKey: appuser, loanKey: loan, tenantKey: tenant } as RequiredEntityData<LoanAdjustment>);
    await keepLoanBalancesCovered(em, [loan], () => em.persist(adjustment).flush(), timeZone, ERROR_CODE.LOAN_BALANCE_BELOW_ZERO);
    return { adjustment: serializeAdjustment(adjustment), outstandingPrincipal: await currentOutstandingPrincipal(loan, loanToday(timeZone), timeZone, em) };
  });
  return saved ? res.status(201).json(saved) : res.sendStatus(404);
}

export async function createLoanRatePeriod(req: Request, res: Response) {
  // #swagger.responses[409] = { description: 'Code `loan_rate_date_taken`: the loan already has a rate for this date. Code `loan_closed`: the loan is closed or paid off.' }
  const { body, params: { loanId } } = await zParse(createLoanRatePeriodSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const saved = await DI.em.transactional(async (em) => {
    const loan = await loadOwnedLoan(loanId, appuser, tenant, { em, lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!loan) return null;
    assertLoanActive(loan);
    await assertUniqueRateDate(loan, body.effectiveDate, undefined, em);
    const ratePeriod = em.create(LoanRatePeriod, { ...body, loanKey: loan, tenantKey: tenant } as RequiredEntityData<LoanRatePeriod>);
    try {
      await em.persist(ratePeriod).flush();
    } catch (error) {
      if (error instanceof UniqueConstraintViolationException) throw rateDateTaken();
      throw error;
    }
    return { annualInterestRateBps: await currentLoanRate(loan, loanToday(timeZone), em), ratePeriod: serializeRatePeriod(ratePeriod) };
  });
  return saved ? res.status(201).json(saved) : res.sendStatus(404);
}

export async function deleteLoan(req: Request, res: Response) {
  const { params: { loanId } } = await zParse(loanIdParamSchema, req);
  const { appuser, tenant } = await getLoanRequestContext(req);
  const deleted = await DI.em.transactional(async (em) => {
    // Collect the children while holding the same loan lock as their creation routes.
    const loan = await loadOwnedLoan(loanId, appuser, tenant, { em, lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!loan) return false;
    const [repayments, adjustments, ratePeriods] = await Promise.all([
      // Every link, whatever its transaction: hidden, or on an account this member cannot see.
      em.find(LoanRepaymentLink, { deletedAt: undefined, loanKey: loan, tenantKey: tenant }, { filters: false }),
      em.find(LoanAdjustment, { deletedAt: undefined, loanKey: loan, tenantKey: tenant }),
      em.find(LoanRatePeriod, { deletedAt: undefined, loanKey: loan, tenantKey: tenant }),
    ]);
    const records = [loan, ...repayments, ...adjustments, ...ratePeriods];
    const now = new Date();
    for (const record of records) record.deletedAt = now;
    await em.persist(records).flush();
    return true;
  });
  return res.sendStatus(deleted ? 204 : 404);
}

export async function deleteLoanAdjustment(req: Request, res: Response) {
  // #swagger.responses[400] = { description: 'Code `loan_balance_below_zero`: deleting the adjustment would take the balance below zero on some date. Code `bad_request`: a value is not valid.' }
  const { params: { adjustmentId, loanId } } = await zParse(deleteLoanAdjustmentSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const saved = await DI.em.transactional(async (em) => {
    const loan = await loadOwnedLoan(loanId, appuser, tenant, { em, lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!loan) return null;
    const adjustment = await em.findOne(LoanAdjustment, { deletedAt: undefined, loanAdjustmentKey: adjustmentId, loanKey: loan, tenantKey: tenant });
    if (!adjustment) return null;
    await keepLoanBalancesCovered(em, [loan], () => {
      adjustment.deletedAt = new Date();
      return em.persist(adjustment).flush();
    }, timeZone, ERROR_CODE.LOAN_BALANCE_BELOW_ZERO);
    return { outstandingPrincipal: await currentOutstandingPrincipal(loan, loanToday(timeZone), timeZone, em) };
  });
  return saved ? res.status(200).json(saved) : res.sendStatus(404);
}

export async function deleteLoanRatePeriod(req: Request, res: Response) {
  const { params: { loanId, ratePeriodId } } = await zParse(deleteLoanRatePeriodSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const loan = await loadOwnedLoan(loanId, appuser, tenant);
  if (!loan) return res.sendStatus(404);
  const ratePeriod = await DI.em.findOne(LoanRatePeriod, { deletedAt: undefined, loanKey: loan, loanRatePeriodKey: ratePeriodId, tenantKey: tenant });
  if (!ratePeriod) return res.sendStatus(404);
  ratePeriod.deletedAt = new Date();
  await DI.em.persist(ratePeriod).flush();
  return res.status(200).json({ annualInterestRateBps: await currentLoanRate(loan, loanToday(timeZone)) });
}

export async function deleteLoanRepayment(req: Request, res: Response) {
  const { params: { loanId, repaymentLinkId } } = await zParse(deleteLoanRepaymentSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const removed = await DI.em.transactional(async (em) => {
    // A deleted loan's too: an earlier version could leave the link behind.
    const loan = await loadOwnedLoan(loanId, appuser, tenant, { deleted: true, em, lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!loan) return false;
    const repayment = await em.findOne(LoanRepaymentLink, { deletedAt: undefined, loanKey: loan, loanRepaymentLinkKey: repaymentLinkId, tenantKey: tenant }, HIDDEN_TOO);
    if (!repayment) return false;
    // A repayment splits its transaction into principal, interest and fees: a change to that transaction.
    await assertTransactionWritable(em, repayment.transactionKey.transactionKey, accountActor(req));
    await keepLoanBalancesCovered(em, [loan], () => {
      repayment.deletedAt = new Date();
      return em.persist(repayment).flush();
    }, timeZone);
    return true;
  });
  return res.sendStatus(removed ? 204 : 404);
}

export async function getLoan(req: Request, res: Response) {
  const { params: { loanId } } = await zParse(loanIdParamSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const loan = await DI.em.findOne(Loan, { deletedAt: undefined, loanKey: loanId, ownerAppuserKey: appuser, tenantKey: tenant }, { populate: ['currencyKey'] });
  if (!loan) return res.sendStatus(404);
  return res.json({ loan: await describeLoan(loan, appuser, tenant, timeZone) });
}

export async function getLoanOverview(req: Request, res: Response) {
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const loans = await DI.em.find(Loan, { deletedAt: undefined, ownerAppuserKey: appuser, status: LoanStatus.ACTIVE, tenantKey: tenant }, { populate: ['currencyKey'] });
  await DI.em.populate(appuser, ['currencyKey']);
  const userCurrency = appuser.currencyKey;
  // Totals are in the user's currency. A loan in another currency is converted at the latest
  // rate on or before today; one with no such rate is left out of every total and counted.
  const today = loanToday(timeZone);
  const [balances, repaymentSummary] = await Promise.all([
    loadLoanBalances(DI.em, loans, { throughDate: today, timeZone }),
    summarizeOverviewRepayments(loans, userCurrency, tenant, today, timeZone),
  ]);
  const converted = await Promise.all(
    loans.map(async (loan) => {
      const convert = (value: number) => convertAtLatestRate(DI.em, value, loan.currencyKey, userCurrency, today, rateScope(tenant));
      const [principal, payment] = await Promise.all([convert(balances.outstandingPrincipal(loan, today)), convert(loan.regularPaymentAmount ?? 0)]);
      return principal == null || payment == null ? null : { includeInNetWorth: loan.includeInNetWorth, outstandingPrincipal: principal, regularPaymentAmount: payment };
    }),
  );
  const totals = converted.filter((loan) => loan !== null);
  const sum = (rows: typeof totals, field: 'outstandingPrincipal' | 'regularPaymentAmount') => roundDisplay(rows.reduce((total, row) => total.plus(big(row[field])), big(0)));
  return res.json({
    overview: {
      currency: userCurrency.code,
      interestFeesThisMonth: repaymentSummary.interestFeesThisMonth,
      monthlyRepaymentTotal: sum(totals, 'regularPaymentAmount'),
      netWorthImpact: -sum(totals.filter((loan) => loan.includeInNetWorth), 'outstandingPrincipal'),
      repaymentsNeedingReviewCount: repaymentSummary.repaymentsNeedingReviewCount,
      totalOutstandingDebt: sum(totals, 'outstandingPrincipal'),
      unconvertedLoanCount: converted.length - totals.length,
    },
  });
}

export async function getLoanProjection(req: Request, res: Response) {
  const { params: { loanId }, query } = await zParse(loanProjectionSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const loan = await loadOwnedLoan(loanId, appuser, tenant);
  if (!loan) return res.sendStatus(404);

  // The contract terms the schedule and the projection both need.
  const principal = loan.originalPrincipal ?? loan.openingPrincipalBalance;
  const termMonths = loan.termMonths;
  const missing = (reason: string) =>
    new UnprocessableEntityError(
      'The loan needs a principal, an interest rate and a term to project a payoff',
      ERROR_CODE.LOAN_PROJECTION_UNAVAILABLE,
      { reason },
    );
  const paymentDayOfMonth = loan.paymentDayOfMonth ?? loan.firstPaymentDate?.getUTCDate() ?? loan.openingBalanceDate.getUTCDate();
  const firstPaymentDate =
    loan.firstPaymentDate ??
    addMonthsClamped(loan.openingBalanceDate, 1, paymentDayOfMonth);
  const ratePeriods = await loadRatePeriods(loan);
  const annualInterestRateBps = openingScheduleRate(loan, ratePeriods, firstPaymentDate, paymentDayOfMonth);
  if (annualInterestRateBps == null) throw missing('MISSING_INTEREST_RATE');
  if (termMonths == null) throw missing('MISSING_TERM');
  if (!isValidLoanTerm(termMonths)) throw missing('TERM_OUT_OF_RANGE');
  if (!(principal > 0)) throw missing('MISSING_PRINCIPAL');
  if (!isLoanTermWithinHorizon(firstPaymentDate, termMonths)) throw missing('TERM_OUT_OF_RANGE');

  const now = loanToday(timeZone);
  const projection = buildLoanProjection({
    amortizationMethod: loan.amortizationMethod,
    annualInterestRateBps,
    contractPayment: loan.regularPaymentAmount ?? undefined,
    extraPayment: query.extra,
    firstPaymentDate,
    frequency: query.frequency,
    now,
    originalPrincipal: principal,
    outstandingPrincipal: await currentOutstandingPrincipal(loan, now, timeZone),
    paymentDayOfMonth,
    ratePeriods,
    startDate: query.startDate ?? now,
    termMonths,
  });

  return res.json({ projection });
}

export async function getLoanSchedule(req: Request, res: Response) {
  const { params: { loanId } } = await zParse(loanIdParamSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const loan = await loadOwnedLoan(loanId, appuser, tenant);
  if (!loan) return res.sendStatus(404);

  // The contract schedule is for the amount originally borrowed; a loan added
  // part-way through its life still shows the whole contract.
  const principal = loan.originalPrincipal ?? loan.openingPrincipalBalance;
  const termMonths = loan.termMonths;
  const missing = (reason: string) =>
    new UnprocessableEntityError(
      'The loan needs a principal, an interest rate and a term to build a schedule',
      ERROR_CODE.LOAN_SCHEDULE_UNAVAILABLE,
      { reason },
    );
  const paymentDayOfMonth = loan.paymentDayOfMonth ?? loan.firstPaymentDate?.getUTCDate() ?? loan.openingBalanceDate.getUTCDate();
  const firstPaymentDate =
    loan.firstPaymentDate ??
    addMonthsClamped(loan.openingBalanceDate, 1, paymentDayOfMonth);
  const ratePeriods = await loadRatePeriods(loan);
  const annualInterestRateBps = openingScheduleRate(loan, ratePeriods, firstPaymentDate, paymentDayOfMonth);
  if (annualInterestRateBps == null) throw missing('MISSING_INTEREST_RATE');
  if (termMonths == null) throw missing('MISSING_TERM');
  if (!isValidLoanTerm(termMonths)) throw missing('TERM_OUT_OF_RANGE');
  if (!(principal > 0)) throw missing('MISSING_PRINCIPAL');
  if (!isLoanTermWithinHorizon(firstPaymentDate, termMonths)) throw missing('TERM_OUT_OF_RANGE');
  const schedule = buildAmortizationSchedule({
    annualInterestRateBps,
    firstPaymentDate,
    method: loan.amortizationMethod,
    paymentDayOfMonth,
    principal,
    ratePeriods,
    termMonths,
  });

  // A row is paid when a linked repayment falls inside its period: from its own
  // due date up to (but not including) the next row's.
  const repayments = await DI.em.find(LoanRepaymentLink, { ...appliedLoanRepaymentWhere(), loanKey: loan }, {
    fields: ['paymentDate', 'transactionKey.transactionDate'],
    filters: false,
    populate: ['transactionKey'],
  });
  const paymentDates = repayments.map((repayment) => repaymentDateOf(repayment, repayment.transactionKey, timeZone));
  const rows = schedule.rows.map((row, index) => {
    const next = schedule.rows[index + 1];
    const periodEnd = next ? next.date : addMonthsClamped(row.date, 1, paymentDayOfMonth);
    const paid = paymentDates.some((date) => date >= row.date && date < periodEnd);
    return { ...row, date: row.date.toISOString(), paid };
  });

  return res.json({
    schedule: {
      rows,
      totalInterest: schedule.totalInterest,
      totalPaid: schedule.totalPaid,
    },
  });
}

export async function getLoanSummary(req: Request, res: Response) {
  const { params: { loanId } } = await zParse(loanIdParamSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const loan = await DI.em.findOne(Loan, { deletedAt: undefined, loanKey: loanId, ownerAppuserKey: appuser, tenantKey: tenant }, { populate: ['currencyKey'] });
  if (!loan) return res.sendStatus(404);
  return res.json({ loan: await describeLoan(loan, appuser, tenant, timeZone) });
}

export async function linkLoanRepayment(req: Request, res: Response) {
  const { body, params: { loanId }, query: { transactionKey } } = await zParse(linkLoanRepaymentSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const saved = await DI.em.transactional(async (em) => {
    const loan = await loadOwnedLoan(loanId, appuser, tenant, { em, lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!loan) return null;
    assertLoanActive(loan);
    // Distinct payments share the loan balance. Take its lock above before the transaction lock,
    // which also coordinates with reimbursements and splits on this payment.
    const transaction = await lockOwnedOutflowTransaction(em, transactionKey, tenant);
    if (!transaction) return null;
    await assertTransactionWritable(em, transaction.transactionKey, accountActor(req));
    if (await isLoanRepayment(em, transaction)) throw new ConflictError('Repayment already linked');
    if (await isSplit(em, transaction)) throw new ConflictError('A split transaction cannot be linked as a loan repayment', ERROR_CODE.TRANSACTION_IS_SPLIT);
    if (await em.count(TransactionReimbursement, { deletedAt: null, expenseTransactionKey: transaction, tenantKey: tenant }, HIDDEN_TOO) > 0) {
      throw new ConflictError('Remove the reimbursement before linking the transaction as a loan repayment');
    }
    if (await em.count(ExpenseGroupSettlement, { deletedAt: null, expenseGroupKey: { deletedAt: null }, tenantKey: tenant, transactionKey: transaction }) > 0) {
      throw new ConflictError('Remove the expense group settlement before linking the transaction as a loan repayment', ERROR_CODE.TRANSACTION_IN_EXPENSE_GROUP);
    }

    const paymentDate = transaction.transactionDate ?? new Date();
    assertPrincipalWithinOutstanding(body.principalAmount, await outstandingPrincipalForPayment(loan, balanceDateOf(paymentDate, timeZone), timeZone, em));
    assertAllocationWithinTransactionAmount(body.totalPaymentAmount, repaymentPaymentMaximum(transaction, loan.currencyKey.currencyKey));
    const allocation = validateRepaymentAllocation(body);
    if (!allocation.valid) throw new BadRequestError(allocation.reason);
    const repayment = em.create(LoanRepaymentLink, {
      allocationSource: LoanAllocationSource.MANUAL,
      feeAmount: body.feeAmount,
      interestAmount: body.interestAmount,
      linkedByAppuserKey: appuser,
      loanKey: loan,
      paymentDate,
      principalAmount: body.principalAmount,
      tenantKey: tenant,
      totalPaymentAmount: body.totalPaymentAmount,
      transactionKey: transaction,
    } as RequiredEntityData<LoanRepaymentLink>);
    await keepLoanBalancesCovered(em, [loan], () => em.persist(repayment).flush(), timeZone);
    return serializeWrittenRepayment(repayment, transaction, loan, timeZone);
  });
  return saved ? res.status(201).json({ repayment: saved }) : res.sendStatus(404);
}

export async function listLoanAdjustments(req: Request, res: Response) {
  const { params: { loanId } } = await zParse(loanIdParamSchema, req);
  const { appuser, tenant } = await getLoanRequestContext(req);
  const loan = await loadOwnedLoan(loanId, appuser, tenant);
  if (!loan) return res.sendStatus(404);
  const adjustments = await DI.em.find(LoanAdjustment, { deletedAt: undefined, loanKey: loan, tenantKey: tenant }, { orderBy: { effectiveDate: QueryOrder.ASC, loanAdjustmentKey: QueryOrder.ASC } });
  return res.json({ adjustments: adjustments.map(serializeAdjustment) });
}

export async function listLoanRatePeriods(req: Request, res: Response) {
  const { params: { loanId } } = await zParse(loanIdParamSchema, req);
  const { appuser, tenant } = await getLoanRequestContext(req);
  const loan = await loadOwnedLoan(loanId, appuser, tenant);
  if (!loan) return res.sendStatus(404);
  const ratePeriods = await DI.em.find(LoanRatePeriod, { deletedAt: undefined, loanKey: loan, tenantKey: tenant }, { orderBy: { effectiveDate: QueryOrder.ASC } });
  return res.json({ ratePeriods: ratePeriods.map(serializeRatePeriod) });
}

export async function listLoanRepaymentCandidates(req: Request, res: Response) {
  const { params: { loanId }, query } = await zParse(repaymentCandidatesSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const loan = await loadOwnedLoan(loanId, appuser, tenant);
  if (!loan) return res.sendStatus(404);
  const search = query.search?.trim();
  const pattern = search ? `%${escapeLike(search)}%` : undefined;
  // Match the link endpoint's eligibility checks for existing classifications.
  const matching = await DI.em.find(Transaction, excludeExpired({
    $and: [
      ...repaymentOutflow(query.amount).$and,
      ...(pattern ? [{
        $or: [{ description: { $ilike: pattern } }, { transactionMerchantKey: { name: { $ilike: pattern } } }],
      }] : []),
    ],
    deletedAt: undefined,
    [raw((alias) => `not ${isLoanRepaymentSql(alias)}`)]: true,
    [raw((alias) => `not exists (
      select 1 from "expense_group_settlement" as settlement
      where settlement."transaction_key" = "${alias}"."transaction_key"
        and settlement."tenant_key" = "${alias}"."tenant_key"
        and ${liveGroupSettlementSql('settlement')}
    )`)]: true,
    [raw((alias) => `not exists (
      select 1 from "transaction_reimbursement" as reimbursement
      where reimbursement."expense_transaction_key" = "${alias}"."transaction_key"
        and reimbursement."tenant_key" = "${alias}"."tenant_key"
        and reimbursement."deleted_at" is null
    )`)]: true,
    [raw((alias) => `not exists (
      select 1 from "transaction_split" as split
      where split."transaction_key" = "${alias}"."transaction_key"
        and split."tenant_key" = "${alias}"."tenant_key"
        and ${liveSplitLineSql('split')}
    )`)]: true,
    tenantKey: tenant,
    ...(query.accountKey ? { accountKey: query.accountKey } : {}),
    ...(query.endDate || query.startDate ? { transactionDate: { ...(query.startDate ? { $gte: query.startDate } : {}), ...(query.endDate ? { $lte: query.endDate } : {}) } } : {}),
  } as FilterQuery<Transaction>), { orderBy: { transactionDate: QueryOrder.DESC }, populate: ['transactionMerchantKey', 'settlementCurrencyKey', 'originalCurrencyKey', 'accountKey.currencyKey'] });

  const candidates = await onlyWritableTransactions(DI.em, matching, accountActor(req));
  const now = new Date();
  const payments = candidates.map((transaction) => ({
    balanceDate: balanceDateOf(transaction.transactionDate ?? now, timeZone),
    currencyCode: transaction.settlementCurrencyKey?.code ?? transaction.originalCurrencyKey?.code ?? transaction.accountKey?.currencyKey.code ?? null,
    maximumPaymentAmount: repaymentPaymentMaximum(transaction, loan.currencyKey.currencyKey),
    paymentDate: transaction.transactionDate ?? now,
    transaction,
  }));
  const window = payments.reduce(({ from, to }, { paymentDate }) => ({
    from: paymentDate < from ? paymentDate : from,
    to: paymentDate > to ? paymentDate : to,
  }), { from: now, to: now });
  const currencies = new Set(payments.flatMap(({ currencyCode, maximumPaymentAmount }) =>
    maximumPaymentAmount === null && currencyCode ? [currencyCode] : []));
  const pairs = [...currencies].map((from) => ({ from, to: loan.currencyKey.code }));
  const [balances, ratePeriods, rates] = await Promise.all([
    loadLoanLedger(DI.em, [loan], timeZone),
    loadRatePeriods(loan),
    loadRateTable(DI.em, pairs, window, rateScope(tenant)),
  ]);
  const balancesByDate = new Map<number, number>();

  return res.json({
    candidates: payments.flatMap(({ balanceDate, currencyCode, maximumPaymentAmount, paymentDate, transaction }) => {
      const settlement = effectiveSettlementAmount(transaction) ?? transaction.originalAmount ?? 0;
      const amount = Math.abs(settlement);
      const rate = maximumPaymentAmount === null && currencyCode ? rates.rateOn(currencyCode, loan.currencyKey.code, paymentDate) : null;
      const loanPaymentAmount = maximumPaymentAmount ?? (rate === null ? 0 : convertMoney(-fundingSettlementAmount(transaction), rate));
      const hasEstimate = loanPaymentAmount > 0;
      // Released mobile apps require a positive suggested total. Current clients can also show a blank allocation.
      if (!hasEstimate && !query.includeUnpriced) return [];
      const time = balanceDate.getTime();
      let outstandingPrincipal = balancesByDate.get(time);
      if (outstandingPrincipal === undefined) {
        outstandingPrincipal = balances.outstandingPrincipal(loan, balanceDate);
        balancesByDate.set(time, outstandingPrincipal);
      }
      const expectedAmount = maximumPaymentAmount === null ? undefined : loan.regularPaymentAmount ?? undefined;
      const merchantName = (transaction.transactionMerchantKey as undefined | { name?: string })?.name;
      const score = scoreLoanRepaymentCandidate({
        amount: expectedAmount,
        candidateAmount: maximumPaymentAmount ?? undefined,
        loanMerchantName: loan.providerName,
        merchantName,
        paymentDayOfMonth: loan.paymentDayOfMonth,
        transactionDate: transaction.transactionDate ?? undefined,
        transactionDirection: settlement < 0 ? 'OUTFLOW' : 'INFLOW',
      });
      const estimate = hasEstimate ? buildSuggestedAllocation(loanPaymentAmount, loan, outstandingPrincipal, ratePeriods, paymentDate) : null;
      return [{
        amount,
        candidateScore: score.score,
        confidence: score.confidence,
        maximumPaymentAmount,
        outstandingPrincipal,
        reasons: score.reasons,
        suggestedAllocation: estimate && { ...estimate, needsReview: maximumPaymentAmount === null || estimate.needsReview },
        transaction: {
          ...summarizeTransaction(transaction),
          accountName: accountNameOrNull(transaction.accountKey?.accountName),
          currencyCode,
        },
      }];
    }),
  });
}

export async function listLoanRepayments(req: Request, res: Response) {
  const { params: { loanId } } = await zParse(loanIdParamSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const loan = await loadOwnedLoan(loanId, appuser, tenant);
  if (!loan) return res.sendStatus(404);
  const repayments = await DI.em.find(LoanRepaymentLink, { ...liveLoanRepaymentWhere(), loanKey: loan }, { ...HIDDEN_TOO, populate: ['transactionKey'] });
  return res.json({ repayments: repayments.map((repayment) => serializeRepayment(repayment, repayment.transactionKey, loan, timeZone)) });
}

export async function listLoans(req: Request, res: Response) {
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const loans = await DI.em.find(Loan, { deletedAt: undefined, ownerAppuserKey: appuser, tenantKey: tenant }, { orderBy: { createdAt: QueryOrder.DESC }, populate: ['currencyKey'] });
  return res.json({ loans: await describeLoans(loans, appuser, tenant, timeZone) });
}

export async function updateLoan(req: Request, res: Response) {
  // #swagger.responses[400] = { description: 'Code `loan_balance_below_zero`: the new starting balance or date would take the balance below zero on some date. Code `bad_request`: a value is not valid.' }
  const { body, params: { loanId } } = await zParse(updateLoanSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const loan = await DI.em.transactional(async (em) => {
    const loan = await loadOwnedLoan(loanId, appuser, tenant, { em, lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!loan) return null;
    validateMergedLoanUpdate(loan, body);
    const patch = buildLoanUpdatePatch(body);
    if (body.currencyKey !== undefined && body.currencyKey !== loan.currencyKey.currencyKey) {
      const currency = await em.findOne(Currency, { currencyKey: body.currencyKey });
      if (!currency) throw new BadRequestError('Currency not found');
      const history = { deletedAt: null, loanKey: loan, tenantKey: tenant };
      // Every repayment counts, also one this member cannot see: the refusal says only that there is history.
      if (await em.count(LoanRepaymentLink, history, { filters: false }) || await em.count(LoanAdjustment, history)) {
        throw new ConflictError('Currency cannot change while the loan has repayments or adjustments');
      }
      patch['currencyKey'] = currency;
    }
    if (body.securedAssetKey !== undefined) {
      patch['securedAssetKey'] = body.securedAssetKey === null ? null : await findSecurableAsset(em, loanViewer(appuser, tenant), body.securedAssetKey);
    }
    const save = () => {
      em.assign(loan, patch, { ignoreUndefined: true });
      return em.persist(loan).flush();
    };
    const movesBalance = body.openingBalanceDate !== undefined || body.openingPrincipalBalance !== undefined;
    await (movesBalance ? keepLoanBalancesCovered(em, [loan], save, timeZone, ERROR_CODE.LOAN_BALANCE_BELOW_ZERO) : save());
    await em.populate(loan, ['currencyKey']);
    return loan;
  });
  if (!loan) return res.sendStatus(404);
  return res.json({ loan: await describeLoan(loan, appuser, tenant, timeZone) });
}

export async function updateLoanAdjustment(req: Request, res: Response) {
  // #swagger.responses[400] = { description: 'Code `loan_balance_below_zero`: the change would take the balance below zero on some date. Code `bad_request`: a value is not valid.' }
  // #swagger.responses[409] = { description: 'Code `loan_closed`: the loan is closed or paid off.' }
  const { body, params: { adjustmentId, loanId } } = await zParse(updateLoanAdjustmentSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const saved = await DI.em.transactional(async (em) => {
    const loan = await loadOwnedLoan(loanId, appuser, tenant, { em, lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!loan) return null;
    assertLoanActive(loan);
    const adjustment = await em.findOne(LoanAdjustment, { deletedAt: undefined, loanAdjustmentKey: adjustmentId, loanKey: loan, tenantKey: tenant });
    if (!adjustment) return null;
    const type = body.type ?? adjustment.type;
    const amount = body.amount ?? adjustment.amount;
    if (type === LoanAdjustmentType.BALANCE_CORRECTION ? amount < 0 : amount <= 0) throw new BadRequestError('Invalid adjustment amount');
    await keepLoanBalancesCovered(em, [loan], () => {
      em.assign(adjustment, body);
      return em.persist(adjustment).flush();
    }, timeZone, ERROR_CODE.LOAN_BALANCE_BELOW_ZERO);
    return { adjustment: serializeAdjustment(adjustment), outstandingPrincipal: await currentOutstandingPrincipal(loan, loanToday(timeZone), timeZone, em) };
  });
  return saved ? res.json(saved) : res.sendStatus(404);
}

export async function updateLoanRatePeriod(req: Request, res: Response) {
  // #swagger.responses[409] = { description: 'Code `loan_rate_date_taken`: the loan already has a rate for this date. Code `loan_closed`: the loan is closed or paid off.' }
  const { body, params: { loanId, ratePeriodId } } = await zParse(updateLoanRatePeriodSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const loan = await loadOwnedLoan(loanId, appuser, tenant);
  if (!loan) return res.sendStatus(404);
  assertLoanActive(loan);
  const ratePeriod = await DI.em.findOne(LoanRatePeriod, { deletedAt: undefined, loanKey: loan, loanRatePeriodKey: ratePeriodId, tenantKey: tenant });
  if (!ratePeriod) return res.sendStatus(404);
  if (body.effectiveDate) await assertUniqueRateDate(loan, body.effectiveDate, ratePeriod);
  DI.em.assign(ratePeriod, body);
  try {
    await DI.em.persist(ratePeriod).flush();
  } catch (error) {
    if (error instanceof UniqueConstraintViolationException) throw rateDateTaken();
    throw error;
  }
  return res.json({ annualInterestRateBps: await currentLoanRate(loan, loanToday(timeZone)), ratePeriod: serializeRatePeriod(ratePeriod) });
}

export async function updateLoanRepayment(req: Request, res: Response) {
  const { body, params: { loanId, repaymentLinkId } } = await zParse(updateLoanRepaymentSchema, req);
  const { appuser, tenant, timeZone } = await getLoanRequestContext(req);
  const saved = await DI.em.transactional(async (em) => {
    const loan = await loadOwnedLoan(loanId, appuser, tenant, { em, lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!loan) return null;
    assertLoanActive(loan);
    const existing = await em.findOne(LoanRepaymentLink, { deletedAt: undefined, loanKey: loan, loanRepaymentLinkKey: repaymentLinkId, tenantKey: tenant }, { ...HIDDEN_TOO, populate: ['loanKey', 'transactionKey'] });
    if (!existing) return null;
    await assertTransactionWritable(em, existing.transactionKey.transactionKey, accountActor(req));
    // Amount edits take the same lock. Read the amount and allocation after acquiring it.
    const transaction = await em.refresh(existing.transactionKey, { ...HIDDEN_TOO, lockMode: LockMode.PESSIMISTIC_WRITE, strategy: LoadStrategy.SELECT_IN });
    if (!transaction) return null;
    const repayment = await em.refresh(existing, HIDDEN_TOO);
    if (!repayment || repayment.deletedAt) return null;
    if (fundingSettlementAmount(transaction) >= 0) {
      throw new BadRequestError('Repayment transaction is no longer an outflow', ERROR_CODE.LOAN_REPAYMENT_NOT_OUTFLOW);
    }
    const savesAllocation = [body.feeAmount, body.interestAmount, body.principalAmount, body.totalPaymentAmount].some((amount) => amount !== undefined);
    const mergedAllocation = {
      feeAmount: body.feeAmount ?? repayment.feeAmount,
      interestAmount: body.interestAmount ?? repayment.interestAmount,
      principalAmount: body.principalAmount ?? repayment.principalAmount,
      totalPaymentAmount: body.totalPaymentAmount ?? repayment.totalPaymentAmount,
    };
    const validation = validateRepaymentAllocation(mergedAllocation);
    if (!validation.valid) throw new BadRequestError(validation.reason);
    assertAllocationWithinTransactionAmount(mergedAllocation.totalPaymentAmount, repaymentPaymentMaximum(transaction, loan.currencyKey.currencyKey));
    // Lowering the principal of a loan already overpaid is a correction, whatever the balance.
    if (mergedAllocation.principalAmount > repayment.principalAmount) {
      const outstandingPrincipal = await outstandingPrincipalForPayment(loan, repaymentLedgerDay(repayment, transaction, timeZone), timeZone, em, repayment);
      assertPrincipalWithinOutstanding(mergedAllocation.principalAmount, outstandingPrincipal);
    }
    await keepLoanBalancesCovered(em, [loan], () => {
      em.assign(repayment, body);
      // Saving the split, changed or not, is the review: it counts again, and is refused if it still doesn't fit.
      if (savesAllocation) Object.assign(repayment, { needsReview: false, reviewUncheckedSince: null });
      repayment.linkedByAppuserKey = appuser;
      return em.persist(repayment).flush();
    }, timeZone);
    return serializeWrittenRepayment(repayment, transaction, loan, timeZone);
  });
  return saved ? res.json({ repayment: saved }) : res.sendStatus(404);
}

export function validateMergedLoanUpdate(
  loan: Loan,
  patch: Partial<Pick<Loan, 'firstPaymentDate' | 'maturityDate' | 'openingBalanceDate' | 'openingPrincipalBalance' | 'originalPrincipal' | 'paymentDayOfMonth' | 'termMonths'>>,
) {
  const mergedOpeningBalanceDate = patch.openingBalanceDate ?? loan.openingBalanceDate;
  const mergedOpeningPrincipalBalance = patch.openingPrincipalBalance ?? loan.openingPrincipalBalance;
  const mergedOriginalPrincipal = patch.originalPrincipal ?? loan.originalPrincipal;
  const mergedMaturityDate = patch.maturityDate ?? loan.maturityDate;

  if (mergedOriginalPrincipal != null && mergedOriginalPrincipal < mergedOpeningPrincipalBalance) {
    throw new BadRequestError('originalPrincipal must be greater than or equal to openingPrincipalBalance');
  }

  if (mergedMaturityDate != null && mergedMaturityDate <= mergedOpeningBalanceDate) {
    throw new BadRequestError('maturityDate must be after openingBalanceDate');
  }

  const updatesSchedule =
    patch.firstPaymentDate !== undefined
    || patch.openingBalanceDate !== undefined
    || patch.paymentDayOfMonth !== undefined
    || patch.termMonths !== undefined;
  const mergedTermMonths = patch.termMonths ?? loan.termMonths;
  if (updatesSchedule && mergedTermMonths != null) {
    const mergedFirstPaymentDate =
      patch.firstPaymentDate
      ?? loan.firstPaymentDate
      ?? addMonthsClamped(
        mergedOpeningBalanceDate,
        1,
        patch.paymentDayOfMonth ?? loan.paymentDayOfMonth ?? mergedOpeningBalanceDate.getUTCDate(),
      );
    if (!isLoanTermWithinHorizon(mergedFirstPaymentDate, mergedTermMonths)) {
      throw new BadRequestError(`Loan schedule must fall between ${MIN_LOAN_YEAR} and ${MAX_LOAN_HORIZON_YEAR}`);
    }
  }
}

function assertLoanActive(loan: Pick<Loan, 'status'>) {
  if (loan.status === LoanStatus.CLOSED || loan.status === LoanStatus.PAID_OFF) {
    throw new ConflictError('Cannot modify a closed or paid-off loan', ERROR_CODE.LOAN_CLOSED);
  }
}

async function assertUniqueRateDate(loan: Loan, effectiveDate: Date, except?: LoanRatePeriod, em: EntityManager = DI.em) {
  const existing = await em.findOne(LoanRatePeriod, { deletedAt: undefined, effectiveDate, loanKey: loan, tenantKey: loan.tenantKey });
  if (existing && existing.loanRatePeriodKey !== except?.loanRatePeriodKey) throw rateDateTaken();
}

function buildLoanDto(loan: Loan, computed: Record<string, unknown> = {}) {
  const currency = loan.currencyKey as Currency | undefined;
  return {
    amortizationMethod: loan.amortizationMethod,
    annualInterestRateBps: loan.annualInterestRateBps,
    currency: currency ? { code: currency.code, currencyKey: currency.currencyKey } : undefined,
    firstPaymentDate: loan.firstPaymentDate,
    includeInNetWorth: loan.includeInNetWorth,
    loanKey: loan.loanKey,
    maturityDate: loan.maturityDate,
    name: loan.name,
    notes: loan.notes,
    openingBalanceDate: loan.openingBalanceDate,
    openingPrincipalBalance: loan.openingPrincipalBalance,
    originalPrincipal: loan.originalPrincipal,
    paymentDayOfMonth: loan.paymentDayOfMonth,
    paymentFrequency: loan.paymentFrequency,
    providerName: loan.providerName,
    rateType: loan.rateType,
    regularPaymentAmount: loan.regularPaymentAmount,
    status: loan.status,
    termMonths: loan.termMonths,
    type: loan.type,
    ...computed,
  };
}

function buildSuggestedAllocation(totalPaymentAmount: number, loan: Loan, outstandingPrincipal: number, ratePeriods: readonly LoanRatePeriodInput[], paymentDate: Date) {
  const annualInterestRateBps = loan.annualInterestRateBps ?? 0;
  const estimate = estimateRepaymentAllocation({
    annualInterestRateBps,
    outstandingPrincipal,
    paymentDate,
    paymentDayOfMonth: loan.paymentDayOfMonth ?? loan.firstPaymentDate?.getUTCDate(),
    ratePeriods,
    totalPaymentAmount,
  });
  return {
    feeAmount: estimate.feeAmount,
    interestAmount: estimate.interestAmount,
    needsReview: estimate.needsReview,
    negativeAmortization: estimate.negativeAmortization,
    principalAmount: estimate.principalAmount,
    totalPaymentAmount: estimate.totalPaymentAmount,
  };
}

async function summarizeOverviewRepayments(loans: Loan[], currency: Currency, tenant: Tenant, today: Date, timeZone: string | undefined) {
  const loansByKey = new Map(loans.map((loan) => [loan.loanKey, loan]));
  const repayments = loans.length ? await DI.em.find(LoanRepaymentLink, { ...liveLoanRepaymentWhere({ throughDate: repaymentQueryEnd(today, timeZone) }), loanKey: { $in: loans } }, {
    fields: [
      'feeAmount', 'interestAmount', 'loanKey', 'needsReview', 'paymentDate', 'totalPaymentAmount',
      'transactionKey.editedSettlementAmount', 'transactionKey.originalAmount', 'transactionKey.originalCurrencyKey',
      'transactionKey.settlementAmount', 'transactionKey.settlementCurrencyKey', 'transactionKey.transactionDate',
      'transactionKey.transactionStatusKey.name', 'transactionKey.uneditedSettlementAmount',
    ],
    filters: false,
    populate: ['transactionKey.transactionStatusKey'],
    strategy: LoadStrategy.JOINED,
  }) : [];
  const startOfMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const costs: { date: Date; fee: number; from: string; interest: number }[] = [];
  let repaymentsNeedingReviewCount = 0;
  for (const repayment of repayments) {
    const loan = loansByKey.get(repayment.loanKey.loanKey);
    if (!loan) continue;
    const transaction = repayment.transactionKey;
    const date = repaymentDateOf(repayment, transaction, timeZone);
    if (date > today) continue;
    const applies = repaymentApplies(repayment, transaction, loan);
    if (!applies) repaymentsNeedingReviewCount++;
    if (!applies || !isPostedStatusName(transaction.transactionStatusKey?.name)) continue;
    if (date >= startOfMonth && (repayment.interestAmount > 0 || repayment.feeAmount > 0)) {
      costs.push({ date, fee: repayment.feeAmount, from: loan.currencyKey.code, interest: repayment.interestAmount });
    }
  }
  const pairs = [...new Set(costs.map(({ from }) => from))].map((from) => ({ from, to: currency.code }));
  const rates = await loadRateTable(DI.em, pairs, { from: startOfMonth, to: today }, rateScope(tenant));
  const interestFeesThisMonth = costs.reduce((total, cost) => {
    const rate = rates.rateOn(cost.from, currency.code, cost.date);
    return rate === null ? total : total.plus(big(cost.interest).plus(cost.fee).times(rate));
  }, big(0));
  return { interestFeesThisMonth: roundDisplay(interestFeesThisMonth), repaymentsNeedingReviewCount };
}

/** The outstanding principal now: events dated after it are left out, so a future-dated correction does not change today's debt. */
async function currentOutstandingPrincipal(loan: Loan, asOfDate: Date, timeZone: string | undefined, em: EntityManager = DI.em): Promise<number> {
  const balances = await loadLoanBalances(em, [loan], { throughDate: asOfDate, timeZone });
  return balances.outstandingPrincipal(loan, asOfDate);
}

/**
 * The outstanding principal a payment that counts from `balanceDate` comes off, on the days the
 * check of the whole series uses ({@link keepLoanBalancesCovered}). `except` leaves out the
 * repayment being edited.
 */
async function outstandingPrincipalForPayment(loan: Loan, balanceDate: Date, timeZone: string | undefined, em: EntityManager, except?: LoanRepaymentLink): Promise<number> {
  const ledger = await loadLoanLedger(em, [loan], timeZone);
  return ledger.outstandingPrincipal(loan, balanceDate, except?.loanRepaymentLinkKey);
}

/** When to read the balance a payment at `paymentDate` came off: then, or at the start of its own day ({@link repaymentLedgerDay}) where that is later, so a correction of that day is in it. */
function balanceDateOf(paymentDate: Date, timeZone: string | undefined): Date {
  const day = repaymentLedgerDay({ paymentDate }, { transactionDate: paymentDate }, timeZone);
  return day > paymentDate ? day : paymentDate;
}

/** One loan's DTO, with the asset it is secured against. */
async function describeLoan(loan: Loan, appuser: Appuser, tenant: Tenant, timeZone: string | undefined) {
  const [description] = await describeLoans([loan], appuser, tenant, timeZone);
  return description;
}

async function describeLoans(loans: Loan[], appuser: Appuser, tenant: Tenant, timeZone: string | undefined) {
  const now = new Date();
  const today = loanToday(timeZone, now);
  const [balances, securedAssets] = await Promise.all([
    loadLoanBalances(DI.em, loans, { throughDate: today, timeZone }),
    securedAssetsOf(DI.em, loanViewer(appuser, tenant), loans, now),
  ]);
  return Promise.all(loans.map((loan) => enrichLoan(loan, today, balances.outstandingPrincipal(loan, today), securedAssets)));
}

/** `securedAssets`: the visible assets the loans are secured against (`securedAssetsOf`); a loan whose asset is absent shows none. */
async function enrichLoan(loan: Loan, now: Date, outstandingPrincipal: number, securedAssets: ReadonlyMap<number, SecuredAssetDto>) {
  const currentRate = await currentLoanRate(loan, now);

  const progress = calculateLoanProgress({
    openingPrincipalBalance: loan.openingPrincipalBalance,
    originalPrincipal: loan.originalPrincipal,
    outstandingPrincipal,
  });

  const remainingTermMonthsEstimated =
    currentRate != null && loan.regularPaymentAmount != null
      ? calculateRemainingTermMonths({
          annualInterestRateBps: currentRate,
          outstandingPrincipal,
          regularPaymentAmount: loan.regularPaymentAmount,
        })
      : null;

  const firstPayment = loan.firstPaymentDate;
  const paymentDay = loan.paymentDayOfMonth ?? firstPayment?.getUTCDate();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const upcoming = firstPayment && firstPayment.getTime() >= today
    ? firstPayment
    : paymentDay ? calculateNextPaymentDate(now, paymentDay) : null;
  const nextPaymentDate = loan.status === LoanStatus.ACTIVE && outstandingPrincipal > 0
    && (!loan.maturityDate || (upcoming && upcoming <= loan.maturityDate))
    ? upcoming
    : null;

  return buildLoanDto(loan, {
    // The rate in force today; the stored rate is the one before any rate change.
    annualInterestRateBps: currentRate,
    initialAnnualInterestRateBps: loan.annualInterestRateBps ?? null,
    nextPaymentDate,
    outstandingPrincipal,
    progressBasis: progress.progressBasis,
    progressPercentage: progress.progressPercentage,
    remainingTermMonthsEstimated,
    securedAsset: (loan.securedAssetKey && securedAssets.get(loan.securedAssetKey.manualAssetKey)) ?? null,
  });
}

async function getLoanRequestContext(req: Request): Promise<{ appuser: Appuser; tenant: Tenant; timeZone: string | undefined }> {
  const { query: { timezone } } = await zParse(loanViewerSchema, req);
  if (!req.user) {
    throw new BadRequestError('User not found');
  }
  const appuserTenant = await DI.em.getRepository(AppuserTenant).getAppuserTenantByAppuser(req.user);
  if (!appuserTenant) {
    throw new BadRequestError("User doesn't have AppuserTenant");
  }
  return { appuser: req.user, tenant: appuserTenant.tenantKey, timeZone: timezone };
}

async function loadOwnedLoan(
  loanId: number,
  appuser: Appuser,
  tenant: Tenant,
  { deleted = false, em = DI.em, lockMode }: { deleted?: boolean; em?: EntityManager; lockMode?: LockMode.PESSIMISTIC_WRITE } = {},
) {
  return em.findOne(
    Loan,
    { ...(deleted ? {} : { deletedAt: undefined }), loanKey: loanId, ownerAppuserKey: appuser, tenantKey: tenant },
    // Lock just the loan row so writes to unrelated accounts can proceed.
    lockMode ? { lockMode } : { populate: ['currencyKey'] },
  );
}

function loanViewer(appuser: Appuser, tenant: Tenant): TenantContext {
  return { appuserKey: appuser.appuserKey, tenantKey: tenant.tenantKey };
}

async function lockOwnedOutflowTransaction(em: EntityManager, transactionKey: number, tenant: Tenant) {
  const transaction = await em.findOne(Transaction, {
    // Filter status without a join, so the write lock applies to the transaction row.
    deletedAt: undefined,
    [raw(notExpiredTransactionSql)]: true,
    ...repaymentOutflow(),
    tenantKey: tenant,
    transactionKey,
  }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true });
  // Loaded apart: beside the lock, the merchant would be locked too, and every new transaction there with it.
  return transaction && em.populate(transaction, ['transactionMerchantKey']);
}

function rateDateTaken() {
  return new ConflictError('A rate period already exists for this effective date', ERROR_CODE.LOAN_RATE_DATE_TAKEN);
}

function repaymentOutflow(amount?: number) {
  const matches = amount === undefined ? { $lt: 0 } : { $eq: -amount };
  return {
    $and: [
      { $or: [{ editedSettlementAmount: matches }, { editedSettlementAmount: null, settlementAmount: matches }] },
      { $or: [{ uneditedSettlementAmount: null }, { uneditedSettlementAmount: { $lt: 0 } }] },
    ],
  } satisfies FilterQuery<Transaction>;
}

/** A repayment as the loan's repayment list shows it; linking and editing one answer the same. */
function serializeRepayment(repayment: LoanRepaymentLink, transaction: Transaction, loan: Loan, timeZone: string | undefined) {
  return {
    allocationSource: repayment.allocationSource,
    feeAmount: repayment.feeAmount,
    interestAmount: repayment.interestAmount,
    loanRepaymentLinkKey: repayment.loanRepaymentLinkKey,
    maximumPaymentAmount: repaymentPaymentMaximum(transaction, loan.currencyKey.currencyKey),
    needsReview: !repaymentApplies(repayment, transaction, loan),
    notes: repayment.notes ?? null,
    paymentDate: repaymentDateOf(repayment, transaction, timeZone),
    principalAmount: repayment.principalAmount,
    totalPaymentAmount: repayment.totalPaymentAmount,
    transaction: summarizeTransaction(transaction),
  };
}

/**
 * What linking and editing a repayment answer: the list's repayment, plus its loan, transaction
 * and member by key. The keys are kept for mobile app versions that expect them on these two
 * routes; `tenantKey` is always null.
 */
function serializeWrittenRepayment(repayment: LoanRepaymentLink, transaction: Transaction, loan: Loan, timeZone: string | undefined) {
  return {
    ...serializeRepayment(repayment, transaction, loan, timeZone),
    linkedByAppuserKey: repayment.linkedByAppuserKey.appuserKey,
    loanKey: loan.loanKey,
    tenantKey: null,
    transactionKey: transaction.transactionKey,
  };
}

function summarizeTransaction(transaction: Transaction) {
  const merchant: undefined | { name?: string } = transaction.transactionMerchantKey;
  return {
    description: transaction.description,
    merchantName: merchant?.name,
    settlementAmount: transaction.editedSettlementAmount ?? transaction.settlementAmount,
    transactionDate: transaction.transactionDate,
    transactionKey: transaction.transactionKey,
  };
}

/**
 * The rate in force on `date`: the latest rate period effective on or before it, else the
 * loan's stored rate. An unknown stored rate stays unknown (null) until a period takes effect;
 * nothing is assumed to be 0%.
 */
async function currentLoanRate(loan: Loan, date: Date, em: EntityManager = DI.em): Promise<null | number> {
  const periods = await em.find(LoanRatePeriod, { deletedAt: undefined, effectiveDate: { $lte: date }, loanKey: loan, tenantKey: loan.tenantKey }, { orderBy: { effectiveDate: QueryOrder.DESC } });
  if (loan.annualInterestRateBps == null) return periods[0]?.annualInterestRateBps ?? null;
  return resolveLoanRate(periods, date, loan.annualInterestRateBps);
}

async function loadRatePeriods(loan: Loan): Promise<LoanRatePeriodInput[]> {
  const periods = await DI.em.find(LoanRatePeriod, { deletedAt: undefined, loanKey: loan, tenantKey: loan.tenantKey }, { orderBy: { effectiveDate: QueryOrder.ASC } });
  return periods.map(({ annualInterestRateBps, effectiveDate }) => ({ annualInterestRateBps, effectiveDate }));
}

/** A dated rate can supply the opening rate when it covers the first accrual period. */
function openingScheduleRate(loan: Loan, periods: readonly LoanRatePeriodInput[], firstPayment: Date, paymentDay: number): number | undefined {
  const firstOpening = scheduledLoanPaymentDate(firstPayment, -1, paymentDay);
  return loan.annualInterestRateBps ?? periods.findLast((period) => period.effectiveDate <= firstOpening)?.annualInterestRateBps;
}

function serializeAdjustment(adjustment: LoanAdjustment) {
  return {
    amount: adjustment.amount,
    effectiveDate: adjustment.effectiveDate,
    loanAdjustmentKey: adjustment.loanAdjustmentKey,
    reason: adjustment.reason ?? null,
    type: adjustment.type,
  };
}

function serializeRatePeriod(ratePeriod: LoanRatePeriod) {
  return {
    annualInterestRateBps: ratePeriod.annualInterestRateBps,
    effectiveDate: ratePeriod.effectiveDate,
    loanRatePeriodKey: ratePeriod.loanRatePeriodKey,
  };
}
