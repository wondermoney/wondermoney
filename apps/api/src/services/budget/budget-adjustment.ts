import type { EntityManager } from '@mikro-orm/postgresql';
import { zeroIfUnshown } from '@wondermoney/shared';

import type { Budget } from '@entity/Budget';
import type { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { BadRequestError, ConflictError, ERROR_CODE } from '@utils/errors';
import { displayScale, subtractMoney, toNumber } from '@utils/money';

import { monthIndex } from './budget-rollover';
import { getMonthRollover, monthlyPlan, rolloverRowsOf } from './budget-rollover.service';
import { getBudgetRowSpending } from './spending';

/** What a save asks of the adjustments of one category. */
export interface AdjustmentChange {
  /** The new adjustment of the month being saved; null or 0 removes it, undefined leaves it. */
  adjustment?: null | number;
  /** The person agreed to lose the adjustments of the months rollover is turned off for. */
  removeAdjustments: boolean;
}

/**
 * Apply a save's adjustment to `row`, the category's row of the month being saved, once `rows` (that
 * row, and the following months' when the save covers them) have their new rollover setting.
 *
 * An adjustment is set for one month and never for the following ones. It exists only with rollover
 * on, so a month that turns rollover off loses the one it has, and only with `removeAdjustments`:
 * without it the save is refused (409) and nothing changes. The caller runs this in a transaction.
 */
export function applyAdjustment(budget: Budget, row: BudgetTemplateCategory, rows: readonly BudgetTemplateCategory[], change: AdjustmentChange): void {
  if (change.adjustment !== undefined) {
    const decimals = displayScale(budget.currencyKey.code);
    if (change.adjustment && toNumber(change.adjustment, decimals) !== toNumber(change.adjustment)) {
      throw new BadRequestError(`Adjustment must have at most ${decimals} decimals`);
    }
    if (change.adjustment && !row.rolloverEnabled) throw new BadRequestError('Only a category that rolls over can have an adjustment');
    row.adjustment = change.adjustment || null;
  }

  const lost = rows.filter((candidate) => !candidate.rolloverEnabled && candidate.adjustment != null);
  if (lost.length === 0) return;
  if (!change.removeAdjustments) {
    throw new ConflictError('Turning rollover off removes the adjustments of these months', ERROR_CODE.BUDGET_ADJUSTMENT_REMOVAL_UNCONFIRMED);
  }
  for (const candidate of lost) candidate.adjustment = null;
}

/** What a month's own figures give its category: its monthly plan and its adjustment, 0 for none. */
export const ownFigures = (row: BudgetTemplateCategory) => ({ adjustment: row.adjustment ?? 0, plan: monthlyPlan(row.amountBudgeted ?? 0, row.recurrency) });

/**
 * Refuse a negative adjustment that takes out more than the category has left, measured as the
 * budget month shows it to the member saving it: the month's plan, what rollover carries in and the
 * adjustment, less what is spent. An amount that adds is never refused, whatever is spent. With
 * spending or a carry that could not be converted, what is left is not known, so taking out is
 * refused (409).
 *
 * `before` is the row's `ownFigures` from before the save. Putting back part of what was taken out,
 * without lowering the plan, takes nothing more out, so it is allowed even in a category that has
 * been overspent since.
 *
 * `budget` has its currency and every row, with their accounts, populated, and the save's changes
 * are already on `row`.
 */
export async function assertAdjustmentCovered(
  em: EntityManager,
  budget: Budget,
  row: BudgetTemplateCategory,
  before: ReturnType<typeof ownFigures>,
  scope: { tenantKey: number; viewerAppuserKey: number },
): Promise<void> {
  const after = ownFigures(row);
  if (after.adjustment >= 0 || (after.adjustment >= before.adjustment && after.plan >= before.plan)) return;
  const rows = rolloverRowsOf(budget.budgetTemplatesCategory.getItems());
  const measure = { ...scope, currency: budget.currencyKey, periodStartDay: budget.periodStartDay };
  const target = monthIndex(row);
  const rollover = (await getMonthRollover({ ...measure, carryOverspend: budget.rolloverCarriesOverspend, month: row.month, rows, year: row.year })).get(row.categoryKey.categoryKey);
  const spending = (await getBudgetRowSpending({
    ...measure,
    accountKeys: [...new Set(rows.filter((candidate) => monthIndex(candidate) === target).flatMap((candidate) => candidate.accountKeys))],
    templateKeys: [row.budgetTemplateCategoryKey],
  }, em)).get(row.budgetTemplateCategoryKey);
  if (!rollover || !spending) throw new BadRequestError('Only a category that rolls over can have an adjustment');
  if (rollover.rolledOverIncomplete || !spending.complete) {
    throw new ConflictError('What the category has left is not known: some spending could not be converted', ERROR_CODE.BUDGET_ADJUSTMENT_LEFT_UNKNOWN);
  }
  const left = subtractMoney(rollover.available, spending.spent);
  if (zeroIfUnshown(left, budget.currencyKey.code) < 0) {
    throw new BadRequestError('An adjustment cannot take out more than the category has left', ERROR_CODE.BUDGET_ADJUSTMENT_OVER_LEFT);
  }
}
