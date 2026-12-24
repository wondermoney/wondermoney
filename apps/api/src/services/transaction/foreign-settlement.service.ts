/**
 * Putting a transaction in another currency into its account's currency.
 *
 * An account's balance is in one currency, so a row that moves it needs an amount in that currency.
 * A purchase of 42.50 USD on a EUR account is stored as what it cost: the settlement amount is
 * 38.25 EUR, the original amount 42.50 USD, and `settlementExchangeRate` the rate between them.
 *
 * - **Once.** The amount is worked out when the row is written, at the rate for the transaction's
 *   day (`exchange-rate.ts`), and stands. Later rates and the household's overrides do not move it:
 *   a settled row is in its account's currency, so nothing here finds it again.
 * - **Stated wins.** An amount the person, the file or the bank gives in the account's currency is
 *   taken as it is. Only an amount worked out here is worked out again when a person moves the row
 *   to another day ({@link settledByUs}).
 * - **No rate.** A person typing a transaction is asked what they were charged
 *   (`account_amount_required`). An imported row can't ask: it is stored in its own currency, `missing`,
 *   and counts in no balance (`awaitsAccountAmount`) until a rate arrives.
 * - **The bank's rows** stay as the bank sent them, which is how the next sync knows them.
 *
 * {@link restateForeignRows} does the same for rows already stored: those waiting for a rate, and
 * those from before amounts were settled, which counted unconverted in the balance.
 */
import type { EntityManager } from '@mikro-orm/core';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import type { Account } from '@entity/Account';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { TransactionImportRow } from '@entity/TransactionImportRow';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { convertWithStatus, type RateScope, rateScope, resolveExchangeRate } from '@service/currency/exchange-rate';
import { transactionsInExpenseGroups } from '@service/expense-group/expense-group-roles';
import { big, convertMoney, roundMoney, subtractMoney, sumMoney } from '@utils/money';

import { chainAccountAmount, isBankLinkedAccount, isForeignToAccount, loadChainRows, recalculateChainFromAccountBalance } from './balance-chain.service';
import { TransactionAuditService } from './transaction-audit.service';
import { isBankSyncedTransaction } from './transaction-deletion.service';
import { reconcileSplitsWithAmount } from './transaction-split.service';

/** `settlement_exchange_rate` is `numeric(18, 8)`. */
const RATE_SCALE = 8;

type AmountRow = Pick<Transaction,
  'appuserCurrencyExchangeRate' | 'appuserCurrencyKey' | 'appuserSettlementAmount' | 'editedSettlementAmount' | 'fxStatus' | 'originalAmount' | 'originalCurrencyKey' | 'settlementAmount' | 'settlementCurrencyKey' | 'settlementExchangeRate' | 'transactionDate' | 'uneditedSettlementAmount'>;

/** The row's amount in its owner's currency, from its settlement amount. */
async function convertForOwner(em: EntityManager, row: AmountRow, date: Date, scope: RateScope): Promise<void> {
  if (row.settlementAmount == null || !row.settlementCurrencyKey || !row.appuserCurrencyKey) return;
  const converted = await convertWithStatus(em, row.settlementAmount, row.settlementCurrencyKey, row.appuserCurrencyKey, date, scope);
  row.appuserSettlementAmount = converted.amount;
  row.appuserCurrencyExchangeRate = converted.rate ?? undefined;
  row.fxStatus = converted.fxStatus;
}

/**
 * Put `row`, whose amount is in another currency, in `accountCurrency`: at the rate for its day, or
 * at `stated`, what the account was charged. With neither, the row keeps its amount, is marked not
 * converted, and false is returned. A row already in the account's currency is left alone.
 */
