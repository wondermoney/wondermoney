/**
 * The account running-balance chain, in one place.
 *
 * `transaction.balance` is a *stored running total*, not a per-row fact the provider hands us. It
 * only means anything if every writer maintains the same invariant, over the same total order, over
 * the same set of rows:
 *
 *     row[1].balance = opening + chainAccountAmount(row[1])
 *     row[n].balance = row[n-1].balance + chainAccountAmount(row[n])
 *
 * A row's amount is in the account's currency, and is what it adds: a purchase in another currency
 * is converted once, when it is written (`foreign-settlement.service.ts`). The few rows that stay
 * in another currency (sent so by the bank, waiting for a rate, or stored before that) add what
 * {@link chainAccountAmount} says, never an amount without a rate as though it were the account's.
 *
 * There are three writers — manual creation (`transaction-creation.service.ts`), CSV import
 * (`account-csv-balance-recalculation.service.ts`) and bank sync
 * (`account-initial-sync-transaction.service.ts`) — and all of them take membership, order and
 * accumulation from here. A writer with its own model (a different tie-break, or a batch that
 * back-derives its own opening as though it were a contiguous suffix of history) breaks links.
 * Sample data (demo, store review, screenshots) is written through it in `demo-data/sample-balances.ts`.
 *
 * ORDER. `(transactionDate ASC, transactionKey ASC)` — the exact reverse of the order the
 * transactions list endpoint renders (`transactions.ts`), so the number in the row above a row in
 * the UI is the number its balance was accumulated from. `transactionKey` is the tie-break because
 * it is the only total order available on same-date rows.
 *
 * MEMBERSHIP. Every *settled*, live row on the account, hidden rows included (hiding a row from the
 * UI does not mean the money did not move). Excluded:
 *   - soft-deleted rows — a member deleted a manual or imported row because the money did not move
 *     (`transaction-deletion.service.ts`), and no list or total shows them, so a balance that still
 *     counted one would jump between two visible rows by an amount nobody can see;
 *   - rows with a NULL `transactionDate` — they have no position in the order;
 *   - PENDING and EXPIRED rows — a pending authorisation has not settled and an expired one never
 *     will, so neither moved money. They carry `balance = null` and are not chain members, so
 *     their nulls never count as a link that "diverges";
 *   - rows a statement import has stored but not settled yet. They have no balance until the import
 *     settles, which places them in the chain under the account's lock. Counting them earlier puts
 *     their amounts into the balance twice, or loses the change being made;
 *   - entries a person typed on a bank-connected account that nothing says the bank's balance has
 *     (`bank-wait.ts`). They carry `balance = null` like a pending row, move no other row's balance, and
 *     join the chain when they are matched, when a person says that the balance has them, or when the
 *     account's bank connection is removed ({@link rebuildAroundMembers}).
 * Manual and CSV accounts only ever hold BOOKED rows, so the settled restriction is a no-op there
 * and the three writers share one definition.
 *
 * ANCHOR. A whole-account recomputation has to be anchored on a value that survived:
 *   - manual / CSV accounts anchor at the *head*: `account.openingBalance` is the balance before
 *     the oldest row (typed when the account was created, moved by a CSV import that back-derives
 *     older rows), transactions accumulate on top of it, and `account.balance` is the chain tail —
 *     a derived value. An account with no stored opening balance falls back to the tail.
 *   - bank-synced accounts anchor at the *tail*: the provider is the source of truth for
 *     `account.balance`, so the chain is rebuilt backwards from it and `account.balance` is never
 *     overwritten. This is what makes the newest row's balance equal the figure on the accounts list.
 *     Their `openingBalance` is the first balance the bank gave, which already counts the rows of
 *     its history, and nothing here reads it.
 *   - an account that loses its bank keys (`releaseAccountsFromLostAccess`) changes from the tail to
 *     the head, so its opening balance is worked out from its rows at that moment
 *     ({@link endRowsOnAccountBalance}). Its balance stays.
 *
 * The tail anchor has a known cost, stated here so it is a choice and not an accident: if the
 * provider balance moves for a reason that is not a booked row (a pending authorisation clearing
 * against an `expected` balance, say), the whole chain shifts by that amount on the next sync.
 * Every row stays mutually consistent and the top row still matches the accounts list, but a
 * historical row's displayed balance can change between two views. The alternative — anchoring at
 * the head — keeps history fixed and instead lets `account.balance` disagree with the tail, which
 * is a user-visible defect. Tail wins because the accounts list and
 * the top of the transactions list are the two numbers a user actually compares.
 */

import { QueryOrder, raw, wrap } from '@mikro-orm/core';

import { HIDDEN_FILTER, TENANT_FILTER } from '@app/database/filters/tenant-filter';
import type { Account } from '@entity/Account';
import { BankWait, FxStatus, Transaction } from '@entity/Transaction';
import { SIMPLEFIN_ID_PREFIX } from '@service/simplefin/simplefin-mapping';
import { big, moneyEquals, toNumber } from '@utils/money';

import { runningBalanceSql } from './bank-wait';

/**
 * Transaction statuses whose money has actually moved and therefore participate in the chain.
 * PENDING has not settled; EXPIRED never will.
 */
