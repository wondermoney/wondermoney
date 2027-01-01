/**
 * The simplified regime against organised accounting guide's content for one locale
 * (CategoryBRegimeGuide.astro): the worked example, the formulas, their notes and the sources.
 * Every figure comes from `computeCategoryBRegime` and the rules it reads, so the guide never
 * quotes other figures than the calculator.
 */
import { BookOpenCheck, Equal, Receipt } from "lucide-react";
import {
  CATEGORY_B_COEFFICIENTS_BP,
  CATEGORY_B_REGIME_REVIEWED,
  CATEGORY_B_REGIME_YEAR,
  CATEGORY_B_RULES,
  computeCategoryBRegime,
  type CategoryBRegimeInput,
  type CategoryBRegimeResult,
} from "@/lib/calculators/categoryBRegime";
import { formatLongDate } from "@/lib/calculators/retirementDateFormat";
import { specificDeductionCents } from "@/lib/calculators/payroll";
import { RECIBOS_VERDES_2026 } from "@/lib/calculators/recibosVerdes";
import { formatMoney, formatNumber, formatPercent } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import {
  call,
  number,
  operator,
  variable,
  fraction,
  type GuideFigure,
  type GuideFlowOperator,
  type GuideFormulaLine,
  type GuideTerm,
} from "./guideBlocks";

/** Stable ids of the notes the formulas link to: the same in every locale. */
export const CATEGORY_B_GUIDE_IDS = {
  incomeYear: "category-b-note-income-year",
  coefficient: "category-b-note-coefficient",
  contributions: "category-b-note-contributions",
  fifteen: "category-b-note-fifteen",
  organised: "category-b-note-organised",
  socialSecurity: "category-b-note-social-security",
  firstYear: "category-b-note-first-year",
  irs: "category-b-note-irs",
  limit: "category-b-note-limit",
  scope: "category-b-note-scope",
} as const;

/** A 30 000 EUR professional at 0,75 with 3 000 EUR of expenses and a 1 000 EUR accountant. */
export const CATEGORY_B_GUIDE_EXAMPLE: CategoryBRegimeInput = {
  incomeYear: CATEGORY_B_REGIME_YEAR,
  revenue: 30_000,
  activity: "professional",
  expenses: 3_000,
  year: "later",
  otherIncome: false,
  accountant: 1_000,
};

export function categoryBGuideResult(): CategoryBRegimeResult {
  const outcome = computeCategoryBRegime(CATEGORY_B_GUIDE_EXAMPLE);
  if (!outcome.ok) throw new Error("The Category B worked example has invalid inputs");
  return outcome.result;
}

export type CategoryBGuideContent = {
  values: Record<string, string>;
  flow: GuideFigure[];
  operators: GuideFlowOperator[];
  formulas: GuideFormulaLine[];
  notes: GuideTerm[];
};