export async function settleInAccountCurrency(em: EntityManager, row: AmountRow, accountCurrency: Currency, scope: RateScope, stated?: number): Promise<boolean> {
  const { settlementAmount: amount, settlementCurrencyKey: currency, transactionDate: date } = row;
  if (amount == null || !currency || !date || currency.currencyKey === accountCurrency.currencyKey) return true;
  // What the file or the person gave in the account's currency beside the foreign amount.
  const charged = stated ?? (row.originalAmount != null && row.originalCurrencyKey?.currencyKey === accountCurrency.currencyKey ? row.originalAmount : undefined);
  // A row stored before amounts were settled may hold its conversion already: that one stands. One
  // estimated from an old rate only stands in while there is no rate for the day.
  const known = row.appuserSettlementAmount != null && amount !== 0 && row.appuserCurrencyKey?.currencyKey === accountCurrency.currencyKey
    ? { rate: row.appuserCurrencyExchangeRate ?? big(row.appuserSettlementAmount).div(big(amount)).toNumber() } : null;
  const resolve = async () => (known && (row.fxStatus == null || row.fxStatus === FxStatus.EXACT) ? known : (await resolveExchangeRate(em, currency, accountCurrency, date, scope)) ?? known);
  const resolved = charged === undefined ? await resolve() : null;
  if (charged === undefined && !resolved) {
    row.appuserSettlementAmount = null;
    row.appuserCurrencyExchangeRate = undefined;
    row.fxStatus = FxStatus.MISSING;
    return false;
  }
  const paid = row.uneditedSettlementAmount ?? amount;
  row.originalAmount = paid;
  row.originalCurrencyKey = currency;
  row.settlementCurrencyKey = accountCurrency;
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
  return true;
}

/**
 * Whether the row's amount in the account's currency was worked out here rather than stated: its
 * original amount at its stored rate, that rate being one of ours (the feed's or the household's
 * own, a removed one included) for a day up to the row's. A rate nobody stored, or an amount that
 * is not what the rate gives, was stated.
 */
export async function settledByUs(em: EntityManager, row: Transaction, scope: RateScope): Promise<boolean> {
  const { originalAmount, originalCurrencyKey: from, settlementCurrencyKey: to, settlementExchangeRate: rate, transactionDate: date } = row;
  const settled = row.uneditedSettlementAmount ?? row.settlementAmount;
  if (rate == null || originalAmount == null || settled == null || !from || !to || !date || from.currencyKey === to.currencyKey || isBankSyncedTransaction(row)) return false;
  if (!(await isStoredRate(em, { date, from, rate, to }, scope))) return false;
  // The stored rate keeps eight decimals of the one used, so a large amount may differ by a unit.
  const tolerance = big(originalAmount).abs().times('1e-8').plus('0.0001');
  return big(convertMoney(originalAmount, rate)).minus(big(settled)).abs().lte(tolerance) || row.editedSettlementAmount != null;
}

async function isStoredRate(em: EntityManager, { date, from, rate, to }: { date: Date; from: Currency; rate: number; to: Currency }, { tenantKey }: RateScope): Promise<boolean> {
  const half = 0.5 * 10 ** -RATE_SCALE;
  const where = { date: { $lte: date }, fromCurrency: from, rate: { $gte: big(rate).minus(half).toNumber(), $lte: big(rate).plus(half).toNumber() }, toCurrency: to };
  if ((await em.count(ExchangeRate, where)) > 0) return true;
  return tenantKey != null && (await em.count(ExchangeRateOverride, { ...where, tenantKey: { tenantKey } }, { filters: false })) > 0;
}

/**
 * The row's amounts for a new `date` (already set on it). An amount worked out here is worked out
 * again at the new day's rate, and stays when that day has none; one a person stated or corrected
 * stands. `ours` is {@link settledByUs} for the row before its date changed.
 */
export async function resettleForDate(em: EntityManager, row: Transaction, account: Account, date: Date, ours: boolean, scope: RateScope): Promise<void> {
  if (isForeignToAccount(row) && (await canBeRestated(em, row))) {
    // What it was converted to was for the day it had.
    if (row.settlementCurrencyKey && (await resolveExchangeRate(em, row.settlementCurrencyKey, account.currencyKey, date, scope))) row.appuserSettlementAmount = null;
    await settleInAccountCurrency(em, row, account.currencyKey, scope);
    return;
  }
  if (ours && row.editedSettlementAmount == null && row.originalAmount != null && row.originalCurrencyKey && row.settlementCurrencyKey) {
    const resolved = await resolveExchangeRate(em, row.originalCurrencyKey, row.settlementCurrencyKey, date, scope);
    if (resolved) {
      row.settlementAmount = convertMoney(row.originalAmount, resolved.rate);
      row.settlementExchangeRate = roundMoney(resolved.rate, RATE_SCALE);
    }
  }
  await convertForOwner(em, row, date, scope);
}

