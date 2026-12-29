import { appLang, type AppLang } from "./appLinks";
import type { CompoundInterestResult } from "./calculators/compoundInterest";
import type { EarlyRepaymentResult } from "./calculators/earlyRepayment";
import type { FireResult } from "./calculators/fire";
import type { PersonalLoanResult } from "./calculators/personalLoan";
import type { Porta65Result } from "./calculators/porta65";
import type { Lang } from "./i18nLocale";

/**
 * Cross-app handoff contract for carrying selected calculator results from wonder.money
 * into the app.wonder.money budget or goal review screens.
 *
 * Mirrored and strictly validated by `apps/web/lib/calculator-handoff/schema.ts`.
 * Personal figures travel ONLY in a POST body -> HttpOnly cookie, never in URLs or analytics.
 */
export const CALCULATOR_HANDOFF_VERSION = 1 as const;

export const CALCULATOR_HANDOFF_TOOLS = [
  "toolMortgage",
  "toolPurchaseTaxes",
  "toolRentUpdate",
  "toolPropertyTax",
  "toolIrsAnnual",
  "toolNetSalary",
  "toolChristmasAllowance",
  "toolHolidayAllowance",
  "toolSavingsGoal",
  "pageFireCalculator",
  "toolElectricityTariffComparison",
  "toolCompoundInterest",
  "toolPorta65",
  "toolEarlyRepayment",
  "toolPersonalLoan",
] as const;

export type CalculatorHandoffToolId = (typeof CALCULATOR_HANDOFF_TOOLS)[number];

export const CALCULATOR_HANDOFF_RECURRENCIES = ["MONTHLY", "ANNUALLY"] as const;
export type CalculatorHandoffRecurrency = (typeof CALCULATOR_HANDOFF_RECURRENCIES)[number];

export const CALCULATOR_HANDOFF_CATEGORIES = [
  "MORTGAGE",
  "RENT_AND_MAINTENANCE",
  "INSURANCE",
  "TAXES_AND_GOVERNMENT_FEES",
  "HEALTH",
  "EDUCATION",
  "HOUSING",
  "ELECTRICITY",
  "LOAN",
] as const;

export type CalculatorHandoffCategoryKey = (typeof CALCULATOR_HANDOFF_CATEGORIES)[number];

export const CALCULATOR_HANDOFF_ITEM_KEYS = [
  "mortgage_payment",
  "mortgage_fees",
  "monthly_rent",
  "property_tax",
  "irs_payable",
  "irs_rent",
  "irs_health",
  "irs_education",
  "electricity",
  "rent_to_pay",
  "loan_payment",
] as const;

export type CalculatorHandoffItemKey = (typeof CALCULATOR_HANDOFF_ITEM_KEYS)[number];

/**
 * Incomes a budget handoff proposes. The app sets a budget's incomes when it creates the budget, so
 * a handoff with incomes is saved as a new budget.
 */
export const CALCULATOR_HANDOFF_INCOME_KEYS = ["net_salary", "salary_allowances"] as const;

export type CalculatorHandoffIncomeKey = (typeof CALCULATOR_HANDOFF_INCOME_KEYS)[number];

export const CALCULATOR_HANDOFF_GOAL_PRESETS = [
  "home_purchase_cash",
  "property_tax",
  "irs_payable",
  "irs_refund",
  "christmas_allowance",
  "holiday_allowance",
  "savings_goal",
  "financial_independence",
  "investment_goal",
] as const;

export type CalculatorHandoffGoalPresetKey = (typeof CALCULATOR_HANDOFF_GOAL_PRESETS)[number];

export interface CalculatorBudgetHandoffItem {
  readonly id: CalculatorHandoffItemKey;
  readonly suggestedCategory: CalculatorHandoffCategoryKey;
  readonly amount: number;
  readonly recurrency: CalculatorHandoffRecurrency;
}

export interface CalculatorBudgetHandoffIncome {
  readonly id: CalculatorHandoffIncomeKey;
  readonly amount: number;
  readonly recurrency: CalculatorHandoffRecurrency;
}

