import type { EntityManager } from '@mikro-orm/postgresql';
import { afterEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ afterRules: undefined as (() => Promise<void>) | undefined }));
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));
// What another session does once the rows are stored and the rules have run, before learned categorization.
vi.mock('@service/rules/rule-application.service', async (original) => {
  const actual = await original<typeof import('@service/rules/rule-application.service')>();
  return { ...actual, applyRulesToNewTransactions: async (...args: Parameters<typeof actual.applyRulesToNewTransactions>) => {
    const applied = await actual.applyRulesToNewTransactions(...args);
    await hooks.afterRules?.();
    return applied;
  } };
});

import { addAccount, addCategory, addMerchant, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AppuserMerchantCategory, Source as MappingSource } from '@entity/AppuserMerchantCategory';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { CategorizationConfidence, Transaction } from '@entity/Transaction';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionType } from '@entity/TransactionType';
import { connectionRef, giveBankConnection, providerFromClient } from '@service/bank-providers/__tests__/helpers';
import { applyBayesCategorization, prepareBayesCategorization } from '@service/transaction/bayes-categorization.service';
import { createHouseholdMerchants, findOrCreateHouseholdMerchant } from '@service/transaction/household-merchant';
import { lockAccounts, lockTransactionRows } from '@service/transaction/transaction-lock';
import { setTransactionSplits } from '@service/transaction/transaction-split.service';
import { getRef } from '@utils/em-helpers';

import service, { type BankSyncTransaction } from '../account-initial-sync-transaction.service';

/*
 * A person edits a transaction while a bank sync is about to write it. The sync locks the row before it
 * decides anything, so the edit is seen, whichever of its ways the row is written in. And it locks the
 * account first, as every other writer does, so the two never wait for each other in a circle.
 */