/**
 * Which stored rows keep their own currency: the ones a bank sent, and the ones a refund link, a
 * shared expense or a group settlement counts on. Those record amounts in the row's currency, and
 * would stop counting, or change what people owe each other, if it changed under them.
 */
async function rowsToLeave(em: EntityManager, rows: Transaction[]): Promise<Set<number>> {
  const left = new Set(rows.filter((row) => isBankSyncedTransaction(row)).map((row) => row.transactionKey));
  const keys = rows.map((row) => row.transactionKey).filter((key) => !left.has(key));
  if (keys.length === 0) return left;
  const links = await em.find(TransactionReimbursement, {
    $or: [{ expenseTransactionKey: { transactionKey: { $in: keys } } }, { reimbursementTransactionKey: { transactionKey: { $in: keys } } }], deletedAt: null,
  }, { filters: false });
  for (const link of links) for (const { transactionKey } of [link.expenseTransactionKey, link.reimbursementTransactionKey]) left.add(transactionKey);
  for (const key of await transactionsInExpenseGroups(em, keys)) left.add(key);
  return left;
}

/** Whether a stored row in another currency may be put in its account's (see {@link rowsToLeave}). */
export interface RestateOptions {
  /** The member editing, for the audit; a system pass has none. */
  actorAppuserKey?: number;
  /** When balances in the owner's currency are valued. Defaults to now. */
  now?: Date;
  /**
   * Which rows to settle: `all` in another currency, those with no converted amount (`waiting`),
   * or one (`transactionKey`), at `stated` when the person says what the account was charged.
   */
  rows: 'all' | 'waiting' | { stated?: number; transactionKey: number };
  /** The audit's source. */
  source: string;
}

export async function canBeRestated(em: EntityManager, row: Transaction): Promise<boolean> {
  return !(await rowsToLeave(em, [row])).has(row.transactionKey);
}

/**
 * Settle an account's stored rows in another currency, and bring its balance with them. Returns how
 * many were settled. Call it in the transaction that holds the account's lock, with the account
 * loaded; on an account with nothing to do it writes nothing, so it can be repeated.
 *
 * On a bank account the bank's balance stands and the rows' balances follow. On a manual account
 * the balance moves by the difference, except for rows an import counted backwards from the balance
 * the person had stated: that balance already included them, so the opening balance moves instead
 * ({@link countedBackwards}). A row that still has no rate stops counting, if it did.
 */