export interface CalculatorBudgetHandoffPayload {
  readonly version: typeof CALCULATOR_HANDOFF_VERSION;
  readonly source: CalculatorHandoffToolId;
  readonly locale: AppLang;
  readonly target: "budget";
  readonly currency: "EUR";
  /** Spending lines; empty when the handoff carries only incomes. */
  readonly items: readonly CalculatorBudgetHandoffItem[];
  readonly incomes?: readonly CalculatorBudgetHandoffIncome[];
}

export interface CalculatorGoalHandoffPayload {
  readonly version: typeof CALCULATOR_HANDOFF_VERSION;
  readonly source: CalculatorHandoffToolId;
  readonly locale: AppLang;
  readonly target: "goal";
  readonly currency: "EUR";
  readonly goal: {
    readonly presetKey: CalculatorHandoffGoalPresetKey;
    readonly targetAmount: number;
    readonly monthlyContributionTarget?: number;
    /** Months from the day the goal is saved to its target date. */
    readonly targetMonths?: number;
  };
}

export type CalculatorHandoffPayload =
  | CalculatorBudgetHandoffPayload
  | CalculatorGoalHandoffPayload;

const MAX_HANDOFF_AMOUNT = 999_999_999;

const ANALYTICS_TOOL_NAMES: Record<CalculatorHandoffToolId, string> = {
  toolMortgage: "mortgage",
  toolPurchaseTaxes: "purchase_taxes",
  toolRentUpdate: "rent_update",
  toolPropertyTax: "property_tax",
  toolIrsAnnual: "irs_annual",
  toolNetSalary: "net_salary",
  toolChristmasAllowance: "christmas_allowance",
  toolHolidayAllowance: "holiday_allowance",
  toolSavingsGoal: "savings_goal",
  pageFireCalculator: "fire",
  toolElectricityTariffComparison: "electricity_tariff_comparison",
  toolCompoundInterest: "compound_interest",
  toolPorta65: "porta65",
  toolEarlyRepayment: "early_repayment",
  toolPersonalLoan: "personal_loan",
};

/** The longest goal period a handoff carries: 100 years. */
const MAX_HANDOFF_TARGET_MONTHS = 1200;

function normalizeAmount(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value * 100) / 100;
  if (rounded <= 0 || rounded > MAX_HANDOFF_AMOUNT) return null;
  return rounded;
}

/** Mortgage calculator -> proposed monthly mortgage and optional insurance/fees budget items. */
export function buildMortgageBudgetHandoff(
  locale: Lang,
  result: Readonly<{ monthlyPayment: number; monthlyTotal: number }>,
): CalculatorBudgetHandoffPayload | null {
  const items: CalculatorBudgetHandoffItem[] = [];
  const payment = normalizeAmount(result.monthlyPayment);
  if (payment !== null) {
    items.push({
      id: "mortgage_payment",
      suggestedCategory: "MORTGAGE",
      amount: payment,
      recurrency: "MONTHLY",
    });
  }
  const fees = normalizeAmount(result.monthlyTotal - result.monthlyPayment);
  if (fees !== null) {
    items.push({
      id: "mortgage_fees",
      suggestedCategory: "INSURANCE",
      amount: fees,
      recurrency: "MONTHLY",
    });
  }
  if (items.length === 0) return null;
  return {
    version: CALCULATOR_HANDOFF_VERSION,
    source: "toolMortgage",
    locale: appLang(locale),
    target: "budget",
    currency: "EUR",
    items,
  };
}

/** Rent update calculator -> proposed updated monthly rent budget item. */
export function buildRentUpdateBudgetHandoff(
  locale: Lang,
  result: Readonly<{ monthlyRentCents: number }>,
): CalculatorBudgetHandoffPayload | null {
  const monthlyRent = normalizeAmount(result.monthlyRentCents / 100);
  if (monthlyRent === null) return null;
  return {
    version: CALCULATOR_HANDOFF_VERSION,
    source: "toolRentUpdate",
    locale: appLang(locale),
    target: "budget",
    currency: "EUR",
    items: [
      {
        id: "monthly_rent",
        suggestedCategory: "RENT_AND_MAINTENANCE",
        amount: monthlyRent,
        recurrency: "MONTHLY",
      },
    ],
  };
}

