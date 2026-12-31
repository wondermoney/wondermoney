import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/assistant/assistant-audit.service', () => ({ AssistantAuditService: { log: vi.fn() } }));

import { addAccount, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Category } from '@entity/Category';
import { Tag } from '@entity/Tag';
import type { Transaction } from '@entity/Transaction';
import { TransactionTag } from '@entity/TransactionTag';
import { InsightsService } from '@service/insights/insights.service';
import { listTransactions } from '@service/transaction/transaction-list.service';
import { reportFiltersSchema } from '@validators/reports';

import { round2 } from '../csv';
import type { ReportServiceInput } from '../report-filters';
import { SpendingVsNormalReportService } from '../spendingVsNormal.service';

/*
 * At the layer that adds the money up: the report's top-level rows are the same figures the home
 * insight carries for the same month, because both run #108's comparison. A refund nets against
 * its category, a transfer is not spending, and a category with no baseline is neutral.
 */
describe('spending vs normal agrees with the insight it explains', () => {
  const db = useTestDatabase();
  let sequence = 0;
  const NOW = new Date('2026-11-10T18:00:00Z');
  const TIME_ZONE = 'Europe/Lisbon';

  async function seed() {
    const em = db.em();
    const household = await seedHousehold(em);
    const category = (name: string, parentCategory?: Category) =>
      em.create(Category, { appuserKey: household.appuser, bgColor: '#000', name, parentCategory, tenantKey: household.tenant, textColor: '#fff' }, { partial: true });
    const categories = {
      coffee: category('Coffee', category('Treats')),
      food: category('Food'),
      groceries: category('Groceries'),
      rent: category('Rent', category('Home')),
      restaurants: category('Restaurants'),
    };
    categories.groceries.parentCategory = categories.food;
    categories.restaurants.parentCategory = categories.food;
    await em.flush();

    const book = (input: { amount: number; category: Category; date: string }) =>
      addTransaction(em, household, {
        amount: input.amount,
        category: input.category,
        date: new Date(input.date),
        enableBankingTransactionId: `eb-${++sequence}`,
        status: 'BOOKED',
      });

    // Three full baseline months, then November: groceries run hot, rent is steady, coffee's
    // baseline is too small to carry a percentage, and restaurants are new this month.
    for (const month of ['08', '09', '10']) {
      await book({ amount: -100, category: categories.groceries, date: `2026-${month}-05T12:00:00Z` });
      await book({ amount: -300, category: categories.rent, date: `2026-${month}-05T12:00:00Z` });
      await book({ amount: -10, category: categories.coffee, date: `2026-${month}-05T12:00:00Z` });
    }
    await book({ amount: -150, category: categories.groceries, date: '2026-11-05T12:00:00Z' });
    await book({ amount: -50, category: categories.restaurants, date: '2026-11-06T12:00:00Z' });
    await book({ amount: -300, category: categories.rent, date: '2026-11-02T12:00:00Z' });
    await book({ amount: -30, category: categories.coffee, date: '2026-11-03T12:00:00Z' });
    return { household };
  }

  const input = (household: Household): ReportServiceInput => ({
    filters: reportFiltersSchema.parse({ timezone: TIME_ZONE }),
    tenant: household.tenant,
    user: household.appuser,
  });

  it("reports the insight's current and baseline amounts for the same month", async () => {
    const { household } = await seed();

    const report = (await new SpendingVsNormalReportService(undefined, () => NOW).getReport(input(household), '2026-11')).data;
    const { insights } = await new InsightsService(undefined, () => NOW).getInsights({
      appuserKey: household.appuser.appuserKey,
      currency: 'EUR',
      month: '2026-11',
      now: NOW,
      tenantKey: household.tenant.tenantKey,
    });
    const spending = insights.filter((insight) => insight.type === 'spending_vs_normal');

    expect(spending.length).toBeGreaterThan(0);
    for (const insight of spending) {
      const row = report.rows.find((candidate) => candidate.parentKey === null && candidate.categoryKey === String(insight.facts.categoryKey));
      expect(row).toBeDefined();
      // The report rounds money to the cent, like every report endpoint; the insight keeps the
      // stored amount's four decimals.
      expect(row?.total).toBe(round2(Number(insight.facts.currentAmount)));
      expect(row?.normal).toBe(round2(Number(insight.facts.baselineAmount)));
    }
  });

  it('breaks a top-level category into its subcategories, neutral where there is no baseline', async () => {
    const { household } = await seed();

    const { data } = await new SpendingVsNormalReportService(undefined, () => NOW).getReport(input(household), '2026-11');
    const food = data.rows.find((row) => row.name === 'Food' && row.parentKey === null);
    const groceries = data.rows.find((row) => row.name === 'Groceries');
    const restaurants = data.rows.find((row) => row.name === 'Restaurants');

    expect(food).toMatchObject({ normal: 100, ratio: 2, total: 200 });
    expect(groceries).toMatchObject({ normal: 100, parentKey: food?.categoryKey, ratio: 1.5, total: 150 });
    // New this month: a spend tile with no baseline, shown neutral rather than "above normal".
    expect(restaurants).toMatchObject({ normal: null, parentKey: food?.categoryKey, ratio: null, total: 50 });
  });

  it('never counts another household’s spending', async () => {
    const { household } = await seed();
    const other = await seedHousehold(db.em());
    const otherCategory = db.em().create(Category, { appuserKey: other.appuser, bgColor: '#000', name: 'Other household', tenantKey: other.tenant, textColor: '#fff' }, { partial: true });
    await db.em().flush();
    await addTransaction(db.em(), other, {
      amount: -900,
      category: otherCategory,
      date: new Date('2026-11-04T12:00:00Z'),
      enableBankingTransactionId: `eb-${++sequence}`,
      status: 'BOOKED',
    });

    const { data } = await new SpendingVsNormalReportService(undefined, () => NOW).getReport(input(household), '2026-11');

    expect(data.rows.map((row) => row.name)).not.toContain('Other household');
    expect(data.rows.find((row) => row.name === 'Food' && row.parentKey === null)?.total).toBe(200);
  });

  it('counts a partner’s spending on an account the viewer sees, never on their private one', async () => {
    const { household } = await seed();
    const partner = await addPartner(db.em(), household);
    const partnerAccount = await addAccount(db.em(), household, { name: 'Partner account', owner: partner });
    const partnerPrivate = await addAccount(db.em(), household, { isPrivate: true, name: 'Partner only', owner: partner });
    const food = db.em().create(Category, { appuserKey: household.appuser, bgColor: '#000', name: 'Food', tenantKey: household.tenant, textColor: '#fff' }, { partial: true });
    await db.em().flush();
    const groceries = db.em().create(Category, { appuserKey: household.appuser, bgColor: '#000', name: 'Groceries', parentCategory: food, tenantKey: household.tenant, textColor: '#fff' }, { partial: true });
    await db.em().flush();
    for (const [account, amount] of [[partnerAccount, -700], [partnerPrivate, -300]] as const) {
      await addTransaction(db.em(), household, {
        account,
        amount,
        appuser: partner,
        category: groceries,
        date: new Date('2026-11-04T12:00:00Z'),
        enableBankingTransactionId: `eb-${++sequence}`,
        status: 'BOOKED',
      });
    }

    const { data } = await new SpendingVsNormalReportService(undefined, () => NOW).getReport(input(household), '2026-11');

    // Every account the viewer sees, as Spending by category reads them: the shared 700, not the private 300.
    expect(data.rows.find((row) => row.categoryKey === String(food.categoryKey))?.total).toBe(700);
  });

  it('counts only what carries one of the chosen tags, this month and in the normal it is compared with', async () => {
    const { household } = await seed();
    const { groceries, holiday, rows, work } = await seedTagged(household);

    const { data } = await reportFor(household, [holiday, work]);

    // 60 + 20 of November's 80 + 40, each once however many of the tags it carries; the normal is
    // the tagged 30 of each month. The complete baseline is still read from every row.
    expect(data.rows).toEqual([
      expect.objectContaining({ categoryKey: String(groceries.parentCategory?.categoryKey), normal: 30, total: 80 }),
      expect.objectContaining({ categoryKey: String(groceries.categoryKey), normal: 30, total: 80 }),
    ]);

    // The list a figure opens (`spendingVsNormalScope`) holds the same rows and adds up to the figure.
    const list = await listTransactions({
      filters: {
        categoryKeys: { includeUncategorized: false, keys: [groceries.categoryKey] },
        excludeNonSpending: true,
        excludeTransfers: true,
        fromDate: new Date('2026-11-01T00:00:00.000Z'),
        statuses: [],
        tagKeys: [holiday.tagKey, work.tagKey],
        timeZone: TIME_ZONE,
        toDate: NOW,
      },
      householdRole: HouseholdRole.OWNER,
      limit: 50,
      scope: 'all-accounts',
      tenantKey: household.tenant.tenantKey,
      viewerAppuserKey: household.appuser.appuserKey,
    });
    expect(new Set(list.transactions.map((row) => row.transactionKey))).toEqual(new Set([rows.both.transactionKey, rows.work.transactionKey]));
    expect(list.totalAmount).toBe(-80);
  });

  it('keeps the normal when a month has no spending with the tag', async () => {
    const { household } = await seed();
    const { late } = await seedTagged(household);

    const { data } = await reportFor(household, [late]);

    // Only October carries it: 45 over three complete months.
    expect(data.rows).toEqual([
      expect.objectContaining({ normal: 15, total: 40 }),
      expect.objectContaining({ normal: 15, total: 40 }),
    ]);
  });

  it('finds nothing by another household’s tag', async () => {
    const { household } = await seed();
    const { rows } = await seedTagged(household);
    const other = await seedHousehold(db.em());
    const { holiday: theirs } = await seedTagged(other);
    // A link of the other household's on this one's transaction: the app writes none, and it must not count.
    await link(rows.work, theirs, other);

    expect((await reportFor(household, [theirs])).data.rows).toEqual([]);
    expect((await reportFor(other, [theirs])).data.rows.map((row) => row.total)).toEqual([60, 60]);
  });

  it('leaves out a tagged row on another member’s private account', async () => {
    const { household } = await seed();
    const { groceries, holiday } = await seedTagged(household);
    const partner = await addPartner(db.em(), household);
    const shared = await addAccount(db.em(), household, { name: 'Partner account', owner: partner });
    const secret = await addAccount(db.em(), household, { isPrivate: true, name: 'Partner only', owner: partner });
    for (const [account, amount] of [[shared, -7], [secret, -500]] as const) {
      const transaction = await addTransaction(db.em(), household, { account, amount, appuser: partner, category: groceries, date: new Date('2026-11-07T12:00:00Z'), enableBankingTransactionId: `eb-${++sequence}`, status: 'BOOKED' });
      await link(transaction, holiday, household);
    }

    // The viewer's 60 and the partner's 7 on the account both see, not the private 500.
    expect((await reportFor(household, [holiday])).data.rows.map((row) => row.total)).toEqual([67, 67]);
  });

  async function link(transaction: Transaction, tag: Tag, household: Household) {
    const em = db.em();
    em.create(TransactionTag, { tagKey: tag, tenantKey: household.tenant, transactionKey: transaction }, { partial: true });
    await em.flush();
  }

  function reportFor(household: Household, tags: Tag[]) {
    const filters = reportFiltersSchema.parse({ tagKeys: tags.map((tag) => String(tag.tagKey)), timezone: TIME_ZONE });
    return new SpendingVsNormalReportService(undefined, () => NOW).getReport({ ...input(household), filters }, '2026-11');
  }

  /** Groceries of its own with tags on some rows: 30 a month before, then 60 with two tags, 20 with one, 40 with a third. */
  async function seedTagged(household: Household) {
    const em = db.em();
    const category = (name: string, parentCategory?: Category) =>
      em.create(Category, { appuserKey: household.appuser, bgColor: '#000', name, parentCategory, tenantKey: household.tenant, textColor: '#fff' }, { partial: true });
    const groceries = category('Tagged groceries', category('Tagged food'));
    const tag = (name: string) => em.create(Tag, { color: '#94a3b8', createdByAppuserKey: household.appuser, name, tenantKey: household.tenant }, { partial: true });
    const [holiday, work, late] = [tag('Holiday'), tag('Work'), tag('Late')];
    await em.flush();
    const book = async (amount: number, date: string, tags: Tag[]): Promise<Transaction> => {
      const transaction = await addTransaction(em, household, { amount, category: groceries, date: new Date(date), enableBankingTransactionId: `eb-${++sequence}`, status: 'BOOKED' });
      for (const tagKey of tags) em.create(TransactionTag, { tagKey, tenantKey: household.tenant, transactionKey: transaction }, { partial: true });
      await em.flush();
      return transaction;
    };
    for (const month of ['08', '09', '10']) await book(-30, `2026-${month}-05T12:00:00Z`, [holiday]);
    await book(-45, '2026-10-06T12:00:00Z', [late]);
    const both = await book(-60, '2026-11-04T12:00:00Z', [holiday, work]);
    const single = await book(-20, '2026-11-05T12:00:00Z', [work]);
    await book(-40, '2026-11-06T12:00:00Z', [late]);
    return { groceries, holiday, late, rows: { both, work: single }, work };
  }
});
