/**
 * Twelve monthly cash flows, starting in the birth month. Amounts are entered
 * net cash, not an entitlement calculation. Leave income replaces normal
 * household income; the allowance is separate. All sums use integer cents.
 */
import { toBudgetAmount, type HouseholdBudgetParams } from "./householdBudget";
import { FAMILY_ALLOWANCE_TABLES } from "./familyAllowance";

export type BabyBudgetParams = {
  regularIncome: number;
  leaveIncome: number;
  leaveMonths: number;
  householdExpenses: number;
  allowance: number;
  allowanceStart: number;
  recurring: number;
  equipment: number;
  sleep: number;
  carSeat: number;
  purchaseMonth: number;
  childcare: number;
  /** 1–12, or 13 for no attendance in the first year. */
  childcareStart: number;
};

/** The allowance amounts the example uses: 2027's (Portaria n.º 620-F/2026/1, article 2.º). */
export const BABY_BUDGET_ALLOWANCE = FAMILY_ALLOWANCE_TABLES[2027];

/** Fictional January–December 2027 household; band 3 entitlement is assumed. */
export const BABY_BUDGET_EXAMPLE: Readonly<BabyBudgetParams> = {
  regularIncome: 2700, leaveIncome: 2400, leaveMonths: 5,
  householdExpenses: 2210,
  allowance: BABY_BUDGET_ALLOWANCE.amounts[2].upTo36 / 100, allowanceStart: 2,
  recurring: 180, equipment: 600, sleep: 350, carSeat: 250, purchaseMonth: 1,
  childcare: 350, childcareStart: 7,
};

/** When the parental leave and childcare sources were read; the allowance has its own date. */
export const BABY_BUDGET_REVIEWED = "2026-12-03";

const cents = (value: number) => Math.round(toBudgetAmount(value) * 100);
const month = (value: number, min: number, max: number, fallback: number) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value))) : fallback;

export function computeBabyBudget(params: BabyBudgetParams) {
  const leaveMonths = month(params.leaveMonths, 0, 12, 0);
  const allowanceStart = month(params.allowanceStart, 2, 13, 13);
  const childcareStart = month(params.childcareStart, 1, 13, 13);
  const purchaseMonth = month(params.purchaseMonth, 1, 12, 1);
  const purchases = cents(params.equipment) + cents(params.sleep) + cents(params.carSeat);
  let cumulative = 0;
  let lowest = 0;
  const totals = { income: 0, expenses: 0, babyCosts: 0, allowance: 0 };

  const months = Array.from({ length: 12 }, (_, index) => {
    const number = index + 1;
    const salary = cents(number <= leaveMonths ? params.leaveIncome : params.regularIncome);
    const allowance = number >= allowanceStart ? cents(params.allowance) : 0;
    const household = cents(params.householdExpenses);
    const recurring = cents(params.recurring);
    const oneOff = number === purchaseMonth ? purchases : 0;
    const childcare = number >= childcareStart ? cents(params.childcare) : 0;
    const income = salary + allowance;
    const babyCosts = recurring + oneOff + childcare;
    const expenses = household + babyCosts;
    const balance = income - expenses;
    cumulative += balance;
    lowest = Math.min(lowest, cumulative);
    totals.income += income;
    totals.expenses += expenses;
    totals.babyCosts += babyCosts;
    totals.allowance += allowance;

    const budget: HouseholdBudgetParams = {
      incomes: [
        { id: number <= leaveMonths ? "leaveIncome" : "regularIncome", amount: salary / 100 },
        { id: "allowance", amount: allowance / 100 },
      ],
      expenses: [
        { id: "householdExpenses", category: "other", amount: household / 100 },
        { id: "recurring", category: "other", amount: recurring / 100 },
        { id: "equipment", category: "other", amount: number === purchaseMonth ? cents(params.equipment) / 100 : 0 },
        { id: "sleep", category: "other", amount: number === purchaseMonth ? cents(params.sleep) / 100 : 0 },
        { id: "carSeat", category: "other", amount: number === purchaseMonth ? cents(params.carSeat) / 100 : 0 },
        { id: "childcare", category: "other", amount: childcare / 100 },
      ],
    };
    return {
      month: number, income: income / 100, allowance: allowance / 100,
      household: household / 100, recurring: recurring / 100, purchases: oneOff / 100,
      childcare: childcare / 100, expenses: expenses / 100, balance: balance / 100,
      cumulative: cumulative / 100, budget,
    };
  });

  return {
    months, income: totals.income / 100, expenses: totals.expenses / 100,
    balance: (totals.income - totals.expenses) / 100,
    babyCosts: totals.babyCosts / 100, allowance: totals.allowance / 100,
    openingBuffer: Math.max(0, -lowest) / 100,
  };
}
