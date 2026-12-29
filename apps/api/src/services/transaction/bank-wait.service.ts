import type { EntityManager, FilterQuery } from '@mikro-orm/core';

import { Account } from '@entity/Account';
import { BankWait, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { type AccountActor, assertTransactionWritable } from '@service/account/account-access';
import { ConflictError, ERROR_CODE, NotFoundError } from '@utils/errors';
import { addMoney, sumMoney } from '@utils/money';

import { CHAIN_ACCOUNT_AMOUNT_FIELDS, chainAccountAmount, chainAppuserAmount, rebuildAroundMembers } from './balance-chain.service';
import { type BankWaitDay, bankWaitStateOf } from './bank-wait';
import { DEFAULT_PENDING_GRACE_DAYS } from './pending-expiry.service';
import { TransactionAuditService } from './transaction-audit.service';
import { lockAccounts, lockTransactionRows } from './transaction-lock';

/**
 * What an account's bank connection, a person and the passing of days make of the entries typed on it
 * (`bank-wait.ts` has the rule):
 *
 * - the expected balance, the bank's plus the entries it has not sent yet ({@link expectedBalanceOf}). It is
 *   a figure of its own, worked out when an account is read: no total, chart or forecast counts it;
 * - a person's answer that the bank's balance already has an entry ({@link answerBankWait}), or a statement
 *   they import that shows the same ({@link recordInBankBalance});
 * - the end of waiting when the account's connection is removed ({@link endBankWaits}).
 */

export const BANK_WAIT_SOURCE = 'bank-wait';
const DISCONNECTED_SOURCE = 'bank-disconnected';
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Who changed what is known of an entry, for its history. */
interface ChangedBy {
  actorAppuserKey?: number;
  actorType: TransactionAuditActorType;
  source: string;
}

/**
 * SQL: the account aliased `alias` has a bank connection that was not removed. One whose access expired
 * or failed still counts: its owner renews it and the bank then sends what it kept. So does another
 * member's that stands by for the account (`account-standby.service.ts`), which it moves to when its own is
 * removed. An account that only has a GoCardless requisition is not connected: no bank sends it anything
 * any more.
 */
function connectedToBankSql(alias: string): string {
  return `(case when ${alias}.enable_banking_connection_key is not null
      then exists (select 1 from enable_banking_connection linked where linked.enable_banking_connection_key = ${alias}.enable_banking_connection_key and linked.deleted_at is null)
      else exists (select 1 from bank_connection linked where linked.bank_connection_key = ${alias}.bank_connection_key and linked.deleted_at is null) end
    or exists (select 1 from account_standby_connection standby join enable_banking_connection linked on linked.enable_banking_connection_key = standby.enable_banking_connection_key
      where standby.account_key = ${alias}.account_key and linked.deleted_at is null))`;
}

/** Which of these accounts are connected to a bank ({@link connectedToBankSql}). By key alone: the caller has already found them through their household. */
export async function accountsConnectedToBank(em: EntityManager, accountKeys: readonly number[]): Promise<Set<number>> {
  if (accountKeys.length === 0) return new Set();
  const rows: { account_key: number }[] = await em.getConnection().execute(
    `select account.account_key from account where account.account_key in (?) and ${connectedToBankSql('account')}`, [[...accountKeys]], 'all', em.getTransactionContext(),
  );
  return new Set(rows.map((row) => row.account_key));
}

export async function isConnectedToBank(em: EntityManager, accountKey: number): Promise<boolean> {
  return (await accountsConnectedToBank(em, [accountKey])).size > 0;
}

/** An account's expected balance and the entries that make it differ from the bank's. */
export interface ExpectedBalance {
  /** In the account owner's currency, like the account's `appuserCurrencyBalance`; null when that balance or an entry has no rate. */
  appuserCurrencyBalance: null | number;
  /** In the account's currency. */
  balance: number;
  /** Newest first. The bank's balance plus their amounts is `balance`. */
  entries: ExpectedBalanceEntry[];
}

export interface ExpectedBalanceEntry {
  /** What it adds, signed, in the account's currency. */
  amount: number;
  description: null | string;
  merchantName: null | string;
  transactionDate: string;
  transactionKey: number;
}

/**
 * The entries each account's expected balance counts, newest first: typed on it, not hidden, waiting for
 * the bank on `day`, and with an amount in the account's currency (one with no rate counts in no balance).
 * The caller gives accounts the viewer can see.
 */
export async function loadWaitingEntries(em: EntityManager, accountKeys: readonly number[], day: BankWaitDay): Promise<Map<number, Transaction[]>> {
  const byAccount = new Map<number, Transaction[]>();
  if (accountKeys.length === 0) return byAccount;
  const rows = await em.find(
    Transaction,
    {
      accountKey: { accountKey: { $in: [...accountKeys] } },
      bankWait: BankWait.UNANSWERED,
      deletedAt: null,
      hidden: false,
      // Older ones are past waiting in every time zone; the exact day is read below.
      transactionDate: { $gte: new Date(day.now.getTime() - (DEFAULT_PENDING_GRACE_DAYS + 2) * MS_PER_DAY) },
    },
    { fields: [...CHAIN_ACCOUNT_AMOUNT_FIELDS, 'bankWait', 'description', 'transactionDate', 'transactionMerchantKey.name'], orderBy: { transactionDate: 'desc', transactionKey: 'desc' }, populate: ['accountKey', 'transactionMerchantKey'] },
  ) as Transaction[];
  for (const row of rows) {
    const accountKey = row.accountKey?.accountKey;
    if (accountKey === undefined || bankWaitStateOf(row, day) !== 'waiting' || !chainAccountAmount(row)) continue;
    byAccount.set(accountKey, [...(byAccount.get(accountKey) ?? []), row]);
  }
  return byAccount;
}

/**
 * The bank's balance plus the entries waiting for the bank. Null when it is no different: nothing waits,
 * or what waits adds up to nothing. Null as well while the bank has given no balance to add them to.
 */
export function expectedBalanceOf(balances: { account: null | number | undefined; owner: null | number | undefined }, waiting: readonly Transaction[]): ExpectedBalance | null {
  if (balances.account == null || waiting.length === 0) return null;
  const change = sumMoney(waiting.map((row) => chainAccountAmount(row) ?? 0));
  if (change === 0) return null;
  const owned = waiting.map((row) => chainAppuserAmount(row));
  const known = owned.filter((amount): amount is number => amount != null);
  return {
    appuserCurrencyBalance: balances.owner == null || known.length < owned.length ? null : addMoney(balances.owner, sumMoney(known)),
    balance: addMoney(balances.account, change),
    entries: waiting.map((row) => ({
      amount: chainAccountAmount(row) ?? 0,
      description: row.description ?? null,
      merchantName: row.transactionMerchantKey?.name ?? null,
      transactionDate: row.transactionDate?.toISOString() ?? '',
      transactionKey: row.transactionKey,
    })),
  };
}

/**
 * A person says that the bank's balance already has an entry they typed (`inBalance`), or takes that back.
 * The entry then joins the account's running balances, or leaves them; the account's balance is the bank's
 * and stays. Saying the same thing again changes nothing.
 *
 * Refused (409 `transaction_not_waiting`) for a transaction that never waits, one matched with the bank's
 * copy among them, and for taking an answer back once the account has no bank connection to wait for.
 */
export async function answerBankWait(em: EntityManager, actor: AccountActor, transactionKey: number, inBalance: boolean): Promise<void> {
  await assertTransactionWritable(em, transactionKey, actor);
  const { tenantKey } = actor;
  // Its own entity manager: a refused answer leaves nothing changed on the caller's.
  await em.fork({ keepTransactionContext: true }).transactional(async (tx) => {
    await lockTransactionRows(tx, tenantKey, [transactionKey]);
    const row = await tx.findOne(Transaction, { deletedAt: null, tenantKey: { tenantKey }, transactionKey }, { filters: false });
    const account = row?.accountKey ? await tx.findOne(Account, { accountKey: row.accountKey.accountKey, deletedAt: null, tenantKey: { tenantKey } }, { filters: false, refresh: true }) : null;
    if (!row?.transactionDate || !account) throw new NotFoundError('Transaction not found');
    if (row.bankWait == null) throw new ConflictError('This transaction is not waiting for the bank', ERROR_CODE.TRANSACTION_NOT_WAITING);
    const answer = inBalance ? BankWait.IN_BALANCE : BankWait.UNANSWERED;
    if (row.bankWait === answer) return;
    if (!inBalance && !(await isConnectedToBank(tx, account.accountKey))) throw new ConflictError('This account is no longer connected to a bank', ERROR_CODE.TRANSACTION_NOT_WAITING);

    await setBankWait(tx, account, [row], answer, { actorAppuserKey: actor.appuserKey, actorType: TransactionAuditActorType.USER, source: BANK_WAIT_SOURCE });
  });
}

/**
 * A statement a person imported has these entries of `account`, which they left as they are: the bank has
 * them, as if the person had said so ({@link answerBankWait}). One that waits no more, or on an account with
 * no bank connection, is left alone. The caller holds the account.
 */
export async function recordInBankBalance(em: EntityManager, account: Account, transactionKeys: readonly number[], by: { actorAppuserKey?: number; source: string }): Promise<void> {
  if (!(await isConnectedToBank(em, account.accountKey))) return;
  const rows = await unansweredOn(em, account.accountKey, { transactionKey: { $in: [...transactionKeys] } });
  await setBankWait(em, account, rows, BankWait.IN_BALANCE, { ...by, actorType: TransactionAuditActorType.USER });
}

/**
 * When the entry was last said to be in the bank's balance, from its history; null when that has no word of
 * it (an entry restored from an export).
 */
export async function answeredInBalanceAt(em: EntityManager, transaction: Transaction): Promise<Date | null> {
  const edits = await em.find(
    TransactionAuditLog,
    { eventType: TransactionAuditEventType.USER_EDIT, transactionKey: transaction },
    { fields: ['changes', 'createdAt'], filters: false, orderBy: { createdAt: 'desc', transactionAuditLogKey: 'desc' } },
  );
  return edits.find((edit) => edit.changes?.['bankWait']?.to === BankWait.IN_BALANCE)?.createdAt ?? null;
}

/** The household's accounts on these connections, whichever of the two keys names them, and those one stands by for. */
export async function accountsOnConnections(em: EntityManager, tenantKey: number, connections: { bankConnectionKeys?: readonly number[]; enableBankingConnectionKeys?: readonly number[] }): Promise<number[]> {
  const { bankConnectionKeys = [], enableBankingConnectionKeys = [] } = connections;
  if (bankConnectionKeys.length + enableBankingConnectionKeys.length === 0) return [];
  const rows: { account_key: number }[] = await em.getConnection().execute(
    `select account_key from account where tenant_key = ? and deleted_at is null and (bank_connection_key = any(?::int[]) or enable_banking_connection_key = any(?::int[])
      or account_key in (select standby.account_key from account_standby_connection standby where standby.enable_banking_connection_key = any(?::int[]))) order by account_key`,
    [tenantKey, `{${bankConnectionKeys.join(',')}}`, ...Array.from({ length: 2 }, () => `{${enableBankingConnectionKeys.join(',')}}`)],
    'all',
    em.getTransactionContext(),
  );
  return rows.map((row) => row.account_key);
}

/**
 * No bank will send what these accounts wait for: of those left with no connection, the unanswered entries
 * become normal ones, for good. They join the running balances; the account's balance stays the bank's last
 * figure, and the earlier balances and the opening take them in. An account that another connection serves by
 * now keeps waiting, so call this once the accounts have moved, in the transaction that removed the
 * connection, which has written it. It holds each account until that transaction ends.
 */
export async function endBankWaits(em: EntityManager, tenantKey: number, accountKeys: readonly number[]): Promise<void> {
  if (accountKeys.length === 0) return;
  await lockAccounts(em, tenantKey, accountKeys);
  const connected = await accountsConnectedToBank(em, accountKeys);
  for (const accountKey of [...new Set(accountKeys)].filter((key) => !connected.has(key)).sort((a, b) => a - b)) {
    const rows = await unansweredOn(em, accountKey);
    if (rows.length === 0) continue;
    // Read again: it may have lost its bank keys by an update of its own.
    const account = await em.findOneOrFail(Account, { accountKey, tenantKey: { tenantKey } }, { filters: false, refresh: true });
    await setBankWait(em, account, rows, null, { actorType: TransactionAuditActorType.SYSTEM, source: DISCONNECTED_SOURCE });
  }
}

async function logChange(em: EntityManager, account: Account, row: Transaction, to: BankWait | null, by: ChangedBy): Promise<void> {
  const appuserKey = row.appuserKey?.appuserKey ?? by.actorAppuserKey;
  if (appuserKey === undefined) return;
  await TransactionAuditService.log(em, {
    accountKey: account.accountKey,
    ...by,
    appuserKey,
    changes: { bankWait: { from: row.bankWait ?? null, to } },
    eventType: by.actorType === TransactionAuditActorType.USER ? TransactionAuditEventType.USER_EDIT : TransactionAuditEventType.SYSTEM_EDIT,
    source: by.source,
    tenantKey: account.tenantKey.tenantKey,
    transactionKey: row.transactionKey,
  }, { flush: false });
}

/** The account's unanswered entries, oldest first, as they are stored now. */
function unansweredOn(em: EntityManager, accountKey: number, where: FilterQuery<Transaction> = {}): Promise<Transaction[]> {
  return em.find(
    Transaction,
    { $and: [{ accountKey: { accountKey }, bankWait: BankWait.UNANSWERED, deletedAt: null }, where] },
    { filters: false, orderBy: { transactionDate: 'asc', transactionKey: 'asc' }, refresh: true },
  );
}

/**
 * Change what is known of these entries of `account`, oldest first, and the running balances with it: one
 * that waits has none, and one that stops waiting gets its own from the rebuild. The caller holds the account.
 */
async function setBankWait(em: EntityManager, account: Account, rows: readonly Transaction[], to: BankWait | null, by: ChangedBy): Promise<void> {
  const from = rows[0]?.transactionDate;
  if (!from) return;
  const rebuild = await rebuildAroundMembers(em, account, from);
  for (const row of rows) {
    await logChange(em, account, row, to, by);
    Object.assign(row, { appuserCurrencyBalance: null, balance: null, bankWait: to });
  }
  await em.flush();
  await rebuild();
}
