import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addTransaction, currencyFor, seedHousehold, type StatusName } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Category } from '@entity/Category';
import { ExchangeRate } from '@entity/ExchangeRate';
import { big, toNumber } from '@utils/money';

import { type BudgetMonth, budgetPeriodRange, shiftBudgetMonth } from '../budget-period';
import { getRowRollover, rolloverRowsOf } from '../budget-rollover.service';
import { getBudgetSpending } from '../spending';

const CATEGORIES = 3;
/** October 2024 to May 2025: a history that crosses a year. */
const MONTHS = Array.from({ length: 8 }, (_, offset) => shiftBudgetMonth({ month: 10, year: 2024 }, offset));
const DAY = 86_400_000;
const FIRST_DAY = Date.UTC(2024, 7, 20);

/** One category's month, or null when the budget has no row for it. */
const plannedMonth = fc.option(fc.record({
  accounts: fc.subarray([0, 1, 2]),
  /** In cents; counts only where the month rolls over, as the app stores it. */
  adjustment: fc.option(fc.integer({ max: 30_000, min: -30_000 }), { freq: 1 }),
  amount: fc.integer({ max: 50_000, min: 0 }),
  rolls: fc.boolean(),
}, { noNullPrototype: true }), { freq: 6 });

const spending = fc.record({
  account: fc.nat({ max: 2 }),
  /** In cents, negative for money out. */
  amount: fc.oneof({ arbitrary: fc.integer({ max: -1, min: -40_000 }), weight: 5 }, { arbitrary: fc.integer({ max: 20_000, min: 1 }), weight: 1 }),
  category: fc.nat({ max: CATEGORIES - 1 }),
  currency: fc.constantFrom('EUR', 'EUR', 'EUR', 'USD', 'USD', 'GBP'),
  day: fc.nat({ max: 310 }),
  hidden: fc.constantFrom(false, false, false, false, true),
  status: fc.constantFrom<StatusName>('BOOKED', 'BOOKED', 'BOOKED', 'PENDING', 'EXPIRED'),
  /** Midnight, midday, and the last moment of the day: the edges of a month. */
  time: fc.constantFrom(0, DAY / 2, DAY - 1),
}, { noNullPrototype: true });

const history = fc.record({
  carryOverspend: fc.boolean(),
  periodStartDay: fc.constantFrom(1, 2, 15, 28),
  plans: fc.array(fc.array(plannedMonth, { maxLength: MONTHS.length, minLength: MONTHS.length }), { maxLength: CATEGORIES, minLength: CATEGORIES }),
  transactions: fc.array(spending, { maxLength: 35, minLength: 10 }),
}, { noNullPrototype: true });

/** 1 USD in EUR: 0.8, then 0.5 from 2025-01-15. No rate converts GBP. */
const usdRate = (date: number) => (date < Date.UTC(2025, 0, 15) ? '0.8' : '0.5');

/*
 * For every history of a budget, what each month spends and carries is what adding it up by hand
 * gives, for the member reading it: each transaction in the one budget month its day is in, on the
 * accounts that month links and that member sees, converted at its day's rate. Months may be
 * missing, have rollover off, or plan another amount (a cover or a move changes only that).
 */
