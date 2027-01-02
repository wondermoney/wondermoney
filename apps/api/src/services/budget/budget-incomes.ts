import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { Big } from 'big.js';

import { Budget } from '@entity/Budget';
import { BudgetTemplateIncome } from '@entity/BudgetTemplateIncome';
import type { Tenant } from '@entity/Tenant';
import { type BudgetMonth, budgetMonthNumber } from '@service/budget/budget-period';
import { Recurrency } from '@utils/budget';
import { BadRequestError, NotFoundError } from '@utils/errors';
import { big, displayScale, toNumber } from '@utils/money';

/**
 * Clients send a one-time payment in full and recurring payments as monthly equivalents.
 * Keep the original frequency for display. A month's total sums its matching rows directly.
 */
export interface BudgetIncomeInput {
  amount: number;
  isRecurrent: boolean;
  name: string;
  oneTimeMonth?: number;
  recurrency?: 'ONE_TIME' | Recurrency;
}

/**
 * The decimals an income is kept with: its currency's, two at least. A monthly equivalent is a
 * share of a yearly amount, not a payment, so a yen one keeps two: 2200 yen a year is 183.33 a
 * month, and whole yen would add up to 2196.
 */
const incomeDecimals = (budget: Budget) => displayScale(budget.currencyKey.code);

export function incomesForMonth(incomes: BudgetTemplateIncome[], month: BudgetMonth) {
  const key = budgetMonthNumber(month);
  return incomes.filter(({ oneTimeMonth }) => oneTimeMonth == null || oneTimeMonth === key);
}

/** An older client sends an already averaged amount even with isRecurrent off. Only ONE_TIME
 * sends the full payment. Its distinct frequency also stops an old server accepting it as monthly. */
function setIncomeAmount(income: BudgetTemplateIncome, budget: Budget, input: Partial<BudgetIncomeInput>) {
  if (input.amount !== undefined) {
    // Half away from zero, as the database rounded it when the column held two decimals.
    income.amount = Number(big(input.amount).round(incomeDecimals(budget), Big.roundHalfUp));
  }
  if (input.isRecurrent !== undefined || input.recurrency !== undefined) {
    income.oneTimeMonth = input.recurrency === 'ONE_TIME' ? input.oneTimeMonth : null;
    income.recurrency = input.isRecurrent !== false && input.recurrency && input.recurrency !== 'ONE_TIME' ? input.recurrency : Recurrency.MONTHLY;
  }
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
  return withLockedBudget(em, input, async (tx, budget) => {
    assertKeptDecimals(budget, input.incomes);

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
  });
}

/**
 * Changes one income of a budget the caller can see: its name, amount and frequency, each only when
 * sent, so that it keeps what someone else changed about the rest. Answers and locks as
 * `addIncomesToBudget` does; an income that is not one of this budget's is not found (404), whoever's
 * it is.
 */
export async function updateBudgetIncome(
  em: EntityManager,
  input: { budgetKey: number; income: Partial<BudgetIncomeInput>; incomeKey: number; tenant: Tenant },
): Promise<BudgetTemplateIncome[] | null> {
  return withLockedBudget(em, input, async (tx, budget) => {
    assertKeptDecimals(budget, [input.income]);
    const income = await budgetIncomeOrThrow(tx, budget, input.incomeKey);
    if (input.income.name !== undefined) income.name = input.income.name;
    setIncomeAmount(income, budget, input.income);
  });
}

/** Removes one income from a budget the caller can see. Answers as `updateBudgetIncome` does. */
export async function deleteBudgetIncome(
  em: EntityManager,
  input: { budgetKey: number; incomeKey: number; tenant: Tenant },
): Promise<BudgetTemplateIncome[] | null> {
  return withLockedBudget(em, input, async (tx, budget) => {
    tx.remove(await budgetIncomeOrThrow(tx, budget, input.incomeKey));
  });
}

function assertKeptDecimals(budget: Budget, incomes: readonly Partial<BudgetIncomeInput>[]) {
  const decimals = incomeDecimals(budget);
  if (incomes.some(({ amount }) => amount !== undefined && toNumber(amount, decimals) !== toNumber(amount))) {
    throw new BadRequestError(`Amount must have at most ${decimals} decimals`);
  }
}

async function budgetIncomeOrThrow(tx: EntityManager, budget: Budget, incomeKey: number) {
  const income = await tx.findOne(BudgetTemplateIncome, { budgetKey: budget, budgetTemplateIncomeKey: incomeKey });
  if (!income) throw new NotFoundError('Income not found');
  return income;
}

/**
 * Runs `change` on the budget with its row locked and answers with the budget's incomes afterwards,
 * oldest first, or null when the caller has no such budget.
 */
async function withLockedBudget(
  em: EntityManager,
  { budgetKey, tenant }: { budgetKey: number; tenant: Tenant },
  change: (tx: EntityManager, budget: Budget) => Promise<void>,
): Promise<BudgetTemplateIncome[] | null> {
  return em.transactional(async (tx) => {
    const budget = await tx.findOne(
      Budget,
      { budgetKey, deletedAt: null, tenantKey: tenant },
      { lockMode: LockMode.PESSIMISTIC_WRITE },
    );
    if (!budget) return null;
    await tx.populate(budget, ['currencyKey']);
    await change(tx, budget);
    await tx.flush();

    return tx.find(BudgetTemplateIncome, { budgetKey: budget }, { orderBy: { budgetTemplateIncomeKey: 'asc' } });
  });
}
