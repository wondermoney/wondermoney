/**
 * The shares and ETF tax guide's content for one locale (InvestmentTaxGuide.astro): the worked
 * example's values and figures, the method's formulas with the notes they link to, the scope and
 * the assumptions. Every figure comes from `computeInvestmentTax` on the example the calculator
 * starts from.
 */
import { BadgePercent, Banknote, Landmark, Receipt, Scale, TrendingDown, TrendingUp } from "lucide-react";
import {
  INVESTMENT_TAX,
  INVESTMENT_TAX_EXAMPLE,
  INVESTMENT_TAX_YEAR,
  compulsoryAggregationCents,
  computeInvestmentTax,
  surchargeSteps,
} from "@/lib/calculators/investmentTax";
import { formatMoney, formatPercent } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import { number, operator, variable, type GuideFigure, type GuideFormulaLine, type GuideTerm } from "./guideBlocks";

/** Stable ids of the notes the formulas link to: the same in every locale. */
export const INVESTMENT_TAX_GUIDE_IDS = {
  balance: "shares-tax-note-balance",
  exclusion: "shares-tax-note-exclusion",
  fees: "shares-tax-note-fees",
  rate: "shares-tax-note-rate",
  aggregation: "shares-tax-note-aggregation",
  compulsory: "shares-tax-note-compulsory",
  losses: "shares-tax-note-losses",
  surcharge: "shares-tax-note-surcharge",
  minimum: "shares-tax-note-minimum",
  notModelled: "shares-tax-note-not-modelled",
  educational: "shares-tax-note-educational",
  supported: "shares-tax-note-supported",
} as const;

export function buildInvestmentTaxGuide(locale: Lang) {
  const t = getTranslations(locale);
  const tool = (key: string) => t(`tools.investmentTax.${key}`);
  const guide = (key: string, values?: Record<string, string>) => t(`tools.investmentTax.guide.${key}`, values);
  const ids = INVESTMENT_TAX_GUIDE_IDS;

  const example = computeInvestmentTax(INVESTMENT_TAX_EXAMPLE);
  if (!example.ok) throw new Error("Invalid shares and ETF tax worked example");
  const { result } = example;

  const money = (value: number) => formatMoney(locale, value, { decimals: 0 });
  const percent = (value: number) => formatPercent(locale, value, { decimals: 0 });
  const chosen = result.chosen?.kind ?? "none";
  const values = {
    year: String(INVESTMENT_TAX_YEAR),
    previousYear: "2026",
    gains: money(result.gains),
    losses: money(result.losses),
    balance: money(result.net),
    excluded: money(result.excluded),
    fees: money(result.fees),
    taxable: money(result.taxableBalance),
    standalone: money(result.standaloneTax),
    aggregated: money(result.aggregatedTax),
    difference: money(Math.abs(result.difference)),
    income: money(INVESTMENT_TAX_EXAMPLE.otherIncome),
    threshold: money(compulsoryAggregationCents(INVESTMENT_TAX_YEAR) / 100),
    previousThreshold: money(compulsoryAggregationCents(2026) / 100),
    surchargeFrom: money(surchargeSteps(INVESTMENT_TAX_YEAR).fromCents / 100),
    previousSurchargeFrom: money(surchargeSteps(2026).fromCents / 100),
    surchargeTop: money(surchargeSteps(INVESTMENT_TAX_YEAR).topFromCents / 100),
    short: money(result.compulsory.shortBalance),
    rate: percent(INVESTMENT_TAX.autonomousRateBp / 100),
    effective: percent(result.effectivePercent),
    ten: percent(10),
    twenty: percent(20),
    thirty: percent(30),
    chosen: guide(`labels.${chosen}`),
    deadline: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
      new Date(Date.UTC(INVESTMENT_TAX_YEAR + 1, 7, 31)),
    ),
    reviewed: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
      new Date(INVESTMENT_TAX.reviewed),
    ),
  };

  // The year's balance of the sales.
  const balance: GuideFigure[] = [
    { label: tool("result.gains"), value: values.gains, icon: TrendingUp },
    { label: tool("result.losses"), value: values.losses, icon: TrendingDown, tone: "negative" },
    { label: tool("result.tableGain"), value: values.balance, icon: Scale },
  ];

  // What the holding period leaves out, up to the taxable balance.
  const build: GuideFigure[] = [
    { label: guide("labels.saleGain"), value: values.balance, icon: TrendingUp },
    { label: tool("result.excluded"), value: values.excluded, icon: BadgePercent },
    { label: tool("result.taxableBalance"), value: values.taxable, icon: Banknote },
  ];

  // The two routes to the same balance, and the one that pays less.
  const compare: GuideFigure[] = [
    { label: tool("result.standalone"), value: values.standalone, icon: Landmark },
    { label: tool("result.aggregated"), value: values.aggregated, icon: Scale },
    { label: guide("labels.chosen"), value: values.chosen, icon: Receipt, text: true, tone: "positive" },
  ];

  const saleGain = () => variable(guide("labels.saleGain"), ids.fees);
  const formulas: GuideFormulaLine[] = [
    {
      result: saleGain(),
      expression: [
        variable(guide("labels.realisation"), ids.balance),
        operator("−"),
        variable(guide("labels.acquisition"), ids.balance),
        operator("−"),
        variable(guide("labels.fees"), ids.fees),
      ],
    },
    {
      result: variable(tool("result.excluded"), ids.exclusion),
      expression: [saleGain(), operator("×"), number(values.ten)],
    },
    {
      result: variable(tool("result.taxableBalance"), ids.balance),
      expression: [
        variable(tool("result.gains"), ids.balance),
        operator("−"),
        variable(tool("result.losses"), ids.losses),
        operator("−"),
        variable(tool("result.excluded"), ids.exclusion),
      ],
    },
    {
      result: variable(tool("result.standalone"), ids.rate),
      expression: [variable(tool("result.taxableBalance"), ids.balance), operator("×"), number(values.rate)],
    },
    {
      result: variable(tool("result.aggregated"), ids.aggregation),
      expression: [
        variable(guide("labels.irsWith"), ids.aggregation),
        operator("−"),
        variable(guide("labels.irsWithout"), ids.aggregation),
      ],
    },
    {
      result: variable(guide("labels.incomeWithBalance"), ids.compulsory),
      expression: [
        variable(guide("labels.otherIncome"), ids.compulsory),
        operator("+"),
        variable(tool("result.taxableBalance"), ids.balance),
      ],
    },
  ];

  const note = (key: keyof typeof ids, textKey: string): GuideTerm => ({
    term: guide(`terms.${key}`),
    body: guide(textKey, values),
    id: ids[key],
  });
  const notes: GuideTerm[] = [
    note("balance", "methodBalance"),
    note("exclusion", "methodExclusion"),
    note("fees", "methodFees"),
    note("rate", "methodRate"),
    note("aggregation", "methodAggregation"),
    note("compulsory", "methodCompulsory"),
    note("losses", "methodLosses"),
    note("surcharge", "methodSurcharge"),
    note("minimum", "methodMinimum"),
  ];
  const scope: GuideTerm[] = [
    { term: guide("terms.supported"), body: guide("scopeSupported", values), id: ids.supported },
    { term: guide("scopeUnsupportedTerm"), body: guide("scopeUnsupportedBody", values) },
  ];
  const assumptions: GuideTerm[] = [
    note("notModelled", "assumptionNotModelled"),
    note("educational", "assumptionEducational"),
    { term: guide("terms.declaration"), body: guide("methodDeclaration", values) },
  ];

  return { values, balance, build, compare, formulas, notes, scope, assumptions };
}