export function buildCategoryBGuide(locale: Lang): CategoryBGuideContent {
  const t = getTranslations(locale);
  const tool = (key: string) => t(`tools.categoryBRegime.${key}`);
  const guide = (key: string, values?: Record<string, string>) => t(`tools.categoryBRegime.guide.${key}`, values);
  const ids = CATEGORY_B_GUIDE_IDS;
  const euro = (cents: number, decimals = 2) => formatMoney(locale, cents / 100, { decimals });
  const percent = (bp: number) => formatPercent(locale, bp / 100, { decimals: bp % 100 === 0 ? 0 : 1 });
  const coefficient = (bp: number) => formatNumber(locale, bp / 10_000, 2);

  const example = CATEGORY_B_GUIDE_EXAMPLE;
  const result = categoryBGuideResult();
  const { simplified, organised } = result;
  const rules = CATEGORY_B_RULES[example.incomeYear];
  const rules2026 = CATEGORY_B_RULES[2026];
  const specific = specificDeductionCents(rules.iasCents, 0);

  const values = {
    year: String(example.incomeYear),
    revenue: euro(example.revenue * 100, 0),
    expenses: euro(example.expenses * 100, 0),
    accountant: euro(example.accountant * 100, 0),
    coefficient: coefficient(CATEGORY_B_COEFFICIENTS_BP.professional),
    services: coefficient(CATEGORY_B_COEFFICIENTS_BP.services),
    sales: coefficient(CATEGORY_B_COEFFICIENTS_BP.sales),
    simplifiedSs: euro(simplified.socialSecurityCents),
    contributionsDeduction: euro(simplified.contributionsDeductionCents),
    simplifiedTaxable: euro(simplified.taxableCents),
    simplifiedIrs: euro(simplified.irsCents),
    simplifiedTotal: euro(simplified.totalCents),
    organisedTaxable: euro(organised.taxableCents),
    organisedIrs: euro(organised.irsCents),
    organisedSs: euro(organised.socialSecurityCents),
    organisedTotal: euro(organised.totalCents),
    difference: euro(result.differenceCents),
    breakEven: result.breakEvenExpensesCents === null ? "" : euro(result.breakEvenExpensesCents),
    ias: euro(rules.iasCents),
    specific: euro(specific),
    threshold: euro(Math.round((specific * 10_000) / rules.justifiedShareBp)),
    justified: percent(rules.justifiedShareBp),
    floor: percent(rules.contributionsFloorBp),
    rate: percent(rules.contributionRateBp),
    serviceShare: percent(RECIBOS_VERDES_2026.serviceBp),
    goodsShare: percent(RECIBOS_VERDES_2026.goodsBp),
    minBase: euro(rules.organisedMinimumBaseCents),
    maxBase: euro(rules.maximumBaseCents),
    limit: euro(rules.simplifiedLimitCents, 0),
    minimum: euro(RECIBOS_VERDES_2026.minimumCents, 0),
    surchargeFrom: euro(rules.irs.solidarity.fromCents, 0),
    ias2026: euro(rules2026.iasCents),
    maxBase2026: euro(rules2026.maximumBaseCents),
    surchargeFrom2026: euro(rules2026.irs.solidarity.fromCents, 0),
    reviewed: formatLongDate(locale, CATEGORY_B_REGIME_REVIEWED),
  };

  const flow: GuideFigure[] = [
    { label: tool("result.organised"), value: values.organisedTotal, icon: BookOpenCheck, detail: `${values.organisedIrs} + ${values.organisedSs} + ${values.accountant}` },
    { label: tool("result.simplified"), value: values.simplifiedTotal, icon: Receipt, detail: `${values.simplifiedIrs} + ${values.simplifiedSs}` },
    { label: guide("differenceLabel"), value: values.difference, icon: Equal },
  ];

  const f = (key: string) => guide(`formula.${key}`);
  const formulas: GuideFormulaLine[] = [
    {
      result: variable(f("simplifiedTaxable")),
      expression: [
        variable(f("revenue")), operator("×"), variable(f("coefficient"), ids.coefficient),
        operator("−"), variable(f("contributionsDeduction"), ids.contributions),
        operator("+"), variable(f("addBack"), ids.fifteen),
      ],
    },
    {
      result: variable(f("addBack"), ids.fifteen),
      expression: [
        call("max", [number("0")], [
          number(values.justified), operator("×"), variable(f("revenue")),
          operator("−"), call("max", [number(values.specific)], [variable(f("contributionsKept"), ids.contributions)]),
          operator("−"), variable(f("expenses"), ids.fifteen),
        ]),
      ],
    },
    {
      result: variable(f("organisedTaxable")),
      expression: [
        variable(f("revenue")), operator("−"), variable(f("expenses"), ids.organised),
        operator("−"), variable(f("accountant"), ids.organised),
      ],
    },
    {
      result: variable(f("simplifiedSs")),
      expression: [number(values.rate), operator("×"), number(values.serviceShare), operator("×"), variable(f("revenue"), ids.socialSecurity)],
    },
    {
      result: variable(f("organisedSs")),
      expression: [
        number(values.rate), operator("×"), number("12"), operator("×"),
        call("max", [number(values.minBase)], [fraction([variable(f("organisedTaxable"), ids.socialSecurity)], [number("12")])]),
      ],
    },
    {
      result: variable(f("total")),
      expression: [
        variable(f("irs"), ids.irs), operator("+"), variable(f("socialSecurity"), ids.firstYear),
        operator("+"), variable(f("accountant"), ids.organised),
      ],
    },
  ];

  const note = (key: string, id: string): GuideTerm => ({ term: guide(`${key}Term`), body: guide(`${key}Body`, values), id });

  return {
    values,
    flow,
    operators: ["−", "="],
    formulas,
    notes: [
      note("incomeYear", ids.incomeYear),
      note("coefficient", ids.coefficient),
      note("contributions", ids.contributions),
      note("fifteen", ids.fifteen),
      note("organised", ids.organised),
      note("socialSecurity", ids.socialSecurity),
      note("firstYear", ids.firstYear),
      note("irs", ids.irs),
      note("limit", ids.limit),
      note("scope", ids.scope),
    ],
  };
}
