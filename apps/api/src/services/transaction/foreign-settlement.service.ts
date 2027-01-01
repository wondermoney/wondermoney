/**
 * Putting a transaction in another currency into its account's currency.
 *
 * An account's balance is in one currency, so a row that moves it needs an amount in that currency.
 * A purchase of 42.50 USD on a EUR account is stored as what it cost: the settlement amount is
 * 38.25 EUR, the original amount 42.50 USD, and `settlementExchangeRate` the rate between them.
 *
 * - **Once.** The amount is worked out when the row is written, at the rate for the transaction's
 *   day (`exchange-rate.ts`), and stands. Later rates and the household's overrides do not move it.
 * - **Estimated.** Worked out from a rate too old for the day, it stays `provisional` and is worked
 *   out again when a better rate for that day arrives ({@link isEstimated}). Once exact, it stands.
 * - **Stated wins.** An amount the person, the file or the bank gives in the account's currency is
 *   taken as it is. Only an amount worked out here is worked out again when a person moves the row
 *   to another day ({@link settledByUs}).
 * - **Which of these it was** is kept on the row (`settlementBasis`). A row from before it was kept
 *   is read from its rate and `fxStatus`, as it was then.
 * - **No rate.** A person typing a transaction is asked what they were charged
 *   (`account_amount_required`). An imported row can't ask: it is stored in its own currency, `missing`
 *   and {@link NOT_COUNTED}, and counts in no balance until a rate arrives.
 * - **The bank's rows** stay as the bank sent them, which is how the next sync knows them.
 *
 * {@link restateForeignRows} does the same for rows already stored: those waiting for a rate, those
 * estimated, and those from before amounts were settled, which counted unconverted in the balance
 * and keep doing so until a rate settles them, or the account is recalculated or the row edited.
 */