export const SETTLED_TRANSACTION_STATUSES = ['BOOKED'] as const;

/**
 * No statement import still owes the row its balance. `settling` is the import now settling: its
 * own rows count. Read under the account's lock, which an import holds while it settles.
 */
function notAwaitingSettlement(settling: null | number) {
  return raw((alias: string) => `not exists (
    select 1 from transaction_import_row import_row
    join transaction_import_session import_session on import_session.transaction_import_session_key = import_row.transaction_import_session_key
    where import_row.imported_transaction_key = "${alias}"."transaction_key" and import_row.status = 'imported' and import_session.status = 'importing'
      and import_session.transaction_import_session_key is distinct from ?::int
  )`, [settling]);
}

/** Not an entry the bank's balance may not have yet (`bank-wait.ts`). */
export function hasPlaceInBalance() {
  return raw((alias: string) => runningBalanceSql(`"${alias}"`));
}

/** The chain's total order. The transactions list renders its exact reverse. */
const CHAIN_ORDER_BY = {
  transactionDate: QueryOrder.ASC,
  transactionKey: QueryOrder.ASC,
} as const;

/** The chain is physical, so hidden rows count here too. */
const CHAIN_FIND_OPTIONS = { filters: { [HIDDEN_FILTER]: false }, orderBy: CHAIN_ORDER_BY };

export interface ChainBalance {
  /** Null once a row in the chain has no amount in the user's currency (`FxStatus.MISSING`). */
  appuserCurrencyBalance: null | number;
  balance: number;
}

/**
 * A row to begin a suffix recomputation *at*. The row before the anchor supplies the opening
 * balance verbatim, so everything upstream of the anchor is left exactly as stored.
 */
export interface ChainAnchor {
  /**
   * The anchor row's amounts before the change. Needed when the anchor is the account's oldest
   * row: with no predecessor, the opening is its stored balance minus these.
   */
  previous?: Pick<ChainRow, 'appuserSettlementAmount' | 'settlementAmount'>;
  transactionKey: number;
}

/** Minimal surface of the row the accumulation needs, so the arithmetic is testable without MikroORM. */
export interface ChainRow {
  /** The row's account, loaded. Without one the row counts as in the account's currency. */
  accountKey?: Partial<Pick<Account, 'bankConnectionKey' | 'enableBankingConnectionKey' | 'nordigenRequisitionKey'>> & { currencyKey?: { currencyKey: number } };
  appuserCurrencyBalance?: null | number;
  appuserCurrencyKey?: { currencyKey: number };
  appuserSettlementAmount?: null | number;
  balance?: number;
  bankMerchantName?: null | string;
  enableBankingTransactionId?: string;
  fxStatus?: FxStatus | null;
  nordigenInternalTransactionId?: string;
  settlementAmount?: number;
  settlementCurrencyKey?: { currencyKey: number };
  settlementExchangeRate?: number;
}

/** The EntityManager surface these helpers need. Keeps the service mockable in unit tests. */
export interface ChainEntityManager {
  find<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<T[]>;
  flush(): Promise<void>;
}

/** Whether the account's balance is in the user's own currency, so its two balances open alike. */
export function opensInUserCurrency(account: Account, rows: ChainRow[]): boolean {
  const accountCurrency = (account as Partial<Account>).currencyKey?.currencyKey;
  return rows.every((row) => row.appuserCurrencyKey != null && row.appuserCurrencyKey.currencyKey === (accountCurrency ?? row.settlementCurrencyKey?.currencyKey));
}

/** Not linked to any bank provider: its balance is the chain tail, not a provider figure. */
export function isManualAccount(
  account: Partial<Pick<Account, 'bankConnectionKey'>> & Pick<Account, 'enableBankingConnectionKey' | 'nordigenRequisitionKey'>,
): boolean {
  return account.bankConnectionKey == null && account.enableBankingConnectionKey == null && account.nordigenRequisitionKey == null;
}

/**
 * Linked to a bank, by any of its keys: an Enable Banking connection, a legacy requisition, or the
 * provider-agnostic `bankConnectionKey` (the only one a SimpleFIN account has). Its balance is the
 * bank's, so its chain is rebuilt backwards from `account.balance`, and while it has none nothing
 * stands in for it. A manual or imported account is the opposite: its chain runs forwards from
 * `openingBalance`.
 */
export function isBankLinkedAccount(account: Pick<Account, 'bankConnectionKey' | 'enableBankingConnectionKey' | 'nordigenRequisitionKey'>): boolean {
  return !isManualAccount(account);
}

/**
 * True when `account.balance` is known to leave the account's pending rows out, so they are still to
 * come off it: the last sync took a booked figure (`Account.balanceIncludesPending`). An account with
 * no bank keys gets no exception. Only a bank sends pending rows, so one that has any was linked or
 * restored from an export, and its balance is still the bank's figure.
 */
export function balanceExcludesPending(account: Pick<Account, 'balanceIncludesPending'>): boolean {
  return account.balanceIncludesPending === false;
}

