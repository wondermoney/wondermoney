import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
// Follow-up jobs after a commit; they have no bearing on the stored rows.
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import type { Enqueue } from '@service/queue/enqueue';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';

import { TransactionImportService, type TransactionImportStorage } from '../transaction-import.service';

/*
 * Two imports into one account, committed at the same moment by two workers: of the same deleted
 * lines, where each line ends on the account once whichever writes first, and of different lines,
 * where the running balances count both. Needs real concurrent sessions, so it runs only with
 * TEST_POSTGRES_URL.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('two imports at once', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  let household: Household;

  beforeEach(async () => {
    const em = db.em();
    household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    await em.flush();
  });

  const file = Buffer.from([
    'Movimentos da conta', '', 'Data mov.;Data valor;Descrição;Débito;Crédito;Saldo',
    '02-09-2026;02-09-2026;CONTINENTE MATOSINHOS;42,50;;957,50',
    '05-09-2026;05-09-2026;SALARIO ACME LDA;;1.500,00;2.457,50',
    '07-09-2026;07-09-2026;FARMACIA CENTRAL;12,30;;2.445,20',
  ].join('\r\n'), 'latin1');

  it('stores each line once when both hold the same deleted lines', async () => {
    const scope = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const accountId = household.account.accountKey;
    const storage: TransactionImportStorage = {
      getAccountCsvBucketName: () => 'csv',
      getObjectBuffer: () => Promise.resolve(file),
      getObjectSize: () => Promise.resolve(file.length),
      presignAccountUpload: () => Promise.reject(new Error('not used')),
    };
    let uploads = 0;
    const live = (em = db.em()) => em.find(Transaction, { accountKey: household.account, deletedAt: null }, { orderBy: { transactionDate: 'ASC' }, populate: ['accountKey'] });

    /** Read the file and queue its commit; the returned function runs that commit as a worker would. */
    const readyToWrite = async (onChunk?: (index: number) => Promise<void>) => {
      const correlationIds: string[] = [];
      const enqueue: Enqueue = {
        send: (_queue, data) => Promise.resolve(`job-${correlationIds.push((data as { correlationId: string }).correlationId)}`),
        sendAfter: () => Promise.resolve(null),
      };
      const service = () => new TransactionImportService(DI.em.fork(), { enqueue, onChunk, storage });
      const run = (mode: 'commit' | 'parse') => service().run(correlationIds.at(-1) ?? '', `job-${correlationIds.length}`, mode);
      const { id } = await service().create(scope, { accountId, format: 'statement', key: `account-${accountId}-generic-${++uploads}.csv` });
      await run('parse');
      await service().commit(scope, id);
      return async () => {
        await run('commit');
        return (await service().get(scope, id, {})).session;
      };
    };

    await (await readyToWrite())();
    // The two writers may still miss each other in one round, so it is played several times.
    for (let round = 0; round < 5; round++) {
      const em = db.em();
      await deleteTransactions(em, scope, await live(em));
      expect(await live()).toHaveLength(0);

      let waiting = 0;
      const { promise: bothReady, resolve: open } = Promise.withResolvers<void>();
      const startTogether = async (index: number) => {
        if (index > 0) return;
        if (++waiting === 2) open();
        await bothReady;
      };
      const writers = [await readyToWrite(startTogether), await readyToWrite(startTogether)];
      const sessions = await Promise.all(writers.map((write) => write()));

      expect((await live()).map((row) => row.settlementAmount)).toEqual([-42.5, 1500, -12.3]);
      expect(sessions.map((session) => session.counts.failed)).toEqual([0, 0]);
      expect(sessions.reduce((sum, session) => sum + session.counts.imported, 0)).toBe(3);
    }
  });

  it('settles two imports into one account at once without losing either from its balances', async () => {
    const scope = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const accountId = household.account.accountKey;
    const files = new Map<string, Buffer>();
    const storage: TransactionImportStorage = {
      getAccountCsvBucketName: () => 'csv',
      getObjectBuffer: (_bucket, key) => Promise.resolve(files.get(key) ?? Buffer.alloc(0)),
      getObjectSize: (_bucket, key) => Promise.resolve(files.get(key)?.length),
      presignAccountUpload: () => Promise.reject(new Error('not used')),
    };
    const readyToCommit = async (day: number, amount: string) => {
      const correlationIds: string[] = [];
      const enqueue: Enqueue = {
        send: (_queue, data) => Promise.resolve(`job-${correlationIds.push((data as { correlationId: string }).correlationId)}`),
        sendAfter: () => Promise.resolve(null),
      };
      const service = (onChunk?: (index: number) => Promise<void>) => new TransactionImportService(DI.em.fork(), { enqueue, onChunk, storage });
      const key = `account-${accountId}-generic-${files.size + 1}.csv`;
      const date = `${String(day).padStart(2, '0')}-09-2026`;
      files.set(key, Buffer.from(['Movimentos da conta', '', 'Data mov.;Data valor;Descrição;Débito;Crédito;Saldo', `${date};${date};LOJA ${day};${amount};;0,00`].join('\r\n'), 'latin1'));
      const { id } = await service().create(scope, { accountId, format: 'statement', key });
      await service().run(correlationIds[0] ?? '', 'job-1', 'parse');
      await service().commit(scope, id);
      return (onChunk?: (index: number) => Promise<void>) => service(onChunk).run(correlationIds[1] ?? '', 'job-2', 'commit');
    };

    await (await readyToCommit(1, '40,00'))();
    // The two may still miss each other in one round, so it is played several times.
    for (let round = 0; round < 8; round++) {
      let waiting = 0;
      const { promise: bothWritten, resolve: open } = Promise.withResolvers<void>();
      const settleTogether = async (index: number) => {
        if (index !== 1) return;
        if (++waiting === 2) open();
        await bothWritten;
      };
      const imports = [await readyToCommit(2 + 2 * round, '10,00'), await readyToCommit(3 + 2 * round, '20,00')];
      await Promise.all(imports.map((run) => run(settleTogether)));

      const rows = await db.em().find(Transaction, { accountKey: household.account, deletedAt: null }, { orderBy: { transactionDate: 'ASC' } });
      const account = await db.em().findOneOrFail(Account, { accountKey: accountId });
      let running = 1000;
      const chain = rows.slice(1).map((row) => (running += row.settlementAmount ?? 0));
      expect(rows.slice(1).map((row) => row.balance)).toEqual(chain);
      expect(account.balance).toBe(running);
    }
  });
});