describe.skipIf(!process.env['TEST_POSTGRES_URL'])('an edit while a bank sync is about to write', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  afterEach(() => { hooks.afterRules = undefined; });

  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['DEPOSIT', 'PAYMENT', 'CARD_PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT']) if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    const { appuser, tenant } = household;
    const credential = em.create(EnableBankingCredential, { applicationId: `app-${appuser.appuserKey}`, appuserKey: appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', tenantKey: tenant }, { partial: true });
    const connection = em.create(EnableBankingConnection, { accessValidUntil: new Date(Date.now() + 1e9), appuserKey: appuser, aspspCountry: 'PT', aspspName: 'Bank', enableBankingCredentialKey: credential, sessionId: `s-${tenant.tenantKey}`, state: `s-${tenant.tenantKey}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: tenant }, { partial: true });
    await em.flush();
    await giveBankConnection(em, connection);
    const account = await addAccount(em, household, { appuserCurrencyBalance: 1000, balance: 1000, name: 'Synced' });
    Object.assign(account, { accountId: `acc-${tenant.tenantKey}`, enableBankingConnectionKey: connection });
    const [groceries, travel] = [await addCategory(em, household, 'Groceries'), await addCategory(em, household, 'Travel')];
    const theirs = await addMerchant(em, household, 'Chosen by a person');
    await em.flush();
    const sync = (rows: BankSyncTransaction[]) => service.syncTransactionsForRequisition(
      { connection: connectionRef(connection.enableBankingConnectionKey, { appuserId: appuser.appuserKey, tenantId: tenant.tenantKey }), fetchWindowDays: 3650 },
      { em: db.em(), provider: providerFromClient({ account: () => ({ getTransactions: () => Promise.resolve({ transactions: { booked: rows, pending: [] } }) }) }), reportAccountFailure: () => undefined },
    );
    const row = (id: string) => db.em().findOneOrFail(Transaction, { enableBankingTransactionId: id, tenantKey: tenant }, { filters: false, populate: ['transactionMerchantKey'] });
    const actor = { appuserKey: appuser.appuserKey, tenantKey: tenant.tenantKey };
    return { account, actor, groceries, household, row, sync, theirs, travel };
  }
  type World = Awaited<ReturnType<typeof setup>>;

  const bank = (id: string, amount: number, name: string, extra: Partial<BankSyncTransaction> = {}): BankSyncTransaction => ({ bookingDate: '2026-06-01', creditDebitIndicator: 'debit', creditorName: name, entryReference: id, remittanceInformationUnstructured: `${name} text`, transactionAmount: { amount: String(amount), currency: 'EUR' }, ...extra });

  /** Until some session waits for a lock. */
  async function someoneWaits() {
    for (let tries = 0; tries < 400; tries += 1) {
      const [found] = await db.em().getConnection().execute<{ waiting: number }[]>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      if (found && found.waiting > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('No session waited for a lock');
  }

  /** Runs `work` while another session holds the row; the session makes its `edit` once the work waits for it. */
  async function editedMeanwhile<T>({ actor }: World, key: number, edit: (tx: EntityManager) => Promise<unknown>, work: () => Promise<T>): Promise<T> {
    let running: Promise<T> | undefined;
    await db.em().transactional(async (tx) => {
      await lockTransactionRows(tx, actor.tenantKey, [key]);
      running = work();
      await someoneWaits();
      await edit(tx);
    });
    return running!;
  }

  const update = (tx: EntityManager, key: number, changes: object) => tx.nativeUpdate(Transaction, { transactionKey: key }, changes, { filters: false });
  const EDITS: Record<string, { edit: (tx: EntityManager, key: number, world: World) => Promise<unknown>; kept: (world: World) => object }> = {
    category: { edit: (tx, key, world) => Promise.all([update(tx, key, { categorizationConfidence: CategorizationConfidence.HIGH, categorizationReason: 'user_edit', reviewed: true }), tx.getConnection().execute('insert into appuser_transaction_category (created_at, updated_at, appuser_key, category_key, transaction_key, source) values (now(), now(), ?, ?, ?, ?)', [world.actor.appuserKey, world.travel.categoryKey, key, Source.MANUAL], 'run', tx.getTransactionContext())]), kept: () => ({ categorizationReason: 'user_edit', reviewed: true }) },
    date: { edit: (tx, key) => update(tx, key, { bankTransactionDate: new Date('2026-06-01'), transactionDate: new Date('2026-05-20') }), kept: () => ({ bankTransactionDate: new Date('2026-06-01'), transactionDate: new Date('2026-05-20') }) },
    deletion: { edit: (tx, key) => update(tx, key, { deletedAt: new Date() }), kept: () => ({ deletedAt: expect.any(Date) }) },
    hiding: { edit: (tx, key) => update(tx, key, { hidden: true }), kept: () => ({ hidden: true }) },
    merchant: { edit: (tx, key, { theirs }) => update(tx, key, { merchantEditedByUser: true, transactionMerchantKey: theirs }), kept: ({ theirs }) => ({ merchantEditedByUser: true, transactionMerchantKey: { transactionMerchantKey: theirs.transactionMerchantKey } }) },
    name: { edit: (tx, key) => update(tx, key, { description: 'My words', descriptionEditedByUser: true }), kept: () => ({ description: 'My words', descriptionEditedByUser: true }) },
    notes: { edit: (tx, key) => update(tx, key, { notes: 'A note' }), kept: () => ({ notes: 'A note' }) },
  };
  const amountEdit = (tx: EntityManager, key: number, was: number) => update(tx, key, { appuserSettlementAmount: -7, editedSettlementAmount: -7, settlementAmount: -7, uneditedSettlementAmount: was });

  /** How the sync comes to write row `b`: the bank's next answer, and what of it the edit doesn't touch. */
  const WAYS = {
    'after its batch was refused': { feed: [bank('a', -13, 'Refused'), bank('b', -20, 'New name'), bank('c', -30, 'New name')], refused: true },
    'in a batch': { feed: [bank('a', -10, 'New name'), bank('b', -20, 'New name'), bank('c', -30, 'New name')], refused: false },
    'on its own, for another amount': { feed: [bank('a', -10, 'New name'), bank('b', -21, 'New name'), bank('c', -30, 'New name')], refused: false },
    'on its own, under another id': { feed: [bank('a', -10, 'New name'), bank('b', -20, 'New name', { transactionId: 'old-b' }), bank('c', -30, 'New name')], refused: false },
  };
  const before = [bank('a', -10, 'Old name'), bank('b', -20, 'Old name'), bank('c', -30, 'Old name')];

  async function editedDuring(world: World, way: keyof typeof WAYS, edit: (tx: EntityManager, key: number) => Promise<unknown>) {
    const { feed, refused } = WAYS[way];
    await world.sync(before);
    const key = (await world.row('b')).transactionKey;
    // As a version that kept rows under the `transaction_id` left it.
    if (way === 'on its own, under another id') await update(db.em(), key, { enableBankingTransactionId: 'old-b', externalTransactionId: 'old-b' });
    const connection = db.em().getConnection();
    if (refused) {
      await connection.execute("create or replace function refuse_row() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$");
      await connection.execute('create trigger refuse_row before update on "transaction" for each row when (new.settlement_amount = -13) execute function refuse_row()');
    }
    try {
      const result = await editedMeanwhile(world, key, (tx) => edit(tx, key), () => world.sync(feed));
      expect(result.transactionsFailed).toBe(refused ? 1 : 0);
    } finally {
      if (refused) await connection.execute('drop function refuse_row cascade');
    }
    return db.em().findOneOrFail(Transaction, { transactionKey: key }, { filters: false, populate: ['transactionMerchantKey'] });
  }

  it.each(Object.keys(WAYS).flatMap((way) => Object.keys(EDITS).map((edit) => [edit, way as keyof typeof WAYS] as const)))('keeps a %s made meanwhile, of a row stored %s', async (name, way) => {
    const world = await setup();
    const { edit, kept } = EDITS[name]!;
    const stored = await editedDuring(world, way, (tx, key) => edit(tx, key, world));
    // What the person left alone is the bank's, unless they deleted the row.
    const banks = name === 'deletion' ? {} : { description: 'New name text', descriptionDirty: 'New name text', transactionMerchantKey: { name: 'New name' } };
    expect(stored).toMatchObject({ ...banks, ...kept(world) });
  });

  it.each(Object.keys(WAYS) as (keyof typeof WAYS)[])('keeps an amount edited meanwhile, of a row stored %s', async (way) => {
    const world = await setup();
    const banks = way === 'on its own, for another amount' ? -21 : -20;
    expect(await editedDuring(world, way, (tx, key) => amountEdit(tx, key, -20))).toMatchObject({ appuserSettlementAmount: -7, editedSettlementAmount: -7, originalAmount: banks, settlementAmount: -7, uneditedSettlementAmount: banks });
  });

  it.each(Object.keys(WAYS) as (keyof typeof WAYS)[])('rescales a split made meanwhile, of a row stored %s', async (way) => {
    const world = await setup();
    const stored = await editedDuring(world, way, (tx, key) => setTransactionSplits(tx, world.actor, key, [{ amount: -10, categoryKey: world.groceries.categoryKey }, { amount: -10, categoryKey: world.travel.categoryKey }]));
    const lines = await db.em().find(TransactionSplit, { transactionKey: stored }, { filters: false });
    expect(lines.map((line) => line.amount)).toEqual(way === 'on its own, for another amount' ? [-10.5, -10.5] : [-10, -10]);
  });

  /** A household whose rule of thumb is that a `Shop` is groceries. */
  async function learned() {
    const world = await setup();
    const em = db.em();
    em.create(AppuserMerchantCategory, { appuserKey: world.household.appuser, categoryKey: world.groceries, source: MappingSource.USER, transactionMerchantKey: await addMerchant(em, world.household, 'Shop') }, { partial: true });
    await em.flush();
    return { ...world, shops: ['a', 'b', 'c'].map((id, i) => bank(id, -10 - i, 'Shop', { remittanceInformationUnstructured: 'Shop' })) };
  }
  const categoriesOf = async (key: number) => (await db.em().find(AppuserTransactionCategory, { transactionKey: { transactionKey: key } }, { filters: false, populate: ['categoryKey'] })).map((each) => each.categoryKey.name);

  /** Once the sync has stored these rows, another session locks them, and makes its `edit` when learned categorization waits for them. */
  function whenStored(world: World, ids: string[], edit: (tx: EntityManager, keys: number[]) => Promise<unknown>): () => Promise<void> {
    let session: Promise<void> = Promise.resolve();
    hooks.afterRules = async () => {
      const keys = await Promise.all(ids.map(async (id) => (await world.row(id)).transactionKey));
      await new Promise<void>((locked, failed) => {
        session = db.em().transactional(async (tx) => {
          await lockTransactionRows(tx, world.actor.tenantKey, keys);
          locked();
          await someoneWaits();
          await edit(tx, keys);
        });
        session.catch(failed);
      });
    };
    return () => session;
  }

  it.each(['one of several', 'the only one'])('keeps a category given to a new row before it is categorized (%s)', async (which) => {
    const world = await learned();
    const edited = whenStored(world, ['b'], (tx, [key]) => EDITS['category']!.edit(tx, key!, world));
    await world.sync(which === 'the only one' ? [world.shops[1]!] : world.shops);
    await edited();
    const stored = await world.row('b');
    expect(stored).toMatchObject({ categorizationConfidence: 'high', categorizationReason: 'user_edit' });
    expect(await categoriesOf(stored.transactionKey)).toEqual(['Travel']);
    const others = await db.em().find(Transaction, { enableBankingTransactionId: { $in: ['a', 'c'] }, tenantKey: world.household.tenant }, { filters: false });
    expect(await Promise.all(others.map((row) => categoriesOf(row.transactionKey)))).toEqual(others.map(() => ['Groceries']));
  });

  it('categorizes a new row by the name a person gave it meanwhile, and leaves a deleted one', async () => {
    const world = await learned();
    const edited = whenStored(world, ['a', 'b'], async (tx, [a, b]) => {
      await update(tx, a!, { description: 'Something else', descriptionEditedByUser: true });
      await update(tx, b!, { deletedAt: new Date() });
    });
    await world.sync(world.shops);
    await edited();
    expect(await Promise.all(['a', 'b', 'c'].map(async (id) => categoriesOf((await world.row(id)).transactionKey)))).toEqual([[], [], ['Groceries']]);
  });

  /** Another writer that holds the accounts and the second row, and comes to the first once `work` waits. A circle would end it. */
  async function rebuildMeanwhile({ actor }: World, accountKeys: number[], [first, second]: [number, number], work: () => Promise<unknown>) {
    let running: Promise<unknown> | undefined;
    await db.em().transactional(async (tx) => {
      await tx.getConnection().execute("set local deadlock_timeout = '20ms'", [], 'run', tx.getTransactionContext());
      await lockAccounts(tx, actor.tenantKey, accountKeys);
      await update(tx, second, { balance: 2 });
      running = work();
      await someoneWaits();
      await update(tx, first, { balance: 1 });
    });
    await running;
  }

  it('waits for a balance rebuild instead of deadlocking with it: a batch of updates', async () => {
    const world = await setup();
    await world.sync(before);
    const keys = [(await world.row('a')).transactionKey, (await world.row('b')).transactionKey] as [number, number];
    await rebuildMeanwhile(world, [world.account.accountKey], keys, () => world.sync(WAYS['in a batch'].feed));
    expect((await world.row('a')).description).toBe('New name text');
  });

  it('waits for a balance rebuild instead of deadlocking with it: new rows being categorized', async () => {
    const world = await learned();
    let rebuilt: Promise<void> | undefined;
    hooks.afterRules = async () => {
      const keys = [(await world.row('a')).transactionKey, (await world.row('b')).transactionKey] as [number, number];
      await new Promise<void>((started) => { rebuilt = rebuildMeanwhile(world, [world.account.accountKey], keys, () => { started(); return Promise.resolve(); }); rebuilt.catch(() => { started(); }); });
    };
    await world.sync(world.shops);
    await rebuilt;
    expect(await categoriesOf((await world.row('a')).transactionKey)).toEqual(['Groceries']);
  });

  it('waits for a balance rebuild instead of deadlocking with it: the local model, over two accounts', async () => {
    const world = await setup();
    const other = await addAccount(db.em(), world.household, { name: 'Other' });
    const em = db.em();
    const status = world.household.statuses.BOOKED;
    const type = await em.findOneOrFail(TransactionType, { name: 'PAYMENT' });
    const add = (name: string, accountKey: number) => em.create(Transaction, { accountKey: getRef(em, Account, accountKey), appuserKey: world.household.appuser, appuserSettlementAmount: -10, description: name, originalAmount: -10, settlementAmount: -10, tenantKey: world.household.tenant, transactionDate: new Date('2026-06-01'), transactionStatusKey: status, transactionTypeKey: type }, { partial: true });
    for (let i = 0; i < 40; i += 1) em.create(AppuserTransactionCategory, { appuserKey: world.household.appuser, categoryKey: i % 2 ? world.groceries : world.travel, source: Source.MANUAL, transactionKey: add(i % 2 ? 'corner grocery' : 'airline ticket', world.account.accountKey) }, { partial: true });
    const [first, second] = [add('corner grocery', world.account.accountKey), add('airline ticket', other.accountKey)];
    await em.flush();
    const { appuserKey, tenantKey } = world.actor;
    const model = await prepareBayesCategorization(db.em(), { tenantKey, viewerAppuserKey: appuserKey }, { enabled: true });
    let assigned = 0;
    await rebuildMeanwhile(world, [world.account.accountKey, other.accountKey], [first.transactionKey, second.transactionKey], async () => {
      const own = db.em();
      assigned = await applyBayesCategorization(own, model, await own.find(Transaction, { transactionKey: { $in: [first.transactionKey, second.transactionKey] } }, { orderBy: { transactionKey: 'asc' }, populate: ['transactionTypeKey'] }));
    });
    expect(assigned).toBe(2);
    expect([await categoriesOf(first.transactionKey), await categoriesOf(second.transactionKey)]).toEqual([['Groceries'], ['Travel']]);
  });

  it('waits for a writer that names the same new merchants in another order, instead of deadlocking with it', async () => {
    const { actor: { tenantKey } } = await setup();
    let created: ReturnType<typeof createHouseholdMerchants> | undefined;
    // As a rule run does, which creates the merchants its rules name inside its transaction.
    await db.em().transactional(async (tx) => {
      await tx.getConnection().execute("set local deadlock_timeout = '20ms'", [], 'run', tx.getTransactionContext());
      await findOrCreateHouseholdMerchant(tx, tenantKey, 'Second');
      created = createHouseholdMerchants(db.em(), tenantKey, ['First', 'Second']);
      await someoneWaits();
      await findOrCreateHouseholdMerchant(tx, tenantKey, 'First');
    });
    expect([...(await created)?.values() ?? []].map((merchant) => merchant.name).sort()).toEqual(['First', 'Second']);
  });
});
