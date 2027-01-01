import { type EntityName, type FilterQuery, LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { expect, vi } from 'vitest';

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

/** Resolves once `count` other connections of the test's database wait for a lock. */
export async function untilSomeoneWaits(em: EntityManager, count = 1): Promise<void> {
  await vi.waitFor(async () => {
    const waiting = await em.fork().getConnection().execute("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
    expect(waiting).toHaveLength(count);
  }, { interval: 20, timeout: 5000 });
}

/**
 * Runs `operation` and, while it is stopped with its transaction open, `meanwhile`. What stops it is
 * `hold`, run in a transaction of its own: a lock on something the operation writes near its end.
 */
export async function whileHeldOpen<T>(db: { em: () => EntityManager }, hold: string, operation: () => Promise<T>, meanwhile: () => Promise<void>): Promise<T> {
  const holder = db.em();
  await holder.begin();
  await holder.getConnection().execute(hold, [], 'run', holder.getTransactionContext());
  const operating = operation();
  // Awaited below, once it can go on: until then a failure of `meanwhile` is the one to report.
  operating.catch(() => undefined);
  try {
    await untilSomeoneWaits(db.em());
    await meanwhile();
  } finally {
    await holder.rollback();
  }
  return operating;
}
