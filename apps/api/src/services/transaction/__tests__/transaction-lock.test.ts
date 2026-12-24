import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addCategory, addMerchant, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { Category } from '@entity/Category';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Rule, RuleMatchMode } from '@entity/Rule';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { recalculateAccount } from '@service/account/account-recalculation.service';
import { EnableBankingProvider } from '@service/bank-providers/enable-banking.provider';
import type { EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { applyRulesToBatch, loadRuleSet } from '@service/rules/rule-application.service';
import { getRef } from '@utils/em-helpers';

import { repairEnableBankingDuplicates } from '../enable-banking-duplicate-repair.service';
import { applyBulkTransactionChange } from '../transaction-bulk-update.service';
import { deleteTransactions } from '../transaction-deletion.service';
import { lockTransactionRows } from '../transaction-lock';
import { setTransactionSplits } from '../transaction-split.service';

const HOUR_MS = 3_600_000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Session = () => Promise<unknown>;

/**
 * The writers that lock many of an account's transactions, each in a session of its own. The rows
 * are stored newest first, as a bank sends them. A balance rebuild writes them in an order of its
 * own, so it and a writer in key order wait for each other unless both take the account first.
 */
describe.skipIf(!process.env['TEST_POSTGRES_URL'])('writers of the same transactions', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });

  async function seed() {
    const em = db.em();
    const household = await seedHousehold(em);
    return { dining: await addCategory(em, household, 'Dining'), em, household, merchant: await addMerchant(em, household, 'Shop'), travel: await addCategory(em, household, 'Travel') };
  }
  type Seeded = Awaited<ReturnType<typeof seed>>;

  /** `count` rows an hour apart, the newest stored first. Without an account when it is null. */
  async function store({ household, merchant }: Seeded, account: Account | null, count: number): Promise<number[]> {
    const rows = await db.em().getConnection().execute<{ key: number | string }[]>(
      `insert into transaction (created_at, updated_at, account_key, appuser_key, tenant_key, transaction_merchant_key, categorization_confidence, description, transaction_date, settlement_amount, appuser_settlement_amount, balance, appuser_currency_balance, settlement_currency_key, appuser_currency_key, transaction_status_key, transaction_type_key, reviewed, hidden)
       select now(), now(), ?::int, ?::int, ?::int, ?::int, 'none', 'Shop ' || n, now() - n * interval '1 hour', -1, -1, 0, 0, ?::int, ?::int, ?::int, ?::int, false, false from generate_series(1, ?::int) n returning transaction_key as key`,
      [account?.accountKey ?? null, household.appuser.appuserKey, household.tenant.tenantKey, merchant.transactionMerchantKey, household.currency.currencyKey, household.currency.currencyKey, household.statuses.BOOKED.transactionStatusKey, household.types.cardPayment.transactionTypeKey, count],
    );
    return rows.map((row) => Number(row.key)).sort((a, b) => a - b);
  }

  async function addRule({ em, household }: Seeded, category: Category, value: string) {
    em.create(Rule, { actions: [{ categoryId: category.categoryKey, type: 'set_category' }], active: true, conditions: [{ field: 'description', operator: 'contains', source: 'cleaned', value }], match: RuleMatchMode.ALL, name: 'Rule', ownerAppuserKey: household.appuser, position: 0, stopProcessing: false, tenantKey: household.tenant, version: 1 }, { partial: true });
    await em.flush();
  }

  /** Every batch of a rule run, as the job goes through them. */
  async function runRules(household: Household) {
    const { tenantKey } = household.tenant;
    const rules = await loadRuleSet(db.em(), tenantKey);
    for (let afterKey = 0; ;) {
      const batch = await applyRulesToBatch(db.em(), { afterKey, dryRun: false, limit: 500, rules, tenantKey, viewerAppuserKey: household.appuser.appuserKey });
      if (batch.lastKey === null || batch.scanned < 500) return;
      afterKey = batch.lastKey;
    }
  }

  const loaded = (em: EntityManager, keys: number[]) => em.find(Transaction, { transactionKey: { $in: keys } }, { filters: false, populate: ['accountKey', 'appuserTransactionCategories.categoryKey', 'transactionMerchantKey'] });

  /** What `PATCH /v1/account/transaction` does; `meanwhile` runs between its read and its write. */
  async function bulkCategorize(household: Household, category: Category, keys: number[], meanwhile?: Session) {
    const em = db.em();
    const appuser = await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey });
    const tenant = await em.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey });
    const transactions = await loaded(em, keys);
    await meanwhile?.();
    await applyBulkTransactionChange(em, { appuser, tenant }, transactions, { category: await em.findOneOrFail(Category, { categoryKey: category.categoryKey }) });
    return transactions;
  }

  async function removeRows(household: Household, keys: number[]) {
    const em = db.em();
    await deleteTransactions(em, { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey }, await loaded(em, keys));
  }

  /** A new balance on the account, so rebuilding its chain writes every row. */
  const setBalance = (accountKey: number, balance: number) => db.em().nativeUpdate(Account, { accountKey }, { appuserCurrencyBalance: balance, balance, openingBalance: balance }, { filters: false });

  async function rebuildChain(accountKey: number, balance: number) {
    await setBalance(accountKey, balance);
    await recalculateAccount(db.em(), accountKey);
  }

  /** Runs the sessions `rounds` times, each at a moment of its own, and returns what went wrong. */
  async function race(rounds: number, spreadMs: number, sessions: (round: number) => Session[]): Promise<string[]> {
    const errors: string[] = [];
    for (let round = 0; round < rounds; round += 1) {
      await Promise.all(sessions(round).map(async (session, index) => {
        await pause((((round * 7 + index * 5) % 10) / 10) * spreadMs);
        try {
          await session();
        } catch (error) {
          errors.push(error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error));
        }
      }));
    }
    return errors;
  }

  /** Resolves once a session of this test waits for a lock. */
  async function someoneWaits() {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const [row] = await db.em().getConnection().execute<{ waiting: number }[]>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      if (row && row.waiting > 0) return;
      await pause(10);
    }
    throw new Error('No session waited for a lock');
  }

  const ROWS = 1000;
  /** Ten rounds take about ten seconds on a laptop, and over a minute on a busy CI runner. */
  const RACE_TIMEOUT_MS = 180_000;

  it.each([['matches nothing', 'zzz'], ['matches every row', 'Shop']])('a rule run that %s and a deleted row', async (_label, value) => {
    const seeded = await seed();
    const { household } = seeded;
    const keys = await store(seeded, household.account, ROWS);
    await addRule(seeded, seeded.dining, value);

    expect(await race(10, 100, (round) => [() => runRules(household), () => removeRows(household, [keys[ROWS - 1 - round]!])])).toEqual([]);
  }, RACE_TIMEOUT_MS);

  it('a rule run and a balance rebuild', async () => {
    const seeded = await seed();
    const { household } = seeded;
    await store(seeded, household.account, ROWS);
    await addRule(seeded, seeded.dining, 'zzz');

    expect(await race(10, 100, (round) => [() => runRules(household), () => rebuildChain(household.account.accountKey, 1000 + round)])).toEqual([]);
  }, RACE_TIMEOUT_MS);

  it('a bulk edit and a balance rebuild', async () => {
    const seeded = await seed();
    const { household } = seeded;
    const keys = await store(seeded, household.account, ROWS);

    expect(await race(10, 150, (round) => [() => bulkCategorize(household, round % 2 ? seeded.dining : seeded.travel, keys), () => rebuildChain(household.account.accountKey, 1000 + round)])).toEqual([]);
  }, RACE_TIMEOUT_MS);

  it('a rule run and a bulk edit over two accounts, the edit naming them the other way round', async () => {
    const seeded = await seed();
    const { em, household } = seeded;
    const second = await addAccount(em, household, { name: 'Second' });
    // The later account holds the earlier keys.
    const keys = [...(await store(seeded, second, ROWS / 2)), ...(await store(seeded, household.account, ROWS / 2))];
    await addRule(seeded, seeded.dining, 'Shop');

    expect(await race(10, 100, (round) => [
      () => runRules(household),
      () => bulkCategorize(household, round % 2 ? seeded.dining : seeded.travel, [...keys].reverse()),
      () => rebuildChain(second.accountKey, 1000 + round),
      () => rebuildChain(household.account.accountKey, 1000 + round),
    ])).toEqual([]);
  }, RACE_TIMEOUT_MS);

  it('a rule run and a deletion of rows with and without an account', async () => {
    const seeded = await seed();
    const { household } = seeded;
    const { tenantKey } = household.tenant;
    const [onAccount] = await store(seeded, household.account, 1);
    const [without] = await store(seeded, null, 1);

    // The run has the account and its row, and has yet to reach the one without an account.
    const rules = db.em();
    await rules.begin();
    await lockTransactionRows(rules, tenantKey, [onAccount!]);
    const deleted = removeRows(household, [onAccount!, without!]);
    await someoneWaits();
    await lockTransactionRows(rules, tenantKey, [without!]);
    await rules.commit();
    await deleted;

    expect(await db.em().count(Transaction, { deletedAt: null }, { filters: false })).toBe(0);
  });

  async function linkToBank({ em, household }: Seeded) {
    const accessValidUntil = new Date(Date.now() + 90 * 24 * HOUR_MS);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    const connection = em.create(BankConnection, { accessValidUntil, appuserKey: household.appuser, externalId: 'session', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    const enableBanking = em.create(EnableBankingConnection, { accessValidUntil, appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Test Bank', bankConnectionKey: connection, sessionId: 'session', state: 'state', status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    Object.assign(household.account, { accountId: 'uid', bankConnectionKey: connection, enableBankingConnectionKey: enableBanking });
    await em.flush();
    return connection;
  }

  it('a bank sync and a rule run', async () => {
    const seeded = await seed();
    const { household } = seeded;
    const connection = await linkToBank(seeded);
    const keys = await store(seeded, household.account, ROWS);
    // History from before the days the sync asks for, under the bank's ids.
    await db.em().getConnection().execute("update transaction set transaction_date = transaction_date - interval '60 days', enable_banking_transaction_id = 'old-' || transaction_key");
    await addRule(seeded, seeded.dining, 'zzz');
    const day = new Date().toISOString().slice(0, 10);
    const feed = (round: number) => [{ booking_date: day, credit_debit_indicator: 'DBIT', creditor: { name: 'Shop' }, entry_reference: `ER-${round}`, remittance_information: [`SHOP ${round}`], status: 'BOOK', transaction_amount: { amount: `${10 + round}.00`, currency: household.currency.code }, value_date: day }];
    const failed: number[] = [];
    const sync = async (round: number) => {
      await setBalance(household.account.accountKey, 1000 + round);
      const client = { getAccountBalances: () => Promise.resolve({ balances: [] }), getAccountTransactions: () => Promise.resolve({ transactions: feed(round) }) };
      const provider = new EnableBankingProvider({ clientFor: () => client as unknown as EnableBankingClient });
      const result = await accountInitialSyncTransactionService.syncTransactionsForRequisition(
        { connection: { appuserId: household.appuser.appuserKey, bankConnectionKey: connection.bankConnectionKey, externalId: 'session', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: household.tenant.tenantKey }, fetchWindowDays: 30 },
        { em: db.em(), provider },
      );
      // The sync reports an account it could not finish instead of throwing.
      if (result.accountsFailed > 0) failed.push(round);
    };

    expect(await race(5, 0, (round) => [() => sync(round), () => runRules(household)])).toEqual([]);

    // A rule run partway through a batch when the sync rebuilds the balances: the sync has written
    // its latest rows, which have the highest keys, and the run has yet to reach them.
    const [latest] = await db.em().find(Transaction, {}, { filters: false, limit: 1, orderBy: { transactionKey: 'desc' } });
    const rules = db.em();
    await rules.begin();
    await lockTransactionRows(rules, household.tenant.tenantKey, [keys[ROWS / 2]!]);
    const syncing = sync(5);
    await someoneWaits();
    await lockTransactionRows(rules, household.tenant.tenantKey, [latest!.transactionKey]);
    await rules.commit();
    await syncing;

    expect(failed).toEqual([]);
    expect(await db.em().count(Transaction, {}, { filters: false })).toBe(ROWS + 6);
  }, 90_000);

  it('a duplicate repair and an AI category written meanwhile', async () => {
    const seeded = await seed();
    const { dining, em, household, travel } = seeded;
    await linkToBank(seeded);
    const daysAgo = (days: number) => { const date = new Date(); date.setUTCHours(0, 0, 0, 0); date.setUTCDate(date.getUTCDate() - days); return date; };
    const row = async (id: string, status: 'BOOKED' | 'PENDING', days: number, hoursAgo: number) => {
      const stored = await addTransaction(em, household, { amount: -30, date: daysAgo(days), enableBankingTransactionId: id, merchant: seeded.merchant, status });
      Object.assign(stored, { createdAt: new Date(Date.now() - hoursAgo * HOUR_MS), description: 'Shop', descriptionDirty: 'COMPRA 4321 SHOP LISBOA', externalTransactionId: id });
      await em.flush();
      return stored;
    };
    const copies = [await row('p-0', 'PENDING', 2, 30), await row('p-1', 'PENDING', 2, 24), await row('ER-1', 'BOOKED', 1, 18)];
    em.create(AppuserTransactionCategory, { appuserKey: household.appuser, categoryKey: travel, source: Source.OPENAI, transactionKey: copies[0]! }, { partial: true });
    await em.flush();

    // The AI holds the row the repair keeps, and has written its category but not committed it.
    const kept = await keptRow(household, copies);
    const other = db.em();
    await other.begin();
    await other.findOneOrFail(Transaction, { transactionKey: kept }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
    other.create(AppuserTransactionCategory, { appuserKey: getRef(other, Appuser, household.appuser.appuserKey), categoryKey: getRef(other, Category, dining.categoryKey), source: Source.OPENAI, transactionKey: getRef(other, Transaction, kept) }, { partial: true });
    await other.flush();
    const repair = repairEnableBankingDuplicates(db.em(), { apply: true, tenantKey: household.tenant.tenantKey });
    await pause(400);
    await other.commit();
    const [result] = await repair;

    expect(result?.failures).toEqual([]);
    expect(result?.rowsRemoved).toBeGreaterThan(0);
    const live = await db.em().find(AppuserTransactionCategory, { deletedAt: null, transactionKey: { transactionKey: kept } }, { filters: false });
    expect(live.map((assignment) => assignment.categoryKey.categoryKey)).toEqual([dining.categoryKey]);
  }, RACE_TIMEOUT_MS);

  /** The row a repair of `copies` keeps, from its dry run. */
  async function keptRow(household: Household, copies: Transaction[]): Promise<number> {
    const [plan] = await repairEnableBankingDuplicates(db.em(), { apply: false, tenantKey: household.tenant.tenantKey });
    const keep = plan?.groups[0]?.keep.transactionKey;
    expect(copies.map((copy) => copy.transactionKey)).toContain(keep);
    return keep!;
  }

  it("keeps a person's choice when a split removed the row's category after they loaded it", async () => {
    const seeded = await seed();
    const { dining, household, travel } = seeded;
    const [key] = await store(seeded, household.account, 1);
    await bulkCategorize(household, travel, [key!]);

    const [chosen] = await bulkCategorize(household, dining, [key!], () => setTransactionSplits(db.em(), { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey }, key!, [{ amount: -0.6, categoryKey: null }, { amount: -0.4, categoryKey: travel.categoryKey }]));

    const live = await db.em().find(AppuserTransactionCategory, { deletedAt: null, transactionKey: { transactionKey: key! } }, { filters: false });
    expect(live.map((assignment) => assignment.categoryKey.categoryKey)).toEqual([dining.categoryKey]);
    // The caller answers with the transaction in hand.
    expect(chosen?.appuserTransactionCategories.getItems().map((assignment) => assignment.categoryKey.categoryKey)).toEqual([dining.categoryKey]);
  });

  it("locks no other household's accounts or rows", async () => {
    const mine = await seed();
    const theirs = await seed();
    const [key] = await store(theirs, theirs.household.account, 1);

    await db.em().transactional(async (em) => {
      await lockTransactionRows(em, mine.household.tenant.tenantKey, [key!]);
      const free = async (table: string, column: string, value: number) => db.em().getConnection().execute(`select 1 from ${table} where ${column} = ? for update nowait`, [value]);
      await expect(free('"transaction"', 'transaction_key', key!)).resolves.toHaveLength(1);
      await expect(free('account', 'account_key', theirs.household.account.accountKey)).resolves.toHaveLength(1);
    });
  });
});
