import type { EntityManager } from '@mikro-orm/postgresql';
import { leftToPlan } from '@wondermoney/shared';

import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { BudgetTemplateIncome } from '@entity/BudgetTemplateIncome';
import { loadGoalContributions } from '@service/budget/budget-goals.service';
import { monthlyPlan } from '@service/budget/budget-rollover.service';
import { sumMoney } from '@utils/money';

/** What the income section of a seeded household's only budget shows in the calendar month of `now`. */
export async function seededLeftToPlan(em: EntityManager, tenantKey: number, now: Date) {
  const unfiltered = { filters: false } as const;
  const month = { month: now.getUTCMonth() + 1, year: now.getUTCFullYear() };
  const budget = await em.findOneOrFail(Budget, { deletedAt: null, tenantKey: { tenantKey } }, { ...unfiltered, populate: ['currencyKey'] });
  const rows = await em.find(BudgetTemplateCategory, { budgetKey: budget, ...month }, unfiltered);
  const incomes = await em.find(BudgetTemplateIncome, { budgetKey: budget }, unfiltered);
  const planned = sumMoney(rows.map((row) => monthlyPlan(row.amountBudgeted ?? 0, row.recurrency)));
  const [goals] = await loadGoalContributions(em, { budget, months: [month], now, tenantKey });
  return {
    goals: goals?.amount ?? 0,
    income: sumMoney(incomes.map(({ amount }) => amount)),
    left: leftToPlan(incomes, planned, budget.currencyKey.code, goals?.amount) ?? 0,
    planned,
  };
}