/** Property tax (IMI) calculator -> annual budget line item and/or savings goal. */
export function buildPropertyTaxHandoffs(
  locale: Lang,
  result: Readonly<{ annualTax: number; monthlyProvision: number }>,
): {
  readonly budget: CalculatorBudgetHandoffPayload | null;
  readonly goal: CalculatorGoalHandoffPayload | null;
} {
  const annualTax = normalizeAmount(result.annualTax);
  if (annualTax === null) return { budget: null, goal: null };

  const monthlyProvision = normalizeAmount(result.monthlyProvision);
  const resolvedLocale = appLang(locale);

  return {
    budget: {
      version: CALCULATOR_HANDOFF_VERSION,
      source: "toolPropertyTax",
      locale: resolvedLocale,
      target: "budget",
      currency: "EUR",
      items: [
        {
          id: "property_tax",
          suggestedCategory: "TAXES_AND_GOVERNMENT_FEES",
          amount: annualTax,
          recurrency: "ANNUALLY",
        },
      ],
    },
    goal: {
      version: CALCULATOR_HANDOFF_VERSION,
      source: "toolPropertyTax",
      locale: resolvedLocale,
      target: "goal",
      currency: "EUR",
      goal: {
        presetKey: "property_tax",
        targetAmount: annualTax,
        ...(monthlyProvision !== null ? { monthlyContributionTarget: monthlyProvision } : {}),
      },
    },
  };
}

/** Home purchase cash / closing taxes calculator -> savings goal for upfront purchase cash. */
export function buildPurchaseTaxesGoalHandoff(
  locale: Lang,
  result: Readonly<{ cashPurchase: boolean; totalFinanced: number; totalCash: number }>,
): CalculatorGoalHandoffPayload | null {
  const targetAmount = normalizeAmount(
    result.cashPurchase ? result.totalCash : result.totalFinanced,
  );
  if (targetAmount === null) return null;
  return {
    version: CALCULATOR_HANDOFF_VERSION,
    source: "toolPurchaseTaxes",
    locale: appLang(locale),
    target: "goal",
    currency: "EUR",
    goal: {
      presetKey: "home_purchase_cash",
      targetAmount,
    },
  };
}

/**
 * Annual IRS settlement calculator -> budget items (annual tax payable when > 0, plus monthly
 * equivalents of entered recurring deductible housing/health/education expenses) and/or a savings
 * goal (when a settlement is payable or refunded).
 */
export function buildIrsAnnualHandoffs(
  locale: Lang,
  input: Readonly<{
    balanceCents: number;
    monthlyBalanceCents: number;
    annualRent: number;
    annualHealth: number;
    annualEducation: number;
  }>,
): {
  readonly budget: CalculatorBudgetHandoffPayload | null;
  readonly goal: CalculatorGoalHandoffPayload | null;
} {
  const resolvedLocale = appLang(locale);
  const items: CalculatorBudgetHandoffItem[] = [];

  const payable = input.balanceCents > 0 ? normalizeAmount(input.balanceCents / 100) : null;
  if (payable !== null) {
    items.push({
      id: "irs_payable",
      suggestedCategory: "TAXES_AND_GOVERNMENT_FEES",
      amount: payable,
      recurrency: "ANNUALLY",
    });
  }

  const monthlyRent = normalizeAmount(input.annualRent / 12);
  if (monthlyRent !== null) {
    items.push({
      id: "irs_rent",
      suggestedCategory: "RENT_AND_MAINTENANCE",
      amount: monthlyRent,
      recurrency: "MONTHLY",
    });
  }

  const monthlyHealth = normalizeAmount(input.annualHealth / 12);
  if (monthlyHealth !== null) {
    items.push({
      id: "irs_health",
      suggestedCategory: "HEALTH",
      amount: monthlyHealth,
      recurrency: "MONTHLY",
    });
  }

  const monthlyEducation = normalizeAmount(input.annualEducation / 12);
  if (monthlyEducation !== null) {
    items.push({
      id: "irs_education",
      suggestedCategory: "EDUCATION",
      amount: monthlyEducation,
      recurrency: "MONTHLY",
    });
  }

  const budget: CalculatorBudgetHandoffPayload | null =
    items.length > 0
      ? {
          version: CALCULATOR_HANDOFF_VERSION,
          source: "toolIrsAnnual",
          locale: resolvedLocale,
          target: "budget",
          currency: "EUR",
          items,
        }
      : null;

  let goal: CalculatorGoalHandoffPayload | null = null;
  if (payable !== null) {
    const monthlyReserve = normalizeAmount(Math.abs(input.monthlyBalanceCents) / 100);
    goal = {
      version: CALCULATOR_HANDOFF_VERSION,
      source: "toolIrsAnnual",
      locale: resolvedLocale,
      target: "goal",
      currency: "EUR",
      goal: {
        presetKey: "irs_payable",
        targetAmount: payable,
        ...(monthlyReserve !== null ? { monthlyContributionTarget: monthlyReserve } : {}),
      },
    };
  } else if (input.balanceCents < 0) {
    const refund = normalizeAmount(Math.abs(input.balanceCents) / 100);
    if (refund !== null) {
      goal = {
        version: CALCULATOR_HANDOFF_VERSION,
        source: "toolIrsAnnual",
        locale: resolvedLocale,
        target: "goal",
        currency: "EUR",
        goal: {
          presetKey: "irs_refund",
          targetAmount: refund,
        },
      };
    }
  }

  return { budget, goal };
}