export async function restateForeignRows(em: EntityManager, account: Account, { actorAppuserKey, now = new Date(), rows: which, source }: RestateOptions): Promise<number> {
  await em.populate(account, ['currencyKey', 'accountOwnerAppuserKey.currencyKey'], { filters: false });
  const foreign = await em.find(Transaction, {
    accountKey: account,
    deletedAt: null,
    settlementCurrencyKey: { $ne: account.currencyKey },
    transactionDate: { $ne: null },
  }, { filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' }, populate: ['appuserCurrencyKey', 'originalCurrencyKey', 'settlementCurrencyKey'] });
  if (foreign.length === 0) return 0;

  const scope = rateScope(account.tenantKey);
  const chain = await loadChainRows(em, account, { transactionDate: { $ne: null } });
  const effects = storedEffects(account, chain);
  const wanted = foreign.filter((row) => (which === 'all' || (which === 'waiting' ? row.fxStatus === FxStatus.MISSING : row.transactionKey === which.transactionKey)));
  const left = await rowsToLeave(em, wanted);
  const settled: Transaction[] = [];
  for (const row of wanted) {
    if (left.has(row.transactionKey)) continue;
    const before = amountsOf(row);
    if (!(await settleInAccountCurrency(em, row, account.currencyKey, scope, typeof which === 'object' ? which.stated : undefined))) continue;
    settled.push(row);
    const actorType = actorAppuserKey === undefined ? TransactionAuditActorType.SYSTEM : TransactionAuditActorType.USER;
    await auditAmounts(em, account, row, before, { actorAppuserKey, actorType, source });
    await reconcileSplitsWithAmount(em, row, { actorAppuserKey, actorType, source }, { sameMoney: true });
  }

  const moved = foreign.flatMap((row) => {
    const effect = effects.get(row.transactionKey);
    const by = effect === undefined ? 0 : subtractMoney(chainAccountAmount(row) ?? 0, effect);
    return by === 0 ? [] : [{ by, row }];
  });
  if (settled.length === 0 && moved.length === 0) return 0;
  await em.flush();

  if (!isBankLinkedAccount(account)) {
    if (account.openingBalance == null && chain[0]?.balance != null) account.openingBalance = subtractMoney(chain[0].balance, effects.get(chain[0].transactionKey) ?? 0);
    const backwards = await countedBackwards(em, account, moved.map(({ row }) => row));
    const shift = sumMoney(moved.filter(({ row }) => backwards.has(row.transactionKey)).map(({ by }) => by));
    if (account.openingBalance != null) account.openingBalance = subtractMoney(account.openingBalance, shift);
    const { tail } = await recalculateChainFromAccountBalance(em, account);
    if (tail && chain.length > 0) await setBalance(em, account, tail, now, scope);
  }
  await recalculateChainFromAccountBalance(em, account);
  return settled.length;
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
 * What each chain row in another currency moved the balance by, read off the stored balances: the
 * rule may since have changed what such a row counts. Where a balance is unknown, what the rule says.
 */
function storedEffects(account: Account, chain: Transaction[]): Map<number, number> {
  const effects = new Map<number, number>();
  let previous = isBankLinkedAccount(account) ? undefined : account.openingBalance ?? undefined;
  for (const row of chain) {
    if (isForeignToAccount(row)) effects.set(row.transactionKey, row.balance == null || previous == null ? chainAccountAmount(row) ?? 0 : subtractMoney(row.balance, previous));
    previous = row.balance ?? undefined;
  }
  return effects;
}

/**
 * The rows an import counted backwards from the account's balance (`account-csv-balance-recalculation.service.ts`):
 * nothing already in the account was dated on or before them. An account the import itself created
 * opened at zero with a balance added up from the file, so nobody stated it and none of its rows are.
 */
function amountsOf(row: Transaction) {
  return {
    appuserSettlementAmount: row.appuserSettlementAmount ?? null,
    fxStatus: row.fxStatus ?? null,
    settlementAmount: row.settlementAmount ?? null,
    settlementExchangeRate: row.settlementExchangeRate ?? null,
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

async function countedBackwards(em: EntityManager, account: Account, rows: Transaction[]): Promise<Set<number>> {
  const imported = rows.filter((row) => row.descriptionDirty != null || row.nordigenInternalTransactionId != null);
  if (imported.length === 0) return new Set();
  // Deleted rows too: they were there when the import ran.
  const others = await em.find(Transaction, { accountKey: account, transactionDate: { $ne: null } }, { fields: ['transactionDate', 'transactionKey'], filters: false, orderBy: { transactionKey: 'asc' } });
  const staged = await em.find(TransactionImportRow, { importedTransactionKey: { transactionKey: { $in: others.map((row) => row.transactionKey) } } }, { fields: ['importedTransactionKey', 'transactionImportSessionKey.createdAt', 'transactionImportSessionKey.transactionImportSessionKey'], filters: false, populate: ['transactionImportSessionKey'] });
  const sessions = new Map(staged.flatMap((row) => (row.importedTransactionKey ? [[row.importedTransactionKey.transactionKey, row.transactionImportSessionKey] as const] : [])));
  const backwards = imported.filter((row) => {
    const session = sessions.get(row.transactionKey);
    if (session && session.createdAt < account.createdAt) return false;
    return !others.some((other) => other.transactionKey < row.transactionKey
      && other.transactionDate! <= row.transactionDate!
      && sessions.get(other.transactionKey)?.transactionImportSessionKey !== session?.transactionImportSessionKey);
  });
  return new Set(backwards.map((row) => row.transactionKey));
}
