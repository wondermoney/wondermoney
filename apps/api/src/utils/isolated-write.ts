import type { EntityManager } from '@mikro-orm/core';

import { safeErrorReason } from '@utils/database-error';
import logger from '@utils/logger';

/**
 * Write `changes` onto `entity` and flush, inside the transaction `run` opens when it is given. If
 * that fails the entity is put back as the database has it: a failed flush leaves it dirty, and the
 * next flush on this entity manager would retry the same write on behalf of whatever unrelated row it
 * was meant to save, failing the same way or storing it outside the checks `run` makes.
 *
 * For one entity whose change is known beforehand. A write that changes many rows as it goes (a
 * balance chain, a split's lines) runs on a fork instead, which is dropped with whatever it left.
 */
export async function writeIsolated<T extends object>(em: EntityManager, entity: T, changes: Partial<T>, run: (write: (tx: EntityManager) => Promise<void>) => Promise<void> = (write) => write(em)): Promise<void> {
  const before = Object.fromEntries(Object.keys(changes).map((key) => [key, entity[key as keyof T]])) as Partial<T>;
  try {
    await run((tx) => tx.persist(Object.assign(entity, changes)).flush());
  } catch (error) {
    Object.assign(entity, before);
    // What the flush itself touched (`updatedAt`, and the copy a later flush compares with, when a
    // transaction rolled back after it). Best-effort: the values above are already undone.
    await em.refresh(entity, { filters: false }).catch((failure: unknown) => { logger.warn({ reason: safeErrorReason(failure) }, 'Reading a row again after its write failed did not work'); });
    throw error;
  }
}
