import type { EntityManager } from '@mikro-orm/core';

/**
 * The order in which a database transaction locks what a household's transactions hang on. Every
 * writer follows it, skipping what it doesn't need, so no two can wait for each other in a circle:
 *
 * 1. the transfer-matching advisory lock (`lockTransferMatching`);
 * 2. the expense group (`expense-group.service.ts`);
 * 3. the accounts, in key order;
 * 4. their transactions;
 * 5. the transactions' category rows;
 * 6. the category.
 *
 * Whoever locks more than one transaction locks their accounts first, because a balance rebuild
 * writes an account's rows in an order of its own, not by key. Holding the account, it can. Two
 * writers of rows without an account take those in key order. A writer of one transaction (the AI)
 * may lock just that row, as long as it asks for no account or other transaction after it. A split
 * and a reimbursement don't follow this yet: their audit row asks for the account last.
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
