import type { EntityManager } from '@mikro-orm/postgresql';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Budget } from '@entity/Budget';
import { Goal, GoalStatus, GoalType } from '@entity/Goal';
import { GoalActivity } from '@entity/GoalActivity';
import { loadRateTable, rateScope } from '@service/currency/exchange-rate';
import { goalBalance, SPENDING_TYPES } from '@service/goal/goal-balance';
import { plannedContributions } from '@service/goal/planned-contributions';
import { lockTenant } from '@service/household/household-membership.service';
import { BadRequestError } from '@utils/errors';
import { Money } from '@utils/money';

import { type BudgetMonth, budgetMonthOf, budgetPeriodRange } from './budget-period';
import { monthIndex } from './budget-rollover';
import { budgetVisibilityOf } from './budget-visibility';

/**
 * Goals in a budget's Left to plan: the planned monthly contributions to the household's active savings
 * goals come off it in one household budget, so the same income isn't planned twice. They are never
 * spending. A household's only household budget counts them, and stays the chosen one when another is
 * added ({@link keepGoalCounting}); with several, the one chosen (`Budget.countsGoals`), or none until one
 * is chosen in its settings. A personal budget never does.
 */

/** Which budget counts the household's goals. */
export interface GoalCounting {
  /** The household has a single household budget, so there is nothing to choose. */
  automatic: boolean;
  budgetKey: null | number;
}

/** What a budget month takes off Left to plan for goals. */
export interface GoalContributions {
  /** In the budget's currency. */
  amount: number;
  /** The currencies of the goals left out, sorted. */
  unconvertedCurrencies: string[];
  /** Goals left out of `amount` because no exchange rate reaches the budget's currency. */
  unconvertedGoals: number;
}

export async function loadGoalCounting(em: EntityManager, tenantKey: number): Promise<GoalCounting> {
  const budgets = await em.find(Budget, { deletedAt: null, ownerAppuserKey: null, tenantKey: { tenantKey } });
  const automatic = budgets.length === 1;
  const counting = automatic ? budgets[0] : budgets.find((budget) => budget.countsGoals);
  return { automatic, budgetKey: counting?.budgetKey ?? null };
}

/** The setting as clients read it: whether `budget` counts goals, and whether that is because it is the only one that can. */
export function goalCountingOf(budget: Budget, counting: GoalCounting): { countsGoals: boolean; countsGoalsAutomatically: boolean } {
  const countsGoals = counting.budgetKey === budget.budgetKey;
  return { countsGoals, countsGoalsAutomatically: countsGoals && counting.automatic };
}

/**
 * Chooses `budget` to count the household's goals, in place of any other, or stops it from counting
 * them. Runs in the caller's transaction, under the household's lock, so of two members choosing at
 * once the later one stands.
 */
export async function chooseGoalCounting(em: EntityManager, budget: Budget, countsGoals: boolean): Promise<void> {
  if (countsGoals && budgetVisibilityOf(budget) === 'personal') throw new BadRequestError('A personal budget cannot count goals');
  const { tenantKey } = budget.tenantKey;
  await lockTenant(em, tenantKey);
  // Written by query, not through the entity: it may have been read before another member's choice.
  if (countsGoals) await em.nativeUpdate(Budget, { budgetKey: { $ne: budget.budgetKey }, countsGoals: true, deletedAt: null, tenantKey: { tenantKey } }, { countsGoals: false });
  await em.nativeUpdate(Budget, { budgetKey: budget.budgetKey, deletedAt: null, tenantKey: { tenantKey } }, { countsGoals });
}

/**
 * Makes the household's only household budget, which counts its goals without being chosen, the chosen
 * one, so adding another changes none of its figures. Whatever adds a household budget calls this first,
 * in the same transaction: the household's lock makes of two budgets added at once one the second. With
 * no household budget yet, or several, nothing changes: a choice, or having none, stays.
 */
export async function keepGoalCounting(em: EntityManager, tenantKey: number): Promise<void> {
  await lockTenant(em, tenantKey);
  const { automatic, budgetKey } = await loadGoalCounting(em, tenantKey);
  if (automatic && budgetKey != null) await em.nativeUpdate(Budget, { budgetKey, deletedAt: null, tenantKey: { tenantKey } }, { countsGoals: true });
}

/**
 * What each of `months` takes off `budget`'s Left to plan, in the order given: null for a month before
 * the one `now` is in, and for every month of a budget that doesn't count goals. `budget` has its
 * currency populated. A goal's month is the budget's, so the figure holds from its first day to its last.
 */
export async function loadGoalContributions(
  em: EntityManager,
  { budget, months, now, tenantKey }: { budget: Budget; months: readonly BudgetMonth[]; now: Date; tenantKey: number },
): Promise<(GoalContributions | null)[]> {
  const current = budgetMonthOf(budget, now);
  const offsets = months.map((month) => monthIndex(month) - monthIndex(current));
  const last = Math.max(...offsets);
  if (last < 0 || budgetVisibilityOf(budget) === 'personal' || (await loadGoalCounting(em, tenantKey)).budgetKey !== budget.budgetKey) return months.map(() => null);

  const goals = await em.find(Goal, { deletedAt: null, status: GoalStatus.ACTIVE, tenantKey: { tenantKey }, type: GoalType.SAVE_UP }, { populate: ['currencyKey'] });
  const activities = goals.length === 0
    ? []
    : await em.find(GoalActivity, { deletedAt: null, goalKey: { goalKey: { $in: goals.map((goal) => goal.goalKey) } }, tenantKey: { tenantKey } }, { filters: { [HIDDEN_FILTER]: false } });
  const byGoal = Map.groupBy(activities, (activity) => activity.goalKey.goalKey);
  const { start } = budgetPeriodRange(budget, current.year, current.month);

  const planned = goals.map((goal) => {
    const ofGoal = byGoal.get(goal.goalKey) ?? [];
    const since = ofGoal.filter(({ occurredAt }) => occurredAt >= start);
    const contributions = plannedContributions({
      balance: goalBalance(ofGoal).toNumber(),
      balanceAtStart: goalBalance(ofGoal.filter(({ occurredAt }) => occurredAt < start)).toNumber(),
      contributed: goalBalance(since.filter(({ type }) => !SPENDING_TYPES.includes(type))).toNumber(),
      currency: goal.currencyKey.code,
      monthlyTarget: goal.monthlyContributionTarget ?? null,
      monthsToDeadline: goal.targetDate ? monthIndex(budgetMonthOf(budget, goal.targetDate)) - monthIndex(current) : null,
      targetAmount: goal.targetAmount,
    }, last + 1);
    return { contributions, currency: goal.currencyKey.code };
  });

  const to = budget.currencyKey.code;
  const rates = await loadRateTable(em, planned.map(({ currency }) => ({ from: currency, to })), { from: now, to: now }, rateScope(tenantKey));
  return offsets.map((offset) => {
    if (offset < 0) return null;
    const amounts: Money[] = [];
    const unconverted: string[] = [];
    for (const { contributions, currency } of planned) {
      const amount = contributions[offset] ?? 0;
      if (amount === 0) continue;
      const rate = rates.rateOn(currency, to, now);
      if (rate == null) unconverted.push(currency);
      else amounts.push(Money.convert(Money.of(amount, currency), { rate, to }));
    }
    return { amount: Money.toNumber(Money.sum(amounts, to)), unconvertedCurrencies: [...new Set(unconverted)].sort(), unconvertedGoals: unconverted.length };
  });
}
