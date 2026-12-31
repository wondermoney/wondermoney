import { currencyDecimals } from "@wondermoney/shared/budget-recurrence";
import { roundedUnits } from "@wondermoney/shared/decimal";
import { z } from "zod";

import type { Category } from "@/lib/api/category/useCategories";
import {
  countsAsSpending,
  getBudgetableCategories,
} from "@/lib/utils/categories";
import { roundedHundredths } from "@/lib/utils/decimal-rounding";

/**
 * Contract for the cross-app handoff from `wonder.money` calculators into
 * `app.wonder.money` budget and goal review screens.
 *
 * Mirrored by `apps/landing/src/lib/calculatorHandoff.ts`.
 * Personal figures travel only through an HTTP POST body into a short-lived
 * `HttpOnly; SameSite=Lax` cookie, never in query parameters, paths, or analytics.
 */
export const CALCULATOR_HANDOFF_COOKIE_NAME = "wm_calc_handoff";
export const CALCULATOR_HANDOFF_MAX_AGE_SECONDS = 30 * 60;
export const CALCULATOR_HANDOFF_MAX_PAYLOAD_BYTES = 4096;
export const CALCULATOR_HANDOFF_VERSION = 1 as const;
const MAX_HANDOFF_AMOUNT = 999_999_999;
const MAX_HANDOFF_TARGET_MONTHS = 1200;

/** Cent precision at the handoff boundary, with a strictly positive result. */
export function positiveHandoffAmount(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const amount = roundedHundredths(value) / 100;
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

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
export type CalculatorHandoffRecurrency =
  (typeof CALCULATOR_HANDOFF_RECURRENCIES)[number];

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

export type CalculatorHandoffCategoryKey =
  (typeof CALCULATOR_HANDOFF_CATEGORIES)[number];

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

export type CalculatorHandoffItemKey =
  (typeof CALCULATOR_HANDOFF_ITEM_KEYS)[number];

/**
 * Incomes a budget handoff proposes: saved with a new budget, or added to an existing one, each
 * replacing one of its incomes or added beside them (`CalculatorBudgetHandoffReview`).
 */
export const CALCULATOR_HANDOFF_INCOME_KEYS = [
  "net_salary",
  "salary_allowances",
] as const;

export type CalculatorHandoffIncomeKey =
  (typeof CALCULATOR_HANDOFF_INCOME_KEYS)[number];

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

export type CalculatorHandoffGoalPresetKey =
  (typeof CALCULATOR_HANDOFF_GOAL_PRESETS)[number];

export const CALCULATOR_HANDOFF_LOCALES = [
  "en",
  "pt",
  "es",
  "it",
  "fr",
  "de",
] as const;
export type CalculatorHandoffLocale =
  (typeof CALCULATOR_HANDOFF_LOCALES)[number];

const positiveAmountSchema = z
  .number()
  .finite()
  .positive()
  .max(MAX_HANDOFF_AMOUNT)
  .transform((value, ctx) => {
    const amount = positiveHandoffAmount(value);
    if (amount !== null) return amount;
    ctx.addIssue({
      code: "custom",
      message: "Amount must round to at least one cent",
    });
    return z.NEVER;
  });

const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/u)
  .default("EUR");

export const calculatorBudgetHandoffItemSchema = z.object({
  id: z.enum(CALCULATOR_HANDOFF_ITEM_KEYS),
  suggestedCategory: z.enum(CALCULATOR_HANDOFF_CATEGORIES),
  amount: positiveAmountSchema,
  recurrency: z.enum(CALCULATOR_HANDOFF_RECURRENCIES),
});

export const calculatorBudgetHandoffIncomeSchema = z.object({
  id: z.enum(CALCULATOR_HANDOFF_INCOME_KEYS),
  amount: positiveAmountSchema,
  recurrency: z.enum(CALCULATOR_HANDOFF_RECURRENCIES),
});

