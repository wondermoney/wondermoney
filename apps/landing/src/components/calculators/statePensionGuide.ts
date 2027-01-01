/**
 * The state pension guide's content for one locale (StatePensionGuide.astro): the worked
 * example's values and figures, the method's formulas and its notes. Every figure comes from
 * `computeStatePension` on the worked example, and every rule value from the calculator's own
 * constants, so the guide never quotes other numbers than the calculator.
 */
import { Banknote, CalendarMinus, HandCoins, Landmark, TrendingDown, Wallet } from "lucide-react";
import {
  ACCRUAL_BANDS,
  EARLY_PENALTY_PER_MONTH_BP,
  PENSION_HORIZON_AGE_MONTHS,
  STATE_PENSION_COMPARISON_EXAMPLE,
  STATE_PENSION_EXAMPLE,
  STATE_PENSION_RULES,
  compareStatePension,
  computeStatePension,
  minimumPensionCents,
} from "@/lib/calculators/statePension";
import { formatMoney, numberFormatter } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import {
  group,
  number,
  operator,
  variable,
  type GuideFigure,
  type GuideFlowOperator,
  type GuideFormulaLine,
  type GuideTerm,
} from "./guideBlocks";

/** Stable ids of the notes the formulas link to: the same in every locale. */
export const STATE_PENSION_GUIDE_IDS = {
  reference: "state-pension-note-reference",
  rate: "state-pension-note-rate",
  ages: "state-pension-note-ages",
  early: "state-pension-note-early",
  late: "state-pension-note-late",
  minimum: "state-pension-note-minimum",
  compare: "state-pension-note-compare",
  gap: "state-pension-note-gap",
  budget: "state-pension-note-budget",
} as const;

export function statePensionExampleResult() {
  const example = computeStatePension(STATE_PENSION_EXAMPLE);
  if (!example.ok) throw new Error("Invalid state pension worked example");
  return example.result;
}

/** The worked example's two dates: its own and its age without penalty compared against it. */
export function statePensionExampleComparison() {
  const comparison = compareStatePension(STATE_PENSION_EXAMPLE, STATE_PENSION_COMPARISON_EXAMPLE);
  if (!comparison.ok) throw new Error("Invalid state pension worked example comparison");
  const breakEvenAgeMonths = comparison.result.breakEvenAgeMonths;
  if (breakEvenAgeMonths === null) throw new Error("The state pension worked example must break even");
  return { ...comparison.result, breakEvenAgeMonths };
}

export type StatePensionGuideContent = {
  values: Record<string, string>;
  pensionFlow: GuideFigure[];
  pensionOperators: GuideFlowOperator[];
  gapFlow: GuideFigure[];
  gapOperators: GuideFlowOperator[];
  formulas: GuideFormulaLine[];
  notes: GuideTerm[];
};