/** True when a row's settlement has actually happened, so it belongs in the chain. */
export function isSettledStatusName(name: string | undefined): boolean {
  return name !== undefined && (SETTLED_TRANSACTION_STATUSES as readonly string[]).includes(name);
}

/**
 * Walk `rows` in chain order, assigning each one the running balance, and return the tail.
 *
 * Pure and in-place: the single piece of arithmetic every writer shares. `opening` is the balance
 * *before* the first row, so an empty `rows` returns `opening` unchanged.
 */
export function accumulateChain(rows: ChainRow[], opening: ChainBalance): ChainBalance {
  // RAD-audit: this was float `+=` over the whole account history, run both forwards and
  // backwards on every sync, and the drift it produced was persisted. Exact decimal
  // accumulation, rounded to the column's own scale at each step so the stored chain is
  // reproducible: recomputing from the same rows yields byte-identical balances.
  let balance = big(opening.balance);
  // The user-currency balance stops being known at the first row with no converted amount, and
  // stays unknown to the tail: it is never carried on at the account currency's face value.
  let appuserCurrencyBalance = opening.appuserCurrencyBalance == null ? null : big(opening.appuserCurrencyBalance);

  for (const row of rows) {
    balance = balance.plus(big(chainAccountAmount(row)));
    const appuserAmount = chainAppuserAmount(row);
    appuserCurrencyBalance = appuserCurrencyBalance == null || appuserAmount == null ? null : appuserCurrencyBalance.plus(big(appuserAmount));
    row.balance = toNumber(balance);
    row.appuserCurrencyBalance = appuserCurrencyBalance == null ? null : toNumber(appuserCurrencyBalance);
  }

  return { appuserCurrencyBalance: appuserCurrencyBalance == null ? null : toNumber(appuserCurrencyBalance), balance: toNumber(balance) };
}

/** What {@link chainAccountAmount} reads, for a query that loads only some fields. */
export const CHAIN_ACCOUNT_AMOUNT_FIELDS = [
  'accountKey.accountKey', 'accountKey.bankConnectionKey', 'accountKey.currencyKey', 'accountKey.enableBankingConnectionKey', 'accountKey.nordigenRequisitionKey', 'appuserCurrencyKey', 'appuserSettlementAmount',
  'bankMerchantName', 'enableBankingTransactionId', 'fxStatus', 'nordigenInternalTransactionId', 'settlementAmount', 'settlementCurrencyKey', 'settlementExchangeRate',
] as const;

/** Whether the row's amount is in another currency than its account's. */
export function isForeignToAccount(row: Pick<ChainRow, 'accountKey' | 'settlementCurrencyKey'>): boolean {
  const account = row.accountKey;
  if (!account || !row.settlementCurrencyKey) return false;
  // Null when the account is only a reference; a plain row that names no currency has no other.
  const { isInitialized } = wrap(account) as { isInitialized?: () => boolean };
  if (!account.currencyKey && isInitialized && !wrap(account).isInitialized()) throw new Error('The balance chain needs the account of its rows loaded');
  return account.currencyKey != null && account.currencyKey.currencyKey !== row.settlementCurrencyKey.currencyKey;
}

/**
 * `settlementExchangeRate` of a row in another currency than its account's that was stored, or
 * recalculated, with no rate: it counts at nothing. It tells such a row from one stored before
 * amounts were settled, which was counted unconverted and keeps its effect on the balance until a
 * rate, a recalculation or an edit settles it. A real rate is never 0.
 */
export const NOT_COUNTED = 0;

/** Not in the account's currency, and with no rate to put it there: "Not converted". */
export function awaitsAccountAmount(row: Pick<ChainRow, 'accountKey' | 'fxStatus' | 'settlementCurrencyKey'>): boolean {
  return row.fxStatus === FxStatus.MISSING && isForeignToAccount(row);
}

/** Sent by a bank, or on an account a bank refreshes: the balance is the bank's figure. */
function countsAsBankRow(row: ChainRow): boolean {
  return (row.accountKey != null && isBankLinkedAccount(row.accountKey))
    || row.enableBankingTransactionId != null || row.bankMerchantName != null || (row.nordigenInternalTransactionId?.startsWith(`${SIMPLEFIN_ID_PREFIX}:`) ?? false);
}

/**
 * Waiting for an amount in the account's currency, and counting in neither balance meanwhile. A
 * manual row says so by its rate alone ({@link NOT_COUNTED}), whatever its status; a bank's row,
 * which stays as sent, by having no converted amount. `CHAIN_AMOUNT_SQL` (`balance-series.service.ts`)
 * says the same: change the two together.
 */
function countsNothing(row: ChainRow): boolean {
  return isForeignToAccount(row) && (row.settlementExchangeRate === NOT_COUNTED || (row.fxStatus === FxStatus.MISSING && countsAsBankRow(row)));
}

/**
 * The amount a row adds to the account's balance: its settlement amount, which is in the account's
 * currency. In another currency:
 *
 * - on a bank account, or sent by a bank, its converted amount when the owner's currency is the
 *   account's, else nothing: the bank's row stays as sent, and the bank's balance is the anchor;
 * - on a manual account, nothing while it waits for a rate ({@link NOT_COUNTED});
 * - on a manual account, a row stored before amounts were settled keeps the effect it has always
 *   had, so no balance moves by itself. Recalculating the account, or editing the row, settles it.
 */
