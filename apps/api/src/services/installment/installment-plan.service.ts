import { type EntityManager, type FilterQuery, LockMode, type RequiredEntityData } from '@mikro-orm/core';
import { currencyDecimals } from '@wondermoney/shared';
import { Big } from 'big.js';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { Category } from '@entity/Category';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { Installment } from '@entity/Installment';
import { InstallmentPlan } from '@entity/InstallmentPlan';
import type { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { type CreditCardCycle, toCalendarDate, utcDayNumber } from '@service/account/credit-card-cycle';
import { fundedSettlementAmount } from '@service/transaction/funded-settlement';
import { lockAccounts } from '@service/transaction/transaction-lock';
import { isExpiredStatusName, isPendingStatusName, isPostedStatusName, onlyPosted } from '@service/transaction/transaction-status';
import { accountNameOrNull } from '@utils/account-name';
import { BadRequestError, ConflictError, ERROR_CODE, NotFoundError } from '@utils/errors';
import { addMoney, big, displayScale, subtractMoney, sumMoney, toNumber } from '@utils/money';

import { normalizeInstallmentStem, parseInstallmentMarker } from './installment-description';
import { buildInstallmentSchedule, type InstallmentDates, installmentStatus, type InstallmentStatus, rescheduleInstallments, startOfUtcDay } from './installment-schedule';
import { canSplitInstallments, isInstallmentCharge, splitInstallmentAmounts, totalInCents } from './installment-split';
import { buildInstallmentSuggestions, type InstallmentSuggestion } from './installment-suggestions';

/**
 * Installment plans: a card purchase split into fixed monthly installments.
 *
 * **Projections only.** A plan stores its future installments as {@link Installment} schedule
 * rows, never as transactions, so nothing about a plan changes a balance, net worth, the
 * transaction lists or a budget. A schedule row is `paid` while a live posted transaction carries
 * its plan and number (`Transaction.installmentPlanKey` + `installmentNumber`); the bank's row is
 * then the only record of the money, so a posted installment can never be counted twice.
 *
 * **Scoping.** Every read goes through the request's tenant filter: a plan follows its card, so the
 * other member's private card's plans, like another household's, do not exist for the caller.
 * Account and transaction lookups go through the same filter.
 *
 * **Locking.** Every write to a plan, its schedule or its links takes its card's row lock first
 * ({@link lockAccounts}), as a change of the card's cycle does (`credit-card-settings.service.ts`), so
 * a schedule is never dated by a cycle that is being replaced.
 */

const DAY_MS = 86_400_000;
/** A posted installment may land this many days outside its plan's schedule and still match. */
const MATCH_MARGIN_DAYS = 62;
/** How far back suggestions look for posted installments. */
const SUGGESTION_LOOKBACK_DAYS = 550;

export interface CreateInstallmentPlanInput {
  accountKey: number;
  categoryKey?: null | number;
  description: string;
  installmentCount: number;
  links?: { installmentNumber: number; transactionKey: number }[];
  purchaseDate: Date;
  totalAmount: number;
}

export interface InstallmentCommitmentDto {
  accountKey: number;
  /** Null when the account has no name (none stored, or only spaces). */
  accountName: null | string;
  activePlanCount: number;
  currency: string;
  nextInstallment: null | { amount: number; date: string; description: string; installmentCount: number; installmentNumber: number; installmentPlanKey: number };
  remainingAmount: number;
  remainingCount: number;
}

export interface InstallmentDto {
  amount: number;
  dueDate: null | string;
  installmentNumber: number;
  postedAmount: null | number;
  postedDate: null | string;
  scheduledDate: string;
  statementDate: null | string;
  status: InstallmentStatus;
  transactionKey: null | number;
}

export interface InstallmentPlanContext {
  tenant: Tenant;
  tenantKey: number;
  user: Appuser;
}

export interface InstallmentPlanDetailDto extends InstallmentPlanDto {
  installments: InstallmentDto[];
}

export interface InstallmentPlanDto {
  accountKey: number;
  /** Null when the account has no name (none stored, or only spaces). */
  accountName: null | string;
  categoryKey: null | number;
  currency: string;
  description: string;
  installmentCount: number;
  installmentPlanKey: number;
  nextInstallment: InstallmentDto | null;
  paidAmount: number;
  paidCount: number;
  purchaseDate: string;
  remainingAmount: number;
  remainingCount: number;
  totalAmount: number;
  unmatchedCount: number;
}

export interface InstallmentSuggestionDto extends InstallmentSuggestion {
  /** Null when the account has no name (none stored, or only spaces). */
  accountName: null | string;
  currency: string;
}

export interface UpdateInstallmentPlanInput {
  categoryKey?: null | number;
  description?: string;
  installmentCount?: number;
  purchaseDate?: Date;
  totalAmount?: number;
}

/** A posted row linked to a plan, as the schedule reads it. */
interface PostedRow {
  amount: number;
  date: Date | null;
  installmentNumber: number;
  planKey: number;
  transactionKey: number;
}

/** A total as the plan stores it: rounded once to its currency's cent, half away from zero (`installment-split.ts`). */
const roundCents = (amount: number, decimals: number) => totalInCents(amount, decimals) / 10 ** decimals;

/** A total that cannot give every installment a cent of its currency is refused, never stored. */
function assertSplittable(totalAmount: number, installmentCount: number, decimals: number): void {
  if (!canSplitInstallments(totalAmount, installmentCount, decimals)) {
    throw new BadRequestError(`A total of ${totalAmount} cannot be split into ${installmentCount} installments of at least ${(10 ** -decimals).toFixed(decimals)}`);
  }
}

/** The decimals of the currency a plan's card is in. Populate `accountKey.currencyKey` first. */
const decimalsOf = (plan: InstallmentPlan) => currencyDecimals(plan.accountKey.currencyKey.code);

async function cycleFor(em: EntityManager, accountKey: number): Promise<CreditCardCycle | null> {
  const detail = await em.findOne(CreditCardDetail, { accountKey: { accountKey }, deletedAt: null }, { refresh: true });
  return detail ? { paymentDueDay: detail.paymentDueDay, statementCloseDay: detail.statementCloseDay } : null;
}

/** Lock a plan's card, then read the plan again: a 404 when it was deleted meanwhile. */
async function lockPlan(em: EntityManager, plan: InstallmentPlan): Promise<void> {
  await lockAccounts(em, plan.tenantKey.tenantKey, [plan.accountKey.accountKey]);
  const current = await em.refresh(plan, { populate: PLAN_POPULATE });
  if (!current || current.deletedAt) throw new NotFoundError(`Installment plan not found: ${plan.installmentPlanKey}`);
}

/** The live posted rows linked to these plans, by plan. */
async function loadPostedRows(em: EntityManager, planKeys: number[]): Promise<Map<number, PostedRow[]>> {
  const byPlan = new Map<number, PostedRow[]>();
  if (planKeys.length === 0) return byPlan;
  const rows = await em.find(
    Transaction,
    onlyPosted({ deletedAt: null, installmentPlanKey: { installmentPlanKey: { $in: planKeys } } }),
    { filters: { [HIDDEN_FILTER]: false } },
  );
  for (const row of rows) {
    const amount = fundedSettlementAmount(row);
    if (!row.installmentPlanKey || row.installmentNumber == null || !amount) continue;
    const planKey = row.installmentPlanKey.installmentPlanKey;
    const list = byPlan.get(planKey) ?? [];
    list.push({ amount, date: row.transactionDate ?? null, installmentNumber: row.installmentNumber, planKey, transactionKey: row.transactionKey });
    byPlan.set(planKey, list);
  }
  return byPlan;
}

function toInstallmentDto(row: Installment, posted: PostedRow | undefined, scale: number, today: Date): InstallmentDto {
  return {
    amount: toNumber(row.amount),
    dueDate: row.dueDate ? toCalendarDate(row.dueDate) : null,
    installmentNumber: row.installmentNumber,
    postedAmount: posted ? toNumber(Math.abs(posted.amount), scale) : null,
    postedDate: posted?.date ? toCalendarDate(posted.date) : null,
    scheduledDate: toCalendarDate(row.scheduledDate),
    statementDate: row.statementDate ? toCalendarDate(row.statementDate) : null,
    status: installmentStatus({ linked: posted !== undefined, scheduledDate: row.scheduledDate }, today),
    transactionKey: posted?.transactionKey ?? null,
  };
}

/** Plans as the API returns them, each with its schedule and where every installment stands. */
export async function describePlans(em: EntityManager, plans: InstallmentPlan[], today: Date): Promise<InstallmentPlanDetailDto[]> {
  const planKeys = plans.map((plan) => plan.installmentPlanKey);
  const [schedule, posted] = await Promise.all([
    planKeys.length === 0 ? [] : em.find(Installment, { deletedAt: null, installmentPlanKey: { installmentPlanKey: { $in: planKeys } } }, { orderBy: { installmentNumber: 'asc' } }),
    loadPostedRows(em, planKeys),
  ]);
  const scheduleByPlan = new Map<number, Installment[]>();
  for (const row of schedule) {
    const key = row.installmentPlanKey.installmentPlanKey;
    scheduleByPlan.set(key, [...(scheduleByPlan.get(key) ?? []), row]);
  }

  return plans.map((plan) => {
    const scale = displayScale(plan.accountKey.currencyKey.code);
    const postedByNumber = new Map((posted.get(plan.installmentPlanKey) ?? []).map((row) => [row.installmentNumber, row]));
    const installments = (scheduleByPlan.get(plan.installmentPlanKey) ?? []).map((row) => toInstallmentDto(row, postedByNumber.get(row.installmentNumber), scale, today));
    const paid = installments.filter((row) => row.status === 'paid');
    const upcoming = installments.filter((row) => row.status === 'upcoming');
    return {
      accountKey: plan.accountKey.accountKey,
      accountName: accountNameOrNull(plan.accountKey.accountName),
      categoryKey: plan.categoryKey?.categoryKey ?? null,
      currency: plan.accountKey.currencyKey.code,
      description: plan.description,
      installmentCount: plan.installmentCount,
      installmentPlanKey: plan.installmentPlanKey,
      installments,
      nextInstallment: upcoming[0] ?? null,
      paidAmount: sumMoney(paid.map((row) => row.amount), scale),
      paidCount: paid.length,
      purchaseDate: toCalendarDate(plan.purchaseDate),
      remainingAmount: sumMoney(upcoming.map((row) => row.amount), scale),
      remainingCount: upcoming.length,
      totalAmount: toNumber(plan.totalAmount),
      unmatchedCount: installments.filter((row) => row.status === 'unmatched').length,
    };
  });
}

/** Drop the schedule array for list views. */
export function summarizePlan({ installments: _installments, ...plan }: InstallmentPlanDetailDto): InstallmentPlanDto {
  return plan;
}

const PLAN_POPULATE = ['accountKey', 'accountKey.currencyKey', 'categoryKey'] as const;

/** The plans the caller can see, newest purchase first. */
export async function listPlans(em: EntityManager, input: { accountKey?: number; tenantKey: number }): Promise<InstallmentPlan[]> {
  return em.find(
    InstallmentPlan,
    {
      accountKey: { deletedAt: null, ...(input.accountKey === undefined ? {} : { accountKey: input.accountKey }) },
      deletedAt: null,
      tenantKey: { tenantKey: input.tenantKey },
    },
    { orderBy: [{ purchaseDate: 'desc' }, { installmentPlanKey: 'desc' }], populate: PLAN_POPULATE },
  );
}

/** One plan the caller can see, or a 404: another household's, or one on the other member's private card, does not exist. */
export async function describePlan(em: EntityManager, plan: InstallmentPlan, today: Date): Promise<InstallmentPlanDetailDto> {
  const [described] = await describePlans(em, [plan], today);
  if (!described) throw new NotFoundError(`Installment plan not found: ${plan.installmentPlanKey}`);
  return described;
}

export async function findPlanOrFail(em: EntityManager, installmentPlanKey: number, tenantKey: number): Promise<InstallmentPlan> {
  const plan = await em.findOne(
    InstallmentPlan,
    { accountKey: { deletedAt: null }, deletedAt: null, installmentPlanKey, tenantKey: { tenantKey } },
    { populate: PLAN_POPULATE },
  );
  if (!plan) throw new NotFoundError(`Installment plan not found: ${installmentPlanKey}`);
  return plan;
}

async function findAccountOrFail(em: EntityManager, accountKey: number, tenantKey: number): Promise<Account> {
  const account = await em.findOne(Account, { accountKey, deletedAt: null, tenantKey: { tenantKey } }, { populate: ['currencyKey'] });
  if (!account) throw new NotFoundError(`Account not found: ${accountKey}`);
  return account;
}

async function findCategoryOrFail(em: EntityManager, categoryKey: number, tenantKey: number): Promise<Category> {
  const category = await em.findOne(Category, { $or: [{ tenantKey: { tenantKey } }, { tenantKey: null }], categoryKey, deletedAt: null });
  if (!category) throw new BadRequestError(`Category not found: ${categoryKey}`);
  return category;
}

/** Create a plan with its schedule, link the given transactions, then the posted ones that match. */
export async function createInstallmentPlan(em: EntityManager, input: CreateInstallmentPlanInput, context: InstallmentPlanContext): Promise<InstallmentPlan> {
  const account = await findAccountOrFail(em, input.accountKey, context.tenantKey);
  const category = input.categoryKey == null ? null : await findCategoryOrFail(em, input.categoryKey, context.tenantKey);
  const decimals = currencyDecimals(account.currencyKey.code);
  assertSplittable(input.totalAmount, input.installmentCount, decimals);
  const links = input.links ?? [];
  if (new Set(links.map((link) => link.installmentNumber)).size !== links.length) throw new BadRequestError('Each installment can be linked once');
  if (new Set(links.map((link) => link.transactionKey)).size !== links.length) throw new BadRequestError('Each transaction can pay one installment');

  return em.transactional(async (tx) => {
    await lockAccounts(tx, context.tenantKey, [account.accountKey]);
    const plan = tx.create(InstallmentPlan, {
      accountKey: account,
      categoryKey: category,
      createdByAppuserKey: context.user,
      description: input.description,
      installmentCount: input.installmentCount,
      purchaseDate: startOfUtcDay(input.purchaseDate),
      tenantKey: context.tenant,
      totalAmount: roundCents(input.totalAmount, decimals),
    }, { partial: true });
    await tx.flush();
    await writeSchedule(tx, plan);
    for (const link of links) await assignTransaction(tx, plan, link.installmentNumber, link.transactionKey);
    await tx.flush();
    await linkPostedInstallments(tx, { planKeys: [plan.installmentPlanKey], tenantKey: context.tenantKey });
    return plan;
  });
}

export async function updateInstallmentPlan(em: EntityManager, plan: InstallmentPlan, input: UpdateInstallmentPlanInput, context: InstallmentPlanContext, today = new Date()): Promise<void> {
  const category = input.categoryKey == null ? null : await findCategoryOrFail(em, input.categoryKey, context.tenantKey);
  const reschedules = input.installmentCount !== undefined || input.purchaseDate !== undefined || input.totalAmount !== undefined;

  await em.transactional(async (tx) => {
    await lockPlan(tx, plan);
    if (input.description !== undefined) plan.description = input.description;
    if (input.categoryKey !== undefined) plan.categoryKey = category;
    if (!reschedules) {
      await tx.persist(plan).flush();
      return;
    }

    const count = input.installmentCount ?? plan.installmentCount;
    if (count < plan.installmentCount) {
      await releaseUnfundedLinks(tx, plan, { installmentNumber: { $gt: count } });
    }
    const stored = toNumber(plan.totalAmount);
    const decimals = decimalsOf(plan);
    // A total that isn't edited stays as stored: a yen plan made in hundredths moves no amount when
    // only its date changes.
    let totalAmount = stored;
    if (input.totalAmount !== undefined && input.totalAmount !== stored) totalAmount = roundCents(input.totalAmount, decimals);
    if (count !== plan.installmentCount || totalAmount !== stored) assertSplittable(input.totalAmount ?? stored, count, decimals);
    await reviseSchedule(tx, plan, {
      installmentCount: count,
      purchaseDate: startOfUtcDay(input.purchaseDate ?? plan.purchaseDate),
      totalAmount,
    }, today);
    await linkPostedInstallments(tx, { planKeys: [plan.installmentPlanKey], tenantKey: context.tenantKey });
  });
}

/**
 * Date a card's open installments by its new cycle (`rescheduleInstallments`). Paid ones, and those
 * whose stored statement closed before `today` (`statementStatus`: open through its close day), keep
 * their dates; amounts never change. Run in the transaction that saves the cycle, holding the card's
 * row lock.
 *
 * Accepted limit: a wrong closing day can put an unpaid installment on a statement that has already
 * closed. Correcting the day then keeps that date, since nothing stored tells it from a statement
 * that closed on the right cycle.
 */
export async function rescheduleOpenInstallments(em: EntityManager, input: { accountKey: number; cycle: CreditCardCycle; tenantKey: number; today: Date }): Promise<void> {
  const plans = await em.find(InstallmentPlan, { accountKey: { accountKey: input.accountKey }, deletedAt: null, tenantKey: { tenantKey: input.tenantKey } }, { refresh: true });
  if (plans.length === 0) return;
  const planKeys = plans.map((plan) => plan.installmentPlanKey);
  const schedule = await em.find(Installment, { deletedAt: null, installmentPlanKey: { installmentPlanKey: { $in: planKeys } } }, { orderBy: { installmentNumber: 'asc' }, refresh: true });
  const posted = await loadPostedRows(em, planKeys);

  for (const plan of plans) {
    const paid = new Set((posted.get(plan.installmentPlanKey) ?? []).map((row) => row.installmentNumber));
    const rows = schedule.filter((row) => row.installmentPlanKey.installmentPlanKey === plan.installmentPlanKey);
    const dates = rescheduleInstallments({
      cycle: input.cycle,
      installments: rows.map((row) => ({ ...datesOf(row), kept: isSettled(row, paid, input.today) })),
      purchaseDate: plan.purchaseDate,
    });
    for (const [index, row] of rows.entries()) {
      const own = dates[index];
      if (own) em.assign(row, own);
    }
  }
  await em.flush();
}

function datesOf(row: Installment): InstallmentDates {
  return { dueDate: row.dueDate ?? null, scheduledDate: row.scheduledDate, statementDate: row.statementDate ?? null };
}

/**
 * Give a plan its new count, purchase date and total. An installment that is paid, or whose statement
 * has closed, keeps its number, dates and amount: only what is left of the total is split among the
 * others, and only they are dated by the new purchase date. An edit the kept ones leave no room for
 * is refused, as is a new purchase date when no other installment is left to follow it.
 */
async function reviseSchedule(em: EntityManager, plan: InstallmentPlan, to: { installmentCount: number; purchaseDate: Date; totalAmount: number }, today: Date): Promise<void> {
  const rows = await em.find(Installment, { deletedAt: null, installmentPlanKey: plan }, { orderBy: { installmentNumber: 'asc' }, refresh: true });
  const paid = new Set((await loadPostedRows(em, [plan.installmentPlanKey])).get(plan.installmentPlanKey)?.map((row) => row.installmentNumber));
  const kept = rows.filter((row) => isSettled(row, paid, today));
  const lastKept = kept.at(-1)?.installmentNumber ?? 0;
  if (to.installmentCount < lastKept) {
    throw new BadRequestError(`Installment ${lastKept} is already paid or on a closed statement; the plan cannot have fewer installments`);
  }

  const isMoved = utcDayNumber(to.purchaseDate) !== utcDayNumber(plan.purchaseDate);
  if (isMoved && kept.length === to.installmentCount) {
    throw new BadRequestError('Every installment is already paid or on a closed statement; the purchase date cannot change');
  }

  const amounts = new Map(rows.map((row) => [row.installmentNumber, toNumber(row.amount)]));
  if (to.installmentCount !== plan.installmentCount || to.totalAmount !== toNumber(plan.totalAmount)) {
    const keptNumbers = new Set(kept.map((row) => row.installmentNumber));
    const open = Array.from({ length: to.installmentCount }, (_, index) => index + 1).filter((number) => !keptNumbers.has(number));
    const keptAmount = sumMoney(kept.map((row) => row.amount));
    const left = subtractMoney(to.totalAmount, keptAmount);
    const decimals = decimalsOf(plan);
    // Kept installments of a yen plan made in hundredths can leave part of a yen, which counts for no installment.
    const whole = big(left).round(decimals, Big.roundDown).toNumber();
    if (open.length === 0 ? left !== 0 : !canSplitInstallments(whole, open.length, decimals)) {
      throw new BadRequestError(`The paid installments and those on closed statements already add up to ${keptAmount}, which leaves ${left} of the total for ${open.length} open installments`);
    }
    const shares = open.length === 0 ? [] : splitInstallmentAmounts(left, open.length, decimals);
    for (const [index, number] of open.entries()) amounts.set(number, shares[index] ?? 0);
  }

  // With the purchase where it was, only an installment that is new needs a date.
  const byNumber = new Map(rows.map((row) => [row.installmentNumber, row]));
  const planned = Array.from({ length: to.installmentCount }, (_, index) => byNumber.get(index + 1) ?? null);
  const dates = rescheduleInstallments({
    cycle: await cycleFor(em, plan.accountKey.accountKey),
    installments: planned.map((row) => row && { ...datesOf(row), kept: !isMoved || kept.includes(row) }),
    purchaseDate: to.purchaseDate,
  });

  em.assign(plan, to);
  await em.nativeDelete(Installment, { installmentNumber: { $gt: to.installmentCount }, installmentPlanKey: { installmentPlanKey: plan.installmentPlanKey } }, { filters: false });
  for (const [index, row] of planned.entries()) {
    const values = { amount: amounts.get(index + 1) ?? 0, ...dates[index] };
    if (row) em.assign(row, values);
    else em.create(Installment, { ...values, installmentNumber: index + 1, installmentPlanKey: plan, tenantKey: plan.tenantKey } as RequiredEntityData<Installment>, { partial: true });
  }
  await em.flush();
}

/** Whether an installment is paid, or on a statement that has closed: nothing changes it again. */
function isSettled(row: Installment, paid: ReadonlySet<number>, today: Date): boolean {
  return paid.has(row.installmentNumber) || (row.statementDate != null && utcDayNumber(row.statementDate) < utcDayNumber(today));
}

/** Rewrite a plan's schedule from its amount, count, purchase date and its card's cycle. */
async function writeSchedule(em: EntityManager, plan: InstallmentPlan): Promise<void> {
  await em.nativeDelete(Installment, { installmentPlanKey: { installmentPlanKey: plan.installmentPlanKey } }, { filters: false });
  const cycle = await cycleFor(em, plan.accountKey.accountKey);
  for (const row of buildInstallmentSchedule({ cycle, decimals: decimalsOf(plan), installmentCount: plan.installmentCount, purchaseDate: plan.purchaseDate, totalAmount: toNumber(plan.totalAmount) })) {
    em.create(Installment, { ...row, installmentPlanKey: plan, tenantKey: plan.tenantKey }, { partial: true });
  }
  await em.flush();
}

/**
 * Link a posted transaction to installment `installmentNumber` of `plan`, by hand or with a new plan's
 * `links`. The transaction must be a live row the caller can see, posted, on the plan's card, and not
 * already paying an installment. A posted payment already on the installment blocks the link.
 * Run inside the same transaction as the caller's flush so replacing a payment is atomic.
 *
 * Posted is the rule the automatic linker and the suggestions apply too (`isPostedStatusName`): a
 * pending charge can still change or drop out (400 `transaction_pending`), and an EXPIRED one never
 * moved money (400 `transaction_expired`). A row with no status (manual and older rows) is posted.
 * The two 409s carry their own codes, so a client can word them: `transaction_already_linked` and
 * `installment_already_paid`.
 */
async function assignTransaction(em: EntityManager, plan: InstallmentPlan, installmentNumber: number, transactionKey: number): Promise<void> {
  if (installmentNumber > plan.installmentCount) throw new BadRequestError(`Installment ${installmentNumber} is past the plan's ${plan.installmentCount}`);
  const transaction = await em.findOne(Transaction, { deletedAt: null, transactionKey }, { filters: { [HIDDEN_FILTER]: false }, populate: ['transactionStatusKey'] });
  if (!transaction) throw new NotFoundError(`Transaction not found: ${transactionKey}`);
  const status = transaction.transactionStatusKey?.name;
  if (isPendingStatusName(status)) throw new BadRequestError('The transaction is still pending; link it once it is posted', ERROR_CODE.TRANSACTION_PENDING);
  if (isExpiredStatusName(status)) throw new BadRequestError('The transaction expired and never moved money', ERROR_CODE.TRANSACTION_EXPIRED);
  if (transaction.accountKey?.accountKey !== plan.accountKey.accountKey) throw new BadRequestError('The transaction is not on the plan\'s account');
  if (!fundedSettlementAmount(transaction)) throw new BadRequestError('Link a posted transaction with a nonzero payment');
  const current = transaction.installmentPlanKey?.installmentPlanKey;
  if (current != null && (current !== plan.installmentPlanKey || transaction.installmentNumber !== installmentNumber)) {
    throw new ConflictError('The transaction already pays another installment', ERROR_CODE.TRANSACTION_ALREADY_LINKED);
  }
  const holder = await em.findOne(Transaction, { deletedAt: null, installmentNumber, installmentPlanKey: { installmentPlanKey: plan.installmentPlanKey } }, { filters: { [HIDDEN_FILTER]: false } });
  if (holder && holder.transactionKey !== transaction.transactionKey) {
    const released = await releaseUnfundedLinks(em, plan, { installmentNumber, transactionKey: holder.transactionKey });
    if (!released) throw new ConflictError(`Installment ${installmentNumber} is already paid by another transaction`, ERROR_CODE.INSTALLMENT_ALREADY_PAID);
  }
  transaction.installmentPlanKey = plan;
  transaction.installmentNumber = installmentNumber;
  // Linking by hand takes back an earlier manual unlink from this plan.
  if (transaction.installmentUnlinkedPlanKey?.installmentPlanKey === plan.installmentPlanKey) transaction.installmentUnlinkedPlanKey = null;
}

/** Release live links whose transactions have no posted payment. */
function isFundedInstallment(row: Parameters<typeof fundedSettlementAmount>[0] & { transactionStatusKey?: { name?: null | string } }): boolean {
  return isPostedStatusName(row.transactionStatusKey?.name) && Boolean(fundedSettlementAmount(row));
}

async function releaseUnfundedLinks(em: EntityManager, plan: InstallmentPlan, where: FilterQuery<Transaction>): Promise<boolean> {
  // Read under a lock so a concurrent sync cannot change the payment while it is being replaced.
  const rows = await em.find(Transaction, { $and: [where, { deletedAt: null, installmentPlanKey: plan }] }, {
    fields: ['editedSettlementAmount', 'settlementAmount', 'transactionKey', 'transactionStatusKey', 'uneditedSettlementAmount'],
    filters: { [HIDDEN_FILTER]: false },
    lockMode: LockMode.PESSIMISTIC_WRITE,
    orderBy: { transactionKey: 'asc' },
    refresh: true,
  });
  // Loaded apart: beside the lock, the status would be locked too, and it is every household's.
  await em.populate(rows, ['transactionStatusKey']);
  const unfunded = rows.filter((row) => !isFundedInstallment(row)).map((row) => row.transactionKey);
  if (unfunded.length === 0) return false;
  await em.nativeUpdate(Transaction, { transactionKey: { $in: unfunded } }, { installmentNumber: null, installmentPlanKey: null }, { filters: { [HIDDEN_FILTER]: false } });
  return true;
}

/** Delete a plan and its schedule. Its posted transactions stay, no longer linked, and forget being unlinked from it. */
export async function deleteInstallmentPlan(em: EntityManager, plan: InstallmentPlan): Promise<void> {
  await em.transactional(async (tx) => {
    await lockPlan(tx, plan);
    await tx.nativeUpdate(Transaction, { installmentPlanKey: { installmentPlanKey: plan.installmentPlanKey } }, { installmentNumber: null, installmentPlanKey: null }, { filters: false });
    await tx.nativeUpdate(Transaction, { installmentUnlinkedPlanKey: { installmentPlanKey: plan.installmentPlanKey } }, { installmentUnlinkedPlanKey: null }, { filters: false });
    await tx.nativeDelete(Installment, { installmentPlanKey: { installmentPlanKey: plan.installmentPlanKey } }, { filters: false });
    plan.deletedAt = new Date();
    tx.persist(plan);
    await tx.flush();
  });
}

/**
 * Link a posted transaction to one installment by hand, under {@link assignTransaction}'s rules.
 *
 * The amount is deliberately not compared with the installment's: banks round installments
 * differently and the last one absorbs the rounding, so a mismatch is not a reason to refuse a link
 * the person chose. The detail shows the posted amount beside the scheduled one.
 */
export async function linkInstallment(em: EntityManager, plan: InstallmentPlan, installmentNumber: number, transactionKey: number): Promise<void> {
  await em.transactional(async (tx) => {
    await lockPlan(tx, plan);
    await assignTransaction(tx, plan, installmentNumber, transactionKey);
    await tx.flush();
  });
}

/**
 * The installment is no longer paid by the row linked to it. The row remembers the plan it was
 * unlinked from, so the automatic linker does not link it to that plan again on the next sync;
 * {@link linkInstallment} to the same plan clears that.
 */
export async function unlinkInstallment(em: EntityManager, plan: InstallmentPlan, installmentNumber: number): Promise<void> {
  await em.transactional(async (tx) => {
    await lockPlan(tx, plan);
    const rows = await tx.find(Transaction, { installmentNumber, installmentPlanKey: { installmentPlanKey: plan.installmentPlanKey } }, { filters: { [HIDDEN_FILTER]: false } });
    for (const row of rows) {
      row.installmentPlanKey = null;
      row.installmentNumber = null;
      row.installmentUnlinkedPlanKey = plan;
    }
    await tx.flush();
  });
}

/** What is still to come on each card with a plan: the sum of the upcoming installments. */
export async function listCommitments(em: EntityManager, input: { accountKey?: number; tenantKey: number; today: Date }): Promise<InstallmentCommitmentDto[]> {
  const plans = await listPlans(em, input);
  const described = await describePlans(em, plans, input.today);
  const byAccount = new Map<number, InstallmentCommitmentDto & { nextDay: number }>();
  for (const plan of described) {
    const entry = byAccount.get(plan.accountKey) ?? {
      accountKey: plan.accountKey,
      accountName: plan.accountName,
      activePlanCount: 0,
      currency: plan.currency,
      nextDay: Number.POSITIVE_INFINITY,
      nextInstallment: null,
      remainingAmount: 0,
      remainingCount: 0,
    };
    entry.remainingAmount = addMoney(entry.remainingAmount, plan.remainingAmount, displayScale(plan.currency));
    entry.remainingCount += plan.remainingCount;
    if (plan.remainingCount > 0) entry.activePlanCount += 1;
    const next = plan.nextInstallment;
    if (next) {
      const day = utcDayNumber(new Date(`${next.scheduledDate}T00:00:00.000Z`));
      if (day < entry.nextDay) {
        entry.nextDay = day;
        entry.nextInstallment = { amount: next.amount, date: next.scheduledDate, description: plan.description, installmentCount: plan.installmentCount, installmentNumber: next.installmentNumber, installmentPlanKey: plan.installmentPlanKey };
      }
    }
    byAccount.set(plan.accountKey, entry);
  }
  return [...byAccount.values()].map(({ nextDay: _nextDay, ...entry }) => entry).sort((a, b) => a.accountKey - b.accountKey);
}

/**
 * Suggested plans from the caller's visible, unlinked posted rows whose description carries an
 * installment marker. Posted as everywhere installments link: a pending or EXPIRED row is left out,
 * so accepting a suggestion never links one. Read-only: accepting one is a `createInstallmentPlan`
 * with its links.
 */
export async function listSuggestions(em: EntityManager, input: { accountKey?: number; tenantKey: number; today: Date }): Promise<InstallmentSuggestionDto[]> {
  const since = new Date(startOfUtcDay(input.today).getTime() - SUGGESTION_LOOKBACK_DAYS * DAY_MS);
  const rows = await em.find(
    Transaction,
    onlyPosted({
      accountKey: { deletedAt: null, ...(input.accountKey === undefined ? {} : { accountKey: input.accountKey }) },
      deletedAt: null,
      // A cheap pre-filter; the parser decides.
      $or: [{ editedSettlementAmount: { $lt: 0 } }, { settlementAmount: { $lt: 0 } }],
      description: { $re: String.raw`\d{1,3}\s*(/|de |of )\s*\d{1,3}` },
      installmentPlanKey: null,
      tenantKey: { tenantKey: input.tenantKey },
      transactionDate: { $gte: since },
    }),
    { populate: ['accountKey', 'accountKey.currencyKey'] },
  );
  const accounts = new Map(rows.flatMap((row) => (row.accountKey ? [[row.accountKey.accountKey, row.accountKey] as const] : [])));
  const suggestions = buildInstallmentSuggestions(rows.flatMap((row) => {
    const amount = fundedSettlementAmount(row);
    return row.accountKey && row.transactionDate && amount != null && amount < 0 && row.description
      ? [{ accountKey: row.accountKey.accountKey, amount, currency: row.accountKey.currencyKey.code, description: row.description, transactionDate: row.transactionDate, transactionKey: row.transactionKey }]
      : [];
  }));
  return suggestions.map((suggestion) => {
    const account = accounts.get(suggestion.accountKey);
    return { ...suggestion, accountName: accountNameOrNull(account?.accountName), currency: account?.currencyKey.code ?? '' };
  });
}

/**
 * Link posted bank rows to the installments they pay, so a posted installment reads as paid
 * instead of being counted next to its projection. Run after a sync or an import and when a plan
 * is created or rescheduled. A posted match can replace a pending or dropped link.
 *
 * A row is linked only when it is a posted charge (pending and EXPIRED rows wait or never link, as
 * for a link by hand) on the plan's card whose description names the
 * installment (`PARC 03/12`: number 3 of a 12-installment plan), whose amount is that installment's
 * or one the bank's own rounding can make of it (`isInstallmentCharge`), and whose date
 * is within the plan's schedule give or take two months (some banks date every installment on the
 * purchase day). When two plans fit, the purchase name in the description must pick one; when it
 * cannot, the row is left for the user to link. When several charges could pay one installment, those
 * whose purchase name matches the plan's come first, then those of exactly its amount, whatever their
 * dates. A row a member unlinked from a plan by hand is never
 * linked to that plan again (`Transaction.installmentUnlinkedPlanKey`).
 *
 * Every run looks at all the unlinked charges in the plans' windows, not only new ones, so a pending
 * charge the sync promotes to posted in place is linked by that sync's own run.
 *
 * `tenantKey` is explicit, so the same code runs in a request and in the sync worker.
 */
export async function linkPostedInstallments(em: EntityManager, input: { accountKeys?: number[]; planKeys?: number[]; tenantKey: number }): Promise<number> {
  return em.transactional((tx) => matchPostedInstallments(tx, input));
}

async function matchPostedInstallments(em: EntityManager, input: { accountKeys?: number[]; planKeys?: number[]; tenantKey: number }): Promise<number> {
  const where: FilterQuery<InstallmentPlan> = {
    deletedAt: null,
    tenantKey: { tenantKey: input.tenantKey },
    ...(input.planKeys ? { installmentPlanKey: { $in: input.planKeys } } : {}),
    ...(input.accountKeys ? { accountKey: { accountKey: { $in: input.accountKeys } } } : {}),
  };
  const cards = new Set((await em.find(InstallmentPlan, where)).map((plan) => plan.accountKey.accountKey));
  await lockAccounts(em, input.tenantKey, [...cards]);
  // Read again under the locks. A plan on a card that had none a moment ago waits for the next run.
  const plans = (await em.find(InstallmentPlan, where, { populate: ['accountKey.currencyKey'], refresh: true })).filter((plan) => cards.has(plan.accountKey.accountKey));
  if (plans.length === 0) return 0;

  const planKeys = plans.map((plan) => plan.installmentPlanKey);
  const [schedule, linkedPayments] = await Promise.all([
    em.find(Installment, { deletedAt: null, installmentPlanKey: { installmentPlanKey: { $in: planKeys } } }, { refresh: true }),
    em.find(Transaction, { deletedAt: null, installmentPlanKey: { installmentPlanKey: { $in: planKeys } } }, {
      fields: ['editedSettlementAmount', 'installmentNumber', 'installmentPlanKey', 'settlementAmount', 'transactionKey', 'transactionStatusKey.name', 'uneditedSettlementAmount'],
      filters: { [HIDDEN_FILTER]: false }, populate: ['transactionStatusKey'],
    }),
  ]);
  const taken = new Set<string>();
  const unfunded = new Map<string, number>();
  for (const row of linkedPayments) {
    const slot = `${row.installmentPlanKey?.installmentPlanKey}:${row.installmentNumber}`;
    if (isFundedInstallment(row)) taken.add(slot);
    else unfunded.set(slot, row.transactionKey);
  }
  const rowsByPlan = new Map<number, Map<number, Installment>>();
  for (const row of schedule) {
    const key = row.installmentPlanKey.installmentPlanKey;
    const map = rowsByPlan.get(key) ?? new Map<number, Installment>();
    map.set(row.installmentNumber, row);
    rowsByPlan.set(key, map);
  }

  const windowOf = (plan: InstallmentPlan) => {
    const dates = [...(rowsByPlan.get(plan.installmentPlanKey)?.values() ?? [])].map((row) => row.scheduledDate.getTime());
    return { from: Math.min(plan.purchaseDate.getTime(), ...dates) - MATCH_MARGIN_DAYS * DAY_MS, to: Math.max(plan.purchaseDate.getTime(), ...dates) + (MATCH_MARGIN_DAYS + 1) * DAY_MS };
  };
  const windows = new Map(plans.map((plan) => [plan.installmentPlanKey, windowOf(plan)]));
  const accountKeys = [...new Set(plans.map((plan) => plan.accountKey.accountKey))];
  const earliest = Math.min(...[...windows.values()].map((window) => window.from));

  const candidates = await em.find(
    Transaction,
    onlyPosted({
      $or: [{ editedSettlementAmount: { $lt: 0 } }, { settlementAmount: { $lt: 0 } }],
      accountKey: { accountKey: { $in: accountKeys } },
      deletedAt: null,
      installmentPlanKey: null,
      transactionDate: { $gte: new Date(earliest) },
    }),
    { filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionDate: 'asc', transactionKey: 'asc' } },
  );

  const charges = candidates.flatMap((candidate) => {
    const marker = parseInstallmentMarker(candidate.description);
    const amount = fundedSettlementAmount(candidate);
    return marker && candidate.transactionDate && amount != null && amount < 0 ? [{ amount: -amount, candidate, marker, time: candidate.transactionDate.getTime() }] : [];
  });

  const isNamed = (plan: InstallmentPlan, stem: string) => {
    const name = normalizeInstallmentStem(plan.description);
    return stem.length > 0 && name.length > 0 && (name.includes(stem) || stem.includes(name));
  };
  /** Links the charges that fit one plan and match it at `worst` or better: 0 its name and the exact amount, 1 its name, 2 the exact amount, 3 neither. */
  const linkFitting = async (worst: number): Promise<number> => {
    let linked = 0;
    for (const { amount, candidate, marker, time } of charges) {
      if (candidate.installmentPlanKey) continue;
      const fitting = plans.filter((plan) => {
        if (plan.accountKey.accountKey !== candidate.accountKey?.accountKey) return false;
        if (candidate.installmentUnlinkedPlanKey?.installmentPlanKey === plan.installmentPlanKey) return false;
        if (plan.installmentCount !== marker.installmentCount) return false;
        if (taken.has(`${plan.installmentPlanKey}:${marker.installmentNumber}`)) return false;
        const row = rowsByPlan.get(plan.installmentPlanKey)?.get(marker.installmentNumber);
        if (!row) return false;
        const isPart = isInstallmentCharge({
          charge: amount, count: plan.installmentCount, decimals: decimalsOf(plan), number: marker.installmentNumber, scheduled: toNumber(row.amount), total: toNumber(plan.totalAmount),
        });
        if (!isPart) return false;
        const window = windows.get(plan.installmentPlanKey);
        return window !== undefined && time >= window.from && time < window.to;
      });
      const stem = normalizeInstallmentStem(marker.stem);
      const chosen = fitting.length > 1 && stem
        ? fitting.filter((plan) => isNamed(plan, stem))
        : fitting;
      const plan = chosen.length === 1 ? chosen[0] : undefined;
      if (!plan) continue;
      // Exact in the currency's own smallest amounts, checked once the plan is chosen: an exact amount never outweighs the purchase name.
      const scheduled = rowsByPlan.get(plan.installmentPlanKey)?.get(marker.installmentNumber)?.amount ?? 0;
      const exact = totalInCents(scheduled, decimalsOf(plan)) === totalInCents(amount, decimalsOf(plan));
      if ((isNamed(plan, stem) ? 0 : 2) + (exact ? 0 : 1) > worst) continue;
      const slot = `${plan.installmentPlanKey}:${marker.installmentNumber}`;
      const previousKey = unfunded.get(slot);
      if (previousKey !== undefined && !await releaseUnfundedLinks(em, plan, { installmentNumber: marker.installmentNumber, transactionKey: previousKey })) continue;
      candidate.installmentPlanKey = plan;
      candidate.installmentNumber = marker.installmentNumber;
      taken.add(slot);
      linked += 1;
    }
    return linked;
  };
  let linked = 0;
  for (const worst of [0, 1, 2, 3]) linked += await linkFitting(worst);
  if (linked > 0) await em.flush();
  return linked;
}

