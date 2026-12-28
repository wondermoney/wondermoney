import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { BankSyncTransaction } from '@service/account/account-initial-sync-transaction.service';

import { lockTransactionRows } from '../transaction-lock';
import { matchWithBankTransaction } from '../transaction-match.service';

import { bankRow, day, type MatchWorld, matchWorld } from './match-world';

/*
 * A person matches an entry with the bank's row while a sync of the account is running. Whichever
 * writes first, one transaction is left, it holds what was entered, and the bank's id is on it.
 */
describe.skipIf(!process.env['TEST_POSTGRES_URL'])('a match beside a bank sync', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

  /** Until some session waits for a lock. */
  async function someoneWaits() {
    for (let tries = 0; tries < 400; tries += 1) {
      const [found] = await db.em().getConnection().execute<{ waiting: number }[]>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      if (found && found.waiting > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('No session waited for a lock');
  }

  /** `second` starts, and has read the rows, before `first` commits. */
  async function overtaken(world: MatchWorld, key: number, first: (tx: EntityManager) => Promise<unknown>, second: () => Promise<unknown>) {
    let running: Promise<unknown> | undefined;
    await db.em().transactional(async (tx) => {
      await lockTransactionRows(tx, world.actor.tenantKey, [key]);
      running = second();
      running.catch(() => undefined);
      await someoneWaits();
      await first(tx);
    });
    return running;
  }

  const posted = (id: string, amount = -20): [BankSyncTransaction[], BankSyncTransaction[]] => [[bankRow(id, amount, -1)], []];
  /** What the bank had sent when the match was made, and what the running sync brings. */
  const FEEDS: Record<string, { before: [BankSyncTransaction[], BankSyncTransaction[]]; now: [BankSyncTransaction[], BankSyncTransaction[]] }> = {
    'a pending payment that posts under another id': { before: [[], [bankRow('p', -20, -2)]], now: posted('b') },
    'a pending payment that posts under its id': { before: [[], [bankRow('p', -20, -2)]], now: posted('p') },
    'a posted payment, corrected': { before: posted('b'), now: posted('b', -21) },
    'a posted payment, sent again': { before: posted('b'), now: posted('b') },
  };

  it.each(Object.keys(FEEDS))('leaves one transaction for %s, when the match commits first', async (name) => {
    const { before, now } = FEEDS[name]!;
    const world = await matchWorld(db);
    const entered = await world.enter(-20, -2, { description: 'Mine' });
    await world.sync(...before);
    const bank = (await world.byBankId([...before[0], ...before[1]][0]!.entryReference!))!.transactionKey;

    await overtaken(world, bank, (tx) => matchWithBankTransaction(tx, world.actor, entered, bank), () => world.sync(...now));

    expect((await world.live()).map((row) => [row.transactionKey, row.description])).toEqual([[entered, 'Mine']]);
    expect((await world.row(bank)).enableBankingTransactionId ?? null).toBeNull();
    // The sync after it brings the row up to date, and stores nothing again.
    const result = await world.sync(...now);
    expect(result).toMatchObject({ transactionsCreated: 0, transactionsFailed: 0 });
    const [left, ...others] = await world.live();
    expect(others).toEqual([]);
    expect(left).toMatchObject({ bankTransactionDate: day(-1), enableBankingTransactionId: now[0][0]!.entryReference, settlementAmount: Number(now[0][0]!.transactionAmount!.amount), transactionDate: day(-2), transactionKey: entered, transactionStatusKey: { name: 'BOOKED' } });
    expect(left?.balance).toBe(await world.balance());
  });

  it('leaves one transaction when both start at once, over and over', async () => {
    for (let round = 0; round < 8; round += 1) {
      const world = await matchWorld(db);
      const entered = await world.enter(-20, -2, { description: 'Mine' });
      await world.sync([], [bankRow('p', -20, -2)]);
      const bank = (await world.byBankId('p'))!.transactionKey;

      const [match, sync] = await Promise.allSettled([matchWithBankTransaction(db.em(), world.actor, entered, bank), world.sync([bankRow('b', -20, -1)])]);

      expect([match.status, sync.status]).toEqual(['fulfilled', 'fulfilled']);
      await world.sync([bankRow('b', -20, -1)]);
      expect((await world.live()).map((row) => [row.transactionKey, row.description, row.enableBankingTransactionId, row.transactionStatusKey?.name])).toEqual([[entered, 'Mine', 'b', 'BOOKED']]);
    }
  });

  it('matches one entry once when two people answer together', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-20, -2);
    await world.sync([bankRow('b', -20, -1), bankRow('c', -20, -2)]);
    const [first, second] = [(await world.byBankId('b'))!.transactionKey, (await world.byBankId('c'))!.transactionKey];

    const results = await Promise.allSettled([first, second].map((bank) => matchWithBankTransaction(db.em(), world.actor, entered, bank)));

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await world.live()).length).toBe(2);
    await world.sync([bankRow('b', -20, -1), bankRow('c', -20, -2)]);
    expect((await world.live()).length).toBe(2);
  });
});
