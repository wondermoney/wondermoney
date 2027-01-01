import { type EntityName, type FilterQuery, LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

/** `TEST_POSTGRES_URL`, for `useTestDatabase`: PGlite is one connection, so only a server shows one transaction waiting for another. */
export const TEST_SERVER_URL = process.env['TEST_POSTGRES_URL'];

/**
 * Runs `work` as another request would, in a transaction of its own. One that has to wait for a row
 * lock fails after two seconds: without the limit it would only show as a test that times out.
 */
export async function withoutWaiting<T>(em: EntityManager, work: (tx: EntityManager) => Promise<T>): Promise<T> {
  return em.transactional(async (tx) => {
    await tx.getConnection().execute("set local lock_timeout = '2s'", [], 'run', tx.getTransactionContext());
    return work(tx);
  });
}

/** Whether another transaction holds the row, so that changing it has to wait. */
export async function isLocked<T extends object>(em: EntityManager, entity: EntityName<T>, where: FilterQuery<T>): Promise<boolean> {
  return em.transactional(async (tx) => {
    await tx.findOneOrFail(entity, where, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE_OR_FAIL });
  }).then(() => false, (error: unknown) => {
    if (error instanceof Error && error.message.includes('could not obtain lock')) return true;
    throw error;
  });
}
