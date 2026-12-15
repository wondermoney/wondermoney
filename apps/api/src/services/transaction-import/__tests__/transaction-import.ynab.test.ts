import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
// Follow-up jobs after a commit; they have no bearing on the stored rows.
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));
// Learning runs as it does in the app, unless a test makes it fail after its writes.
const learning = vi.hoisted(() => ({ failAfterWrites: false }));
vi.mock('@service/transaction/user-categorization.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@service/transaction/user-categorization.service')>();
  return {
    ...actual,
    learnMerchantCategories: async (...args: Parameters<typeof actual.learnMerchantCategories>) => {
      await actual.learnMerchantCategories(...args);
      if (learning.failAfterWrites) await args[0].execute('select 1 / 0');
    },
  };
});

import { addAccount, addCategory, addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { AppuserMerchantCategory } from '@entity/AppuserMerchantCategory';
import { AppuserTransactionCategory } from '@entity/AppuserTransactionCategory';
import { Category } from '@entity/Category';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionCategoryStats } from '@entity/TransactionCategoryStats';
import { TransactionType } from '@entity/TransactionType';
import { BadRequestError, ConflictError, NotFoundError } from '@utils/errors';

import { TransactionImportService } from '../transaction-import.service';

import { ynabFile, ynabStorage } from './ynab-import-helpers';

/*
 * YNAB register imports through the staged session: a YNAB export is told apart by its columns
 * even when uploaded as a statement, every one of its accounts is listed for mapping (to an account
 * the person has, or a new manual account), both sides of a transfer between two imported accounts
 * are written and linked by transfer matching, and its categories map to the household's by name
 * or by the person's choice, the rest staying uncategorised.
 */