/** Plans of the given accounts with installments still to come, for the forecast and the calendar. */
export async function loadUpcomingInstallments(em: EntityManager, input: { accountKeys?: number[]; from: Date; tenantKey: number; to: Date }) {
  const plans = await em.find(
    InstallmentPlan,
    {
      accountKey: { deletedAt: null, ...(input.accountKeys ? { accountKey: { $in: input.accountKeys } } : {}) },
      deletedAt: null,
      tenantKey: { tenantKey: input.tenantKey },
    },
    { populate: PLAN_POPULATE },
  );
  if (plans.length === 0) return [];
  const planKeys = plans.map((plan) => plan.installmentPlanKey);
  const [schedule, posted] = await Promise.all([
    em.find(Installment, {
      deletedAt: null,
      installmentPlanKey: { installmentPlanKey: { $in: planKeys } },
      scheduledDate: { $gte: toCalendarDate(input.from), $lte: toCalendarDate(input.to) },
    }, { orderBy: { installmentNumber: 'asc', scheduledDate: 'asc' } }),
    loadPostedRows(em, planKeys),
  ]);
  const planByKey = new Map(plans.map((plan) => [plan.installmentPlanKey, plan]));
  return schedule.flatMap((row) => {
    const plan = planByKey.get(row.installmentPlanKey.installmentPlanKey);
    if (!plan) return [];
    const paid = (posted.get(plan.installmentPlanKey) ?? []).some((postedRow) => postedRow.installmentNumber === row.installmentNumber);
    return [{
      accountKey: plan.accountKey.accountKey,
      amount: toNumber(row.amount),
      currency: plan.accountKey.currencyKey.code,
      date: row.scheduledDate,
      installmentCount: plan.installmentCount,
      installmentNumber: row.installmentNumber,
      installmentPlanKey: plan.installmentPlanKey,
      name: plan.description,
      paid,
    }];
  });
}