export function chainAccountAmount(row: ChainRow): number | undefined {
  if (!isForeignToAccount(row)) return row.settlementAmount;
  if (countsNothing(row)) return 0;
  if (!countsAsBankRow(row)) return row.settlementAmount;
  return row.appuserCurrencyKey?.currencyKey === row.accountKey?.currencyKey?.currencyKey ? row.appuserSettlementAmount ?? 0 : 0;
}

/**
 * The amount a row adds to the user-currency balance, or null when it has none.
 *
 * A row that counts in no balance while it waits for a rate adds nothing here either. Any other
 * row with a status but no converted amount (`missing`) contributes nothing knowable. A row
 * with neither predates `fxStatus`; it keeps the settlement amount it has always contributed until
 * it is restamped.
 */
export function chainAppuserAmount(row: ChainRow): null | number | undefined {
  if (countsNothing(row)) return 0;
  if (row.appuserSettlementAmount != null) return row.appuserSettlementAmount;
  if (row.fxStatus != null) return null;
  return row.settlementAmount;
}

/**
 * A stored row's user-currency balance as an opening. A stamped row with none means the balance is
 * unknown from there; an unstamped one keeps its old reading (`legacyReading`) until restamped.
 */
export function storedAppuserBalance(row: Pick<ChainRow, 'appuserCurrencyBalance' | 'fxStatus'>, legacyReading: null | number): null | number {
  if (row.appuserCurrencyBalance != null) return row.appuserCurrencyBalance;
  return row.fxStatus != null ? null : legacyReading;
}

/** An account's user-currency balance as a chain anchor; null when it has none. */
export function accountAppuserTail(account: Pick<Account, 'appuserCurrencyBalance' | 'balance' | 'fxStatus'>): null | number {
  if (account.appuserCurrencyBalance != null) return account.appuserCurrencyBalance;
  // The same rule as rows: an unstamped account keeps its old reading until it is restamped.
  if (account.fxStatus != null) return null;
  return account.balance ?? 0;
}

/** The opening balance implied by anchoring `rows` so that the last one lands on `tail`. */
export function openingFromTail(rows: ChainRow[], tail: ChainBalance): ChainBalance {
  let balance = big(tail.balance);
  let appuserCurrencyBalance = tail.appuserCurrencyBalance == null ? null : big(tail.appuserCurrencyBalance);

  for (const row of rows) {
    balance = balance.minus(big(chainAccountAmount(row)));
    const appuserAmount = chainAppuserAmount(row);
    appuserCurrencyBalance = appuserCurrencyBalance == null || appuserAmount == null ? null : appuserCurrencyBalance.minus(big(appuserAmount));
  }

  return { appuserCurrencyBalance: appuserCurrencyBalance == null ? null : toNumber(appuserCurrencyBalance), balance: toNumber(balance) };
}

/**
 * Load every chain row on an account, in chain order.
 *
 * `extraWhere` narrows the *set* (the callers that only need a suffix pass a `transactionDate`
 * predicate); it must never widen it, and it must never reintroduce the hidden filter. `settling`
 * is the key of the import session that is settling, whose rows are otherwise left out. `anyViewer`
 * reads the rows of an account that the member making the request may have just hidden from
 * themselves: the tenant filter would leave them all out. The caller has checked that they may.
 */
export async function loadChainRows(
  em: ChainEntityManager,
  account: Account,
  extraWhere: Record<string, unknown> = {},
  { anyViewer = false, settling = null }: { anyViewer?: boolean; settling?: null | number } = {},
): Promise<Transaction[]> {
  const options = anyViewer ? { ...CHAIN_FIND_OPTIONS, filters: { ...CHAIN_FIND_OPTIONS.filters, [TENANT_FILTER]: false } } : CHAIN_FIND_OPTIONS;
  return em.find(Transaction, chainWhere(account, extraWhere, settling), options);
}

/** The account's oldest chain row, which its opening balance comes before; undefined when it has none. */
export async function loadOldestChainRow(em: ChainEntityManager, account: Account): Promise<Transaction | undefined> {
  const [oldest] = await em.find(Transaction, chainWhere(account, { transactionDate: { $ne: null } }, null), { ...CHAIN_FIND_OPTIONS, limit: 1, populate: ['appuserCurrencyKey'] });
  return oldest;
}

/** What the account held before `oldest`, its oldest chain row; null when that row has no stored balance. */
export function openingBefore(oldest: ChainRow): ChainBalance | null {
  if (oldest.balance == null) return null;
  return openingFromTail([oldest], { appuserCurrencyBalance: storedAppuserBalance(oldest, oldest.balance), balance: oldest.balance });
}

/**
 * The chain's membership as a condition on `Transaction`: what every read of the chain through the ORM
 * goes by. Read with {@link HIDDEN_FILTER} off. `extraWhere` narrows it, as for {@link loadChainRows}.
 */