describe('staged YNAB import', () => {
  const db = useTestDatabase();
  let household: Household;

  beforeEach(async () => {
    learning.failAfterWrites = false;
    const em = db.em();
    household = await seedHousehold(em);
    for (const name of ['DEPOSIT', 'PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    await em.flush();
  });

  const ownerScope = () => ({ appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey });

  function setup() {
    const ctx = ynabStorage();
    const service = () => new TransactionImportService(DI.em.fork(), { enqueue: ctx.enqueue, storage: ctx.storage });
    const runLastJob = () => {
      const job = ctx.sent.at(-1);
      if (!job) throw new Error('no job queued');
      return service().run(job.data.correlationId, `job-${ctx.sent.length}`, job.data.mode);
    };
    return { ...ctx, runLastJob, service };
  }

  async function staged(ctx: ReturnType<typeof setup>, content: string, format: 'statement' | 'ynab' = 'ynab') {
    const key = ctx.upload(household.account, content);
    const created = await ctx.service().create(ownerScope(), { accountId: household.account.accountKey, fileName: 'My Budget as of 2026-02-04 - Register.csv', format, key });
    await ctx.runLastJob();
    return ctx.service().get(ownerScope(), created.id, { pageSize: 200 });
  }

  async function commitAndRun(ctx: ReturnType<typeof setup>, id: string) {
    await ctx.service().commit(ownerScope(), id);
    return ctx.runLastJob();
  }

  async function storedTransactions(account: Account) {
    const rows = await db.em().find(Transaction, { accountKey: account }, { filters: false, orderBy: { transactionDate: 'ASC', transactionKey: 'ASC' }, populate: ['transactionMerchantKey', 'transactionTypeKey'] });
    const categories = await db.em().find(AppuserTransactionCategory, { transactionKey: { transactionKey: { $in: rows.map((row) => row.transactionKey) } } }, { populate: ['categoryKey'] });
    const categoryOf = new Map(categories.map((assignment) => [assignment.transactionKey.transactionKey, assignment.categoryKey.name]));
    return rows.map((row) => ({
      amount: row.settlementAmount,
      category: categoryOf.get(row.transactionKey) ?? null,
      counterpart: row.transferCounterpartKey?.transactionKey ?? null,
      date: row.transactionDate?.toISOString().slice(0, 10),
      key: row.transactionKey,
      merchant: row.transactionMerchantKey?.name,
      type: row.transactionTypeKey?.name,
    }));
  }

  const accountNamed = (name: string) => db.em().findOneOrFail(Account, { accountName: name, tenantKey: household.tenant }, { filters: false, populate: ['currencyKey'] });

  /** Checking and Savings with a transfer between them, a card, three categories and an income row. */
  const budget = () =>
    ynabFile('web', [
      { account: 'Checking', category: ['Everyday Expenses', 'Groceries'], date: '01/15/2026', memo: 'Weekly shop', outflow: '$42.50', payee: 'Corner Grocer' },
      { account: 'Checking', category: ['Inflow', 'Ready to Assign'], date: '01/31/2026', inflow: '$1,500.00', payee: 'Example Employer' },
      { account: 'Checking', date: '02/03/2026', outflow: '$400.00', payee: 'Transfer : Savings' },
      { account: 'Checking', category: ['Bills', 'Electricity'], date: '01/25/2026', outflow: '$1,234.56', payee: 'City Power' },
      { account: 'Savings', category: ['Inflow', 'Ready to Assign'], date: '01/01/2026', inflow: '$2,000.00', payee: 'Starting Balance' },
      { account: 'Savings', date: '02/03/2026', inflow: '$400.00', payee: 'Transfer : Checking' },
      { account: 'Credit Card', category: ['Fun', 'Dining Out'], date: '01/20/2026', outflow: '$18.75', payee: 'Main Street Cafe' },
    ]);

  it('reads a YNAB export uploaded as a statement with the YNAB reader, and keeps the file name', async () => {
    const ctx = setup();

    const view = await staged(ctx, budget(), 'statement');

    expect(view.session.format).toBe('ynab');
    expect(view.session.fileName).toBe('My Budget as of 2026-02-04 - Register.csv');
    expect(view.session.counts).toMatchObject({ invalid: 0, new: 7 });
  });

  it('explains why a register with conflicting number formats cannot be imported', async () => {
    const ctx = setup();
    const file = ynabFile('web', [
      { account: 'Checking', date: '01/15/2026', inflow: '1,234,567', payee: 'Opening balance' },
      { account: 'Checking', date: '01/16/2026', outflow: '0,50', payee: 'Coffee' },
    ]);

    const view = await staged(ctx, file, 'statement');

    expect(view.session).toMatchObject({ errorCode: 'mixed_number_formats', format: 'ynab', status: 'failed' });
    expect(view.rows.items).toHaveLength(0);
    await expect(ctx.service().commit(ownerScope(), view.session.id)).rejects.toBeInstanceOf(ConflictError);
  });

  it('marks malformed amounts unreadable and imports the valid rows', async () => {
    const ctx = setup();
    const file = ynabFile('web', [
      { account: 'Checking', date: '01/15/2026', outflow: '1,234,56', payee: 'Malformed' },
      { account: 'Checking', date: '01/16/2026', outflow: '12.50', payee: 'Coffee' },
    ]);

    const view = await staged(ctx, file);
    expect(view.session.counts).toMatchObject({ invalid: 1, new: 1 });
    expect(view.rows.items).toContainEqual(expect.objectContaining({ error: 'Unreadable amount', sourceRow: 2 }));
    await ctx.service().setAccountMapping(ownerScope(), view.session.id, { Checking: household.account.accountKey });
    await commitAndRun(ctx, view.session.id);

    expect(await storedTransactions(household.account)).toEqual([expect.objectContaining({ amount: -12.5, merchant: 'Coffee' })]);
  });

  it('lists every YNAB account for mapping, suggesting the account of the same name', async () => {
    const ctx = setup();
    const checking = await addAccount(db.em(), household, { name: 'CHECKING' });

    const view = await staged(ctx, budget());

    expect(view.session.status).toBe('needs_mapping');
    expect(view.session.sourceAccounts).toEqual([
      { label: 'Checking', rowCount: 4, suggestedAccountId: checking.accountKey },
      { label: 'Savings', rowCount: 2 },
      { label: 'Credit Card', rowCount: 1 },
    ]);
    await expect(ctx.service().commit(ownerScope(), view.session.id)).rejects.toBeInstanceOf(ConflictError);
  });

  it('creates a manual account for each YNAB account the person asks, opening at the balance the file ends on', async () => {
    const ctx = setup();
    const view = await staged(ctx, budget());

    const mapped = await ctx.service().setAccountMapping(ownerScope(), view.session.id, { Checking: household.account.accountKey }, { create: ['Savings', 'Credit Card'] });

    expect(mapped.status).toBe('ready');
    const savings = await accountNamed('Savings');
    const card = await accountNamed('Credit Card');
    expect(mapped.accountMapping).toEqual({ 'Checking': household.account.accountKey, 'Credit Card': card.accountKey, 'Savings': savings.accountKey });
    for (const account of [savings, card]) {
      expect(account.accountOwnerAppuserKey?.appuserKey).toBe(household.appuser.appuserKey);
      expect(account.currencyKey.code).toBe('EUR');
      expect(account.enableBankingConnectionKey ?? null).toBeNull();
    }
    expect([savings.balance, card.balance].map(Number)).toEqual([2400, -18.75]);

    await commitAndRun(ctx, view.session.id);

    expect((await storedTransactions(card)).map((row) => ({ amount: row.amount, merchant: row.merchant, type: row.type }))).toEqual([{ amount: -18.75, merchant: 'Main Street Cafe', type: 'PAYMENT' }]);
    const reloaded = await db.em().findOneOrFail(Account, { accountKey: savings.accountKey }, { filters: false });
    expect(Number(reloaded.balance)).toBe(2400);
    expect(Number(reloaded.openingBalance)).toBe(0);
  });

  it('preserves four decimals in new account balances and opens them at zero', async () => {
    const ctx = setup();
    const file = ynabFile('web', [
      { account: 'Savings', date: '01/15/2026', inflow: '12.3456', payee: 'Deposit' },
      { account: 'Savings', date: '01/16/2026', outflow: '2.3451', payee: 'Fee' },
      { account: 'Card', date: '01/15/2026', outflow: '4.7501', payee: 'Purchase' },
    ]);
    const view = await staged(ctx, file);

    await ctx.service().setAccountMapping(ownerScope(), view.session.id, {}, { create: ['Savings', 'Card'] });
    const readBalance = async (name: string) => {
      const account = await accountNamed(name);
      return { balance: Number(account.balance), openingBalance: Number(account.openingBalance) };
    };

    expect(await readBalance('Savings')).toEqual({ balance: 10.0005, openingBalance: 0 });
    expect(await readBalance('Card')).toEqual({ balance: -4.7501, openingBalance: 0 });

    await commitAndRun(ctx, view.session.id);

    expect(await readBalance('Savings')).toEqual({ balance: 10.0005, openingBalance: 0 });
    expect(await readBalance('Card')).toEqual({ balance: -4.7501, openingBalance: 0 });
  });

  it('refuses to create an account for a label the file does not have, or one already mapped', async () => {
    const ctx = setup();
    const view = await staged(ctx, budget());

    await expect(ctx.service().setAccountMapping(ownerScope(), view.session.id, {}, { create: ['Brokerage'] })).rejects.toBeInstanceOf(BadRequestError);
    await expect(ctx.service().setAccountMapping(ownerScope(), view.session.id, { Savings: household.account.accountKey }, { create: ['Savings'] })).rejects.toBeInstanceOf(BadRequestError);
    expect(await db.em().count(Account, { tenantKey: household.tenant }, { filters: false })).toBe(1);
  });

  it('writes both sides of a transfer between two imported accounts, and transfer matching links them', async () => {
    const ctx = setup();
    const view = await staged(ctx, budget());
    await ctx.service().setAccountMapping(ownerScope(), view.session.id, { Checking: household.account.accountKey }, { create: ['Savings', 'Credit Card'] });

    await commitAndRun(ctx, view.session.id);

    const checking = await storedTransactions(household.account);
    const savings = await storedTransactions(await accountNamed('Savings'));
    const out = checking.find((row) => row.amount === -400)!;
    const into = savings.find((row) => row.amount === 400)!;
    expect({ counterpart: out.counterpart, type: out.type }).toEqual({ counterpart: into.key, type: 'TRANSFER_OUT' });
    expect({ counterpart: into.counterpart, type: into.type }).toEqual({ counterpart: out.key, type: 'TRANSFER_IN' });
  });

  it('maps categories by name, takes the person\'s choices, and leaves the rest and Ready to Assign uncategorised income', async () => {
    const ctx = setup();
    const groceries = await addCategory(db.em(), household, 'Groceries');
    const utilities = await addCategory(db.em(), household, 'Utilities');
    await addCategory(db.em(), household, 'Dining out');
    const view = await staged(ctx, budget());

    expect(view.session.sourceCategories).toEqual([
      { group: 'Everyday Expenses', label: 'Everyday Expenses: Groceries', name: 'Groceries', rowCount: 1, suggestedCategoryId: groceries.categoryKey },
      { group: 'Bills', label: 'Bills: Electricity', name: 'Electricity', rowCount: 1 },
      { group: 'Fun', label: 'Fun: Dining Out', name: 'Dining Out', rowCount: 1, suggestedCategoryId: expect.any(Number) },
    ]);

    // Electricity is the person's to choose; Dining Out they leave uncategorised although it matched.
    const mapped = await ctx.service().setCategoryMapping(ownerScope(), view.session.id, { 'Bills: Electricity': utilities.categoryKey, 'Fun: Dining Out': null });
    expect(mapped.categoryMapping).toEqual({ 'Bills: Electricity': utilities.categoryKey, 'Fun: Dining Out': null });
    await ctx.service().setAccountMapping(ownerScope(), view.session.id, { Checking: household.account.accountKey }, { create: ['Savings', 'Credit Card'] });
    await commitAndRun(ctx, view.session.id);

    expect((await storedTransactions(household.account)).map((row) => ({ amount: row.amount, category: row.category, type: row.type }))).toEqual([
      { amount: -42.5, category: 'Groceries', type: 'PAYMENT' },
      { amount: -1234.56, category: 'Utilities', type: 'PAYMENT' },
      { amount: 1500, category: null, type: 'DEPOSIT' },
      { amount: -400, category: null, type: 'TRANSFER_OUT' },
    ]);
    expect((await storedTransactions(await accountNamed('Credit Card'))).map((row) => row.category)).toEqual([null]);
  });

  it('treats a mapped category as the person\'s choice: the row is reviewed, its history says so, and its merchant learns the category', async () => {
    const ctx = setup();
    const groceries = await addCategory(db.em(), household, 'Groceries', undefined, household.appuser);
    const utilities = await addCategory(db.em(), household, 'Utilities', undefined, household.appuser);
    const view = await staged(ctx, budget());
    // The web's mapping step saves every label it shows, the suggested ones too.
    await ctx.service().setCategoryMapping(ownerScope(), view.session.id, { 'Bills: Electricity': utilities.categoryKey, 'Everyday Expenses: Groceries': groceries.categoryKey, 'Fun: Dining Out': null });
    await ctx.service().setAccountMapping(ownerScope(), view.session.id, { Checking: household.account.accountKey }, { create: ['Savings', 'Credit Card'] });

    await commitAndRun(ctx, view.session.id);

    const rows = await storedTransactions(household.account);
    const categorized = rows.filter((row) => row.category !== null);
    expect(categorized.map((row) => row.category)).toEqual(['Groceries', 'Utilities']);
    const stored = await db.em().find(Transaction, { transactionKey: { $in: categorized.map((row) => row.key) } }, { filters: false });
    // Nothing the person already put in a category waits in the review inbox.
    expect(stored.map((row) => row.reviewed)).toEqual([true, true]);
    const history = await db.em().find(TransactionAuditLog, { eventType: TransactionAuditEventType.CATEGORIZED, transactionKey: { transactionKey: { $in: categorized.map((row) => row.key) } } }, { filters: false, orderBy: { transactionKey: 'ASC' } });
    expect(history.map((entry) => ({ actor: entry.actorAppuserKey?.appuserKey, changes: entry.changes }))).toEqual([
      { actor: household.appuser.appuserKey, changes: { categoryKey: { from: null, to: groceries.categoryKey }, reviewed: { from: false, to: true } } },
      { actor: household.appuser.appuserKey, changes: { categoryKey: { from: null, to: utilities.categoryKey }, reviewed: { from: false, to: true } } },
    ]);
    const learned = await db.em().find(AppuserMerchantCategory, { appuserKey: household.appuser, deletedAt: null }, { filters: false, populate: ['categoryKey', 'transactionMerchantKey'] });
    expect(learned.map((mapping) => [mapping.transactionMerchantKey.name, mapping.categoryKey.name]).sort()).toEqual([['City Power', 'Utilities'], ['Corner Grocer', 'Groceries']]);
  });

  /** Stage `file` into the household's account, map its categories as `mapping`, and import it. */
  async function importMapped(file: string, mapping?: Record<string, null | number>) {
    const ctx = setup();
    const view = await staged(ctx, file);
    if (mapping) await ctx.service().setCategoryMapping(ownerScope(), view.session.id, mapping);
    await ctx.service().setAccountMapping(ownerScope(), view.session.id, { Checking: household.account.accountKey });
    await commitAndRun(ctx, view.session.id);
    const stored = await db.em().find(Transaction, { accountKey: household.account }, { filters: false, orderBy: { transactionDate: 'ASC' } });
    const rows = await storedTransactions(household.account);
    const byKey = new Map(rows.map((row) => [row.key, row]));
    return stored.map((transaction) => ({ category: byKey.get(transaction.transactionKey)?.category ?? null, date: byKey.get(transaction.transactionKey)?.date, reviewed: transaction.reviewed }));
  }

  const learnedFor = async (merchant: string) => {
    const learned = await db.em().find(AppuserMerchantCategory, { appuserKey: household.appuser, deletedAt: null, transactionMerchantKey: { name: merchant } }, { filters: false, populate: ['categoryKey'] });
    return learned.map((mapping) => mapping.categoryKey.name);
  };

  const votesFor = async (merchant: string) => {
    const stats = await db.em().find(TransactionCategoryStats, { appuserKey: household.appuser, transactionMerchantKey: { name: merchant } }, { filters: false, populate: ['categoryKey'] });
    return Object.fromEntries(stats.map((stat) => [stat.categoryKey.name, stat.count]));
  };

  it('leaves a row the person mapped to no category uncategorized and in the inbox, though a mapped row shares its merchant', async () => {
    // Created by the person, so learned categorization could assign it.
    const groceries = await addCategory(db.em(), household, 'Groceries', undefined, household.appuser);
    const file = ynabFile('web', [
      { account: 'Checking', category: ['Everyday Expenses', 'Groceries'], date: '01/15/2026', outflow: '$30.00', payee: 'Mega Store' },
      { account: 'Checking', category: ['Fun', 'Gifts'], date: '01/25/2026', outflow: '$25.00', payee: 'Mega Store' },
    ]);

    const rows = await importMapped(file, { 'Everyday Expenses: Groceries': groceries.categoryKey, 'Fun: Gifts': null });

    expect(rows).toEqual([
      { category: 'Groceries', date: '2026-01-15', reviewed: true },
      { category: null, date: '2026-01-25', reviewed: false },
    ]);
    // The import still teaches the merchant, for the rows that arrive after it.
    expect(await learnedFor('Mega Store')).toEqual(['Groceries']);
  });

  it('teaches each merchant the category of its most recent row, and counts every row once', async () => {
    const groceries = await addCategory(db.em(), household, 'Groceries', undefined, household.appuser);
    const homeware = await addCategory(db.em(), household, 'Homeware', undefined, household.appuser);
    // The newest row is first in the file, so the file's order alone would end on Groceries.
    const file = ynabFile('web', [
      { account: 'Checking', category: ['Home', 'Homeware'], date: '01/20/2026', outflow: '$40.00', payee: 'Mega Store' },
      { account: 'Checking', category: ['Everyday Expenses', 'Groceries'], date: '01/14/2026', outflow: '$30.00', payee: 'Mega Store' },
      { account: 'Checking', category: ['Everyday Expenses', 'Groceries'], date: '01/16/2026', outflow: '$20.00', payee: 'Mega Store' },
    ]);

    await importMapped(file, { 'Everyday Expenses: Groceries': groceries.categoryKey, 'Home: Homeware': homeware.categoryKey });

    expect(await learnedFor('Mega Store')).toEqual(['Homeware']);
    expect(await votesFor('Mega Store')).toEqual({ Groceries: 2, Homeware: 1 });
  });

  it('still imports when learning the merchants fails, keeping none of what it learned', async () => {
    const groceries = await addCategory(db.em(), household, 'Groceries', undefined, household.appuser);
    learning.failAfterWrites = true;
    const file = ynabFile('web', [{ account: 'Checking', category: ['Everyday Expenses', 'Groceries'], date: '01/15/2026', outflow: '$30.00', payee: 'Mega Store' }]);

    const rows = await importMapped(file, { 'Everyday Expenses: Groceries': groceries.categoryKey });

    expect(rows).toEqual([{ category: 'Groceries', date: '2026-01-15', reviewed: true }]);
    expect(await learnedFor('Mega Store')).toEqual([]);
    expect(await votesFor('Mega Store')).toEqual({});
  });

  it('imports a category it only matched by name as a suggestion to approve: not reviewed, and nothing learned', async () => {
    await addCategory(db.em(), household, 'Groceries');
    const file = ynabFile('web', [{ account: 'Checking', category: ['Everyday Expenses', 'Groceries'], date: '01/15/2026', outflow: '$30.00', payee: 'Mega Store' }]);

    // Committed without the mapping step, as a one-step import is.
    const rows = await importMapped(file);

    expect(rows).toEqual([{ category: 'Groceries', date: '2026-01-15', reviewed: false }]);
    expect(await learnedFor('Mega Store')).toEqual([]);
    expect(await votesFor('Mega Store')).toEqual({});
  });

  it('suggests a system category by its stored name, accents and case aside', async () => {
    const ctx = setup();
    const parent = db.em().create(Category, { bgColor: '#000', isSystemCategory: true, name: 'HOUSING', textColor: '#fff' }, { partial: true });
    const rent = db.em().create(Category, { bgColor: '#000', isSystemCategory: true, name: 'RENT_MORTGAGE', parentCategory: parent, textColor: '#fff' }, { partial: true });
    await db.em().persist([parent, rent]).flush();
    const file = ynabFile('web', [{ account: 'Checking', category: ['Bills', 'Rént Mortgage'], date: '2026-01-02', outflow: '900.00', payee: 'Landlord' }]);

    const view = await staged(ctx, file);

    expect(view.session.sourceCategories[0]?.suggestedCategoryId).toBe(rent.categoryKey);
  });

  it('refuses a category of another household, and a label the file does not have', async () => {
    const ctx = setup();
    const neighbour = await seedHousehold(db.em());
    const theirs = await addCategory(db.em(), neighbour, 'Groceries');
    const view = await staged(ctx, budget());

    await expect(ctx.service().setCategoryMapping(ownerScope(), view.session.id, { 'Everyday Expenses: Groceries': theirs.categoryKey })).rejects.toBeInstanceOf(NotFoundError);
    await expect(ctx.service().setCategoryMapping(ownerScope(), view.session.id, { 'Taxes: Income Tax': null })).rejects.toBeInstanceOf(BadRequestError);
  });

  it('is the starter\'s alone: their partner and another household cannot map its accounts or categories', async () => {
    const ctx = setup();
    const partner = await addPartner(db.em(), household);
    const neighbour = await seedHousehold(db.em());
    const view = await staged(ctx, budget());

    for (const scope of [{ appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey }, { appuserKey: neighbour.appuser.appuserKey, tenantKey: neighbour.tenant.tenantKey }]) {
      await expect(ctx.service().setAccountMapping(scope, view.session.id, {}, { create: ['Savings'] })).rejects.toBeInstanceOf(NotFoundError);
      await expect(ctx.service().setCategoryMapping(scope, view.session.id, { 'Fun: Dining Out': null })).rejects.toBeInstanceOf(NotFoundError);
    }
    expect(await db.em().count(Account, { accountName: 'Savings' }, { filters: false })).toBe(0);
  });

  it('marks every row of a re-imported export as a duplicate', async () => {
    const ctx = setup();
    const savings = await addAccount(db.em(), household, { name: 'Savings' });
    const card = await addAccount(db.em(), household, { name: 'Credit Card' });
    const mapping = { 'Checking': household.account.accountKey, 'Credit Card': card.accountKey, 'Savings': savings.accountKey };

    const first = await staged(ctx, budget());
    await ctx.service().setAccountMapping(ownerScope(), first.session.id, mapping);
    await commitAndRun(ctx, first.session.id);

    const second = await staged(ctx, budget());
    await ctx.service().setAccountMapping(ownerScope(), second.session.id, mapping);
    const view = await ctx.service().get(ownerScope(), second.session.id, {});
    expect(view.session.counts).toMatchObject({ duplicate: 7, new: 0 });
  });

  it('imports a one-account export in one step into the account it was started on, with its categories', async () => {
    const ctx = setup();
    const groceries = await addCategory(db.em(), household, 'Groceries');
    const file = ynabFile('web', [
      { account: 'Checking', category: ['Everyday Expenses', 'Groceries'], date: '01/15/2026', outflow: '$42.50', payee: 'Corner Grocer' },
      { account: 'Checking', category: ['Inflow', 'Ready to Assign'], date: '01/31/2026', inflow: '$1,500.00', payee: 'Example Employer' },
    ]);
    const key = ctx.upload(household.account, file);

    const created = await ctx.service().create(ownerScope(), { accountId: household.account.accountKey, autoCommit: true, format: 'ynab', key });
    await ctx.runLastJob();

    expect((await ctx.service().get(ownerScope(), created.id, {})).session.status).toBe('succeeded');
    expect((await storedTransactions(household.account)).map((row) => ({ amount: row.amount, category: row.category }))).toEqual([
      { amount: -42.5, category: groceries.name },
      { amount: 1500, category: null },
    ]);
  });

  it('asks for the date order of a YNAB 4 export whose dates are all ambiguous, and reads it again with the choice', async () => {
    const ctx = setup();
    const file = ynabFile('ynab4', [
      { account: 'Conta à ordem', category: ['Despesas diárias', 'Supermercado'], date: '01/02/2026', outflow: '10,00 €', payee: 'Mercearia' },
      { account: 'Conta à ordem', date: '03/04/2026', inflow: '1.200,00 €', payee: 'Entidade Patronal' },
    ]);

    const view = await staged(ctx, file);
    expect(view.session.warnings).toContainEqual(expect.objectContaining({ code: 'date_order_ambiguous' }));
    expect(view.rows.items.map((row) => [row.normalized?.date.slice(0, 10), row.normalized?.amount])).toEqual([['2026-02-01', -10], ['2026-04-03', 1200]]);

    await ctx.service().parse(ownerScope(), view.session.id, { options: { dateOrder: 'month-first' } });
    await ctx.runLastJob();

    const reread = await ctx.service().get(ownerScope(), view.session.id, {});
    expect(reread.session.warnings).toEqual([]);
    expect(reread.rows.items.map((row) => row.normalized?.date.slice(0, 10))).toEqual(['2026-01-02', '2026-03-04']);
  });
});
