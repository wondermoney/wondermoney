import { setTimeout as sleep } from 'node:timers/promises';

import type { Transaction } from '@mikro-orm/core';
import { type Migration, MigrationRunner, Migrator } from '@mikro-orm/migrations';
import type { EntityManager } from '@mikro-orm/postgresql';

import { databaseErrorsIn } from '../utils/database-error.js';

export interface LockLimit {
  /** How long one statement waits for a lock. */
  lockTimeoutMs: number;
  /** How long everybody else has the table to themselves before the next try. */
  pauseMs: number;
  tries: number;
}

/**
 * 75 seconds at most for one migration, which leaves the API time to start before the image's
 * health check gives up on it (about two minutes). That holds for one blocked migration only: two in
 * a row, or a second instance that waited for the first, can take about 150 seconds and be marked
 * unhealthy. The wait is longer than Postgres' `deadlock_timeout` (1 s), after which an autovacuum
 * in the way is cancelled.
 */
const START_UP_LIMIT: LockLimit = { lockTimeoutMs: 3000, pauseMs: 5000, tries: 10 };

const LOCK_NOT_AVAILABLE = '55P03';

const isLockTimeout = (error: unknown) => databaseErrorsIn(error).some((held) => (held as { code?: unknown }).code === LOCK_NOT_AVAILABLE);

/**
 * Runs `run` in a transaction that waits only briefly for a lock, and runs it again in a new one
 * after a pause when it can't get it. An exclusive lock that waits puts every later request for the
 * table in a queue behind it; rolling back lets them through.
 *
 * Only the wait is limited (`lock_timeout`), not how long a statement runs once it has its locks. The
 * setting belongs to the transaction, so the pooled connection returns to its own afterwards.
 */
export async function withLockLimit<T>(em: EntityManager, name: string, run: (tx: EntityManager) => Promise<T>, limit = START_UP_LIMIT): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await em.fork().transactional(async (tx) => {
        await tx.execute("select set_config('lock_timeout', ?, true)", [`${limit.lockTimeoutMs}ms`]);
        return run(tx);
      });
    } catch (error) {
      if (!isLockTimeout(error)) throw error;
      if (attempt >= limit.tries) {
        throw new Error(
          `${name} changes a table that another transaction kept in use through ${limit.tries} tries. `
          + 'Nothing of this migration was applied. Wait for the transaction to end, or end it (a backup or a long job, see pg_stat_activity), then start the API again.',
          { cause: error },
        );
      }
      console.warn(`[migrate] ${name} changes a table that another transaction is using: try ${attempt + 1} of ${limit.tries} in ${limit.pauseMs / 1000} s`);
    }
    await sleep(limit.pauseMs);
  }
}

/**
 * MikroORM's migrator with each migration run through {@link withLockLimit}: the migration and its
 * record in one transaction, and only the one that failed tried again.
 *
 * A migration that opts out of the transaction (`isTransactional()`, for `create index concurrently`)
 * runs as MikroORM runs it, once and with no limit: its statements don't roll back together, and an
 * index build that is cut short leaves an invalid index that a second try trips over.
 *
 * It refuses `allOrNothing`, MikroORM's default: one transaction around all the migrations can't be
 * kept when each has to be rolled back and tried again on its own.
 */
export function migratorWithLockLimit(em: EntityManager, limit = START_UP_LIMIT): Migrator {
  if (em.config.get('migrations').allOrNothing) {
    throw new Error('Each migration runs in a transaction of its own, so `migrations.allOrNothing` must be false in mikro-orm.config.ts.');
  }
  class LockLimitedRunner extends MigrationRunner {
    override async run(migration: Migration, method: 'down' | 'up', afterRun?: (tx?: Transaction) => Promise<void>) {
      if (!migration.isTransactional()) return super.run(migration, method, afterRun);
      await withLockLimit(em, migration.name ?? migration.constructor.name, async (tx) => {
        // MikroORM's own transaction for the migration becomes a savepoint in this one.
        this.setMasterMigration(tx.getTransactionContext());
        try {
          await super.run(migration, method, afterRun);
        } finally {
          this.unsetMasterMigration();
        }
      }, limit);
    }
  }
  return new class extends Migrator {
    protected override createRunner() {
      return new LockLimitedRunner(this.driver, this.options, this.config);
    }
  }(em);
}