export function chainWhere(account: Account, extraWhere: Record<string, unknown>, settling: null | number = null): Record<string, unknown> {
  return {
    accountKey: account,
    deletedAt: null,
    transactionStatusKey: { name: { $in: [...SETTLED_TRANSACTION_STATUSES] } },
    ...extraWhere,
    [hasPlaceInBalance()]: true,
    [notAwaitingSettlement(settling)]: true,
  };
}

/**
 * Rebuild a bank-synced account's whole chain, anchored on `account.balance`.
 *
 * `account.balance` has just been written from the provider (`account-initial-sync-account.service`
 * runs before the transaction phase in both sync workers), so it is the one trustworthy number on
 * the account and this deliberately does not touch it. Everything else is derived from it: the
 * opening balance falls out of the row amounts, and the tail lands back exactly on
 * `account.balance`.
 *
 * Whole-account rather than suffix-only on purpose. A sync batch can carry a row dated before rows
 * already stored (banks back-date, and the auto-sync window slides), so there is no suffix that is
 * guaranteed to contain every row whose balance changed.
 *
 * `anchor` narrows the recomputation to a suffix. When a caller knows a single row's amount changed
 * — an edit to a stored transaction — only that row and every row after it can have moved; rows
 * before it still hold the balance the *previous* row produced, so the anchor's preceding row is
 * taken as the opening balance verbatim and left untouched. When the anchor is the oldest row there
 * is no preceding row, so the opening is the anchor's own stored balance minus `anchor.previous`
 * (its pre-change amounts); without `previous` it falls back to the tail anchor. This is the head-anchored counterpart
 * to the tail anchor: history upstream of the edit is fixed rather than re-derived from
 * `account.balance`. The row set (settled, non-null date, hidden included) and the
 * `(transactionDate, transactionKey)` order are unchanged, so the suffix boundaries match a
 * whole-account run. An anchor whose row is not in the chain — a pending or undated row, say —
 * falls back to the whole-account rebuild.
 *
 * A whole-account rebuild of a manual account with a stored `openingBalance` anchors at the head
 * instead (see ANCHOR above): every row is re-accumulated from the opening balance, and the
 * returned tail is the account's corrected balance.
 *
 * A bank account that has never had a balance (`account.balance` null) and whose rows hold none
 * either has nothing to anchor on: every balance stays null and `tail` is null, so a caller writes
 * no balance rather than one the rows merely add up to from 0. The same goes for one that lost its
 * bank link like that, which has no opening balance, and for an `anchor` on an account with no chain rows.
 *
 * Returns the new tail balance plus the number of rows whose stored balance actually moved. The
 * tail is what an edit-transaction caller needs to assign to `account.balance` after the chain has
 * been rewritten, since the helper does not touch the account row itself.
 */
export interface RecalculateChainResult {
  changed: number;
  /** Null when there is nothing to anchor the chain on (see above); the caller then writes no balance. */
  tail: ChainBalance | null;
}

/** A rebuild that always has an anchor, so always a tail. */
export interface ChainRebuildResult {
  changed: number;
  tail: ChainBalance;
}

export async function recalculateChainFromAccountBalance(
  em: ChainEntityManager,
  account: Account,
  anchor?: ChainAnchor,
): Promise<RecalculateChainResult> {
  const rows = await loadChainRows(em, account, { transactionDate: { $ne: null } });
  // An edited row that is no chain member, on an account with none, moves no balance.
  if (rows.length === 0) return { changed: 0, tail: anchor ? null : { appuserCurrencyBalance: 0, balance: 0 } };
  if (account.balance == null && (isBankLinkedAccount(account) || account.openingBalance == null) && rows.every((row) => row.balance == null)) return { changed: 0, tail: null };

  const anchorIndex = anchor === undefined ? -1 : rows.findIndex((row) => row.transactionKey === anchor.transactionKey);

  let startIndex = 0;
  let opening: ChainBalance;

  const anchorRow = anchorIndex >= 0 ? rows[anchorIndex] : undefined;
  const prior = anchorIndex > 0 ? rows[anchorIndex - 1] : undefined;

  // A predecessor with no stored balance is not an opening: reading it as 0 would make the tail, and
  // with it `account.balance`, the sum of the suffix. The chain then opens on the first row that has
  // a stored balance instead (`openingFromFirstStoredBalance`), or is rebuilt whole when none has.
  const fromStored = prior && prior.balance == null ? openingFromFirstStoredBalance(rows) : null;
  if (prior?.balance != null) {
    // The anchor itself is the first row that can have changed; its predecessor's stored balance is
    // still correct, so it becomes the opening and every earlier row is never written.
    startIndex = anchorIndex;
    opening = {
      appuserCurrencyBalance: storedAppuserBalance(prior, prior.balance),
      balance: prior.balance,
    };
  } else if (fromStored) {
    opening = fromStored;
  } else if (!prior && anchorRow && anchor?.previous && anchorRow.balance != null) {
    // The oldest row has no predecessor: what the account held before it is its stored balance
    // minus its pre-change amount. Opening at 0 instead would replace the balance with the sum of
    // the rows.
    startIndex = anchorIndex;
    opening = openingFromTail([anchor.previous], {
      appuserCurrencyBalance: storedAppuserBalance(anchorRow, anchorRow.balance),
      balance: anchorRow.balance,
    });
  } else {
    const tail: ChainBalance = {
      appuserCurrencyBalance: accountAppuserTail(account),
      balance: account.balance ?? 0,
    };
    opening = openingFromTail(rows, tail);
    if (!isBankLinkedAccount(account) && account.openingBalance != null) {
      // A manual account's balance is derived, so the opening balance is the one value to trust.
      // In the user's currency the chain opens on it too when the account is in that currency;
      // otherwise there is no converted opening, and that side stays on the account balance.
      opening = {
        appuserCurrencyBalance: opensInUserCurrency(account, rows) ? account.openingBalance : opening.appuserCurrencyBalance,
        balance: account.openingBalance,
      };
    }
  }

  const suffix = rows.slice(startIndex);
  const before = suffix.map((row) => row.balance);
  const tail = accumulateChain(suffix, opening);

  const changed = suffix.reduce((count, row, index) => {
    const previous = before[index];
    return previous === undefined || !moneyEquals(previous, row.balance ?? 0) ? count + 1 : count;
  }, 0);

  await em.flush();

  return { changed, tail };
}

