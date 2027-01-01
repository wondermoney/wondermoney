import type { EntityManager } from '@mikro-orm/core';

/**
 * Runs a write that may fail without failing the change it follows. Postgres refuses every statement
 * after a failed one in a transaction, so catching the error is not enough inside one: there `work`
 * runs in a savepoint, which a failure undoes, and the transaction goes on. The error is thrown
 * either way, for the caller to catch.
 *
 * What `em` already holds is written first. It is the caller's change, not part of `work`.
 */
export async function inSavepoint<T>(em: EntityManager, work: () => Promise<T>): Promise<T> {
  if (!em.isInTransaction()) return work();
  await em.flush();
  const run = (sql: string) => em.getConnection().execute(sql, [], 'run', em.getTransactionContext());
  await run('savepoint wm_best_effort');
  try {
    const result = await work();
    await run('release savepoint wm_best_effort');
    return result;
  } catch (error) {
    await run('rollback to savepoint wm_best_effort');
    await run('release savepoint wm_best_effort');
    throw error;
  }
}