export function buildStatePensionGuide(locale: Lang): StatePensionGuideContent {
  const t = getTranslations(locale);
  const tool = (key: string, values?: Record<string, string>) => t(`tools.statePension.${key}`, values);
  const guide = (key: string, values?: Record<string, string>) => t(`tools.statePension.guide.${key}`, values);
  const ids = STATE_PENSION_GUIDE_IDS;

  const result = statePensionExampleResult();
  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const decimal = (value: number, digits = 2) =>
    numberFormatter(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  const age = (months: number) => tool("ageValue", { years: String(Math.floor(months / 12)), months: String(months % 12) });

  const comparison = statePensionExampleComparison();
  const values = {
    gross: formatMoney(locale, STATE_PENSION_EXAMPLE.grossMonthly, { decimals: 0 }),
    years: String(STATE_PENSION_EXAMPLE.years),
    age: age(STATE_PENSION_EXAMPLE.ageYears * 12 + STATE_PENSION_EXAMPLE.ageMonths),
    statutory: money(result.statutoryCents),
    rate: `${decimal(result.globalRateBp / 100)}%`,
    months: String(result.adjustmentMonths),
    reference: age(result.referenceAgeMonths),
    penalty: `${decimal(result.penaltyBp / 100)}%`,
    monthly: money(result.monthlyCents),
    replacement: `${decimal(result.replacementBp / 100, 1)}%`,
    net: money(result.netPayCents),
    netPension: money(result.netPensionCents),
    gap: money(result.gapCents),
    ageYears: String(comparison.entered.ageYears),
    ageMonths: String(comparison.entered.ageMonths),
    otherYears: String(comparison.alternative.ageYears),
    otherMonths: String(comparison.alternative.ageMonths),
    otherMonthly: money(comparison.alternative.result.monthlyCents),
    horizon: String(PENSION_HORIZON_AGE_MONTHS / 12),
    enteredTotal: money(comparison.entered.cumulativeCents),
    otherTotal: money(comparison.alternative.cumulativeCents),
    breakEvenYears: String(Math.floor(comparison.breakEvenAgeMonths / 12)),
    breakEvenMonths: String(comparison.breakEvenAgeMonths % 12),
  };

  /** The rule values the method's notes quote: 2027 first, 2026 beside it. */
  const rules = STATE_PENSION_RULES[2027];
  const rules2026 = STATE_PENSION_RULES[2026];
  const limitValues = {
    age: values.horizon,
    ias: money(rules.iasCents),
    ias2026: money(rules2026.iasCents),
    normal2026: age(rules2026.normalAgeMonths),
    normal2027: age(rules.normalAgeMonths),
    factor: decimal(rules.sustainabilityFactorBp / 10_000, 4),
    cut: `${decimal((10_000 - rules.sustainabilityFactorBp) / 100)}%`,
    factor2026: decimal(rules2026.sustainabilityFactorBp / 10_000, 4),
    cut2026: `${decimal((10_000 - rules2026.sustainabilityFactorBp) / 100)}%`,
    penalty: `${decimal(EARLY_PENALTY_PER_MONTH_BP / 100, 1)}%`,
    rates: ACCRUAL_BANDS.map((band) => `${decimal(band.rateBp / 100)}%`).join(", "),
    min15: money(minimumPensionCents(2027, 15)),
    min21: money(minimumPensionCents(2027, 21)),
    min31: money(minimumPensionCents(2027, 31)),
    min15of2026: money(minimumPensionCents(2026, 15)),
    min21of2026: money(minimumPensionCents(2026, 21)),
    min31of2026: money(minimumPensionCents(2026, 31)),
  };

  const pensionFlow: GuideFigure[] = [
    { label: tool("result.statutory"), value: values.statutory, icon: Landmark, detail: `${values.rate} × ${values.gross}` },
    {
      label: tool("result.monthly"),
      value: values.monthly,
      icon: CalendarMinus,
      detail: `× (1 − ${values.penalty})`,
    },
    { label: tool("result.netPension"), value: values.netPension, icon: HandCoins },
  ];

  const gapFlow: GuideFigure[] = [
    { label: tool("result.netPay"), value: values.net, icon: Wallet },
    { label: tool("result.netPension"), value: values.netPension, icon: Banknote },
    { label: tool("result.gap"), value: values.gap, icon: TrendingDown, tone: "negative" },
  ];

  const f = (key: string) => guide(`formula.${key}`);
  const one = () => number("1");
  const formulas: GuideFormulaLine[] = [
    {
      result: variable(f("globalRate"), ids.rate),
      expression: [variable(f("annualRate"), ids.rate), operator("×"), variable(f("years"), ids.rate)],
    },
    {
      result: variable(f("statutory"), ids.reference),
      expression: [variable(f("reference"), ids.reference), operator("×"), variable(f("globalRateLower"), ids.rate)],
    },
    {
      result: variable(f("earlyPension"), ids.early),
      expression: [
        variable(f("statutoryLower"), ids.minimum),
        operator("×"),
        group([one(), operator("−"), variable(f("monthsEarly"), ids.ages), operator("×"), number(limitValues.penalty)]),
      ],
    },
    {
      result: variable(f("formerPension"), ids.early),
      expression: [variable(f("earlyPensionLower"), ids.early), operator("×"), variable(f("factor"), ids.early)],
    },
    {
      result: variable(f("gap"), ids.gap),
      expression: [variable(f("netPay"), ids.gap), operator("−"), variable(f("netPension"), ids.gap)],
    },
  ];

  const note = (key: string, id: string): GuideTerm => ({
    term: guide(`${key}Term`),
    body: guide(`${key}Body`, limitValues),
    id,
  });

  return {
    values,
    pensionFlow,
    pensionOperators: ["→", "→"],
    gapFlow,
    gapOperators: ["−", "="],
    formulas,
    notes: [
      note("methodReference", ids.reference),
      note("methodRate", ids.rate),
      note("methodAges", ids.ages),
      note("methodEarly", ids.early),
      note("methodLate", ids.late),
      note("methodMinimum", ids.minimum),
      note("methodCompare", ids.compare),
      note("methodGap", ids.gap),
      note("methodBudget", ids.budget),
    ],
  };
}
