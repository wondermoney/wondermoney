import type { EntityManager } from '@mikro-orm/postgresql';
import { roundDownToCurrency, roundToCurrency } from '@wondermoney/shared';

import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { loadRateTable, rateScope } from '@service/currency/exchange-rate';
import { Money } from '@utils/money';

import { loadGoalCounting } from './budget-goals.service';
import { type HeldAmount, heldInCategories } from './budget-held';
import { budgetMonthOf } from './budget-period';
import { monthIndex } from './budget-rollover';
import { getMonthRollover, monthsOfRollover, rolloverRowsOf } from './budget-rollover.service';
import { ensureBudgetYear } from './budget-year.service';
import { getBudgetRowSpending } from './spending';

export interface HeldInBudgetInput {
  currency: string;
  now: Date;
  /** Start the current year's rows from last December when the budget has none yet, as the budget screens do. False where reading changes nothing. */
  startYear: boolean;
  tenantKey: number;
  viewerAppuserKey: number;
}

/**
 * What the categories of the budget that counts goals hold in the budget month `now` is in
 * ({@link heldInCategories}), in `currency`: as the budget month has it in the budget's own currency,
 * else at the latest rate and rounded down to the currency's decimals.
 *
 * Null when there is nothing to show: no budget counts goals, nothing is held, or no rate reaches
 * `currency`. For information only: what can be assigned to goals is the same without it. Only a
 * household budget counts goals, which every member sees, and spending is measured as the budget
 * month shows it to `viewerAppuserKey`.
 */
export async function loadHeldInBudget(em: EntityManager, { currency, now, startYear, tenantKey, viewerAppuserKey }: HeldInBudgetInput): Promise<HeldAmount | null> {
  const work = em.fork();
  const { budgetKey } = await loadGoalCounting(work, tenantKey);
  if (budgetKey == null) return null;
  const budget = await work.findOneOrFail(Budget, { budgetKey, deletedAt: null, ownerAppuserKey: null, tenantKey: { tenantKey } }, { populate: ['currencyKey'] });
  const month = budgetMonthOf(budget, now);
  if (startYear && (await work.count(BudgetTemplateCategory, { budgetKey: { budgetKey }, year: month.year })) === 0) {
    await ensureBudgetYear(work, { budgetKey, tenantKey, year: month.year });
  }

  const months = await monthsOfRollover(work, budgetKey, month);
  if (!months) return null;
  const templates = await work.find(BudgetTemplateCategory, { budgetKey: { budgetKey }, ...months }, { populate: ['accounts'] });
  const measure = { currency: budget.currencyKey, periodStartDay: budget.periodStartDay, tenantKey, viewerAppuserKey };
  const rollover = await getMonthRollover({ ...measure, ...month, carryOverspend: budget.rolloverCarriesOverspend, rows: rolloverRowsOf(templates) });

  // The month counts the accounts linked to any of its rows. A deleted category is no longer in it.
  const ofMonth = templates.filter((row) => monthIndex(row) === monthIndex(month));
  await work.populate(ofMonth, ['categoryKey.parentCategory']);
  const shown = ofMonth.filter(({ categoryKey }) => categoryKey.deletedAt == null && categoryKey.parentCategory?.deletedAt == null);
  const spending = await getBudgetRowSpending({
    ...measure,
    accountKeys: [...new Set(ofMonth.flatMap((row) => row.accounts.getItems().map((account) => account.accountKey)))],
    templateKeys: shown.map((row) => row.budgetTemplateCategoryKey),
  }, work);

  const held = heldInCategories(shown.flatMap((row) => {
    const carried = rollover.get(row.categoryKey.categoryKey);
    const spent = spending.get(row.budgetTemplateCategoryKey);
    return carried && spent ? [{ rollover: carried, spending: spent }] : [];
  }));

  const from = budget.currencyKey.code;
  // Nothing to show for an amount that reads as zero.
  if (from === currency) return roundToCurrency(held.amount, currency) > 0 ? held : null;
  const rate = (await loadRateTable(work, [{ from, to: currency }], { from: now, to: now }, rateScope(tenantKey))).rateOn(from, currency, now);
  if (rate == null) return null;
  const amount = roundDownToCurrency(Money.toNumber(Money.convert(Money.of(held.amount, from), { rate, to: currency })), currency);
  return amount > 0 ? { amount, isComplete: held.isComplete } : null;
}
