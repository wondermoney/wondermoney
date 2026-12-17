import type { EntityManager } from '@mikro-orm/postgresql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Account } from '@entity/Account';

import { repairBudgetAccountLinks } from '../budget-account-link-repair.service';
import { MikroOrmTenantAggregationRepository } from '../tenant-aggregation.repository';
import { TenantFinancialAggregationService } from '../tenant-financial-aggregation.service';

/*
 * Adding a category to a budget once stored its rows with no linked accounts, and a budget with any
 * row that links no account is kept out of alerts and the budget-left email
 * (`budget_account_unavailable`). The repair links each such row to the accounts its month's other
 * rows link, as adding a category now does: those budgets alert again. A month whose rows link no
 * account at all is a budget without accounts, and stays one.
 */
describe('linking budget rows stored without accounts', () => {
  const db = useTestDatabase();
  const NOW = new Date('2026-11-20T12:00:00Z');

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A budget whose Groceries rows link `accounts` and whose Travel rows (added later, by the old path) link none. */
  async function brokenBudget(em: EntityManager, household: Household, accounts: Account[]) {
    const food = await addCategory(em, household, 'Food', undefined, household.appuser);
    const groceries = await addCategory(em, household, 'Groceries', food, household.appuser);
    const travel = await addCategory(em, household, 'Travel', food, household.appuser);
    const { budget } = await addBudget(em, household, {
      lines: [
        { accounts, amount: 100, category: groceries, year: 2026 },
        { amount: 40, category: travel, year: 2026 },
      ],
    });
    return { budget, groceries, travel };
  }

  /** The budget threshold alerts the household would get now (a result with no budget at all fails the test). */
  async function thresholds(em: EntityManager, household: Household) {
    const result = await new TenantFinancialAggregationService(new MikroOrmTenantAggregationRepository(em))
      .aggregateBudgetThresholds({ appuserKey: household.appuser.appuserKey, scheduledFor: NOW.toISOString(), tenantKey: household.tenant.tenantKey });
    if (result.status !== 'ok') throw new Error(`No budget alerts computed: ${result.reason}`);
    return result;
  }

  async function links(em: EntityManager, budgetKey: number) {
    em.clear();
    return (await budgetRows(em, budgetKey)).map((row) => [row.categoryKey.categoryKey, row.month, row.accounts.getItems().map((account) => account.accountKey).toSorted((a, b) => a - b)]);
  }

  it('counts the rows in a dry run and writes nothing; applying it brings the budget\'s alerts back', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const savings = await addAccount(em, household);
    const { budget, travel } = await brokenBudget(em, household, [household.account, savings]);
    await addTransaction(em, household, { amount: -36, category: travel, date: new Date('2026-11-11T12:00:00Z'), status: 'BOOKED' });
    expect((await thresholds(em.fork(), household)).suppressedBudgets).toEqual([{ budgetKey: budget.budgetKey, reason: 'budget_account_unavailable' }]);
    const before = await links(em, budget.budgetKey);

    const dryRun = await repairBudgetAccountLinks(em.fork(), { apply: false });
    expect(dryRun).toEqual([{ rows: expect.any(Array), tenantKey: household.tenant.tenantKey }]);
    expect(dryRun[0]?.rows).toHaveLength(12);
    expect(dryRun[0]?.rows[10]).toEqual({ accountKeys: [household.account.accountKey, savings.accountKey].toSorted((a, b) => a - b), budgetKey: budget.budgetKey, budgetTemplateCategoryKey: expect.any(Number), month: 11, year: 2026 });
    expect(await links(em, budget.budgetKey)).toEqual(before);

    const applied = await repairBudgetAccountLinks(em.fork(), { apply: true });
    expect(applied[0]?.rows).toHaveLength(12);
    const both = [household.account.accountKey, savings.accountKey].toSorted((a, b) => a - b);
    expect((await links(em, budget.budgetKey)).every(([, , accounts]) => JSON.stringify(accounts) === JSON.stringify(both))).toBe(true);

    const after = await thresholds(em.fork(), household);
    expect(after.suppressedBudgets).toEqual([]);
    expect(after.facts.map((fact) => [fact.categoryName, fact.state])).toContainEqual(['Travel', 'near']);

    expect(await repairBudgetAccountLinks(em.fork(), { apply: true })).toEqual([]);
  });

  it('links each month to the accounts that month links', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const card = await addAccount(em, household);
    const food = await addCategory(em, household, 'Food', undefined, household.appuser);
    const groceries = await addCategory(em, household, 'Groceries', food, household.appuser);
    const travel = await addCategory(em, household, 'Travel', food, household.appuser);
    const { budget } = await addBudget(em, household, {
      lines: [
        { accounts: [household.account], amount: 100, category: groceries, months: [11], year: 2026 },
        { accounts: [card], amount: 100, category: groceries, months: [12], year: 2026 },
        { amount: 40, category: travel, months: [11, 12], year: 2026 },
      ],
    });

    await repairBudgetAccountLinks(em.fork(), { apply: true });

    expect(await links(em, budget.budgetKey)).toEqual([
      [groceries.categoryKey, 11, [household.account.accountKey]],
      [travel.categoryKey, 11, [household.account.accountKey]],
      [groceries.categoryKey, 12, [card.accountKey]],
      [travel.categoryKey, 12, [card.accountKey]],
    ]);
  });

  it('leaves a month that links no account, and a deleted budget, as they are', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const food = await addCategory(em, household, 'Food', undefined, household.appuser);
    const groceries = await addCategory(em, household, 'Groceries', food, household.appuser);
    const travel = await addCategory(em, household, 'Travel', food, household.appuser);
    const { budget: noAccounts } = await addBudget(em, household, { lines: [{ amount: 100, category: groceries, year: 2026 }, { amount: 40, category: travel, year: 2026 }] });
    const { budget: deleted } = await addBudget(em, household, { deleted: true, lines: [{ accounts: [household.account], amount: 100, category: groceries, year: 2026 }, { amount: 40, category: travel, year: 2026 }] });
    const before = [await links(em, noAccounts.budgetKey), await links(em, deleted.budgetKey)];

    expect(await repairBudgetAccountLinks(em.fork(), { apply: true })).toEqual([]);
    expect([await links(em, noAccounts.budgetKey), await links(em, deleted.budgetKey)]).toEqual(before);
  });

  it('touches only the household it is given, and links no household\'s rows to another\'s accounts', async () => {
    const em = db.em();
    const mine = await seedHousehold(em);
    const theirs = await seedHousehold(em);
    const { budget: myBudget } = await brokenBudget(em, mine, [mine.account]);
    const { budget: theirBudget } = await brokenBudget(em, theirs, [theirs.account]);
    const theirsBefore = await links(em, theirBudget.budgetKey);

    const report = await repairBudgetAccountLinks(em.fork(), { apply: true, tenantKey: mine.tenant.tenantKey });
    expect(report.map((household) => household.tenantKey)).toEqual([mine.tenant.tenantKey]);
    expect(await links(em, theirBudget.budgetKey)).toEqual(theirsBefore);
    expect((await links(em, myBudget.budgetKey)).every(([, , accounts]) => JSON.stringify(accounts) === JSON.stringify([mine.account.accountKey]))).toBe(true);

    await repairBudgetAccountLinks(em.fork(), { apply: true });
    expect((await links(em, theirBudget.budgetKey)).every(([, , accounts]) => JSON.stringify(accounts) === JSON.stringify([theirs.account.accountKey]))).toBe(true);
    expect((await thresholds(em.fork(), theirs)).suppressedBudgets).toEqual([]);
  });

  it('never copies a link to another household\'s account, even one a row of the month already has', async () => {
    const em = db.em();
    const mine = await seedHousehold(em);
    const theirs = await seedHousehold(em);
    // A stray link across households, which no request path writes: the repair must not spread it.
    const { budget, travel } = await brokenBudget(em, mine, [mine.account, theirs.account]);

    const [report] = await repairBudgetAccountLinks(em.fork(), { apply: true });
    expect(report?.rows.map((row) => row.accountKeys)).toEqual(Array.from({ length: 12 }, () => [mine.account.accountKey]));
    const travelLinks = (await links(em, budget.budgetKey)).filter(([category]) => category === travel.categoryKey);
    expect(travelLinks.map(([, , accounts]) => accounts)).toEqual(Array.from({ length: 12 }, () => [mine.account.accountKey]));
  });
});
