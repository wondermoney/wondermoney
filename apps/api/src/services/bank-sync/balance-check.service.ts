import type { EntityManager } from '@mikro-orm/core';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import type { Account } from '@entity/Account';
import { AccountBalanceCheck } from '@entity/AccountBalanceCheck';
import { AccountBalanceMovement } from '@entity/AccountBalanceMovement';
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
 * opening is what is compared here, from a first day the sync has asked the bank about and over the
 * last {@link COUNTED_DAYS} days at most, so older history that arrives late says nothing.
 *
 * A measurement so far (#2055): nothing is shown to anyone. Banks often send a balance before its
 * transactions, and one always a day behind differs at every sync, so no rule here says which
 * movements belong together: that is worked out from what is noted. Only the bank's transactions
 * count, at the bank's amount: a payment typed in before the bank sent it, or an amount a person
 * edited, would look like a movement of its own.
 */

/** How many days of transactions are counted: more than a bank takes to send one. */
const COUNTED_DAYS = 60;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

interface BankRow { amount: number; day: string; foreign: boolean }

/**
 * Checks `account`, whose `balance` the bank has just given and whose transactions from `fetchedFrom`
 * on the same sync has stored. Call it in the transaction that holds the account.
 *
 * `restart` only notes where the account stands, for a sync whose rows cannot be compared with the
 * ones before: it changed the dates of stored transactions, or left some of the bank's out. So does
 * a balance that began or stopped counting pending payments. A balance the bank does not say that
 * of is not checked.
 *
 * Returns whether the balance moved beyond the transactions, or null when nothing was compared.
 */
export async function checkBankBalance(em: EntityManager, account: Account, { fetchedFrom, restart = false }: { fetchedFrom: Date; restart?: boolean }): Promise<boolean | null> {
  const includesPending = account.balanceIncludesPending;
  if (account.balance == null || account.balanceDerivedAt != null || includesPending == null) return null;
  const previous = await em.findOne(AccountBalanceCheck, { accountKey: account }, { filters: false });
  const comparable = previous !== null && !restart && previous.includesPending === includesPending;

  const oldest = isoDay(new Date(Date.now() - COUNTED_DAYS * MS_PER_DAY));
  const known = comparable ? previous.countedFrom : isoDay(fetchedFrom);
  const from = known > oldest ? known : oldest;
  const rows = await bankRowsFrom(em, account, known < from && comparable ? known : from, includesPending);
  const openingOn = (day: string) => subtractMoney(account.balance ?? 0, sumMoney(rows.filter((row) => row.day >= day).map((row) => row.amount)));

  const amount = comparable ? subtractMoney(openingOn(known), previous.openingBalance) : 0;
  const moved = !moneyEquals(amount, 0);
  if (previous && (moved || !comparable)) {
    em.create(AccountBalanceMovement, { accountKey: account, amount, foreignRows: rows.some((row) => row.foreign), includesPending, restarted: !comparable, tenantKey: account.tenantKey }, { partial: true });
  }
  const standing = { countedFrom: from, includesPending, openingBalance: openingOn(from) };
  if (previous) em.assign(previous, standing);
  else em.create(AccountBalanceCheck, { accountKey: account, tenantKey: account.tenantKey, ...standing }, { partial: true });
  await em.flush();
  return comparable ? moved : null;
}

/** The bank's own transactions dated `from` or later, hidden ones too, with what the bank says each adds to the balance. */
async function bankRowsFrom(em: EntityManager, account: Account, from: string, includesPending: boolean): Promise<BankRow[]> {
  const rows = await em.find(Transaction, {
    $or: [{ enableBankingTransactionId: { $ne: null } }, { nordigenInternalTransactionId: { $ne: null } }],
    accountKey: account,
    deletedAt: null,
    transactionDate: { $gte: new Date(`${from}T00:00:00Z`) },
    transactionStatusKey: { name: { $in: [...SETTLED_TRANSACTION_STATUSES, ...(includesPending ? ['PENDING'] : [])] } },
  }, { filters: { [HIDDEN_FILTER]: false } });
  return rows.flatMap((row) => {
    // A statement import keeps its ids in the same column.
    if (!row.transactionDate || !isBankSyncedTransaction(row)) return [];
    const foreign = isForeignToAccount(row);
    return [{ amount: foreign ? chainAccountAmount(row) ?? 0 : bankSettlementAmountOf(row), day: isoDay(row.transactionDate), foreign }];
  });
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}
