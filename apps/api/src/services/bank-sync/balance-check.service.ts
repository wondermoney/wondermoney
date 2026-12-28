import type { EntityManager } from '@mikro-orm/core';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import type { Account } from '@entity/Account';
import { AccountBalanceCheck } from '@entity/AccountBalanceCheck';
import { Transaction } from '@entity/Transaction';
import { chainAccountAmount, isForeignToAccount, SETTLED_TRANSACTION_STATUSES } from '@service/transaction/balance-chain.service';
import { bankSettlementAmountOf } from '@service/transaction/pending-reconciliation.service';
import { isBankSyncedTransaction } from '@service/transaction/transaction-deletion.service';
import { moneyEquals, subtractMoney, sumMoney } from '@utils/money';

/**
 * Notes, after a sync, how far the bank's balance moved beyond what the bank's own transactions add up
 * to.
 *
 * The running balances cannot show a payment the bank never sent: they are worked out backwards from
 * its balance, so the amount moves into the opening balance and every row still adds up. That moved
 * opening is what is compared here, over the last {@link COUNTED_DAYS} days at most and from a first
 * day the account's history is known from, so older history that arrives late says nothing.
 *
 * A measurement so far (#2055): nothing is shown to anyone. Banks often send a balance before its
 * transactions, and one always a day behind differs at every sync, so no rule here says which
 * movements belong together: that is worked out from what is noted. Only the bank's transactions
 * count, at the bank's amount: a payment typed in before the bank sent it, or an amount a person
 * edited, would look like a movement of its own.
 */

/** How many days of transactions are counted: more than a bank takes to send one. */
const COUNTED_DAYS = 60;
/** How long a check is kept. */
const KEPT_DAYS = 180;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

interface BankRow { amount: number; day: string; foreign: boolean }

/**
 * Checks `account`, whose `balance` the bank has just given and whose transactions from `fetchedFrom`
 * on the same sync has stored. Call it in the transaction that holds the account.
 *
 * A `card`'s transactions are dated by the purchase, which the bank may book, and send, days later than
 * a sync asks back, so its count starts at the oldest one stored.
 *
 * `restart` only notes where the account stands, for a sync whose rows cannot be compared with the
 * ones before: it changed the dates of stored transactions, or left some of the bank's out. So does
 * a balance that began or stopped counting pending payments. A balance the bank does not say that
 * of is not checked.
 *
 * Returns whether the balance moved beyond the transactions, or null when nothing was compared.
 */
export async function checkBankBalance(em: EntityManager, account: Account, { card, fetchedFrom, restart = false }: { card: boolean; fetchedFrom: Date; restart?: boolean }): Promise<boolean | null> {
  const includesPending = account.balanceIncludesPending;
  if (account.balance == null || account.balanceDerivedAt != null || includesPending == null) return null;
  const [previous] = await em.find(AccountBalanceCheck, { accountKey: account }, { filters: false, limit: 1, orderBy: { accountBalanceCheckKey: 'desc' } });
  const comparable = previous !== undefined && !restart && previous.includesPending === includesPending;

  const oldest = isoDay(daysAgo(COUNTED_DAYS));
  const rows = await bankRowsFrom(em, account, comparable && previous.countedFrom < oldest ? previous.countedFrom : oldest, includesPending);
  const openingOn = (day: string) => subtractMoney(account.balance ?? 0, sumMoney(rows.filter((row) => row.day >= day).map((row) => row.amount)));
  const from = later(comparable ? previous.countedFrom : await firstKnownDay(em, account, fetchedFrom, card), oldest);
  const unexplained = comparable ? subtractMoney(openingOn(previous.countedFrom), previous.openingBalance) : null;

  em.create(AccountBalanceCheck, {
    accountKey: account, balance: account.balance, countedFrom: from, foreignRows: rows.some((row) => row.foreign), includesPending, openingBalance: openingOn(from), tenantKey: account.tenantKey, unexplained,
  }, { partial: true });
  await em.flush();
  await em.nativeDelete(AccountBalanceCheck, { accountKey: account, createdAt: { $lt: daysAgo(KEPT_DAYS) } }, { filters: false });
  return unexplained === null ? null : !moneyEquals(unexplained, 0);
}

/** The day the account's history is known from: what this sync asked for, or a card's oldest transaction when that is older. */
async function firstKnownDay(em: EntityManager, account: Account, fetchedFrom: Date, card: boolean): Promise<string> {
  const asked = isoDay(fetchedFrom);
  if (!card) return asked;
  const [oldest] = await em.find(Transaction, { ...bankRowsOf(account), transactionDate: { $ne: null } }, { filters: { [HIDDEN_FILTER]: false }, limit: 1, orderBy: { transactionDate: 'asc' } });
  const stored = oldest?.transactionDate ? isoDay(oldest.transactionDate) : asked;
  return stored < asked ? stored : asked;
}

/** The live rows that may be the bank's: a statement import keeps its ids in the same column. */
function bankRowsOf(account: Account) {
  return { $or: [{ enableBankingTransactionId: { $ne: null } }, { nordigenInternalTransactionId: { $ne: null } }], accountKey: account, deletedAt: null };
}

/** The bank's own transactions dated `from` or later, hidden ones too, with what the bank says each adds to the balance. */
async function bankRowsFrom(em: EntityManager, account: Account, from: string, includesPending: boolean): Promise<BankRow[]> {
  const rows = await em.find(Transaction, {
    ...bankRowsOf(account),
    transactionDate: { $gte: new Date(`${from}T00:00:00Z`) },
    transactionStatusKey: { name: { $in: [...SETTLED_TRANSACTION_STATUSES, ...(includesPending ? ['PENDING'] : [])] } },
  }, { filters: { [HIDDEN_FILTER]: false } });
  return rows.flatMap((row) => {
    if (!row.transactionDate || !isBankSyncedTransaction(row)) return [];
    const foreign = isForeignToAccount(row);
    return [{ amount: foreign ? chainAccountAmount(row) ?? 0 : bankSettlementAmountOf(row), day: isoDay(row.transactionDate), foreign }];
  });
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * MS_PER_DAY);
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function later(a: string, b: string): string {
  return a > b ? a : b;
}