export const calculatorBudgetHandoffSchema = z
  .object({
    version: z.literal(CALCULATOR_HANDOFF_VERSION),
    source: z.enum(CALCULATOR_HANDOFF_TOOLS),
    locale: z.enum(CALCULATOR_HANDOFF_LOCALES),
    target: z.literal("budget"),
    currency: currencySchema,
    items: z.array(calculatorBudgetHandoffItemSchema).max(10),
    incomes: z.array(calculatorBudgetHandoffIncomeSchema).max(4).optional(),
  })
  .refine(
    (payload) => payload.items.length + (payload.incomes?.length ?? 0) > 0,
    { message: "A budget handoff proposes at least one item or income" },
  )
  .refine(
    ({ items, incomes = [] }) =>
      new Set(items.map(({ id }) => id)).size === items.length &&
      new Set(incomes.map(({ id }) => id)).size === incomes.length,
    { message: "Each proposed item and income must have a unique identifier" },
  );

export const calculatorGoalHandoffSchema = z.object({
  version: z.literal(CALCULATOR_HANDOFF_VERSION),
  source: z.enum(CALCULATOR_HANDOFF_TOOLS),
  locale: z.enum(CALCULATOR_HANDOFF_LOCALES),
  target: z.literal("goal"),
  currency: currencySchema,
  goal: z.object({
    presetKey: z.enum(CALCULATOR_HANDOFF_GOAL_PRESETS),
    targetAmount: positiveAmountSchema,
    monthlyContributionTarget: positiveAmountSchema.optional(),
    /** Months from the day the goal is saved to its target date. */
    targetMonths: z.number().int().min(1).max(MAX_HANDOFF_TARGET_MONTHS).optional(),
  }),
});

export const calculatorHandoffSchema = z.discriminatedUnion("target", [
  calculatorBudgetHandoffSchema,
  calculatorGoalHandoffSchema,
]);

export type CalculatorBudgetHandoffItem = z.infer<
  typeof calculatorBudgetHandoffItemSchema
>;
export type CalculatorBudgetHandoffIncome = z.infer<
  typeof calculatorBudgetHandoffIncomeSchema
>;
export type CalculatorBudgetHandoffPayload = z.infer<
  typeof calculatorBudgetHandoffSchema
>;
export type CalculatorGoalHandoffPayload = z.infer<
  typeof calculatorGoalHandoffSchema
>;
export type CalculatorHandoffPayload = z.infer<typeof calculatorHandoffSchema>;

/** An untrusted handoff as a JSON value: null for text that is empty, too long or not JSON. */
function readHandoffJson(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  if (
    raw.length === 0 ||
    Buffer.byteLength(raw, "utf8") > CALCULATOR_HANDOFF_MAX_PAYLOAD_BYTES
  ) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    // no-excuse-ok: catch -- malformed untrusted input returns null
    return null;
  }
}

/** Validates an untrusted JSON object or JSON string into a typed handoff payload. */
export function parseCalculatorHandoffPayload(
  raw: unknown,
): CalculatorHandoffPayload | null {
  const parsed = calculatorHandoffSchema.safeParse(readHandoffJson(raw));
  return parsed.success ? parsed.data : null;
}

const handoffDestinationSchema = z.object({
  locale: z.enum(CALCULATOR_HANDOFF_LOCALES).optional().catch(undefined),
  target: z.enum(["budget", "goal"]).optional().catch(undefined),
});

/**
 * The review screen a refused handoff was meant for, as far as it says: the website can be a
 * release ahead of the app and send a calculator this version does not know.
 */
export function readCalculatorHandoffDestination(
  raw: unknown,
): Partial<Pick<CalculatorHandoffPayload, "locale" | "target">> {
  const parsed = handoffDestinationSchema.safeParse(readHandoffJson(raw));
  return parsed.success ? parsed.data : {};
}