describe('a budget month over a rollover history', () => {
  const db = useTestDatabase();

  it('spends and carries what its transactions add up to', { timeout: 240_000 }, async () => {
    await fc.assert(fc.asyncProperty(history, async ({ carryOverspend, periodStartDay, plans, transactions }) => {
      await db.reset();
      const em = db.em();
      const household = await seedHousehold(em);
      const currencies = { EUR: household.currency, GBP: await currencyFor(em, 'GBP'), USD: await currencyFor(em, 'USD') };
      for (const [date, rate] of [['2024-01-01', 0.8], ['2025-01-15', 0.5]] as const) em.create(ExchangeRate, { date: new Date(`${date}T00:00:00Z`), fromCurrency: currencies.USD, rate, toCurrency: currencies.EUR }, { partial: true });
      const partner = await addPartner(em, household);
      const accounts = [household.account, await addAccount(em, household, { isPrivate: true }), await addAccount(em, household, { isPrivate: true, owner: partner })];
      const parent = await addCategory(em, household, 'Everything');
      const categories: Category[] = [];
      for (const name of ['Food', 'Fun', 'Travel']) categories.push(await addCategory(em, household, name, parent));

      const planned = plans.flatMap((months, category) => months.flatMap((plan, index) => (plan ? [{ ...plan, adjustment: plan.rolls ? plan.adjustment ?? 0 : 0, category, index }] : [])));
      fc.pre(planned.length > 0);
      const { budget } = await addBudget(em, household, {
        lines: planned.map((plan) => ({ accounts: plan.accounts.map((account) => accounts[account]!), adjustment: plan.adjustment ? plan.adjustment / 100 : undefined, amount: plan.amount / 100, category: categories[plan.category]!, months: [MONTHS[plan.index]!.month], rolloverEnabled: plan.rolls, year: MONTHS[plan.index]!.year })),
        periodStartDay,
      });
      for (const { account, amount, category, currency, day, hidden, status, time } of transactions) {
        await addTransaction(em, household, { account: accounts[account]!, amount: amount / 100, category: categories[category]!, currency: currencies[currency], date: new Date(FIRST_DAY + day * DAY + time), hidden, status });
      }

      const rows = rolloverRowsOf(await budgetRows(db.em(), budget.budgetKey));
      const keyOf = (category: number, { month, year }: BudgetMonth) => rows.find((row) => row.categoryKey === categories[category]!.categoryKey && row.month === month && row.year === year)!.budgetTemplateCategoryKey;
      const accountsOf = (index: number) => new Set(planned.filter((plan) => plan.index === index).flatMap((plan) => plan.accounts));

      for (const [viewer, hiddenAccount] of [[household.appuser, 2], [partner, 1]] as const) {
        const spentIn = (category: number, index: number) => {
          const { end, start } = budgetPeriodRange({ periodStartDay }, MONTHS[index]!.year, MONTHS[index]!.month);
          const counted = transactions.filter((row) => {
            const at = FIRST_DAY + row.day * DAY + row.time;
            return row.category === category && accountsOf(index).has(row.account) && row.account !== hiddenAccount && !row.hidden && row.status !== 'EXPIRED' && at >= start.getTime() && at < end.getTime();
          });
          const total = counted.reduce((sum, row) => (row.currency === 'GBP' ? sum : sum.minus(big(row.amount).div(100).times(row.currency === 'USD' ? usdRate(FIRST_DAY + row.day * DAY) : 1))), big(0));
          return { complete: counted.every((row) => row.currency !== 'GBP'), spent: total.lt(0) ? big(0) : total };
        };

        // What each month starts with, from what the month before has left.
        const expected = new Map<number, { adjustment: number; available: number; rolledOver: number; rolledOverIncomplete: boolean }>();
        for (const category of categories.keys()) {
          let left: null | { amount: ReturnType<typeof big>; complete: boolean } = null;
          for (const index of MONTHS.keys()) {
            const plan = planned.find((candidate) => candidate.category === category && candidate.index === index);
            if (!plan?.rolls) { left = null; continue; }
            const carried: ReturnType<typeof big> = left && (carryOverspend || left.amount.gt(0)) ? left.amount : big(0);
            const incomplete: boolean = left != null && !left.complete;
            const available = carried.plus(big(plan.amount).div(100)).plus(big(plan.adjustment).div(100));
            const { complete, spent } = spentIn(category, index);
            expected.set(keyOf(category, MONTHS[index]!), { adjustment: plan.adjustment / 100, available: toNumber(available), rolledOver: toNumber(carried), rolledOverIncomplete: incomplete });
            left = { amount: available.minus(spent), complete: complete && !incomplete };
          }
        }
        const measure = { currency: household.currency, periodStartDay, tenantKey: household.tenant.tenantKey, viewerAppuserKey: viewer.appuserKey };
        const rollover = await getRowRollover({ ...measure, carryOverspend, rows }, MONTHS);
        expect(new Map([...rollover].map(([key, { adjustment, available, rolledOver, rolledOverIncomplete }]) => [key, { adjustment, available, rolledOver, rolledOverIncomplete }]))).toEqual(expected);

        // The same months on their own, and the year they add up to.
        const spend = async (period: 'annual' | 'monthly', indexes: number[]) => {
          const result = await getBudgetSpending({
            ...measure,
            accountKeys: [...new Set(indexes.flatMap((index) => [...accountsOf(index)]))].map((account) => accounts[account]!.accountKey),
            period,
            templateKeys: planned.filter((plan) => indexes.includes(plan.index)).map((plan) => keyOf(plan.category, MONTHS[plan.index]!)),
          });
          const amounts = result.categories.filter((row) => row.child_category_name != null).map((row) => [row.category_key, toNumber(row.category_amount)] as const);
          return { amounts: new Map(amounts), isComplete: result.completeness.isComplete };
        };
        const addedUp = (indexes: number[]) => {
          const figures = planned.filter((plan) => indexes.includes(plan.index)).map((plan) => ({ ...spentIn(plan.category, plan.index), key: categories[plan.category]!.categoryKey }));
          return {
            amounts: new Map([...Map.groupBy(figures, ({ key }) => key)].map(([key, months]) => [key, toNumber(months.reduce((sum, { spent }) => sum.plus(spent), big(0)))])),
            isComplete: figures.every(({ complete }) => complete),
          };
        };
        const last = MONTHS.length - 1;
        expect(await spend('monthly', [last])).toEqual(addedUp([last]));
        const ofYear = [...MONTHS.keys()].filter((index) => MONTHS[index]!.year === 2025);
        expect(await spend('annual', ofYear)).toEqual(addedUp(ofYear));
      }
    }), { interruptAfterTimeLimit: 120_000, numRuns: 25 });
  });
});
