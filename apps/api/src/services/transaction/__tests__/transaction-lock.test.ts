import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addCategory, addMerchant, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { Category } from '@entity/Category';
import { Currency } from '@entity/Currency';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Goal, GoalStatus } from '@entity/Goal';
import { Rule, RuleMatchMode } from '@entity/Rule';
import { Tag } from '@entity/Tag';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionTag } from '@entity/TransactionTag';
import { TransactionType } from '@entity/TransactionType';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { recalculateAccount } from '@service/account/account-recalculation.service';
import { EnableBankingProvider } from '@service/bank-providers/enable-banking.provider';
import type { EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { GoalService } from '@service/goal/goal.service';
import { applyRulesToBatch, loadRuleSet } from '@service/rules/rule-application.service';
import { deleteTag, setTransactionTags } from '@service/tag/tag.service';
import { getRef } from '@utils/em-helpers';

import { repairEnableBankingDuplicates } from '../enable-banking-duplicate-repair.service';
import { TransactionAuditService } from '../transaction-audit.service';
import { applyBulkTransactionChange } from '../transaction-bulk-update.service';
import { deleteTransactions } from '../transaction-deletion.service';
import { lockAccountsOf, lockGoals, lockTransactionRows } from '../transaction-lock';
import { linkReimbursement, unlinkReimbursement } from '../transaction-reimbursement.service';
import { removeTransactionSplits, setTransactionSplits } from '../transaction-split.service';
import { retypeTransaction } from '../transaction-transfer.service';
import { reconcileTransfers } from '../transfer-matching.service';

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

  /** The rows, in the order of `keys`. */
  async function loaded(em: EntityManager, keys: number[]) {
    const rows = await em.find(Transaction, { transactionKey: { $in: keys } }, { filters: false, populate: ['accountKey', 'appuserTransactionCategories.categoryKey', 'transactionMerchantKey'] });
    return rows.sort((a, b) => keys.indexOf(a.transactionKey) - keys.indexOf(b.transactionKey));
  }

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

  /** Resolves once `count` sessions of this test wait for a lock, or `settled` says nobody will. */
  async function waiting(count: number, settled = () => false) {
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      const [row] = await db.em().getConnection().execute<{ waiting: number }[]>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      if ((row?.waiting ?? 0) >= count || settled()) return;
      await pause(10);
    }
    throw new Error(`Fewer than ${count} sessions waited for a lock`);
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

  /**
   * Starts the sessions one after the other, each once the one before waits (or is done), while
   * another session holds the account `account` and the row `row` they run into. Then it lets go, and
   * they finish or, holding what the next one needs, deadlock. Returns what went wrong.
   */
  async function pileUp(held: { account?: number; row: number }, sessions: Session[]): Promise<string[]> {
    const holder = db.em();
    await holder.begin();
    if (held.account !== undefined) await holder.findOneOrFail(Account, { accountKey: held.account }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
    await holder.findOneOrFail(Transaction, { transactionKey: held.row }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
    const running: Promise<unknown>[] = [];
    let unfinished = 0;
    try {
      for (const session of sessions) {
        let settled = false;
        unfinished += 1;
        running.push(session().finally(() => { settled = true; unfinished -= 1; }));
        running.at(-1)?.catch(() => undefined);
        await waiting(unfinished, () => settled);
      }
    } finally {
      await holder.commit();
    }
    return (await Promise.allSettled(running)).flatMap((result) => (result.status === 'rejected' ? [result.reason instanceof Error ? (result.reason.message.split('\n')[0] ?? '') : String(result.reason)] : []));
  }

  /** Stores the rows' last versions in reverse key order, the order a rebuild's update meets them in. */
  async function storeBackwards(keys: number[]) {
    for (const key of [...keys].reverse()) await db.em().getConnection().execute('update transaction set updated_at = now() where transaction_key = ?', [key]);
  }

  it('a bulk edit and a balance rebuild', { timeout: RACE_TIMEOUT_MS }, async () => {
    const seeded = await seed();
    const { household } = seeded;
    const keys = await store(seeded, household.account, 3);
    await storeBackwards(keys);

    // The edit goes up from the first row and the rebuild down from the last: both reach the middle.
    expect(await pileUp({ row: keys[1]! }, [
      () => bulkCategorize(household, seeded.dining, keys),
      () => rebuildChain(household.account.accountKey, 1000),
    ])).toEqual([]);
  });

  it('a rule run and a bulk edit over three accounts, the edit naming them the other way round', { timeout: RACE_TIMEOUT_MS }, async () => {
    const seeded = await seed();
    const { em, household } = seeded;
    const first = household.account;
    const second = await addAccount(em, household, { name: 'Second' });
    const third = await addAccount(em, household, { name: 'Third' });
    // The later an account, the earlier its keys.
    const thirds = await store(seeded, third, 3);
    const keys = [...thirds, ...(await store(seeded, second, 3)), ...(await store(seeded, first, 3))];
    await storeBackwards(thirds);
    await addRule(seeded, seeded.dining, 'Shop');

    // The run stops at the second account with the first in hand, and the third's rebuild at its middle row.
    expect(await pileUp({ account: second.accountKey, row: thirds[1]! }, [
      () => runRules(household),
      () => bulkCategorize(household, seeded.travel, [...keys].reverse()),
      ...[third, second, first].map((account) => () => rebuildChain(account.accountKey, 1000)),
    ])).toEqual([]);
  });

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
    await waiting(1);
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
    await waiting(1);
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

  /**
   * Another writer takes the account as a balance rebuild and an amount edit do, `write` starts and
   * waits, and the other writer goes on to `next` before it commits. Returns what failed: with the
   * row or link `next` needs held by `write`, they wait for each other and Postgres ends one. With
   * `tenantAndRow` it holds that row too.
   */
  async function behindTheAccount(accountKey: number, write: Session, next: (em: EntityManager) => Promise<unknown>, tenantAndRow?: [number, number]): Promise<string[]> {
    const other = db.em();
    await other.begin();
    await other.findOneOrFail(Account, { accountKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
    if (tenantAndRow) await lockTransactionRows(other, tenantAndRow[0], [tenantAndRow[1]]);
    const writing = write();
    const outcome = Promise.allSettled([writing]);
    await waiting(1);
    const [mine] = await Promise.allSettled([next(other).then(() => other.commit())]);
    if (mine.status === 'rejected') await other.rollback();
    const [theirs] = await outcome;
    return [mine, theirs].flatMap((result) => (result.status === 'rejected' ? [result.reason instanceof Error ? result.reason.message : String(result.reason)] : []));
  }

  /** A row a rebuild is about to give a new balance. */
  const writeBalance = (key: number) => (em: EntityManager) => em.nativeUpdate(Transaction, { transactionKey: key }, { balance: 7 }, { filters: false });

  /** An expense and its refund on an account each, the expense's account first by key. */
  async function expenseAndRefund(seeded: Seeded) {
    const { em, household } = seeded;
    const second = await addAccount(em, household, { name: 'Second' });
    const currency = getRef(em, Currency, household.currency.currencyKey);
    const row = async (account: Account, amount: number) => {
      const stored = await addTransaction(em, household, { account, amount, date: new Date(), merchant: seeded.merchant, status: 'BOOKED', type: amount < 0 ? household.types.cardPayment : household.types.income });
      stored.settlementCurrencyKey = currency;
      await em.flush();
      return stored.transactionKey;
    };
    return { expense: await row(household.account, -10), refund: await row(second, 10), second };
  }

  const actorOf = (household: Household) => ({ appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey });
  const halves = (category: Category) => [{ amount: -0.5, categoryKey: null }, { amount: -0.5, categoryKey: category.categoryKey }];

  describe('while another writer holds the account and has yet to reach the row', { timeout: RACE_TIMEOUT_MS }, () => {
    it('splits a transaction, and removes the split', async () => {
      const seeded = await seed();
      const { household } = seeded;
      const [key] = await store(seeded, household.account, 1);

      expect(await behindTheAccount(household.account.accountKey, () => setTransactionSplits(db.em(), actorOf(household), key!, halves(seeded.dining)), writeBalance(key!))).toEqual([]);
      expect(await db.em().count(TransactionSplit, { deletedAt: null }, { filters: false })).toBe(2);

      expect(await behindTheAccount(household.account.accountKey, () => removeTransactionSplits(db.em(), actorOf(household), key!), writeBalance(key!))).toEqual([]);
      expect(await db.em().count(TransactionSplit, { deletedAt: null }, { filters: false })).toBe(0);
      expect((await db.em().findOneOrFail(Transaction, { transactionKey: key! }, { filters: false })).balance).toBe(7);
    });

    it('splits the amount the other writer leaves', async () => {
      const seeded = await seed();
      const { household } = seeded;
      const [key] = await store(seeded, household.account, 1);
      const em = db.em();
      // The request's guard has read the row already, as it was before the wait.
      await em.findOneOrFail(Transaction, { transactionKey: key! }, { filters: false });

      const failed = await behindTheAccount(household.account.accountKey, () => setTransactionSplits(em, actorOf(household), key!, halves(seeded.dining)), (other) => other.nativeUpdate(Transaction, { transactionKey: key! }, { settlementAmount: -3 }, { filters: false }));

      expect(failed).toEqual(["The lines must add up to the transaction's amount"]);
    });

    it.each(['expense', 'refund'] as const)('links a reimbursement, the %s being the row', async (side) => {
      const seeded = await seed();
      const { household } = seeded;
      const { expense, refund, second } = await expenseAndRefund(seeded);
      const [accountKey, key] = side === 'expense' ? [household.account.accountKey, expense] : [second.accountKey, refund];

      expect(await behindTheAccount(accountKey, () => linkReimbursement(db.em(), actorOf(household), refund, { amount: 10, expenseTransactionKey: expense }), writeBalance(key))).toEqual([]);

      expect(await db.em().count(TransactionReimbursement, { deletedAt: null }, { filters: false })).toBe(1);
    });

    it.each(['expense', 'refund'] as const)('removes a reimbursement while its %s is deleted', async (side) => {
      const seeded = await seed();
      const { household } = seeded;
      const { expense, refund, second } = await expenseAndRefund(seeded);
      const { transactionReimbursementKey } = await linkReimbursement(db.em(), actorOf(household), refund, { amount: 10, expenseTransactionKey: expense });
      const accountKey = side === 'expense' ? household.account.accountKey : second.accountKey;

      // A deletion ends the row's links once it holds the account.
      const failed = await behindTheAccount(accountKey, () => unlinkReimbursement(db.em(), actorOf(household), refund, transactionReimbursementKey), (other) => other.nativeUpdate(TransactionReimbursement, { transactionReimbursementKey }, { deletedAt: new Date() }, { filters: false }));

      // The link is gone by the time the request gets to it; nobody was cut off.
      expect(failed).toEqual(['Reimbursement link not found']);
      expect(await db.em().count(TransactionAuditLog, { source: 'transaction-reimbursement-remove' }, { filters: false })).toBe(0);
    });

    it('tags a transaction', async () => {
      const seeded = await seed();
      const { em, household } = seeded;
      const [key] = await store(seeded, household.account, 1);
      const tag = await addTag(seeded, 'Trip');
      await em.flush();

      expect(await behindTheAccount(household.account.accountKey, () => setTransactionTags(db.em(), actorOf(household), key!, [tag.tagKey]), writeBalance(key!))).toEqual([]);

      expect(await db.em().count(TransactionTag, {}, { filters: false })).toBe(1);
    });

    it.each(['delete it', 'pay another with it'] as const)('names a goal as a transfer destination while its payment is there to %s', async (action) => {
      const seeded = await seed();
      const { em, household } = seeded;
      const [held, paid] = await store(seeded, household.account, 2);
      await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { appuserCurrencyBalance: 100, balance: 100 });
      const currencyKey = household.currency.currencyKey;
      const { goalKey } = await new GoalService(db.em()).createGoal({ ...actorOf(household), currencyKey, name: 'Trip', targetAmount: 100 });
      await new GoalService(db.em()).assignMoneyToGoal({ ...actorOf(household), amount: 2, currencyKey, goalKey });
      const fund = (transactionKey: number) => new GoalService(db.em()).fundTransactionFromGoal({ ...actorOf(household), amount: 1, goalKey, transactionKey });
      await fund(paid!);

      // The account's holder edits the row the goal is to pay, or another of the deleted one's account.
      const failed = await behindTheAccount(household.account.accountKey, () => (action === 'delete it' ? removeRows(household, [paid!]) : fund(held!)), (other) =>
        other.nativeUpdate(Transaction, { transactionKey: held! }, { transferDestinationGoalKey: getRef(other, Goal, goalKey) }, { filters: false }), [household.tenant.tenantKey, held!]);

      expect(failed).toEqual([]);
      const { summary } = await new GoalService(db.em()).getGoal({ ...actorOf(household), goalKey });
      expect(summary.availableAmount).toBe(action === 'delete it' ? 2 : 0);
    });

    it('returns the money of a payment deleted while its goal was being archived, once that is restored', async () => {
      const seeded = await seed();
      const { em, household } = seeded;
      const [paid] = await store(seeded, household.account, 1);
      await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { appuserCurrencyBalance: 100, balance: 100 });
      const currencyKey = household.currency.currencyKey;
      const { goalKey } = await new GoalService(db.em()).createGoal({ ...actorOf(household), currencyKey, name: 'Trip', targetAmount: 100 });
      await new GoalService(db.em()).assignMoneyToGoal({ ...actorOf(household), amount: 1, currencyKey, goalKey });
      await new GoalService(db.em()).fundTransactionFromGoal({ ...actorOf(household), amount: 1, goalKey, transactionKey: paid! });

      const archiving = db.em();
      await archiving.begin();
      await lockGoals(archiving, household.tenant.tenantKey, [goalKey]);
      const deletion = removeRows(household, [paid!]);
      await waiting(1);
      await pause(20);
      await archiving.nativeUpdate(Goal, { goalKey }, { archivedAt: new Date(), status: GoalStatus.ARCHIVED });
      await archiving.commit();
      await deletion;

      const available = async () => (await new GoalService(db.em()).getGoal({ ...actorOf(household), goalKey })).summary.availableAmount;
      await expect(available()).resolves.toBe(0);
      await new GoalService(db.em()).restoreGoal({ ...actorOf(household), goalKey });
      await expect(available()).resolves.toBe(1);
    });

    it('clears a transfer destination the member cannot see', async () => {
      const seeded = await seed();
      const { em, household } = seeded;
      const partner = await addPartner(em, household);
      const hidden = await addAccount(em, household, { isPrivate: true, name: 'Hidden', owner: partner });
      for (const name of ['PAYMENT', 'TRANSFER_OUT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
      await em.flush();
      const [key] = await store(seeded, household.account, 1);
      await db.em().nativeUpdate(Transaction, { transactionKey: key! }, { transactionTypeKey: await em.findOneOrFail(TransactionType, { name: 'TRANSFER_OUT' }), transferDestinationAccountKey: hidden }, { filters: false });
      const retype = async () => {
        const mine = db.em();
        const transaction = await mine.findOneOrFail(Transaction, { transactionKey: key! }, { filters: false, populate: ['accountKey', 'transactionTypeKey'] });
        // Under the tenant filter an account the member cannot see is not loaded.
        transaction.transferDestinationAccountKey = undefined;
        await mine.transactional(async (tx) => {
          await retypeTransaction(tx, { actor: await tx.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }), destination: null, tenant: await tx.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey }), transaction });
          await tx.flush();
        });
      };

      expect(await behindTheAccount(household.account.accountKey, retype, writeBalance(key!))).toEqual([]);
    });
  });

  it('two deletions of rows linked to rows on accounts the other holds', { timeout: RACE_TIMEOUT_MS }, async () => {
    const seeded = await seed();
    const { em, household } = seeded;
    const { expense, refund: keptRefund, second } = await expenseAndRefund(seeded);
    const third = await addAccount(em, household, { name: 'Third' });
    const add = async (account: Account, amount: number) => (await addTransaction(em, household, { account, amount, date: new Date(), status: 'BOOKED' })).transactionKey;
    const [otherExpense, onSecond, onThird] = [await add(household.account, -5), await add(second, -1), await add(third, 5)];
    await linkReimbursement(db.em(), actorOf(household), keptRefund, { amount: 10, expenseTransactionKey: expense });
    await linkReimbursement(db.em(), actorOf(household), onThird, { amount: 5, expenseTransactionKey: otherExpense });

    // One deletion has the second account and waits for the third, whose row is linked to one on the
    // first account. The other has the first account, and its row is linked to one on the second.
    const holder = db.em();
    await holder.begin();
    await holder.findOneOrFail(Account, { accountKey: third.accountKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
    const one = Promise.allSettled([removeRows(household, [onSecond, onThird])]);
    await waiting(1);
    let settled = false;
    const other = Promise.allSettled([removeRows(household, [expense, otherExpense]).finally(() => { settled = true; })]);
    await waiting(2, () => settled);
    await holder.commit();

    expect([...await one, ...await other].map((outcome) => outcome.status)).toEqual(['fulfilled', 'fulfilled']);
    const left = await db.em().find(Transaction, { deletedAt: null }, { filters: false });
    expect(left.map((row) => row.transactionKey)).toEqual([keptRefund]);
    expect(await db.em().count(TransactionReimbursement, { deletedAt: null }, { filters: false })).toBe(0);
  });

  it('a deleted tag and a transfer-matching run over the rows that carry it', { timeout: RACE_TIMEOUT_MS }, async () => {
    const seeded = await seed();
    const { household } = seeded;
    const { tenantKey } = household.tenant;
    const keys = await store(seeded, household.account, 2);
    const tag = await addTag(seeded, 'Trip');
    for (const key of [...keys].reverse()) await setTransactionTags(db.em(), actorOf(household), key, [tag.tagKey]);

    // Matching takes the accounts, then the rows it changes one after the other.
    const matching = db.em();
    await matching.begin();
    await lockAccountsOf(matching, tenantKey, keys);
    const lockRow = (key: number) => matching.getConnection().execute('select 1 from "transaction" where transaction_key = ? for update', [key], 'all', matching.getTransactionContext());
    await lockRow(keys[0]!);
    const deleting = Promise.allSettled([deleteTag(db.em(), actorOf(household), tag.tagKey)]);
    await waiting(1);
    const [matched] = await Promise.allSettled([lockRow(keys[1]!).then(() => matching.commit())]);
    if (matched.status === 'rejected') await matching.rollback();

    expect([matched.status, (await deleting)[0].status]).toEqual(['fulfilled', 'fulfilled']);
    expect(await db.em().count(TransactionTag, {}, { filters: false })).toBe(0);
  });

  it.each(['a rule run', 'a bulk edit'])('%s that adds a tag to rows another session is auditing', { timeout: RACE_TIMEOUT_MS }, async (writer) => {
    const seeded = await seed();
    const { em, household } = seeded;
    const keys = await store(seeded, household.account, 2);
    const tag = await addTag(seeded, 'Trip');
    em.create(Rule, { actions: [{ tagIds: [tag.tagKey], type: 'add_tags' }], active: true, conditions: [{ field: 'description', operator: 'contains', source: 'cleaned', value: 'Shop' }], match: RuleMatchMode.ALL, name: 'Rule', ownerAppuserKey: household.appuser, position: 0, stopProcessing: false, tenantKey: household.tenant, version: 1 }, { partial: true });
    await em.flush();
    const bulkTag = async () => {
      const mine = db.em();
      const actor = { appuser: await mine.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }), tenant: await mine.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey }) };
      await applyBulkTransactionChange(mine, actor, await loaded(mine, keys), { addTagIds: [tag.tagKey] });
    };

    // An audit entry holds the key of the row it is about, and entries come in any order.
    const auditing = db.em();
    await auditing.begin();
    const auditRow = async (transactionKey: number) => {
      await TransactionAuditService.log(auditing, { accountKey: household.account.accountKey, actorType: TransactionAuditActorType.USER, appuserKey: household.appuser.appuserKey, eventType: TransactionAuditEventType.USER_EDIT, tenantKey: household.tenant.tenantKey, transactionKey }, { flush: false });
      await auditing.flush();
    };
    await auditRow(keys[1]!);
    let settled = false;
    const writing = Promise.allSettled([(writer === 'a rule run' ? runRules(household) : bulkTag()).finally(() => { settled = true; })]);
    await waiting(1, () => settled);
    const [audited] = await Promise.allSettled([auditRow(keys[0]!).then(() => auditing.commit())]);
    if (audited.status === 'rejected') await auditing.rollback();

    expect([audited.status, (await writing)[0].status]).toEqual(['fulfilled', 'fulfilled']);
    expect(await db.em().count(TransactionTag, {}, { filters: false })).toBe(2);
  });

  describe('a transfer-matching run over rows', { timeout: RACE_TIMEOUT_MS }, () => {
    /** Two bank rows on accounts of their own: a pair the run is to make, or leftover transfers it re-types. */
    async function seedRows(seeded: Seeded, change: 'pairs' | 're-types') {
      const { em, household } = seeded;
      const second = await addAccount(em, household, { name: 'Second' });
      const type = async (name: string) => (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
      const [deposit, payment, transferIn, transferOut] = [await type('DEPOSIT'), await type('PAYMENT'), await type('TRANSFER_IN'), await type('TRANSFER_OUT')];
      const [out, incoming] = change === 'pairs' ? [payment, deposit] : [transferOut, transferIn];
      const rows = [];
      for (const [account, amount, stored] of [[household.account, -20, out], [second, change === 'pairs' ? 20 : 35, incoming]] as const) {
        const row = await addTransaction(em, household, { account, amount, date: new Date(), status: 'BOOKED', type: stored });
        Object.assign(row, { enableBankingTransactionId: `bank-${row.transactionKey}`, settlementCurrencyKey: household.currency });
        rows.push(row);
      }
      await em.flush();
      return rows.map((row) => row.transactionKey);
    }
    const match = (household: Household) => reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYSTEM, apply: true, source: 'test', tenantKey: household.tenant.tenantKey });

    it('another session is auditing', async () => {
      const seeded = await seed();
      const { household } = seeded;
      const keys = await seedRows(seeded, 're-types');
      const auditing = db.em();
      await auditing.begin();
      const auditRow = async (transactionKey: number) => {
        await TransactionAuditService.log(auditing, { actorType: TransactionAuditActorType.USER, appuserKey: household.appuser.appuserKey, eventType: TransactionAuditEventType.USER_EDIT, tenantKey: household.tenant.tenantKey, transactionKey }, { flush: false });
        await auditing.flush();
      };
      await auditRow(keys[1]!);
      let settled = false;
      const matching = Promise.allSettled([match(household).finally(() => { settled = true; })]);
      await waiting(1, () => settled);
      const [audited] = await Promise.allSettled([auditRow(keys[0]!).then(() => auditing.commit())]);
      if (audited.status === 'rejected') await auditing.rollback();

      expect([audited, (await matching)[0]]).toMatchObject([{ status: 'fulfilled' }, { status: 'fulfilled', value: { rowsChanged: 2 } }]);
    });

    it.each([['pairs', 'first'], ['pairs', 'last'], ['re-types', 'first'], ['re-types', 'last']] as const)('a bulk edit is auditing, which the run %s, the %s row first', async (change, start) => {
      const seeded = await seed();
      const { household } = seeded;
      const keys = await seedRows(seeded, change);
      const connection = db.em().getConnection();
      const gate = 1784;
      // Stops the edit between the audit entry of its first row and that of its second.
      await connection.execute(`create function wait_at_gate() returns trigger language plpgsql as $$ begin perform pg_advisory_xact_lock_shared(${gate}); return null; end $$`);
      await connection.execute("create trigger zz_wait_at_gate after insert on transaction_audit_log for each row when (new.actor_type = 'user') execute function wait_at_gate()");
      const holder = db.em();
      try {
        await holder.begin();
        await holder.getConnection().execute(`select pg_advisory_xact_lock(${gate})`, [], 'all', holder.getTransactionContext());
        const mine = db.em();
        const actor = { appuser: await mine.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }), tenant: await mine.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey }) };
        const selected = await loaded(mine, start === 'first' ? keys : [...keys].reverse());
        const outcomes = Promise.allSettled([applyBulkTransactionChange(mine, actor, selected, { reviewed: true })]);
        await waiting(1);
        let settled = false;
        const matching = Promise.allSettled([match(household).finally(() => { settled = true; })]);
        await waiting(2, () => settled);
        await holder.commit();

        expect([(await outcomes)[0], (await matching)[0]]).toMatchObject([{ status: 'fulfilled' }, { status: 'fulfilled', value: { rowsChanged: 2 } }]);
      } finally {
        if (holder.isInTransaction()) await holder.rollback();
        await connection.execute('drop trigger zz_wait_at_gate on transaction_audit_log');
        await connection.execute('drop function wait_at_gate()');
      }
      // The edit goes on without its audit entries when they fail, so the deadlock may show only here.
      expect(await db.em().count(TransactionAuditLog, { actorType: TransactionAuditActorType.USER }, { filters: false })).toBe(2);
    });
  });

  async function addTag({ em, household }: Seeded, name: string) {
    const tag = em.create(Tag, { color: '#336699', name, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    return tag;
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
