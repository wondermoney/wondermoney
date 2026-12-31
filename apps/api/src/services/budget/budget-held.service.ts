import type { EntityManager } from '@mikro-orm/postgresql';
import { roundDownToCurrency } from '@wondermoney/shared';

import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { loadRateTable, rateScope } from '@service/currency/exchange-rate';
import { Money } from '@utils/money';

import { loadGoalCounting } from './budget-goals.service';
import { type HeldAmount, heldInCategories } from './budget-held';
import { budgetMonthOf } from './budget-period';
import { monthIndex } from './budget-rollover';
import { getMonthRollover, rolloverRowsOf } from './budget-rollover.service';
import { getBudgetRowSpending } from './spending';

/**
 * What the categories of the budget that counts goals hold in the budget month `now` is in
 * ({@link heldInCategories}), in `currency` at the latest rate and rounded down to its decimals.
 *
 * Null when there is nothing to show: no budget counts goals, nothing is held, or no rate reaches
 * `currency`. For information only: the money is still in what can be assigned to goals. Only a
 * household budget counts goals, which every member sees, and spending is measured as the budget
 * month shows it to `viewerAppuserKey`.
 */
export async function loadHeldInBudget(
  em: EntityManager,
  { currency, now, tenantKey, viewerAppuserKey }: { currency: string; now: Date; tenantKey: number; viewerAppuserKey: number },
): Promise<HeldAmount | null> {
  const { budgetKey } = await loadGoalCounting(em, tenantKey);
  if (budgetKey == null) return null;
  const where = { budgetKey, deletedAt: null, ownerAppuserKey: null, tenantKey: { tenantKey } };
  const month = budgetMonthOf(await em.findOneOrFail(Budget, where), now);
  if ((await em.count(BudgetTemplateCategory, { budgetKey: { budgetKey }, ...month, rolloverEnabled: true })) === 0) return null;

  const budget = await em.findOneOrFail(Budget, where, {
    populate: ['currencyKey', 'budgetTemplatesCategory', 'budgetTemplatesCategory.accounts', 'budgetTemplatesCategory.categoryKey.parentCategory'],
  });
  const rows = rolloverRowsOf(budget.budgetTemplatesCategory.getItems());
  const measure = { currency: budget.currencyKey, periodStartDay: budget.periodStartDay, tenantKey, viewerAppuserKey };
  const rollover = await getMonthRollover({ ...measure, ...month, carryOverspend: budget.rolloverCarriesOverspend, rows });

  // The month counts the accounts linked to any of its rows. A deleted category is no longer in it.
  const ofMonth = budget.budgetTemplatesCategory.getItems().filter((row) => monthIndex(row) === monthIndex(month));
  const shown = ofMonth.filter(({ categoryKey }) => categoryKey.deletedAt == null && categoryKey.parentCategory?.deletedAt == null);
  const spending = await getBudgetRowSpending({
    ...measure,
    accountKeys: [...new Set(ofMonth.flatMap((row) => row.accounts.getItems().map((account) => account.accountKey)))],
    templateKeys: shown.map((row) => row.budgetTemplateCategoryKey),
  }, em);

  const held = heldInCategories(shown.flatMap((row) => {
    const carried = rollover.get(row.categoryKey.categoryKey);
    const spent = spending.get(row.budgetTemplateCategoryKey);
    return carried && spent ? [{ rollover: carried, spending: spent }] : [];
  }));

  const from = budget.currencyKey.code;
  const rate = (await loadRateTable(em, [{ from, to: currency }], { from: now, to: now }, rateScope(tenantKey))).rateOn(from, currency, now);
  if (rate == null) return null;
  const amount = roundDownToCurrency(Money.toNumber(Money.convert(Money.of(held.amount, from), { rate, to: currency })), currency);
  return amount > 0 ? { amount, isComplete: held.isComplete } : null;
}