/**
 * Net salary calculator -> a new budget's incomes: the monthly net pay, and the two allowances'
 * net once a year when they are paid on their own (not in twelfths, which the monthly pay
 * already includes). Together they make the year's net pay.
 */
export function buildNetSalaryBudgetHandoff(
  locale: Lang,
  result: Readonly<{
    monthly: Readonly<{ netCents: number }>;
    allowancePayment: Readonly<{ netCents: number }> | null;
  }>,
): CalculatorBudgetHandoffPayload | null {
  const monthlyNet = normalizeAmount(result.monthly.netCents / 100);
  if (monthlyNet === null) return null;
  const incomes: CalculatorBudgetHandoffIncome[] = [
    { id: "net_salary", amount: monthlyNet, recurrency: "MONTHLY" },
  ];
  const allowances = result.allowancePayment
    ? normalizeAmount((2 * result.allowancePayment.netCents) / 100)
    : null;
  if (allowances !== null) {
    incomes.push({ id: "salary_allowances", amount: allowances, recurrency: "ANNUALLY" });
  }
  return {
    version: CALCULATOR_HANDOFF_VERSION,
    source: "toolNetSalary",
    locale: appLang(locale),
    target: "budget",
    currency: "EUR",
    items: [],
    incomes,
  };
}

/**
 * Christmas or holiday allowance calculator -> a goal to save the year's net amount. Paid in
 * twelfths, the calculator's answer is the net of each, so it goes as the monthly contribution.
 */
export function buildAllowanceGoalHandoff(
  locale: Lang,
  kind: "christmas" | "holiday",
  result: Readonly<{
    total: Readonly<{ netCents: number }>;
    twelfth: Readonly<{ netCents: number }> | null;
  }>,
): CalculatorGoalHandoffPayload | null {
  const targetAmount = normalizeAmount(result.total.netCents / 100);
  const monthly = result.twelfth ? normalizeAmount(result.twelfth.netCents / 100) : null;
  if (targetAmount === null || (result.twelfth && monthly === null)) return null;
  return {
    version: CALCULATOR_HANDOFF_VERSION,
    source: kind === "christmas" ? "toolChristmasAllowance" : "toolHolidayAllowance",
    locale: appLang(locale),
    target: "goal",
    currency: "EUR",
    goal: {
      presetKey: kind === "christmas" ? "christmas_allowance" : "holiday_allowance",
      targetAmount,
      ...(monthly !== null ? { monthlyContributionTarget: monthly } : {}),
    },
  };
}

/**
 * Savings goal calculator -> a goal with its target, monthly contribution and period, once the
 * calculator reached an answer (solved, or reached by growth or by the savings already made).
 * Solving for the final amount, the goal's target is that final balance.
 */
