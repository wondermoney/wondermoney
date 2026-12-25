import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { currencyDecimals } from '@wondermoney/shared';
import { Big } from 'big.js';

import { Budget } from '@entity/Budget';
import { BudgetTemplateIncome } from '@entity/BudgetTemplateIncome';
import type { Tenant } from '@entity/Tenant';
import { Recurrency } from '@utils/budget';
import { BadRequestError } from '@utils/errors';
import { big, DISPLAY_SCALE, toNumber } from '@utils/money';

/**
 * An income as a client sends it, on a new budget or an existing one. `amount` is already the
 * income's monthly equivalent (the budget wizard converts it: 2200 a year is sent as 183.33), and
 * `recurrency` is the frequency it is paid at, kept beside it for display. Readers add the stored
 * amounts up as monthly income and never apply the frequency again.
 */
export interface BudgetIncomeInput {
  amount: number;
  isRecurrent: boolean;
  name: string;
  recurrency?: Recurrency;
}

/**
 * The decimals an income is kept with: its currency's, two at least. A monthly equivalent is a
 * share of a yearly amount, not a payment, so a yen one keeps two: 2200 yen a year is 183.33 a
 * month, and whole yen would add up to 2196.
 */
const incomeDecimals = (budget: Budget) => Math.max(DISPLAY_SCALE, currencyDecimals(budget.currencyKey.code));

/** A one-off income has no frequency of its own and is stored as a monthly one. */
function setIncomeAmount(income: BudgetTemplateIncome, budget: Budget, input: BudgetIncomeInput) {
  // Half away from zero, as the database rounded it when the column held two decimals.
  income.amount = Number(big(input.amount).round(incomeDecimals(budget), Big.roundHalfUp));
  income.recurrency = input.isRecurrent && input.recurrency ? input.recurrency : Recurrency.MONTHLY;
}

/** A new income row of `budget`, whose currency is loaded (see `BudgetIncomeInput`). */
export function newBudgetIncome(budget: Budget, input: BudgetIncomeInput): BudgetTemplateIncome {
  const income = new BudgetTemplateIncome();
  income.budgetKey = budget;
  income.name = input.name;
  setIncomeAmount(income, budget, input);
  return income;
}

/** An income sent to an existing budget: added, or replacing the budget's income it names. */
export interface AddedBudgetIncomeInput extends BudgetIncomeInput {
  /** The budget's income this one replaces (`budgetTemplateIncomeKey`); without it, it is added. */
  replaceIncomeKey?: number;
}

/**
 * Adds incomes to an existing budget the caller can see, and answers with all of the budget's
 * incomes afterwards, or null when there is no such budget (another household's, another
 * member's personal one, or a deleted one: the tenant filter hides them).
 *
 * An income that names one of the budget's incomes (`replaceIncomeKey`) replaces that income's
 * amount and frequency, and the budget keeps its name for it; any other is added as a new income,
 * whatever its name, since a name says nothing across languages ("Salary", "Salário"). A key that
 * is not one of this budget's incomes is refused (400), the same for another household's income as
 * for one that does not exist, as is an amount with more decimals than the budget keeps
 * (`incomeDecimals`), and nothing is changed. The budget row is locked for the change, so
 * a save that waits for a deletion of the budget finds no budget.
 */
export async function addIncomesToBudget(
  em: EntityManager,
  input: { budgetKey: number; incomes: AddedBudgetIncomeInput[]; tenant: Tenant },
): Promise<BudgetTemplateIncome[] | null> {
  return em.transactional(async (tx) => {
    const budget = await tx.findOne(
      Budget,
      { budgetKey: input.budgetKey, deletedAt: null, tenantKey: input.tenant },
      { lockMode: LockMode.PESSIMISTIC_WRITE },
    );
    if (!budget) return null;
    await tx.populate(budget, ['currencyKey']);
    const decimals = incomeDecimals(budget);
    if (input.incomes.some(({ amount }) => toNumber(amount, decimals) !== toNumber(amount))) {
      throw new BadRequestError(`Amount must have at most ${decimals} decimals`);
    }

    const existing = await tx.find(BudgetTemplateIncome, { budgetKey: budget }, { orderBy: { budgetTemplateIncomeKey: 'asc' } });
    const byKey = new Map(existing.map((income) => [income.budgetTemplateIncomeKey, income]));

    for (const income of input.incomes) {
      if (income.replaceIncomeKey === undefined) {
        tx.persist(newBudgetIncome(budget, income));
        continue;
      }
      const replaced = byKey.get(income.replaceIncomeKey);
      if (!replaced) throw new BadRequestError('replaceIncomeKey names no income of this budget');
      setIncomeAmount(replaced, budget, income);
    }
    await tx.flush();

    return tx.find(BudgetTemplateIncome, { budgetKey: budget }, { orderBy: { budgetTemplateIncomeKey: 'asc' } });
  });
}
