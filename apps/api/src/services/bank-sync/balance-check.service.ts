import type { EntityManager } from '@mikro-orm/core';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import type { Account } from '@entity/Account';
import { AccountBalanceCheck } from '@entity/AccountBalanceCheck';
import { AccountBalanceGap } from '@entity/AccountBalanceGap';
import { Transaction } from '@entity/Transaction';
import { chainAccountAmount, SETTLED_TRANSACTION_STATUSES } from '@service/transaction/balance-chain.service';
import { addMoney, moneyEquals, subtractMoney, sumMoney } from '@utils/money';

/**
 * Compares, after a sync, how far the bank's balance moved with what the bank's own transactions add
 * up to, and keeps each difference until later transactions explain it.
 *
 * The running balances cannot show a payment the bank never sent: they are worked out backwards from
 * its balance, so the amount moves into the opening balance and every row still adds up. That moved
 * opening is what is compared here, over the last {@link COUNTED_DAYS} days only, so older history
 * that arrives late says nothing.
 *
 * A measurement so far (#2055): nothing is shown to anyone. Banks often send a balance before its
 * transactions, and how long the differences stay open decides when a warning could be trusted. Only
 * the bank's transactions are counted: a payment someone typed in before the bank sent it would look
 * like a difference of its own.
 */

/** How many days of transactions are counted: more than a bank takes to send one. */
const COUNTED_DAYS = 60;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

type OpenGap = Pick<AccountBalanceGap, 'amount'>;

/**
 * What a `movement` nothing explained does to the gaps still open, oldest first: it closes the one it
 * is the exact opposite of, or all of them when it makes up for their sum (the bank sent the last of
 * several payments). Otherwise it opens a gap of its own.
 */
export function settleGaps<Gap extends OpenGap>(open: Gap[], movement: number): { closed: Gap[]; opens: boolean } {
  if (moneyEquals(movement, 0)) return { closed: [], opens: false };
  const opposite = open.find((gap) => moneyEquals(addMoney(gap.amount, movement), 0));
  if (opposite) return { closed: [opposite], opens: false };
  if (open.length > 0 && moneyEquals(addMoney(sumMoney(open.map((gap) => gap.amount)), movement), 0)) return { closed: open, opens: false };
  return { closed: [], opens: true };
}

/**
 * Checks `account`, whose `balance` the bank has just given and whose transactions the same sync has
 * stored. Call it in the transaction that holds the account. `restart` only notes where the account
 * stands, for a sync that changed the dates of stored transactions, which can move them in or out of
 * the days counted. The first check, and one after the bank's balance began or stopped counting
 * pending payments, have nothing to compare with either.
 *
 * Returns how many gaps it opened and closed, never an amount: the caller logs it.
 */
export async function checkBankBalance(em: EntityManager, account: Account, { now = new Date(), restart = false }: { now?: Date; restart?: boolean } = {}): Promise<null | { closed: number; opened: number }> {
  if (account.balance == null || account.balanceDerivedAt != null) return null;
  const includesPending = account.balanceIncludesPending === true;
  const from = new Date(now.getTime() - COUNTED_DAYS * MS_PER_DAY).toISOString().slice(0, 10);
  const previous = await em.findOne(AccountBalanceCheck, { accountKey: account }, { filters: false });
  const comparable = previous !== null && !restart && previous.includesPending === includesPending;

  const rows = await bankRowsFrom(em, account, comparable && previous.countedFrom < from ? previous.countedFrom : from, includesPending);
  const openingOn = (day: string) => subtractMoney(account.balance ?? 0, sumMoney(rows.filter((row) => row.day >= day).map((row) => row.amount)));
  const result = { closed: 0, opened: 0 };
  if (comparable) {
    const movement = subtractMoney(openingOn(previous.countedFrom), previous.openingBalance);
    const open = await em.find(AccountBalanceGap, { accountKey: account, closedAt: null }, { filters: false, orderBy: { accountBalanceGapKey: 'asc' } });
    const { closed, opens } = settleGaps(open, movement);
    for (const gap of closed) gap.closedAt = now;
    if (opens) em.create(AccountBalanceGap, { accountKey: account, amount: movement, openedAt: now, tenantKey: account.tenantKey }, { partial: true });
    result.closed = closed.length;
    result.opened = opens ? 1 : 0;
  }

  const standing = { countedFrom: from, includesPending, openingBalance: openingOn(from) };
  if (previous) em.assign(previous, standing);
  else em.create(AccountBalanceCheck, { accountKey: account, tenantKey: account.tenantKey, ...standing }, { partial: true });
  await em.flush();
  return result;
}

/** The bank's own transactions dated `from` or later, hidden ones too, with what each adds to the balance. */
async function bankRowsFrom(em: EntityManager, account: Account, from: string, includesPending: boolean): Promise<{ amount: number; day: string }[]> {
  const rows = await em.find(Transaction, {
    $or: [{ enableBankingTransactionId: { $ne: null } }, { nordigenInternalTransactionId: { $ne: null } }],
    accountKey: account,
    deletedAt: null,
    transactionDate: { $gte: new Date(`${from}T00:00:00Z`) },
    transactionStatusKey: { name: { $in: [...SETTLED_TRANSACTION_STATUSES, ...(includesPending ? ['PENDING'] : [])] } },
  }, { filters: { [HIDDEN_FILTER]: false } });
  return rows.map((row) => ({ amount: chainAccountAmount(row) ?? 0, day: row.transactionDate?.toISOString().slice(0, 10) ?? '' }));
}