export function buildSavingsGoalHandoff(
  locale: Lang,
  result: Readonly<{
    status: string;
    solveFor: string;
    goalAmount: number;
    finalBalance: number;
    monthlyContribution: number;
    months: number | null;
    balanceTooLarge: boolean;
  }>,
): CalculatorGoalHandoffPayload | null {
  if (!["solved", "growthAlone", "reached"].includes(result.status)) return null;
  if (result.solveFor === "finalAmount" && result.balanceTooLarge) return null;
  const targetAmount = normalizeAmount(
    result.solveFor === "finalAmount" ? result.finalBalance : result.goalAmount,
  );
  if (targetAmount === null) return null;
  const monthly = normalizeAmount(result.monthlyContribution);
  const months =
    result.months !== null &&
    Number.isInteger(result.months) &&
    result.months > 0 &&
    result.months <= MAX_HANDOFF_TARGET_MONTHS
      ? result.months
      : null;
  return {
    version: CALCULATOR_HANDOFF_VERSION,
    source: "toolSavingsGoal",
    locale: appLang(locale),
    target: "goal",
    currency: "EUR",
    goal: {
      presetKey: "savings_goal",
      targetAmount,
      ...(monthly !== null ? { monthlyContributionTarget: monthly } : {}),
      ...(months !== null ? { targetMonths: months } : {}),
    },
  };
}

/**
 * FIRE calculator -> a long-term goal: the FIRE number, to the euro as the page shows it, and the
 * monthly amount typed. Both are in today's money, which the app's review screen says. Only while
 * the plan gets there: a number already covered or never reached has nothing to follow. The
 * projected date stays on the page, since it rests on a return and on assets the goal does not hold.
 */
export function buildFireGoalHandoff(
  locale: Lang,
  result: Pick<FireResult, "status" | "fireNumber" | "inputs">,
): CalculatorGoalHandoffPayload | null {
  if (result.status !== "projected") return null;
  const targetAmount = normalizeAmount(Math.round(result.fireNumber));
  const monthly = normalizeAmount(result.inputs.monthlyContribution);
  if (targetAmount === null || (result.inputs.monthlyContribution > 0 && monthly === null)) return null;
  return {
    version: CALCULATOR_HANDOFF_VERSION,
    source: "pageFireCalculator",
    locale: appLang(locale),
    target: "goal",
    currency: "EUR",
    goal: {
      presetKey: "financial_independence",
      targetAmount,
      ...(monthly !== null ? { monthlyContributionTarget: monthly } : {}),
    },
  };
}

/**
 * Electricity tariff comparison -> a monthly budget line for electricity: a month's cost, taxes
 * included as the page shows it. The page has no chosen offer (the tick on a row only compares), so
 * the cost is the cheapest listed offer's, or the visitor's own tariff's when that costs less
 * (`budgetCost`), and the card says which.
 */
export function buildElectricityBudgetHandoff(
  locale: Lang,
  monthlyCost: number,
): CalculatorBudgetHandoffPayload | null {
  const amount = normalizeAmount(monthlyCost);
  if (amount === null) return null;
  return {
    version: CALCULATOR_HANDOFF_VERSION,
    source: "toolElectricityTariffComparison",
    locale: appLang(locale),
    target: "budget",
    currency: "EUR",
    items: [{ id: "electricity", suggestedCategory: "ELECTRICITY", amount, recurrency: "MONTHLY" }],
  };
}

/**
 * Compound interest calculator -> an investment goal: the final value the page highlights, which is
 * nominal and counts the assumed return (the app's review screen says both), and the monthly amount
 * and period typed. Without a monthly amount the period stays on the page: from a date alone the app
 * works out what to put in each month, and here growth does it all.
 */
export function buildCompoundInterestGoalHandoff(
  locale: Lang,
  result: Pick<CompoundInterestResult, "status" | "nominal" | "inputs">,
): CalculatorGoalHandoffPayload | null {
  if (result.status !== "ok" || !result.nominal) return null;
  const targetAmount = normalizeAmount(result.nominal.finalValue);
  const monthly = normalizeAmount(result.inputs.monthlyContribution);
  // An amount above the app's limit would be lost on the way.
  if (targetAmount === null || (monthly === null && result.inputs.monthlyContribution > MAX_HANDOFF_AMOUNT)) return null;
  return {
    version: CALCULATOR_HANDOFF_VERSION,
    source: "toolCompoundInterest",
    locale: appLang(locale),
    target: "goal",
    currency: "EUR",
    goal: {
      presetKey: "investment_goal",
      targetAmount,
      ...(monthly !== null
        ? { monthlyContributionTarget: monthly, targetMonths: result.inputs.years * 12 }
        : {}),
    },
  };
}

