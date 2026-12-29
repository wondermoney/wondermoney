import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/enable-banking/enable-banking-revocation', () => ({ revokeDeletedEnableBankingSession: vi.fn().mockResolvedValue('revoked') }));

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { BankWait } from '@entity/Transaction';
import bankingRoutes from '@route/banking';

import { answerBankWait } from '../bank-wait.service';

import { bankRow, matchWorld } from './match-world';

/* Needs a real server: PGlite is one session (`pg-test-db.ts`). */
describe.skipIf(!process.env['TEST_POSTGRES_URL'])('removing a bank connection beside what else writes to its account', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const banking = tenantHttp('/v1/banking', bankingRoutes);

  it('leaves no entry waiting and the rows adding up to the bank\'s balance, whichever writes first', async () => {
    for (let round = 0; round < 12; round += 1) {
      const world = await matchWorld(db);
      await world.sync([bankRow('rent', -100, -20, 'Rent')]);
      const answered = await world.enter(-20, -2);
      const waiting = await world.enter(-30, -3);
      const connection = world.account.enableBankingConnectionKey?.enableBankingConnectionKey;

      const [removed, ...others] = await Promise.allSettled([
        banking.as(world.household.appuser).delete(`/v1/banking/requisition/${connection}`),
        world.enter(-5, -1),
        answerBankWait(db.em(), world.actor, answered, true),
        answerBankWait(db.em(), world.actor, waiting, false),
      ]);

      expect(removed).toMatchObject({ status: 'fulfilled', value: { status: 200 } });
      // Typing one always works; an answer may find that the entry waits no more.
      expect(others[0].status).toBe('fulfilled');
      for (const outcome of others) if (outcome.status === 'rejected') expect(outcome.reason).toMatchObject({ code: 'transaction_not_waiting' }); // eslint-disable-line vitest/no-conditional-expect
      const rows = await world.live();
      expect(rows.filter((row) => row.bankWait === BankWait.UNANSWERED)).toEqual([]);
      expect(rows.map((row) => row.balance)).toEqual([1055, 1025, 1005, 1000]);
      expect(await world.balance()).toBe(1000);
    }
  }, 120_000);
});
