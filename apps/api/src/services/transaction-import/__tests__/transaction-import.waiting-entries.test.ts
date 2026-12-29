import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { BankWait } from '@entity/Transaction';
import { bankRow, day, type MatchWorld, matchWorld } from '@service/transaction/__tests__/match-world';
import { answerBankWait } from '@service/transaction/bank-wait.service';

import { TransactionImportService } from '../transaction-import.service';

import { ynabStorage } from './ynab-import-helpers';

/*
 * A bank-connected account has an entry that waits for the bank, and its person imports a statement that
 * has the payment. A row that is skipped as the entry's duplicate says that the bank has it.
 */
describe('a statement that has an entry waiting for the bank', () => {
  const db = useTestDatabase();

  const line = (offset: number, name: string, amount: string) => {
    const date = day(offset).toISOString().slice(0, 10).split('-').reverse().join('-');
    return `${date};${date};${name};${amount};;900,00`;
  };
  const COFFEE = line(-2, 'CONTINENTE', '20,00');
  const BOOK = line(-4, 'BOOKSHOP', '7,00');

  async function setup({ refreshedAt = new Date(), synced = true }: { refreshedAt?: Date | null; synced?: boolean } = {}) {
    const world = await matchWorld(db);
    if (synced) await world.sync([bankRow('rent', -100, -20, 'Rent')]);
    const em = db.em().fork();
    const linked = em.create(BankConnection, { appuserKey: world.household.appuser, externalId: `linked-${world.account.accountKey}`, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: world.household.tenant }, { partial: true });
    await em.flush();
    await em.nativeUpdate(Account, { accountKey: world.account.accountKey }, { bankConnectionKey: linked, refreshedAt }, { filters: false });
    const entered = await world.enter(-20, -2);
    const storage = ynabStorage();
    const scope = { appuserKey: world.actor.appuserKey, tenantKey: world.actor.tenantKey };
    const service = () => new TransactionImportService(DI.em.fork(), { enqueue: storage.enqueue, storage: storage.storage });
    const runLastJob = async () => { const { data } = storage.sent.at(-1)!; await service().run(data.correlationId, `job-${storage.sent.length}`, data.mode); };
    const read = async (rows: string[], autoCommit = false) => {
      const key = storage.upload(world.account, ['Movimentos da conta', '', 'Data mov.;Data valor;Descrição;Débito;Crédito;Saldo', ...rows].join('\r\n'));
      const { id } = await service().create(scope, { accountId: world.account.accountKey, autoCommit, format: 'statement', key });
      await runLastJob();
      return service().get(scope, id, {});
    };
    const commit = async (id: string) => { await service().commit(scope, id); await runLastJob(); return service().get(scope, id, {}); };
    return { commit, entered, read, scope, service, world };
  }

  /** Each live row's amount, state and running balance, oldest first; the bank's balance stays whatever is imported. */
  const rowsOf = async (world: MatchWorld) => {
    expect(await world.balance()).toBe(1000);
    return (await world.live()).map((row) => [row.settlementAmount, row.bankWait ?? null, row.balance ?? null]);
  };

  it('puts the entry in the bank\'s balance when its row is skipped, by default', async () => {
    const { commit, entered, read, world } = await setup();
    const view = await read([BOOK, COFFEE]);
    expect(view.rows.items.map(({ decision, matchedTransaction }) => [decision, matchedTransaction?.id])).toEqual([['import', undefined], ['skip', entered]]);
    // Reading the file is no answer yet.
    expect((await world.row(entered)).bankWait).toBe(BankWait.UNANSWERED);

    await commit(view.session.id);
    expect(await rowsOf(world)).toEqual([[-100, null, 1027], [-7, null, 1020], [-20, BankWait.IN_BALANCE, 1000]]);
    // It can be taken back, as an answer can.
    await answerBankWait(db.em(), world.actor, entered, false);
    expect(await rowsOf(world)).toEqual([[-100, null, 1007], [-7, null, 1000], [-20, BankWait.UNANSWERED, null]]);
  });

  it('does so when the file has nothing else to import', async () => {
    const { commit, read, world } = await setup();
    expect((await commit((await read([COFFEE])).session.id)).session.counts).toMatchObject({ imported: 0, skipped: 1 });
    expect(await rowsOf(world)).toEqual([[-100, null, 1020], [-20, BankWait.IN_BALANCE, 1000]]);
  });

  it('leaves it waiting when its row is imported as another payment, by the person or in one step', async () => {
    const { commit, read, scope, service, world } = await setup();
    const view = await read([COFFEE]);
    await service().decide(scope, view.session.id, { decision: 'import', rowIds: view.rows.items.map((row) => row.id) });
    await commit(view.session.id);
    expect(await rowsOf(world)).toEqual([[-100, null, 1020], [-20, BankWait.UNANSWERED, null], [-20, null, 1000]]);

    const other = await setup();
    await other.read([COFFEE], true);
    expect(await rowsOf(other.world)).toEqual([[-100, null, 1020], [-20, BankWait.UNANSWERED, null], [-20, null, 1000]]);
  });

  it('leaves it waiting when no row of the file is its duplicate, or the import is cancelled', async () => {
    const { commit, read, scope, service, world } = await setup();
    await service().cancel(scope, (await read([COFFEE])).session.id);
    await commit((await read([BOOK])).session.id);
    expect(await rowsOf(world)).toEqual([[-100, null, 1007], [-7, null, 1000], [-20, BankWait.UNANSWERED, null]]);
  });

  it('leaves it waiting when the payment is newer than the balance the bank last gave', async () => {
    const { commit, read, world } = await setup({ refreshedAt: day(-3) });
    await commit((await read([COFFEE])).session.id);
    expect(await rowsOf(world)).toEqual([[-100, null, 1000], [-20, BankWait.UNANSWERED, null]]);
  });

  it.each<[string, Date | null, BankWait, null | number]>([
    ['puts it in a balance read since the payment', new Date(), BankWait.IN_BALANCE, 1000],
    ['leaves it waiting when the balance is older than the payment', day(-10), BankWait.UNANSWERED, null],
    ['leaves it waiting when nothing says when the balance is from', null, BankWait.UNANSWERED, null],
  ])('%s, where the bank has sent no transaction', async (_case, refreshedAt, state, balance) => {
    const { commit, read, world } = await setup({ refreshedAt, synced: false });
    await commit((await read([COFFEE])).session.id);
    expect(await rowsOf(world)).toEqual([[-20, state, balance]]);
  });

  it('says nothing on an account that is no longer connected to a bank', async () => {
    const { commit, entered, read, world } = await setup();
    const view = await read([COFFEE]);
    await db.em().nativeUpdate(EnableBankingConnection, { tenantKey: world.household.tenant }, { deletedAt: new Date() }, { filters: false });
    await commit(view.session.id);
    expect((await world.row(entered)).bankWait).toBe(BankWait.UNANSWERED);
  });
});