/**
 * Porta 65 Jovem -> a monthly budget line for the rent the visitor still pays, as the page's "Rent
 * left for you" shows it: what the estimated grant leaves, or the whole rent when there is none, which
 * is then what they pay. The grant itself is not sent as an income, since it is already taken off.
 */
export function buildPorta65BudgetHandoff(
  locale: Lang,
  result: Pick<Porta65Result, "outOfPocketCents">,
): CalculatorBudgetHandoffPayload | null {
  const amount = normalizeAmount(result.outOfPocketCents / 100);
  if (amount === null) return null;
  return {
    version: CALCULATOR_HANDOFF_VERSION,
    source: "toolPorta65",
    locale: appLang(locale),
    target: "budget",
    currency: "EUR",
    items: [{ id: "rent_to_pay", suggestedCategory: "RENT_AND_MAINTENANCE", amount, recurrency: "MONTHLY" }],
  };
}

/** A loan's instalment as a monthly budget line. The loan can be for anything, so not "MORTGAGE". */
function loanPaymentHandoff(
  locale: Lang,
  source: "toolEarlyRepayment" | "toolPersonalLoan",
  monthlyPayment: number,
): CalculatorBudgetHandoffPayload | null {
  const amount = normalizeAmount(monthlyPayment);
  if (amount === null) return null;
  return {
    version: CALCULATOR_HANDOFF_VERSION,
    source,
    locale: appLang(locale),
    target: "budget",
    currency: "EUR",
    items: [{ id: "loan_payment", suggestedCategory: "LOAN", amount, recurrency: "MONTHLY" }],
  };
}

/**
 * Early repayment calculator -> the loan's new instalment, when the repayment lowers it and more than
 * one is left. Only for that outcome: with a shorter term the instalment is the one already paid, so a
 * budget has nothing new to hold, and the answer (the time saved) is not an amount. The repayment and
 * its fee are paid once, so they are never sent.
 */
export function buildEarlyRepaymentBudgetHandoff(
  locale: Lang,
  result: Pick<EarlyRepaymentResult, "lowerPayment">,
): CalculatorBudgetHandoffPayload | null {
  const { monthlyPayment, months, paymentReduction } = result.lowerPayment;
  if (months <= 1 || paymentReduction <= 0) return null;
  return loanPaymentHandoff(locale, "toolEarlyRepayment", monthlyPayment);
}

/**
 * Personal loan calculator -> the instalment of the loan entered, monthly fees included as the page
 * shows it. The offers compared further down are never sent: the page has no chosen one, and taking
 * the cheapest would read as a recommendation.
 */
export function buildPersonalLoanBudgetHandoff(
  locale: Lang,
  result: Pick<PersonalLoanResult, "monthlyPayment">,
): CalculatorBudgetHandoffPayload | null {
  return loanPaymentHandoff(locale, "toolPersonalLoan", result.monthlyPayment);
}

/** Compact JSON serialization sent inside a hidden POST form field (never in a URL). */
export function serializeCalculatorHandoff(payload: CalculatorHandoffPayload): string {
  return JSON.stringify(payload);
}

/**
 * Coarse, privacy-safe analytics payload for a user-initiated handoff click.
 * Contains ONLY the tool name, target kind (`budget` | `goal`), page type and the page's
 * landing source (its route id, `landingSource.ts`) — never amounts, categories, or personal
 * tax/housing inputs.
 */
export function buildHandoffAnalyticsPayload(
  payload: CalculatorHandoffPayload,
  pageType: string,
  landingSource?: string,
): {
  readonly event: "calculator_handoff_started";
  readonly tool: string;
  readonly target: "budget" | "goal";
  readonly page_type: string;
  readonly landing_source?: string;
} {
  return {
    event: "calculator_handoff_started",
    tool: ANALYTICS_TOOL_NAMES[payload.source],
    target: payload.target,
    page_type: pageType,
    ...(landingSource ? { landing_source: landingSource } : {}),
  };
}