/**
 * Rebuild a bank account's chain when the bank gave no balance this sync, deriving the balance
 * from the rows instead.
 *
 * Every other writer rebuilds backwards from `account.balance`, so that figure has to stay
 * consistent with the chain even when the bank does not refresh it. The chain is anchored on the
 * first row, in chain order, that still has a stored balance: what the account held before the
 * chain is that row's balance minus the amounts up to and including it, and every row is then
 * accumulated forward from there. That reproduces every stored row that was consistent, and
 * corrects the ones this sync changed: rows inserted (before or after the stored ones), rows that
 * left the chain (a booked row the bank cancelled) and rows whose amount or date the bank changed.
 * The returned tail is the account's derived balance, with `derived: true`; the caller writes it.
 *
 * With no row holding a balance, the chain is rebuilt backwards from `account.balance` as usual
 * (`derived: false`, the account untouched), and with neither, nothing is written and `null` is
 * returned.
 */
export async function deriveChainWithoutProviderBalance(em: ChainEntityManager, account: Account): Promise<(ChainRebuildResult & { derived: boolean }) | null> {
  const rows = await loadChainRows(em, account, { transactionDate: { $ne: null } });
  const opening = derivedOpening(rows);
  if (!opening) {
    if (account.balance == null) return null;
    const rebuilt = await recalculateChainFromAccountBalance(em, account);
    return rebuilt.tail ? { changed: rebuilt.changed, derived: false, tail: rebuilt.tail } : null;
  }

  recordBalanceContributions(rows, account);
  const before = rows.map((row) => row.balance);
  const tail = accumulateChain(rows, opening);
  const changed = rows.reduce((count, row, index) => {
    const previous = before[index];
    return previous == null || !moneyEquals(previous, row.balance ?? 0) ? count + 1 : count;
  }, 0);
  await em.flush();
  return { changed, derived: true, tail };
}

/**
 * A pending copy matched to an entry already in the balance joins the chain on posting. Back its
 * amount out of the opening so it gets a running balance without moving the tail a second time.
 * Rows before the first stored balance are already absorbed by the opening.
 */
function derivedOpening(rows: Transaction[]): ChainBalance | null {
  const opening = openingFromFirstStoredBalance(rows);
  if (!opening) return null;
  const anchor = rows.findIndex((row) => row.balance != null);
  const covered = rows.filter((row, index) => index > anchor && row.balance == null && row.balanceDerivation?.kind === 'pending');
  return covered.length ? openingFromTail(covered, opening) : opening;
}

/**
 * Remember which rebuild added each new row after the first stored balance, and which answers were
 * already in force. Only the order among surviving rows matters. A bank figure supersedes all
 * previous additions and starts the count over.
 */
function recordBalanceContributions(rows: Transaction[], account: Account): void {
  let step = 1;
  if (account.balanceDerivedAt) {
    for (const { balanceDerivation: prior } of rows) {
      if (prior && prior.kind !== 'pending') step = Math.max(step, prior.step + 1);
    }
  }
  const anchor = rows.findIndex((row) => row.balance != null);
  for (const [index, row] of rows.entries()) {
    const prior = account.balanceDerivedAt ? row.balanceDerivation : null;
    const added = index > anchor && row.balance == null;
    if (row.balanceDerivation?.kind === 'pending') {
      row.balanceDerivation = null;
    } else if (row.bankWait === BankWait.IN_BALANCE) {
      if (prior?.kind !== 'answered') row.balanceDerivation = { kind: 'answered', step };
    } else if (added || prior?.kind === 'added') {
      row.balanceDerivation = {
        amount: chainAccountAmount(row) ?? 0,
        kind: 'added',
        ownerAmount: chainAppuserAmount(row) ?? null,
        step: prior?.kind === 'added' && !added ? prior.step : step,
      };
    } else {
      row.balanceDerivation = null;
    }
  }
}

