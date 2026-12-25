import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { ExchangeRate } from '@entity/ExchangeRate';
import { getCashflowReport } from '@service/reports/cashflow.service';
import { getSpendingByCategoryReport } from '@service/reports/spendingByCategory.service';
import { SpendingVsNormalReportService } from '@service/reports/spendingVsNormal.service';
import { reportFiltersSchema } from '@validators/reports';

import { MikroOrmTenantAggregationRepository } from '../tenant-aggregation.repository';
import { TenantFinancialAggregationService } from '../tenant-financial-aggregation.service';

/*
 * Spending vs normal, the assistant's insights, the weekly and monthly emails, budget alerts and the
 * monthly story read a member's spending through one repository. It must count what the reports
 * count for that member: every row they can see, whoever made or categorized it, in any category
 * of the household, and never a hidden row or another member's private account.
 */
describe('the aggregation reads the household as the reports do', () => {
  const db = useTestDatabase();
  const at = (day: string) => new Date(`${day}T12:00:00.000Z`);
  const dateOnly = (day: string) => new Date(`${day}T00:00:00.000Z`);

  async function setup() {
    const em = db.em();
    const home = await seedHousehold(em);
    const me = home.appuser;
    const partner = await addPartner(em, home);
    const food = await addCategory(em, home, 'Food', undefined, me);
    const groceries = await addCategory(em, home, 'Groceries', food, me);
    // A household category another member created, and a top-level custom one with no parent.
    const dining = await addCategory(em, home, 'Dining', food, partner);
    const pets = await addCategory(em, home, 'Pets', undefined, partner);
    const partnerPrivate = await addAccount(em, home, { isPrivate: true, name: 'Partner only', owner: partner });

    // Three earlier months of the partner's groceries: the story's and the report's baseline.
    for (const day of ['2026-04-10', '2026-05-10', '2026-06-10']) {
      await addTransaction(em, home, { amount: -60, appuser: partner, category: groceries, date: at(day), status: 'BOOKED' });
    }
    await addTransaction(em, home, { amount: -100, category: groceries, date: at('2026-07-10'), status: 'BOOKED' });
    await addTransaction(em, home, { amount: -70, appuser: partner, category: groceries, date: at('2026-07-10'), status: 'BOOKED' });
    // A hidden duplicate never counts.
    await addTransaction(em, home, { amount: -200, category: groceries, date: at('2026-07-10'), hidden: true, status: 'BOOKED' });
    // My payment, categorized by my partner.
    const dinner = await addTransaction(em, home, { amount: -50, date: at('2026-07-10'), status: 'BOOKED' });
    em.create(AppuserTransactionCategory, { appuserKey: partner, categoryKey: dining, source: Source.USER, transactionKey: dinner }, { partial: true });
    await em.flush();
    await addTransaction(em, home, { amount: -20, appuser: partner, category: pets, date: at('2026-07-10'), status: 'BOOKED' });
    // The partner's private account, shared with nobody.
    await addTransaction(em, home, { account: partnerPrivate, amount: -999, appuser: partner, category: groceries, date: at('2026-07-10'), status: 'BOOKED' });

    // Another household's spending in a category of the same name.
    const other = await seedHousehold(em);
    const otherGroceries = await addCategory(em, other, 'Groceries', await addCategory(em, other, 'Food', undefined, other.appuser), other.appuser);
    await addTransaction(em, other, { amount: -555, category: otherGroceries, date: at('2026-07-10'), status: 'BOOKED' });

    return { food, groceries, home, me, partner, partnerPrivate };
  }

  const repository = () => new MikroOrmTenantAggregationRepository(db.em());
  const service = () => new TenantFinancialAggregationService(repository());
  const input = (home: Household, member: Appuser, scheduledFor: string) => ({ appuserKey: member.appuserKey, scheduledFor, tenantKey: home.tenant.tenantKey });

  async function spendingByCategory(home: Household, member: Appuser, range: { fromDate: string; timezone: string; toDate: string }) {
    const report = await getSpendingByCategoryReport({ filters: reportFiltersSchema.parse(range), tenant: home.tenant, user: member });
    return Object.fromEntries(report.data.filter((row) => row.name !== 'Uncategorized').map((row) => [row.name, row.totalAmount]));
  }

  async function spendingVsNormal(home: Household, member: Appuser, month: string, now: Date, timezone: string) {
    const report = await new SpendingVsNormalReportService(repository(), () => now).getReport({ filters: reportFiltersSchema.parse({ timezone }), tenant: home.tenant, user: member }, month);
    // Each category its spend landed in: the subcategory rows, and a top-level row with none.
    const rows = report.data.rows;
    return Object.fromEntries(rows.filter((row) => row.parentKey !== null || !rows.some((child) => child.parentKey === row.categoryKey)).map((row) => [row.name, row.total]));
  }

  it('agrees with spending by category for each member', async () => {
    const { home, me, partner } = await setup();
    const july = { fromDate: '2026-07-01T00:00:00.000Z', timezone: 'UTC', toDate: '2026-07-31T23:59:59.999Z' };

    for (const member of [me, partner]) {
      expect(await spendingVsNormal(home, member, '2026-07', at('2026-08-15'), 'UTC')).toEqual(await spendingByCategory(home, member, july));
    }
    // Mine: both members' groceries on the shared account, my dinner my partner categorized, their
    // pets; not the hidden 200 nor their private 999.
    expect(await spendingVsNormal(home, me, '2026-07', at('2026-08-15'), 'UTC')).toEqual({ Dining: 50, Groceries: 170, Pets: 20 });
    expect(await spendingVsNormal(home, partner, '2026-07', at('2026-08-15'), 'UTC')).toEqual({ Dining: 50, Groceries: 1169, Pets: 20 });
  });

  it('puts a bank booking in the month of its own date for a viewer west of UTC', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const groceries = await addCategory(em, home, 'Groceries', await addCategory(em, home, 'Food'));
    await addTransaction(em, home, { amount: -30, category: groceries, date: dateOnly('2026-08-01'), status: 'BOOKED' });
    await addTransaction(em, home, { amount: -40, category: groceries, date: dateOnly('2026-09-01'), status: 'BOOKED' });
    const zone = 'America/Sao_Paulo';
    const now = at('2026-09-20');

    expect(await spendingVsNormal(home, home.appuser, '2026-08', now, zone)).toEqual({ Groceries: 30 });
    expect(await spendingVsNormal(home, home.appuser, '2026-09', now, zone)).toEqual({ Groceries: 40 });
    expect(await spendingByCategory(home, home.appuser, { fromDate: '2026-08-01T03:00:00.000Z', timezone: zone, toDate: '2026-09-01T02:59:59.999Z' })).toEqual({ Groceries: 30 });
  });

  it('values a partner\'s spending in another currency in the viewer\'s, as the report does', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const usd = await currencyFor(em, 'USD');
    const partner = await addPartner(em, home, { currency: usd });
    const groceries = await addCategory(em, home, 'Groceries', await addCategory(em, home, 'Food'));
    const dollars = await addAccount(em, home, { currency: usd, name: 'Dollars', owner: partner });
    // Stored in the partner's currency; I keep my books in euros.
    await addTransaction(em, home, { account: dollars, amount: -50, appuser: partner, category: groceries, currency: usd, date: at('2026-07-10'), status: 'BOOKED' });
    em.create(ExchangeRate, { date: new Date('2026-07-01T00:00:00Z'), fromCurrency: usd, rate: 0.8, toCurrency: home.currency }, { partial: true });
    await em.flush();
    const july = { fromDate: '2026-07-01T00:00:00.000Z', timezone: 'UTC', toDate: '2026-07-31T23:59:59.999Z' };

    expect(await spendingVsNormal(home, home.appuser, '2026-07', at('2026-08-15'), 'UTC')).toEqual({ Groceries: 40 });
    expect(await spendingByCategory(home, home.appuser, july)).toEqual({ Groceries: 40 });
    expect(await service().aggregateMonthlyInsights(input(home, home.appuser, '2026-07-20T09:00:00Z'))).toMatchObject({ facts: { monthTotal: '40' } });
  });

  it('keeps a closed account\'s spending in the months it was used', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const groceries = await addCategory(em, home, 'Groceries', await addCategory(em, home, 'Food'));
    const travel = await addCategory(em, home, 'Flights', await addCategory(em, home, 'Travel'));
    for (const day of ['2026-03-10', '2026-04-10', '2026-05-10', '2026-06-10']) {
      await addTransaction(em, home, { amount: -100, category: groceries, date: at(day), status: 'BOOKED' });
    }
    // A card that spent 300 in June and was closed on 30 June.
    const card = await addAccount(em, home, { name: 'Card' });
    await addTransaction(em, home, { account: card, amount: -300, category: travel, date: at('2026-06-20'), status: 'BOOKED' });
    card.closed = true;
    await em.flush();

    expect(await spendingVsNormal(home, home.appuser, '2026-06', at('2026-07-15'), 'UTC')).toEqual({ Flights: 300, Groceries: 100 });
    expect(await service().aggregateMonthlyStory(input(home, home.appuser, '2026-07-01T09:00:00Z'))).toMatchObject({
      facts: { categoryDeltas: [expect.objectContaining({ displayName: 'Flights', subjectAmount: '300' }), expect.anything()], spendingSubject: '400' },
    });
    expect(await service().aggregateMonthlyInsights(input(home, home.appuser, '2026-06-25T09:00:00Z'))).toMatchObject({
      facts: { monthTotal: '400', topCategory: { amount: '300', displayName: 'Travel / Flights' } },
    });
  });

  it('reads a category of another household as no category', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const partner = await addPartner(em, home);
    const groceries = await addCategory(em, home, 'Groceries', await addCategory(em, home, 'Food'));
    const other = await seedHousehold(em);
    const theirs = await addCategory(em, other, 'Their groceries', await addCategory(em, other, 'Their food'));
    await addTransaction(em, home, { amount: -25, category: groceries, date: at('2026-07-10'), status: 'BOOKED' });
    // An assignment that points at the other household's category.
    await addTransaction(em, home, { amount: -80, category: theirs, date: at('2026-07-11'), status: 'BOOKED' });

    for (const member of [home.appuser, partner]) {
      expect(await spendingVsNormal(home, member, '2026-07', at('2026-08-15'), 'UTC')).toEqual({ Groceries: 25 });
      expect(await service().aggregateMonthlyInsights(input(home, member, '2026-07-20T09:00:00Z'))).toMatchObject({
        diagnostics: { uncategorizedTransactions: 1 },
        facts: { monthTotal: '25', topCategory: { displayName: 'Food / Groceries' } },
      });
    }
  });

  it('counts the household in the weekly and monthly emails', async () => {
    const { home, me, partner } = await setup();

    for (const [member, total] of [[me, '240'], [partner, '1239']] as const) {
      const monthly = await service().aggregateMonthlyInsights(input(home, member, '2026-07-20T09:00:00Z'));
      const weekly = await service().aggregateWeeklyInsights(input(home, member, '2026-07-13T08:00:00Z'));

      expect(monthly).toMatchObject({ facts: { monthTotal: total }, status: 'ok' });
      expect(weekly).toMatchObject({ facts: { subjectWeekTotal: total }, status: 'ok' });
    }
  });

  it('tells the monthly story of the household', async () => {
    const { home, me } = await setup();

    const story = await service().aggregateMonthlyStory(input(home, me, '2026-08-01T09:00:00Z'));

    expect(story).toMatchObject({ facts: { spendingBaseline: '60', spendingSubject: '240' }, status: 'ok' });
  });

  it('tells the income and spending the cash flow report shows, uncategorized transactions included', async () => {
    const { groceries, home, me, partner } = await setup();
    const em = db.em();
    const investments = await addCategory(em, home, 'Investments');
    investments.countsAsSpending = false;
    await em.flush();
    // A salary and a shop nobody has categorized yet, in the story's month and before it.
    for (const day of ['2026-06-12', '2026-07-12']) {
      await addTransaction(em, home, { amount: 1500, date: at(day), status: 'BOOKED' });
      await addTransaction(em, home, { amount: -300, date: at(day), status: 'BOOKED' });
    }
    await addTransaction(em, home, { amount: -400, category: investments, date: at('2026-07-12'), status: 'BOOKED' });
    // Not spending either, though its category was deleted since, or another member categorized it too.
    const stocks = await addCategory(em, home, 'Stocks');
    stocks.countsAsSpending = false;
    await addTransaction(em, home, { amount: -250, category: stocks, date: at('2026-07-12'), status: 'BOOKED' });
    stocks.deletedAt = new Date();
    const both = await addTransaction(em, home, { amount: -90, category: investments, date: at('2026-07-12'), status: 'BOOKED' });
    em.create(AppuserTransactionCategory, { appuserKey: partner, categoryKey: groceries, source: Source.USER, transactionKey: both }, { partial: true });
    await em.flush();
    await addTransaction(em, home, { amount: -77, date: at('2026-07-12'), hidden: true, status: 'BOOKED' });

    const story = await service().aggregateMonthlyStory(input(home, me, '2026-08-01T09:00:00Z'));
    const july = { fromDate: '2026-07-01T00:00:00.000Z', timezone: 'Europe/Lisbon', toDate: '2026-07-31T22:59:59.999Z' };
    const report = await getCashflowReport({ filters: reportFiltersSchema.parse(july), tenant: home.tenant, user: me });

    expect(report.totals).toMatchObject({ expenses: 540, income: 1500 });
    expect(story).toMatchObject({
      // (60 + 60 + 360) / 3 spent and (0 + 0 + 1500) / 3 earned in the three months before.
      facts: { incomeBaseline: '500', incomeSubject: '1500', spendingBaseline: '160', spendingSubject: '540' },
      status: 'ok',
    });
    // The rows about categories name real ones only.
    expect(story.status === 'ok' && story.facts.categoryDeltas.map((delta) => delta.displayName).sort()).toEqual(['Dining', 'Groceries', 'Pets']);
  });

  it('tells the week\'s spending the cash flow report shows for each member, and the week before\'s', async () => {
    const { groceries, home, me, partner, partnerPrivate } = await setup();
    const em = db.em();
    const investments = await addCategory(em, home, 'Investments');
    investments.countsAsSpending = false;
    await em.flush();
    // Both weeks: a salary and a shop without a category, a refund, a pending payment and
    // money that is not spending.
    for (const [day, shop] of [['2026-07-01', -150], ['2026-07-08', -300]] as const) {
      await addTransaction(em, home, { amount: 1500, date: at(day), status: 'BOOKED' });
      await addTransaction(em, home, { amount: shop, date: at(day), status: 'BOOKED' });
      await addTransaction(em, home, { amount: 35, category: groceries, date: at(day), status: 'BOOKED' });
      await addTransaction(em, home, { amount: -15, date: at(day), status: 'PENDING' });
      await addTransaction(em, home, { amount: -400, category: investments, date: at(day), status: 'BOOKED' });
      await addTransaction(em, home, { amount: -77, date: at(day), hidden: true, status: 'BOOKED' });
      await addTransaction(em, home, { account: partnerPrivate, amount: -11, appuser: partner, date: at(day), status: 'BOOKED' });
    }
    // Bank bookings carry a date and no time: the first and last day of the week, and the day after it.
    await addTransaction(em, home, { amount: -1, date: dateOnly('2026-07-06'), status: 'BOOKED' });
    await addTransaction(em, home, { amount: -2, date: dateOnly('2026-07-12'), status: 'BOOKED' });
    await addTransaction(em, home, { amount: -4, date: dateOnly('2026-07-13'), status: 'BOOKED' });

    const expenses = async (member: Appuser, fromDate: string, toDate: string) => {
      const filters = reportFiltersSchema.parse({ fromDate, includePending: 'true', timezone: 'Europe/Lisbon', toDate });
      return (await getCashflowReport({ filters, tenant: home.tenant, user: member })).totals.expenses;
    };
    for (const [member, week, before] of [[me, 558, 165], [partner, 1568, 176]] as const) {
      expect(await expenses(member, '2026-07-05T23:00:00.000Z', '2026-07-12T22:59:59.999Z')).toBe(week);
      expect(await expenses(member, '2026-06-28T23:00:00.000Z', '2026-07-05T22:59:59.999Z')).toBe(before);
      expect(await service().aggregateWeeklyInsights(input(home, member, '2026-07-13T08:00:00Z'))).toMatchObject({
        facts: { comparisonWeekTotal: String(before), subjectWeekTotal: String(week), topCategory: { displayName: 'Food / Groceries' } },
        status: 'ok',
      });
    }
  });

  it('gives the figures of a month with too little history to compare, for what the member sees', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const partner = await addPartner(em, home);
    const groceries = await addCategory(em, home, 'Groceries', await addCategory(em, home, 'Food'));
    const partnerPrivate = await addAccount(em, home, { isPrivate: true, name: 'Partner only', owner: partner });
    await addTransaction(em, home, { amount: 1200, date: at('2026-07-02'), status: 'BOOKED' });
    await addTransaction(em, home, { amount: -45, category: groceries, date: at('2026-07-10'), status: 'BOOKED' });
    await addTransaction(em, home, { account: partnerPrivate, amount: -999, appuser: partner, category: groceries, date: at('2026-07-10'), status: 'BOOKED' });

    expect(await service().aggregateMonthlyStory(input(home, home.appuser, '2026-08-01T09:00:00Z'))).toMatchObject({
      month: { incomeSubject: '1200', spendingSubject: '45', topCategories: [{ amount: '45', displayName: 'Groceries' }] },
      reason: 'insufficient_history',
      status: 'insufficient_data',
    });
  });

  it('alerts every member on a household budget, from the rows each of them can see', async () => {
    const { groceries, home, me, partner, partnerPrivate } = await setup();
    const em = db.em();
    // A household budget my partner created, over the shared account and their private one.
    const { budget } = await addBudget(em, home, { lines: [{ accounts: [home.account, partnerPrivate], amount: 150, category: groceries, months: [7], year: 2026 }], name: 'Groceries plan' });
    budget.appuserKey = partner;
    await em.flush();

    const alerts = async (member: Appuser) => (await service().aggregateBudgetThresholds(input(home, member, '2026-07-20T09:00:00Z'))).facts;

    expect(await alerts(me)).toEqual([expect.objectContaining({ amountBudgeted: '150', amountSpent: '170', budgetName: 'Groceries plan', state: 'over' })]);
    expect(await alerts(partner)).toEqual([expect.objectContaining({ amountBudgeted: '150', amountSpent: '1169', budgetName: 'Groceries plan', state: 'over' })]);
  });
});
