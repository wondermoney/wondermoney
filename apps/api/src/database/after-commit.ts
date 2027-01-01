import { AsyncLocalStorage } from 'node:async_hooks';

import { scrubDatabaseError } from '@utils/database-error';
import logger from '@utils/logger';

type Work = () => Promise<unknown>;

const waiting = new AsyncLocalStorage<Work[]>();

/**
 * Work that follows a change and must not share its transaction: a product analytics event (a write
 * that fails would undo the change it reports) or a job (its worker could start before the change is
 * there). Inside {@link withWorkAfterCommit} it waits for the commit, and is dropped with a change
 * that is undone; anywhere else it runs at once.
 */
export async function afterCommit(work: Work): Promise<void> {
  const list = waiting.getStore();
  if (list) list.push(work);
  else await work();
}

/** Runs `transaction`, which commits before it resolves, then the work it left for after the commit. */
export async function withWorkAfterCommit<T>(transaction: () => Promise<T>): Promise<T> {
  const list: Work[] = [];
  const result = await waiting.run(list, transaction);
  for (const work of list) {
    try {
      await work();
    } catch (error) { // no-excuse-ok: catch -- the change is saved; what follows it must not fail it
      logger.error({ error: scrubDatabaseError(error) }, 'Work after a saved change failed');
    }
  }
  return result;
}