/**
 * The balance {@link deriveChainWithoutProviderBalance} would derive for the account now, read
 * without writing anything: the first stored row balance's opening plus every chain row's amount.
 * Null when no row holds a stored balance, so there is nothing it would derive.
 *
 * For telling, once the bank sends a balance again, whether the one derived meanwhile had drifted
 * from it (a wrong stored row balance, a cancelled oldest row, a late row the bank had already
 * counted). Call it before the chain is rebuilt from the bank's figure.
 */
export async function derivedBalanceFromChain(em: ChainEntityManager, account: Account): Promise<null | number> {
  const rows = await loadChainRows(em, account, { transactionDate: { $ne: null } });
  const opening = derivedOpening(rows);
  if (!opening) return null;
  return toNumber(rows.reduce((sum, row) => sum.plus(big(chainAccountAmount(row))), big(opening.balance)));
}

/** What the account held before its rows of `from` on, read off the first of them with a stored balance; null when none has one. */
export async function chainOpeningAt(em: ChainEntityManager, account: Account, from: Date): Promise<ChainBalance | null> {
  return openingFromFirstStoredBalance(await loadChainRows(em, account, { transactionDate: { $gte: from } }));
}

/**
 * Rebuild the balances of the rows of `from` on, whose order changed, over the `opening` read before it
 * did ({@link chainOpeningAt}). The same rows in another order end on the same balance, and the rows
 * before them are left as they are.
 */
export async function rebuildChainAt(em: ChainEntityManager, account: Account, from: Date, opening: ChainBalance): Promise<void> {
  accumulateChain(await loadChainRows(em, account, { transactionDate: { $gte: from } }), opening);
  await em.flush();
}

/**
 * End the account's rows dated `transactionDate` on the balance it holds, which stays as it is.
 *
 * With no bank link the account opens on its opening balance, so there it is every row, and the opening
 * balance becomes what the account held before the oldest: with it unchanged, the next rebuild would
 * move the balance. One a person has stated (`openingBalanceStatedAt`) is kept: rows count on top of it.
 */
export async function endRowsOnAccountBalance(em: ChainEntityManager, account: Account, transactionDate: { $gte: Date } | { $ne: null }, { anyViewer = false }: { anyViewer?: boolean } = {}): Promise<void> {
  if (account.balance == null) return;
  const manual = isManualAccount(account);
  const rows = await loadChainRows(em, account, { transactionDate: manual ? { $ne: null } : transactionDate }, { anyViewer: anyViewer || manual });
  const opening = openingFromTail(rows, { appuserCurrencyBalance: accountAppuserTail(account), balance: account.balance });
  accumulateChain(rows, opening);
  if (manual && account.openingBalanceStatedAt == null) {
    account.openingBalance = opening.balance;
    account.openingBalanceDate ??= account.createdAt;
  }
  await em.flush();
}

/** The first day after the history an account moved from GoCardless kept, whose rows end on the bank's balance. */
function firstDayAfter(historyThrough: string): Date {
  return new Date(Date.parse(`${historyThrough}T00:00:00.000Z`) + 24 * 60 * 60 * 1000);
}

/**
 * Rebuild the balances of a bank account around one row that a person moves to another day: call it
 * before the move, and the function it returns after. Nothing but the rows between the two days changes.
 *
 * The chain ends on the bank's balance, as after a sync. An account moved from GoCardless is rebuilt
 * from `from` (the earlier of the two days) to the end of its old history, over what it held then:
 * days between that history and the first new row may be missing payments, and the recorded balances
 * must not take the difference. Its later rows end on the bank's balance.
 */
export async function rebuildAroundMove(em: ChainEntityManager, account: Account, from: Date, viewer: { anyViewer?: boolean } = {}): Promise<() => Promise<void>> {
  const historyThrough = account.legacyBankHistoryThrough;
  if (!historyThrough) return async () => { await recalculateChainFromAccountBalance(em, account); };
  const firstNewDay = firstDayAfter(historyThrough);
  const recordedFrom = { $gte: from, $lt: firstNewDay };
  const [lastBefore] = from < firstNewDay ? (await loadChainRows(em, account, { transactionDate: { $lt: from } }, viewer)).slice(-1) : [];
  const opening = openingFromFirstStoredBalance(await loadChainRows(em, account, { transactionDate: recordedFrom }, viewer))
    ?? (lastBefore?.balance == null ? null : { appuserCurrencyBalance: storedAppuserBalance(lastBefore, lastBefore.balance), balance: lastBefore.balance });
  return async () => {
    const recorded = await loadChainRows(em, account, { transactionDate: recordedFrom }, viewer);
    if (opening) accumulateChain(recorded, opening);
    // With no balance recorded before it, a row moved into the old history has only the bank's to end on.
    await endRowsOnAccountBalance(em, account, { $gte: opening || recorded.length === 0 ? firstNewDay : from }, viewer);
    await em.flush();
  };
}

/**
 * Rebuild a bank account's balances around entries that join its chain or leave it, the earliest of them
 * dated `from`: call it before `Transaction.bankWait` changes, and the function it returns after. The
 * account's balance is the bank's and stays, so it is the earlier balances, and what the account opened
 * with, that take the difference. It holds as well for an account that has just lost its bank keys, whose
 * balance is still the bank's last figure. An account moved from GoCardless keeps its old history, as in
 * {@link rebuildAroundMove}.
 *
 * It reads the rows whoever asks can see or not, as a member who leaves takes private accounts off their
 * bank with them: the caller has checked that they may change the account, or changes it for the system.
 */
