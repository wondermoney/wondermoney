import type { EntityManager } from '@mikro-orm/core';

import { ManualTransferRole } from '@entity/Transaction';

/**
 * The order in which a database transaction locks what a household's transactions hang on. Every
 * writer follows it, skipping what it doesn't need, so no two can wait for each other in a circle:
 *
 * 1. the transfer-matching advisory lock (`lockTransferMatching`);
 * 2. the expense group (`expense-group.service.ts`);
 * 3. the loans a transaction repays (`loan-balance-guard.ts`), or the goals that pay for it ({@link lockGoals});
 * 4. the accounts, in key order;
 * 5. their transactions;
 * 6. the transactions' category rows, tags, split lines and reimbursement links;
 * 7. the category.
 *
 * Whoever locks more than one transaction locks their accounts first, because a balance rebuild
 * writes an account's rows in an order of its own, not by key. Holding the account, it can. Two
 * writers of rows without an account take those in key order. So does whoever locks one transaction
 * and then writes a row that points at its account, as every audit entry does: a split, a
 * reimbursement (both sides at once), a change of tags. A writer that asks for no account or other
 * transaction afterwards may lock just that row: the AI, a goal's payment, a loan's repayment.
 *
 * The locks here are `for no key update`, which lets others write rows that point at the locked one.
 * Don't lock such a row again `for update`: that waits for them, who may be waiting for you. A goal is
 * the plainest case: an edit that holds an account may name any goal as a transfer's destination.
 *
 * A change to who is in the household locks the household (`lockTenant`, `for no key update` too)
 * and then the accounts, though whoever holds an account writes rows that point at the household.
 * That works only while the household's lock is not `for update`.
 *
 * One that finds an account locked before the advisory lock, or the reverse, must cap its wait
 * (`rematchTransfersAfterEdit`).
 *
 * A person has one live category row per transaction. A writer that inserted it before locking the
 * transaction would hold that row while waiting for the transaction, and the other way round.
 */

/** Lock these accounts of the household, in key order, for the rest of the database transaction. */
export async function lockAccounts(em: EntityManager, tenantKey: number, accountKeys: readonly number[]): Promise<void> {
  assertInTransaction(em);
  if (accountKeys.length === 0) return;
  // `no key update`, so a row being inserted on the account doesn't wait for its foreign key.
  await em.getConnection().execute(
    'select 1 from account where tenant_key = ? and account_key in (?) order by account_key for no key update',
    [tenantKey, [...accountKeys]],
    'all',
    em.getTransactionContext(),
  );
}

/** Lock these goals of the household, in key order, for the rest of the database transaction. */
export async function lockGoals(em: EntityManager, tenantKey: number, goalKeys: readonly number[]): Promise<void> {
  assertInTransaction(em);
  if (goalKeys.length === 0) return;
  await em.getConnection().execute(
    'select 1 from goal where tenant_key = ? and goal_key in (?) order by goal_key for no key update',
    [tenantKey, [...goalKeys]],
    'all',
    em.getTransactionContext(),
  );
}

/** Lock the accounts these transactions of the household are on (see the order above). */
export async function lockAccountsOf(em: EntityManager, tenantKey: number, transactionKeys: readonly number[]): Promise<void> {
  assertInTransaction(em);
  if (transactionKeys.length === 0) return;
  const accounts: { account_key: number }[] = await em.getConnection().execute(
    'select distinct account_key from "transaction" where tenant_key = ? and transaction_key in (?) and account_key is not null',
    [tenantKey, [...transactionKeys]],
    'all',
    em.getTransactionContext(),
  );
  await lockAccounts(em, tenantKey, accounts.map((account) => account.account_key));
}

/**
 * Lock these transactions of the household for the rest of the database transaction: their accounts
 * first, then the rows, in key order.
 */
export async function lockTransactionRows(em: EntityManager, tenantKey: number, transactionKeys: readonly number[]): Promise<void> {
  await lockAccountsOf(em, tenantKey, transactionKeys);
  if (transactionKeys.length === 0) return;
  await em.getConnection().execute(
    'select 1 from "transaction" where tenant_key = ? and transaction_key in (?) order by transaction_key for no key update',
    [tenantKey, [...transactionKeys]],
    'all',
    em.getTransactionContext(),
  );
}

/** The entry added to a manual account as the other side of a transfer, and its account. */
export interface AddedEntry {
  accountKey: number;
  transactionKey: number;
}

/**
 * The entry added for this payment (`ManualTransferRole.CREATED`), which follows its amount
 * (`paired-entry.service.ts`); null when it has none. Read with the household stated and no member's
 * view: whoever changes the payment locks the entry too, on an account they may not see. Its accounts are
 * locked with the payment's, so read it before locking them and again once both rows are locked.
 */
export async function addedEntryOf(em: EntityManager, tenantKey: number, paymentKey: number): Promise<AddedEntry | null> {
  const [row] = await em.getConnection().execute<{ account_key: number; transaction_key: number }[]>(
    `select entry.account_key, entry.transaction_key
       from "transaction" payment join "transaction" entry on entry.transaction_key = payment.transfer_counterpart_key and entry.transfer_counterpart_key = payment.transaction_key and entry.tenant_key = payment.tenant_key
      where payment.tenant_key = ? and payment.transaction_key = ? and payment.manual_transfer_role = ? and entry.manual_transfer_role = ? and entry.deleted_at is null and entry.account_key is not null`,
    [tenantKey, paymentKey, ManualTransferRole.OUTGOING, ManualTransferRole.CREATED],
    'all',
    em.getTransactionContext(),
  );
  return row ? { accountKey: row.account_key, transactionKey: row.transaction_key } : null;
}

/** Run `write` in a database transaction that holds these accounts of the household. */
export function withAccountsLocked<T>(em: EntityManager, tenantKey: number, accountKeys: readonly number[], write: (tx: EntityManager) => Promise<T>): Promise<T> {
  return em.transactional(async (tx) => {
    await lockAccounts(tx, tenantKey, accountKeys);
    return write(tx);
  });
}

function assertInTransaction(em: EntityManager): void {
  if (!em.isInTransaction()) throw new Error('Transaction rows are locked by a transaction: call it inside one');
}
