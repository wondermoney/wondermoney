import type { EntityManager } from '@mikro-orm/postgresql';

/**
 * Lock these transactions of the household, in key order, for the rest of the database transaction.
 *
 * Every writer of a transaction's category takes this lock (or `FOR UPDATE` on the row, as splits,
 * transfer matching and AI categorization do) before it writes the category row. A person has one
 * live category row per transaction, so a writer that inserted it first would hold that row while
 * waiting for the transaction, and one holding the transaction would wait for the row: a deadlock.
 */
export async function lockTransactionRows(em: EntityManager, tenantKey: number, transactionKeys: readonly number[]): Promise<void> {
  if (!em.isInTransaction()) throw new Error('Transaction rows are locked by a transaction: call it inside one');
  if (transactionKeys.length === 0) return;
  await em.getConnection().execute(
    'select 1 from "transaction" where tenant_key = ? and transaction_key in (?) order by transaction_key for no key update',
    [tenantKey, [...transactionKeys]],
    'all',
    em.getTransactionContext(),
  );
}