export async function rebuildAroundMembers(em: ChainEntityManager, account: Account, from: Date): Promise<() => Promise<void>> {
  if (account.legacyBankHistoryThrough) return rebuildAroundMove(em, account, from, { anyViewer: true });
  return () => endRowsOnAccountBalance(em, account, { $ne: null }, { anyViewer: true });
}

/** Whether two balances differ at the money columns' scale, compared exactly. */
export function balancesDiffer(a: number, b: number): boolean {
  return !moneyEquals(a, b);
}

/**
 * What the account held before `rows`, read off the first of them (in chain order) that has a stored
 * balance: that balance minus the amounts up to and including it. Accumulating every row from it
 * reproduces each stored balance that was consistent. Null when no row has one.
 */
function openingFromFirstStoredBalance(rows: ChainRow[]): ChainBalance | null {
  const index = rows.findIndex((row) => row.balance != null);
  const first = rows[index];
  if (first?.balance == null) return null;
  return openingFromTail(rows.slice(0, index + 1), { appuserCurrencyBalance: storedAppuserBalance(first, first.balance), balance: first.balance });
}

/**
 * The opening a whole-account rebuild of `rows` uses (see the `else` branch of
 * `recalculateChainFromAccountBalance`): a manual account's `openingBalance`; otherwise what makes
 * the chain end on `account.balance`; failing both, the first stored row balance. Null when none of
 * them is known: nothing is then written, rather than a chain that opens on 0.
 */
export function wholeChainOpening(account: Account, rows: ChainRow[]): ChainBalance | null {
  if (!isBankLinkedAccount(account) && account.openingBalance != null) {
    const fromTail = account.balance == null ? null : openingFromTail(rows, { appuserCurrencyBalance: accountAppuserTail(account), balance: account.balance });
    return {
      appuserCurrencyBalance: opensInUserCurrency(account, rows) ? account.openingBalance : fromTail?.appuserCurrencyBalance ?? null,
      balance: account.openingBalance,
    };
  }
  if (account.balance != null) return openingFromTail(rows, { appuserCurrencyBalance: accountAppuserTail(account), balance: account.balance });
  return openingFromFirstStoredBalance(rows);
}

/**
 * Take rows out of an account's chain: rebuild every balance after the first of them as though they
 * had never been entered, and return the new tail. Call it *before* the rows are soft-deleted (it
 * reads them to find where the chain changes); the caller then deletes them and assigns the tail
 * to the account.
 *
 * History before the first removed row is fixed, as for an amount edit: the row before it supplies
 * the opening verbatim, and when the oldest row is removed the opening is what the account held
 * before it, its stored balance minus its amount. The account's opening balance therefore survives
 * removing its oldest rows, and removing every row brings the account back to it. Removed rows that
 * are not chain members (pending, undated) change no balance, and `null` says so.
 */
export async function removeFromChain(em: ChainEntityManager, account: Account, removedKeys: ReadonlySet<number>): Promise<ChainRebuildResult | null> {
  const rows = await loadChainRows(em, account, { transactionDate: { $ne: null } });
  const firstRemoved = rows.findIndex((row) => removedKeys.has(row.transactionKey));
  const removed = rows[firstRemoved];
  if (!removed) return null;

  const prior = firstRemoved > 0 ? rows[firstRemoved - 1] : undefined;
  const remaining = rows.filter((row) => !removedKeys.has(row.transactionKey));
  // A row with no stored balance is no opening (see `recalculateChainFromAccountBalance`). Then the
  // whole remaining chain is rebuilt the way a whole-account rebuild does it (`wholeChainOpening`),
  // and with no known opening at all nothing is written.
  // Nor is the balance of an oldest row a bank sent with no rate: stored before such rows stopped
  // counting, it may still hold its unconverted amount.
  const unknownOpening = (prior && prior.balance == null)
    || (!prior && (removed.balance == null || (awaitsAccountAmount(removed) && !isBankLinkedAccount(account) && account.openingBalance != null)));
  const opening: ChainBalance | null = unknownOpening
    ? wholeChainOpening(account, remaining)
    : prior
      ? { appuserCurrencyBalance: storedAppuserBalance(prior, prior.balance ?? 0), balance: prior.balance ?? 0 }
      : openingFromTail([removed], { appuserCurrencyBalance: storedAppuserBalance(removed, removed.balance ?? 0), balance: removed.balance ?? 0 });

  if (!opening) return null;
  const suffix = unknownOpening ? remaining : rows.slice(firstRemoved).filter((row) => !removedKeys.has(row.transactionKey));
  const before = suffix.map((row) => row.balance);
  const tail = accumulateChain(suffix, opening);
  const changed = suffix.reduce((count, row, index) => {
    const previous = before[index];
    return previous === undefined || !moneyEquals(previous, row.balance ?? 0) ? count + 1 : count;
  }, 0);

  await em.flush();
  return { changed, tail };
}
