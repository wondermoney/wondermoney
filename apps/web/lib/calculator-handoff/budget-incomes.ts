import type { BudgetIncome } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";

import type { CalculatorHandoffIncomeKey } from "./schema";

/** The salary word in each of the app's languages (en, pt, es, it), without accents. */
const SALARY_WORDS = [
  "salary",
  "salaries",
  "salario",
  "salarios",
  "stipendio",
  "stipendi",
];

/** Words naming holiday and Christmas pay in the app's languages, without accents. */
const ALLOWANCE_WORDS = [
  "allowance",
  "allowances",
  "holiday",
  "holidays",
  "christmas",
  "vacation",
  "subsidio",
  "subsidios",
  "ferias",
  "natal",
  "vacaciones",
  "navidad",
  "paga extra",
  "pagas extra",
  "ferie",
  "tredicesima",
  "quattordicesima",
  "indennita",
];

/** A name in lower case without accents: "Subsídio de Natal" reads as "subsidio de natal". */
function foldName(name: string) {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

const namesAny = (name: string, words: readonly string[]) => {
  const folded = ` ${foldName(name).replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  return words.some((word) => folded.includes(` ${word} `));
};

/** A budget's income that can be named to replace: current servers send its key. */
export type ReplaceableBudgetIncome = BudgetIncome & {
  budgetTemplateIncomeKey: number;
};

/** The budget's incomes that can be replaced, oldest first. */
export function replaceableBudgetIncomes(
  incomes: readonly BudgetIncome[],
): ReplaceableBudgetIncome[] {
  return incomes
    .filter(
      (income): income is ReplaceableBudgetIncome =>
        income.oneTimeMonth == null && typeof income.budgetTemplateIncomeKey === "number",
    )
    .sort((a, b) => a.budgetTemplateIncomeKey - b.budgetTemplateIncomeKey);
}

/**
 * The budget's income each handoff income most likely is, by its key, so saving replaces it
 * instead of counting a salary twice. Names are matched by word in any of the app's languages,
 * since a budget made in Portuguese calls its salary "Salário":
 * - the allowances replace an income naming holiday or Christmas pay;
 * - the net salary replaces an income naming a salary, or else the budget's only income
 *   when it is not an allowance (the budget wizard starts with one salary).
 * One budget income is proposed for one handoff income at most; with no likely match, the handoff
 * income is added.
 */
export function proposeReplacedIncomes(
  handoffIncomes: readonly CalculatorHandoffIncomeKey[],
  budgetIncomes: readonly BudgetIncome[],
): Partial<Record<CalculatorHandoffIncomeKey, number>> {
  const candidates = replaceableBudgetIncomes(budgetIncomes);
  const proposal: Partial<Record<CalculatorHandoffIncomeKey, number>> = {};
  const taken = new Set<number>();
  const take = (
    id: CalculatorHandoffIncomeKey,
    income: ReplaceableBudgetIncome | undefined,
  ) => {
    if (!income) return;
    proposal[id] = income.budgetTemplateIncomeKey;
    taken.add(income.budgetTemplateIncomeKey);
  };

  if (handoffIncomes.includes("salary_allowances")) {
    take(
      "salary_allowances",
      candidates.find((income) => namesAny(income.name, ALLOWANCE_WORDS)),
    );
  }
  if (handoffIncomes.includes("net_salary")) {
    const free = candidates.filter(
      (income) =>
        !taken.has(income.budgetTemplateIncomeKey) &&
        !namesAny(income.name, ALLOWANCE_WORDS),
    );
    take(
      "net_salary",
      free.find((income) => namesAny(income.name, SALARY_WORDS)) ??
        (budgetIncomes.length === 1 ? free[0] : undefined),
    );
  }
  return proposal;
}

/** One currency unit in the smallest part a budget income is stored in: four decimals. */
const UNIT_PARTS = 10_000;
const toParts = (amount: number) => Math.round(Number(amount) * UNIT_PARTS);

/**
 * A budget's monthly income now, and after saving the handoff incomes: each `amount` is a
 * monthly equivalent, as the budget stores it, and an income that names one of the budget's
 * replaces that one's amount. Added up in whole parts, so a dinar's third decimal counts and no
 * binary noise does.
 */
export function budgetIncomeTotals(
  budgetIncomes: readonly BudgetIncome[],
  saved: readonly { amount: number; replaceIncomeKey?: number }[],
): { after: number; current: number } {
  const current = budgetIncomes.reduce(
    (sum, income) => sum + toParts(income.amount),
    0,
  );
  const after = saved.reduce((sum, income) => {
    const replaced =
      income.replaceIncomeKey === undefined
        ? undefined
        : budgetIncomes.find(
            (existing) =>
              existing.budgetTemplateIncomeKey === income.replaceIncomeKey,
          );
    return (
      sum + toParts(income.amount) - (replaced ? toParts(replaced.amount) : 0)
    );
  }, current);
  return { after: after / UNIT_PARTS, current: current / UNIT_PARTS };
}