import type { EntityManager } from '@mikro-orm/core';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import type { Account } from '@entity/Account';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { FxStatus, ManualTransferRole, SettlementBasis, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { TransactionImportSession, TransactionImportSessionStatus } from '@entity/TransactionImportSession';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { convertWithStatus, FX_STALE_AFTER_DAYS, type RateScope, rateScope, resolveExchangeRate } from '@service/currency/exchange-rate';
import { transactionsInExpenseGroups } from '@service/expense-group/expense-group-roles';
import { liveLoanLinkWhere } from '@service/loan/loan-link';
import { big, convertMoney, roundMoney, subtractMoney, sumMoney } from '@utils/money';

import { chainAccountAmount, isBankLinkedAccount, isForeignToAccount, loadChainRows, NOT_COUNTED, recalculateChainFromAccountBalance } from './balance-chain.service';
import type { PaymentAmount } from './paired-entry.service';
import { TransactionAuditService } from './transaction-audit.service';
import { isBankSyncedTransaction } from './transaction-deletion.service';
import { reconcileSplitsWithAmount } from './transaction-split.service';

/** `settlement_exchange_rate` is `numeric(18, 8)`. */
const RATE_SCALE = 8;

type AmountRow = Pick<Transaction,
  'appuserCurrencyExchangeRate' | 'appuserCurrencyKey' | 'appuserSettlementAmount' | 'editedSettlementAmount' | 'fxStatus' | 'originalAmount' | 'originalCurrencyKey' | 'settlementAmount' | 'settlementBasis' | 'settlementCurrencyKey' | 'settlementExchangeRate' | 'transactionDate' | 'uneditedSettlementAmount'>;

/** The row's amount in its owner's currency, from its settlement amount. */
export async function convertForOwner(em: EntityManager, row: AmountRow, date: Date, scope: RateScope): Promise<void> {
  if (row.settlementAmount == null || !row.settlementCurrencyKey || !row.appuserCurrencyKey) return;
  const converted = await convertWithStatus(em, row.settlementAmount, row.settlementCurrencyKey, row.appuserCurrencyKey, date, scope);
  row.appuserSettlementAmount = converted.amount;
  row.appuserCurrencyExchangeRate = converted.rate ?? undefined;
  row.fxStatus = converted.fxStatus;
}

/** `fxStatus` for an amount that rests on another worked out at `rate`: no better than either. */
export function onEstimate<T extends FxStatus | null | undefined>(status: T, estimated: boolean): FxStatus.PROVISIONAL | T {
  return estimated && status !== FxStatus.MISSING ? FxStatus.PROVISIONAL : status;
}

/**
 * Whether the row's stored amount in its owner's currency is a real conversion. Rows from before
 * `fxStatus` may hold the amount itself, unconverted: with no rate stored, one of those is not.
 */
function holdsConversion(row: AmountRow): boolean {
  if (row.appuserSettlementAmount == null || row.fxStatus === FxStatus.MISSING) return false;
  if (row.appuserCurrencyKey?.currencyKey === row.settlementCurrencyKey?.currencyKey || row.appuserCurrencyExchangeRate != null) return true;
  return row.fxStatus != null && row.appuserSettlementAmount !== row.settlementAmount;
}

/** The basis of an amount worked out at a rate of this `status`. */
function workedOutAt(status: SettlementRate['status']): SettlementBasis {
  return status === FxStatus.PROVISIONAL ? SettlementBasis.ESTIMATED : SettlementBasis.EXACT;
}

/** The rate a row stored before amounts were settled was converted at, when that was into `accountCurrency`. */
interface SettlementRate {
  rate: number;
  status: FxStatus.EXACT | FxStatus.PROVISIONAL;
}

function storedConversion(row: AmountRow, accountCurrency: Currency): null | SettlementRate {
  const { appuserCurrencyExchangeRate, appuserCurrencyKey, appuserSettlementAmount, settlementAmount } = row;
  if (!settlementAmount || appuserSettlementAmount == null || appuserCurrencyKey?.currencyKey !== accountCurrency.currencyKey || !holdsConversion(row)) return null;
  return {
    rate: appuserCurrencyExchangeRate ?? big(appuserSettlementAmount).div(big(settlementAmount)).toNumber(),
    status: row.fxStatus === FxStatus.PROVISIONAL ? FxStatus.PROVISIONAL : FxStatus.EXACT,
  };
}

/**
 * Put `row`, whose amount is in another currency, in `accountCurrency`: at the rate for its day, or
 * at `stated`, what the account was charged. With neither, the row keeps its amount, is marked not
 * converted, and false is returned. A row already in the account's currency keeps its amount, as stated.
 */
export async function settleInAccountCurrency(em: EntityManager, row: AmountRow, accountCurrency: Currency, scope: RateScope, stated?: number): Promise<boolean> {
  const { settlementAmount: amount, settlementCurrencyKey: currency, transactionDate: date } = row;
  if (amount == null || !currency || !date) return true;
  if (currency.currencyKey === accountCurrency.currencyKey) {
    row.settlementBasis ??= SettlementBasis.STATED;
    return true;
  }
  // What the file or the person gave in the account's currency beside the foreign amount.
  const charged = stated ?? (row.originalAmount != null && row.originalCurrencyKey?.currencyKey === accountCurrency.currencyKey ? row.originalAmount : undefined);
  // A row stored before amounts were settled may hold its conversion already: that one stands. One
  // estimated from an old rate only stands in while there is no rate for the day.
  const known = storedConversion(row, accountCurrency);
  const resolve = async (): Promise<null | SettlementRate> => (known?.status === FxStatus.EXACT ? known : (await resolveExchangeRate(em, currency, accountCurrency, date, scope)) ?? known);
  const resolved = charged === undefined ? await resolve() : null;
  if (charged === undefined && !resolved) {
    row.appuserSettlementAmount = null;
    row.appuserCurrencyExchangeRate = undefined;
    row.settlementExchangeRate = NOT_COUNTED;
    row.fxStatus = FxStatus.MISSING;
    return false;
  }
  const paid = row.uneditedSettlementAmount ?? amount;
  row.originalAmount = paid;
  row.originalCurrencyKey = currency;
  row.settlementCurrencyKey = accountCurrency;
  row.settlementBasis = resolved ? workedOutAt(resolved.status) : SettlementBasis.STATED;
  if (resolved) {
    row.settlementExchangeRate = roundMoney(resolved.rate, RATE_SCALE);
    row.settlementAmount = convertMoney(amount, resolved.rate);
    if (row.uneditedSettlementAmount != null) row.uneditedSettlementAmount = convertMoney(paid, resolved.rate);
    if (row.editedSettlementAmount != null) row.editedSettlementAmount = row.settlementAmount;
  } else {
    row.settlementExchangeRate = undefined;
    row.settlementAmount = charged;
    if (row.uneditedSettlementAmount != null) row.uneditedSettlementAmount = charged;
    if (row.editedSettlementAmount != null) row.editedSettlementAmount = charged;
  }
  await convertForOwner(em, row, date, scope);
  row.fxStatus = onEstimate(row.fxStatus, resolved?.status === FxStatus.PROVISIONAL);
  return true;
}

/**
 * Whether the row's amount in the account's currency was worked out here rather than stated, as its
 * `settlementBasis` says. A row without one, or edited since, is read from its amounts: worked out is its
 * original amount at its stored rate, that rate being one of ours (the feed's or the household's
 * own, a removed one included) for a day up to the row's. A rate nobody stored, or an amount that
 * is not what the rate gives, was stated.
 */
export async function settledByUs(em: EntityManager, row: Transaction, scope: RateScope): Promise<boolean> {
  const { originalAmount, originalCurrencyKey: from, settlementCurrencyKey: to, settlementExchangeRate: rate, transactionDate: date } = row;
  if (rate == null || originalAmount == null || row.settlementAmount == null || !from || !to || !date || from.currencyKey === to.currencyKey || isBankSyncedTransaction(row)) return false;
  if (row.settlementBasis != null && row.editedSettlementAmount == null) return row.settlementBasis !== SettlementBasis.STATED;
  return readsAsWorkedOut(em, row, scope);
}

/**
 * Whether an amount edit may go above the amount before any edit: one we worked out can be wrong
 * either way, and so may one stated at a rate that is also a stored one, which was always taken for
 * ours here. Raised, it is the person's amount all the same.
 */
export async function canBeRaised(em: EntityManager, row: Transaction, scope: RateScope): Promise<boolean> {
  return (await settledByUs(em, row, scope)) || (await readsAsWorkedOut(em, row, scope));
}

/** Whether the row's amounts alone, whatever its `settlementBasis`, look worked out here (see {@link settledByUs}). */
async function readsAsWorkedOut(em: EntityManager, row: Transaction, scope: RateScope): Promise<boolean> {
  const { originalAmount, originalCurrencyKey: from, settlementCurrencyKey: to, settlementExchangeRate: rate, transactionDate: date } = row;
  const settled = row.uneditedSettlementAmount ?? row.settlementAmount;
  if (rate == null || originalAmount == null || settled == null || !from || !to || !date || from.currencyKey === to.currencyKey || isBankSyncedTransaction(row)) return false;
  if (!(await storedRateDay(em, { date, from, rate, to }, scope))) return false;
  return isAmountAtRate(settled, originalAmount, rate) || row.editedSettlementAmount != null;
}

/** Whether `settled` is what `rate` makes of `original`. The stored rate keeps eight decimals of the one used, so a large amount may differ by a unit. */
export function isAmountAtRate(settled: number, original: number, rate: number): boolean {
  const tolerance = big(original).abs().times('1e-8').plus('0.0001');
  return big(convertMoney(original, rate)).minus(big(settled)).abs().lte(tolerance);
}

/** The latest day up to `date` that had `rate`, or null when none did. */
async function storedRateDay(em: EntityManager, { date, from, rate, to }: { date: Date; from: Currency; rate: number; to: Currency }, { tenantKey }: RateScope): Promise<Date | null> {
  const half = 0.5 * 10 ** -RATE_SCALE;
  const where = { date: { $lte: date }, fromCurrency: from, rate: { $gte: big(rate).minus(half).toNumber(), $lte: big(rate).plus(half).toNumber() }, toCurrency: to };
  const feed = await em.findOne(ExchangeRate, where, { orderBy: { date: 'desc' } });
  const override = tenantKey == null ? null : await em.findOne(ExchangeRateOverride, { ...where, tenantKey: { tenantKey } }, { filters: false, orderBy: { date: 'desc' } });
  const days = [feed, override].flatMap((row) => (row ? [new Date(row.date).getTime()] : []));
  return days.length > 0 ? new Date(Math.max(...days)) : null;
}

/**
 * Whether the row's amount in the account's currency rests on an estimated rate, so a better one
 * for its day works it out again. For a row that doesn't say (`settlementBasis`), `fxStatus` does; but
 * it also says how the owner's amount was converted, so where the owner's currency is another one,
 * the settlement rate's own day decides, and an amount a person edited counts as stated.
 */
export async function isEstimated(em: EntityManager, row: Transaction, scope: RateScope): Promise<boolean> {
  const { fxStatus, originalAmount, originalCurrencyKey: from, settlementCurrencyKey: to, settlementExchangeRate: rate, transactionDate: date } = row;
  if ((fxStatus !== FxStatus.PROVISIONAL && fxStatus !== FxStatus.MISSING) || !rate || originalAmount == null || !from || !to || !date) return false;
  if (from.currencyKey === to.currencyKey || isForeignToAccount(row) || isBankSyncedTransaction(row)) return false;
  if (row.settlementBasis != null) return row.settlementBasis === SettlementBasis.ESTIMATED;
  if (row.appuserCurrencyKey?.currencyKey === to.currencyKey) return fxStatus === FxStatus.PROVISIONAL;
  if (row.editedSettlementAmount != null || !(await settledByUs(em, row, scope))) return false;
  const day = await storedRateDay(em, { date, from, rate, to }, scope);
  return day !== null && date.getTime() - day.getTime() > FX_STALE_AFTER_DAYS * 86_400_000;
}

/** Whether a new day's rate works the row's amount out again: not one a person stated or corrected. */
export async function isWorkedOut(em: EntityManager, row: Transaction, scope: RateScope): Promise<boolean> {
  return (await isEstimated(em, row, scope)) || (row.editedSettlementAmount == null && (await settledByUs(em, row, scope)));
}

/** Work a settled row's amounts out again at `next`. An edit that took part of the payment keeps its part. */
async function settleAgain(em: EntityManager, row: Transaction, next: SettlementRate, date: Date, scope: RateScope): Promise<void> {
  const { editedSettlementAmount: edited, originalAmount, settlementExchangeRate: rate } = row;
  if (originalAmount == null || !rate) return;
  const full = convertMoney(originalAmount, next.rate);
  const amount = edited == null ? full : roundMoney(big(edited).times(next.rate).div(rate));
  if (row.uneditedSettlementAmount != null) row.uneditedSettlementAmount = full;
  if (edited != null) row.editedSettlementAmount = amount;
  row.settlementAmount = amount;
  row.settlementExchangeRate = roundMoney(next.rate, RATE_SCALE);
  row.settlementBasis = workedOutAt(next.status);
  await convertForOwner(em, row, date, scope);
  row.fxStatus = onEstimate(row.fxStatus, next.status === FxStatus.PROVISIONAL);
}

/**
 * The row's amounts for a new `date` (already set on it). An amount worked out here is worked out
 * again at the new day's rate; when that day has none it stays, as an estimate. One a person stated
 * or corrected stands. `workedOut` is {@link isWorkedOut} for the row before its date changed.
 */
export async function resettleForDate(em: EntityManager, row: Transaction, account: Account, date: Date, workedOut: boolean, scope: RateScope): Promise<void> {
  const known = { amount: row.appuserSettlementAmount, rate: row.appuserCurrencyExchangeRate };
  if (isForeignToAccount(row) && (await canBeRestated(em, row))) {
    // What it was converted to was for the day it had.
    const converted = holdsConversion(row);
    const owned = converted || row.settlementExchangeRate === NOT_COUNTED;
    if (converted) row.fxStatus = FxStatus.PROVISIONAL;
    if (!(await settleInAccountCurrency(em, row, account.currencyKey, scope)) && owned) await keepOwnersAmount(em, row, date, known, scope);
    return;
  }
  if (workedOut && row.originalCurrencyKey && row.settlementCurrencyKey && row.settlementExchangeRate) {
    const resolved = await resolveExchangeRate(em, row.originalCurrencyKey, row.settlementCurrencyKey, date, scope);
    if (resolved) {
      await settleAgain(em, row, resolved, date, scope);
      return;
    }
  }
  // Left in its own currency, a row that counts in no balance still waits for its account's.
  if (isForeignToAccount(row) && row.settlementExchangeRate === NOT_COUNTED) {
    await keepOwnersAmount(em, row, date, known, scope);
    return;
  }
  await convertForOwner(em, row, date, scope);
  row.fxStatus = onEstimate(row.fxStatus, workedOut);
  // Where only the amounts said it was worked out, they go on saying so.
  if (workedOut && row.settlementBasis != null) row.settlementBasis = SettlementBasis.ESTIMATED;
}

/** How {@link restateForeignRows} runs. */
export interface RestateOptions {
  /** The member editing, for the audit; a system pass has none. */
  actorAppuserKey?: number;
  /** When balances in the owner's currency are valued. Defaults to now. */
  now?: Date;
  /**
   * Which rows to settle: `all` in another currency or estimated; those a new rate may settle
   * (`waiting`: with no converted amount, or estimated), which leaves a row it cannot settle as it is;
   * or one in another currency (`transactionKey`), at `stated` when the person says what the
   * account was charged.
   */
  rows: 'all' | 'waiting' | { stated?: number; transactionKey: number };
  /** The audit's source. */
  source: string;
}

/** What {@link restateForeignRows} did. */
export interface RestateResult {
  /** Payments of a transfer a person linked whose estimate moved: an entry added for one follows it (`paired-entry.service.ts`), which is the caller's to do. */
  moved: { before: PaymentAmount; payment: Transaction }[];
  /** How many rows were settled. */
  settled: number;
}

/** The owner's amount of a row still waiting for its account's, when it was `known`: converted at `date`, or as it was with no rate. */
async function keepOwnersAmount(em: EntityManager, row: Transaction, date: Date, known: { amount?: null | number; rate?: number }, scope: RateScope): Promise<void> {
  if (known.amount != null) await convertForOwner(em, row, date, scope);
  if (known.amount == null || row.appuserSettlementAmount == null) {
    row.appuserSettlementAmount = known.amount;
    row.appuserCurrencyExchangeRate = known.rate;
  }
  row.fxStatus = FxStatus.MISSING;
}

/**
 * Which stored rows keep the amount they have: the ones a bank sent, and the ones a refund link, a
 * loan repayment, a shared expense or a group settlement counts on. Those record amounts in the
 * row's currency, and would stop counting, or change what is owed, if it changed under them.
 */
async function rowsToLeave(em: EntityManager, rows: Transaction[]): Promise<Set<number>> {
  const left = new Set(rows.filter((row) => isBankSyncedTransaction(row)).map((row) => row.transactionKey));
  const keys = rows.map((row) => row.transactionKey).filter((key) => !left.has(key));
  if (keys.length === 0) return left;
  const links = await em.find(TransactionReimbursement, {
    $or: [{ expenseTransactionKey: { transactionKey: { $in: keys } } }, { reimbursementTransactionKey: { transactionKey: { $in: keys } } }], deletedAt: null,
  }, { filters: false });
  for (const link of links) for (const { transactionKey } of [link.expenseTransactionKey, link.reimbursementTransactionKey]) left.add(transactionKey);
  const repayments = await em.find(LoanRepaymentLink, { ...liveLoanLinkWhere(), transactionKey: { transactionKey: { $in: keys } } }, { filters: false });
  for (const repayment of repayments) left.add(repayment.transactionKey.transactionKey);
  for (const key of await transactionsInExpenseGroups(em, keys)) left.add(key);
  return left;
}

/** Whether a stored row in another currency may be put in its account's (see {@link rowsToLeave}). */
export async function canBeRestated(em: EntityManager, row: Transaction): Promise<boolean> {
  return !(await rowsToLeave(em, [row])).has(row.transactionKey);
}

/**
 * Settle an account's stored rows in another currency, and bring its balance with them. Call it in the
 * transaction that holds the account's lock, with the account loaded; on an account with nothing to do
 * it writes nothing, so it can be repeated.
 *
 * On a bank account the bank's balance stands and the rows' balances follow. On a manual account
 * the balance moves by the difference, except for rows an import counted backwards from the balance
 * the person had stated: that balance already included them, so the opening balance moves instead
 * ({@link countedBackwards}), unless the person stated that one since. Asked for `all` or for one row, a row that has no rate stops counting,
 * if it did.
 */
export async function restateForeignRows(em: EntityManager, account: Account, { actorAppuserKey, now = new Date(), rows: which, source }: RestateOptions): Promise<RestateResult> {
  await em.populate(account, ['currencyKey', 'accountOwnerAppuserKey.currencyKey'], { filters: false });
  const estimates = { fxStatus: { $in: [FxStatus.MISSING, FxStatus.PROVISIONAL] }, originalCurrencyKey: { $ne: account.currencyKey }, settlementCurrencyKey: account.currencyKey, settlementExchangeRate: { $ne: null } };
  const candidates = await em.find(Transaction, {
    $or: [{ settlementCurrencyKey: { $ne: account.currencyKey } }, ...(typeof which === 'object' ? [] : [estimates])],
    accountKey: account,
    deletedAt: null,
    transactionDate: { $ne: null },
  }, { filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' }, populate: ['appuserCurrencyKey', 'originalCurrencyKey', 'settlementCurrencyKey'] });
  if (candidates.length === 0) return { moved: [], settled: 0 };

  const scope = rateScope(account.tenantKey);
  const chain = await loadChainRows(em, account, { transactionDate: { $ne: null } });
  const effects = new Map(chain.map((row) => [row.transactionKey, chainAccountAmount(row) ?? 0]));
  const wanted = candidates.filter((row) => (typeof which === 'object' ? row.transactionKey === which.transactionKey : which === 'all' || !isForeignToAccount(row) || row.fxStatus === FxStatus.MISSING));
  const left = await rowsToLeave(em, wanted);
  const actorType = actorAppuserKey === undefined ? TransactionAuditActorType.SYSTEM : TransactionAuditActorType.USER;
  const moved: RestateResult['moved'] = [];
  const settled: Transaction[] = [];
  let stoppedCounting = false;
  for (const row of wanted) {
    if (left.has(row.transactionKey)) continue;
    const before = amountsOf(row);
    const foreign = isForeignToAccount(row);
    const outcome = foreign
      ? await settleStored(em, row, account.currencyKey, scope, { keepWithoutRate: which === 'waiting', stated: typeof which === 'object' ? which.stated : undefined })
      : await improveEstimate(em, row, scope);
    if (outcome === 'unchanged') continue;
    if (outcome === 'settled') settled.push(row);
    else stoppedCounting = true;
    // One settled only now has another currency than it had, which no entry follows.
    if (!foreign && row.manualTransferRole === ManualTransferRole.OUTGOING) moved.push({ before: { amount: before.settlementAmount, currencyKey: account.currencyKey.currencyKey }, payment: row });
    await auditAmounts(em, account, row, before, { actorAppuserKey, actorType, source });
    if (outcome === 'settled') await reconcileSplitsWithAmount(em, row, { actorAppuserKey, actorType, source }, { sameMoney: true });
  }

  // A bank account's stored balances may still count its rows the old way, whatever was settled.
  if (settled.length === 0 && !stoppedCounting && (which === 'waiting' || !isBankLinkedAccount(account))) return { moved, settled: 0 };
  await em.flush();

  if (!isBankLinkedAccount(account)) {
    if (account.openingBalance == null && chain[0]?.balance != null) account.openingBalance = subtractMoney(chain[0].balance, effects.get(chain[0].transactionKey) ?? 0);
    const backwards = await countedBackwards(em, account, settled);
    const shift = sumMoney(settled.filter((row) => backwards.has(row.transactionKey) && effects.has(row.transactionKey))
      .map((row) => subtractMoney(chainAccountAmount(row) ?? 0, effects.get(row.transactionKey) ?? 0)));
    if (account.openingBalance != null) account.openingBalance = subtractMoney(account.openingBalance, shift);
    const { tail } = await recalculateChainFromAccountBalance(em, account);
    if (tail && chain.length > 0) await setBalance(em, account, tail, now, scope);
  }
  await recalculateChainFromAccountBalance(em, account);
  return { moved, settled: settled.length };
}

/**
 * {@link settleInAccountCurrency} for a stored row. With no rate it stops counting, or, with
 * `keepWithoutRate`, stays exactly as it was. An owner's amount that was known is not lost for want of a rate.
 */
async function settleStored(em: EntityManager, row: Transaction, accountCurrency: Currency, scope: RateScope, { keepWithoutRate, stated }: { keepWithoutRate: boolean; stated?: number }): Promise<'settled' | 'stopped' | 'unchanged'> {
  const before = { appuserCurrencyExchangeRate: row.appuserCurrencyExchangeRate, appuserSettlementAmount: row.appuserSettlementAmount, fxStatus: row.fxStatus, settlementExchangeRate: row.settlementExchangeRate };
  const waited = row.fxStatus === FxStatus.MISSING && row.settlementExchangeRate === NOT_COUNTED;
  const owned = waited ? row.appuserSettlementAmount != null : holdsConversion(row);
  const settled = await settleInAccountCurrency(em, row, accountCurrency, scope, stated);
  if (!settled && (keepWithoutRate || waited)) {
    Object.assign(row, before);
    return 'unchanged';
  }
  if (owned && row.appuserSettlementAmount == null) {
    row.appuserSettlementAmount = before.appuserSettlementAmount;
    if (settled) row.fxStatus = onEstimate(waited ? FxStatus.EXACT : before.fxStatus, row.settlementBasis === SettlementBasis.ESTIMATED);
    else row.appuserCurrencyExchangeRate = before.appuserCurrencyExchangeRate;
  }
  return settled ? 'settled' : 'stopped';
}

/** Work an estimated amount out again when there is a better rate for its day. */
async function improveEstimate(em: EntityManager, row: Transaction, scope: RateScope): Promise<'settled' | 'unchanged'> {
  const { originalCurrencyKey: from, settlementCurrencyKey: to, transactionDate: date } = row;
  if (!from || !to || !date || !(await isEstimated(em, row, scope))) return 'unchanged';
  const next = await resolveExchangeRate(em, from, to, date, scope);
  if (!next || (next.status === FxStatus.PROVISIONAL && roundMoney(next.rate, RATE_SCALE) === row.settlementExchangeRate)) return 'unchanged';
  // Known from the purchase itself, not converted from the estimate (`settleStored`): it stands.
  const owned = row.appuserCurrencyExchangeRate == null ? row.appuserSettlementAmount : null;
  await settleAgain(em, row, next, date, scope);
  if (owned != null && row.appuserSettlementAmount == null) {
    row.appuserSettlementAmount = owned;
    row.fxStatus = onEstimate<FxStatus>(FxStatus.EXACT, next.status === FxStatus.PROVISIONAL);
  }
  return 'settled';
}

/** The amounts of a row that settling changes, for the audit. */
function amountsOf(row: Transaction) {
  return {
    appuserSettlementAmount: row.appuserSettlementAmount ?? null,
    fxStatus: row.fxStatus ?? null,
    settlementAmount: row.settlementAmount ?? null,
    settlementExchangeRate: row.settlementExchangeRate === NOT_COUNTED ? null : row.settlementExchangeRate ?? null,
  };
}

async function auditAmounts(em: EntityManager, account: Account, row: Transaction, before: ReturnType<typeof amountsOf>, actor: { actorAppuserKey?: number; actorType: TransactionAuditActorType; source: string }): Promise<void> {
  const appuserKey = row.appuserKey?.appuserKey ?? account.accountOwnerAppuserKey?.appuserKey;
  if (appuserKey === undefined) return;
  const after = amountsOf(row);
  const changes = Object.fromEntries(Object.entries(before).map(([field, from]) => [field, { from, to: after[field as keyof typeof after] }]));
  await TransactionAuditService.log(em, {
    accountKey: account.accountKey,
    actorAppuserKey: actor.actorAppuserKey,
    actorType: actor.actorType,
    appuserKey,
    changes,
    eventType: actor.actorType === TransactionAuditActorType.USER ? TransactionAuditEventType.USER_EDIT : TransactionAuditEventType.SYSTEM_EDIT,
    source: actor.source,
    tenantKey: account.tenantKey.tenantKey,
    transactionKey: row.transactionKey,
  }, { flush: false });
}

/** The chain's tail as the account's balance, in its owner's currency too. */
async function setBalance(em: EntityManager, account: Account, tail: { appuserCurrencyBalance: null | number; balance: number }, now: Date, scope: RateScope): Promise<void> {
  account.balance = tail.balance;
  const owner = account.accountOwnerAppuserKey?.currencyKey;
  if (!owner || owner.currencyKey === account.currencyKey.currencyKey) {
    account.appuserCurrencyBalance = tail.appuserCurrencyBalance;
    return;
  }
  const converted = await convertWithStatus(em, tail.balance, account.currencyKey, owner, now, scope);
  if (converted.amount == null) return;
  account.appuserCurrencyBalance = converted.amount;
  account.fxStatus = converted.fxStatus;
}

/**
 * The rows an import counted backwards from the account's balance (`account-csv-balance-recalculation.service.ts`):
 * nothing already in the account was dated on or before them. A row typed or sent by a bank before
 * the import always was; so was another import's ({@link importsOf}). An account the import itself
 * created opened at zero with a balance added up from the file, so nobody stated that balance, and
 * none of that import's rows count. Nor do those of an import that had settled when a person stated the
 * opening balance itself (`openingBalanceStatedAt`), or that came when the account held nothing from
 * before that: they count on top of it. One stated while the
 * import was still storing its rows is moved by it as it settles, so theirs still count back; a
 * restore keeps no session to tell, and takes such rows for settled. Where the evidence is short,
 * the opening balance is the one kept.
 */
async function countedBackwards(em: EntityManager, account: Account, rows: Transaction[]): Promise<Set<number>> {
  // Deleted rows too: they were there when the import ran.
  const others = await em.find(Transaction, { accountKey: account, transactionDate: { $ne: null } }, {
    fields: ['accountKey', 'bankTransactionDate', 'createdAt', 'deletedAt', 'descriptionDirty', 'enableBankingTransactionId', 'nordigenInternalTransactionId', 'transactionDate', 'transactionKey'], filters: false, orderBy: { transactionKey: 'asc' },
  });
  const imports = await importsOf(em, account, others.filter((row) => isImported(row)));
  const backwards = rows.filter((row) => {
    const own = imports.get(row.transactionKey);
    if (!own || own.createdAccount) return false;
    const statedAt = account.openingBalanceStatedAt?.getTime();
    if (statedAt !== undefined) {
      const heldThen = (other: Pick<Transaction, 'createdAt' | 'deletedAt'>) => other.createdAt.getTime() <= statedAt && (other.deletedAt == null || other.deletedAt.getTime() > own.settledAt);
      if (own.settledAt <= statedAt || !others.some((other) => imports.get(other.transactionKey)?.id !== own.id && heldThen(other))) return false;
    }
    return !others.some((other) => other.transactionKey < row.transactionKey && other.transactionDate! <= row.transactionDate! && imports.get(other.transactionKey)?.id !== own.id);
  });
  return new Set(backwards.map((row) => row.transactionKey));
}

function isImported(row: Pick<Transaction, 'accountKey' | 'descriptionDirty' | 'enableBankingTransactionId' | 'nordigenInternalTransactionId' | 'transactionDate'>): boolean {
  return (row.descriptionDirty != null || row.nordigenInternalTransactionId != null) && !isBankSyncedTransaction(row);
}

/** Rows no session accounts for, stored further apart than this, came from different imports. */
const IMPORT_GAP_MS = 5000;

interface ImportOrigin {
  /** The import created the account, so its balance is the file's and it opened at zero. */
  createdAccount: boolean;
  id: string;
  /** When the import worked out the account's balances: its commit, or, with no session, when the row was stored. */
  settledAt: number;
}

/**
 * Which import each of an account's imported `rows` came from, by what lasts: the import's session,
 * whose summary outlives its staged rows, was open when the row was stored. Rows no session accounts
 * for (restored ones, and those from before sessions) are told apart by when they were stored, one
 * import writing its rows in one go.
 */
async function importsOf(em: EntityManager, account: Account, rows: Pick<Transaction, 'createdAt' | 'transactionKey'>[]): Promise<Map<number, ImportOrigin>> {
  const found = rows.length === 0 ? [] : await em.find(TransactionImportSession, {
    $or: [{ committedAt: { $ne: null } }, { status: TransactionImportSessionStatus.IMPORTING }], tenantKey: account.tenantKey,
  }, { fields: ['accountKey', 'accountMapping', 'committedAt', 'createdAt', 'transactionImportSessionKey'], filters: false });
  const endOf = (session: { committedAt?: Date }) => session.committedAt?.getTime() ?? Number.POSITIVE_INFINITY;
  const sessions = found
    .filter((session) => session.accountKey?.accountKey === account.accountKey || Object.values(session.accountMapping ?? {}).includes(account.accountKey))
    .sort((a, b) => endOf(a) - endOf(b));

  const origins = new Map<number, ImportOrigin>();
  const opened = opensWithImport(account);
  let bursts = 0;
  let fromSession = false;
  let last = Number.NEGATIVE_INFINITY;
  for (const row of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const storedAt = row.createdAt.getTime();
    const session = sessions.find((candidate) => candidate.createdAt.getTime() <= storedAt && storedAt <= endOf(candidate));
    if (session) {
      fromSession = true;
      origins.set(row.transactionKey, { createdAccount: opened !== 'no' && session.createdAt < account.createdAt, id: `session ${session.transactionImportSessionKey}`, settledAt: endOf(session) });
      continue;
    }
    if (storedAt - last > IMPORT_GAP_MS) bursts += 1;
    last = storedAt;
    // Only the first import into an account can have created it.
    origins.set(row.transactionKey, { createdAccount: opened === 'yes' && bursts === 1 && !fromSession, id: `burst ${bursts}`, settledAt: storedAt });
  }
  return origins;
}

/**
 * Whether an import may have created the account, by its own dates: an import dates the opening
 * balance and then creates the account, while a person's account is created and then given its
 * balance. Where both have one time (accounts from before opening balances were stored do too), an
 * opening balance of zero is taken for an import's.
 */
function opensWithImport(account: Account): 'no' | 'unclear' | 'yes' {
  const dated = account.openingBalanceDate?.getTime();
  const created = account.createdAt.getTime();
  if (dated === undefined || dated > created) return 'no';
  return dated < created || account.openingBalance === 0 ? 'yes' : 'unclear';
}