/** Encodes a validated handoff payload into a compact base64url cookie value. */
export function encodeCalculatorHandoffCookie(
  payload: CalculatorHandoffPayload,
): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/** Decodes and validates a cookie value back into a typed handoff payload. */
export function decodeCalculatorHandoffCookie(
  cookieValue: string | undefined | null,
): CalculatorHandoffPayload | null {
  if (!cookieValue || cookieValue.length > CALCULATOR_HANDOFF_MAX_PAYLOAD_BYTES * 2) {
    return null;
  }
  try {
    const decoded = Buffer.from(cookieValue, "base64url").toString("utf8");
    return parseCalculatorHandoffPayload(decoded);
  } catch {
    // no-excuse-ok: catch -- corrupt or tampered cookie returns null
    return null;
  }
}

/**
 * Clean, parameter-free destination path for the review screen.
 * Never carries personal figures, categories, or query strings.
 */
export function calculatorHandoffDestinationPath(
  payload: { locale: string; target: CalculatorHandoffPayload["target"] },
): string {
  return payload.target === "budget"
    ? `/${payload.locale}/budgets/from-calculator`
    : `/${payload.locale}/goals/from-calculator`;
}

const CATEGORY_CANDIDATES: Record<
  CalculatorHandoffCategoryKey,
  readonly string[]
> = {
  MORTGAGE: ["MORTGAGE", "RENT_MORTGAGE", "RENT_AND_MAINTENANCE", "HOUSING"],
  RENT_AND_MAINTENANCE: [
    "RENT_AND_MAINTENANCE",
    "RENT_MORTGAGE",
    "MORTGAGE",
    "HOUSING",
  ],
  INSURANCE: ["INSURANCE", "SERVICES", "OTHER"],
  TAXES_AND_GOVERNMENT_FEES: [
    "TAXES_AND_GOVERNMENT_FEES",
    "GOVERNMENT_AND_NON_PROFIT",
    "OTHER",
  ],
  HEALTH: ["HEALTH_AND_PHARMACEUTICALS", "HEALTH", "PERSONAL_AND_HEALTHCARE"],
  EDUCATION: ["EDUCATION_AND_COURSES", "EDUCATION", "SERVICES"],
  HOUSING: ["HOUSING", "RENT_AND_MAINTENANCE", "RENT_MORTGAGE", "MORTGAGE"],
  ELECTRICITY: ["ELECTRICITY", "UTILITIES"],
  // No system category is for loans: only a household's own matches, else the person picks one.
  LOAN: ["LOAN", "LOANS"],
};

function normalizeCategoryName(name: string): string {
  return name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
}

/**
 * Picks the best matching subcategory key from the user's WonderMoney categories for a
 * calculator's suggested category, preferring spending categories first. A budget holds
 * subcategories only.
 */
export function resolveSuggestedCategoryKey(
  suggestedCategory: CalculatorHandoffCategoryKey,
  categories: Category[],
): number | null {
  const selectable = getBudgetableCategories(categories);
  if (selectable.length === 0) return null;

  const parentByChildKey = new Map<number, Category>();
  for (const parent of categories) {
    for (const child of parent.childCategory ?? []) {
      parentByChildKey.set(child.categoryKey, parent);
    }
  }

  const spendingSelectable = selectable.filter((cat) =>
    countsAsSpending(cat, parentByChildKey.get(cat.categoryKey)),
  );
  const pools = [spendingSelectable, selectable];
  const candidates = CATEGORY_CANDIDATES[suggestedCategory];

  for (const pool of pools) {
    for (const candidate of candidates) {
      const match = pool.find(
        (category) => normalizeCategoryName(category.name) === candidate,
      );
      if (match) return match.categoryKey;
    }
  }

  return null;
}

/** Monthly spending preview, rounding annual payments in the budget’s smallest units. */
export function calculatorHandoffMonthlyEquivalent(
  amount: number,
  recurrency: CalculatorHandoffRecurrency,
  currency: string,
): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const decimals = currencyDecimals(currency);
  const units = roundedUnits(amount, decimals);
  return (recurrency === "ANNUALLY" ? Math.round(units / 12) : units) / 10 ** decimals;
}
