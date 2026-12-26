/**
 * The retirement date guide's content for one locale (RetirementDateGuide.astro): the worked
 * examples, the formula, its notes and the dated ages table. Every date and age comes from
 * `computeRetirementDate` and the ages table (`data/retirementAges.ts`), so the guide never
 * quotes other figures than the calculator.
 */
import { CalendarCheck, Hourglass, Cake } from "lucide-react";
import {
  BASE_LIFE_EXPECTANCY,
  LATEST_LIFE_EXPECTANCY,
  PUBLISHED_RETIREMENT_AGES,
  RETIREMENT_AGES_REVIEWED,
} from "@/lib/calculators/data/retirementAges";
import {
  LAST_PUBLISHED_YEAR,
  PROJECTED_YEAR,
  RETIREMENT_DATE_ESTIMATE_EXAMPLE,
  RETIREMENT_DATE_EXAMPLE,
  RETIREMENT_DATE_JANUARY_EXAMPLE,
  addMonthsToBirth,
  computeRetirementDate,
  normalAgeFor,
  type RetirementDateResult,
} from "@/lib/calculators/retirementDate";
import { formatAgeMonths, formatLongDate } from "@/lib/calculators/retirementDateFormat";
import { toIntlLocale } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import {
  fraction,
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
export const RETIREMENT_DATE_GUIDE_IDS = {
  age: "retirement-date-note-age",
  year: "retirement-date-note-year",
  birthday: "retirement-date-note-birthday",
  estimate: "retirement-date-note-estimate",
  update: "retirement-date-note-update",
  scope: "retirement-date-note-scope",
  table: "retirement-date-table",
} as const;

export function retirementDateExample(birth: string): RetirementDateResult {
  const outcome = computeRetirementDate(birth);
  if (!outcome.ok) throw new Error(`Invalid retirement date example: ${birth}`);
  return outcome.result;
}

export interface RetirementAgeTableRow {
  year: number;
  age: string;
  /** The portaria's name and link, or null for the estimate. */
  act: string | null;
  url: string;
}

export type RetirementDateGuideContent = {
  values: Record<string, string>;
  flow: GuideFigure[];
  operators: GuideFlowOperator[];
  formulas: GuideFormulaLine[];
  notes: GuideTerm[];
  table: RetirementAgeTableRow[];
};

export function buildRetirementDateGuide(locale: Lang): RetirementDateGuideContent {
  const t = getTranslations(locale);
  const tool = (key: string, values?: Record<string, string>) => t(`tools.retirementDate.${key}`, values);
  const guide = (key: string, values?: Record<string, string>) => t(`tools.retirementDate.guide.${key}`, values);
  const ids = RETIREMENT_DATE_GUIDE_IDS;
  const date = (iso: string) => formatLongDate(locale, iso);
  const age = (months: number) => formatAgeMonths(locale, months);
  const decimal = (value: number) => new Intl.NumberFormat(toIntlLocale(locale), { minimumFractionDigits: 2 }).format(value);

  const example = retirementDateExample(RETIREMENT_DATE_EXAMPLE);
  const previous = normalAgeFor(example.year - 1);
  if (!previous) throw new Error("The worked example needs the year before its own");
  const estimate = retirementDateExample(RETIREMENT_DATE_ESTIMATE_EXAMPLE);
  const january = retirementDateExample(RETIREMENT_DATE_JANUARY_EXAMPLE);
  const projected = normalAgeFor(PROJECTED_YEAR);
  if (!projected) throw new Error("No projected age");

  const values = {
    birth: date(RETIREMENT_DATE_EXAMPLE),
    previousYear: String(previous.year),
    previousAge: age(previous.months),
    previousDate: date(addMonthsToBirth(RETIREMENT_DATE_EXAMPLE, previous.months)),
    year: String(example.year),
    age: age(example.ageMonths),
    act: example.act ?? "",
    date: date(example.date),
    estimateBirth: date(RETIREMENT_DATE_ESTIMATE_EXAMPLE),
    estimateYear: String(estimate.year),
    estimateAge: age(estimate.ageMonths),
    estimateDate: date(estimate.date),
    januaryBirth: date(RETIREMENT_DATE_JANUARY_EXAMPLE),
    januaryDate: date(january.date),
    januaryAge: age(january.ageMonths),
    lastYear: String(LAST_PUBLISHED_YEAR),
    projectedYear: String(PROJECTED_YEAR),
    projectedAge: age(projected.months),
    nextYear: String(LAST_PUBLISHED_YEAR + 1),
    publishYear: String(LAST_PUBLISHED_YEAR - 1),
    value: decimal(LATEST_LIFE_EXPECTANCY.value),
    period: LATEST_LIFE_EXPECTANCY.period,
    base: decimal(BASE_LIFE_EXPECTANCY.value),
    reviewed: date(RETIREMENT_AGES_REVIEWED),
  };

  const flow: GuideFigure[] = [
    { label: guide("figureBirth"), value: values.birth, text: true, icon: Cake },
    { label: tool("result.age", { year: values.year }), value: values.age, text: true, icon: Hourglass, detail: values.act, detailText: true },
    { label: tool("result.date"), value: values.date, text: true, icon: CalendarCheck },
  ];

  const f = (key: string) => guide(`formula.${key}`);
  const formulas: GuideFormulaLine[] = [
    {
      result: variable(f("normalAge"), ids.age),
      expression: [variable(f("age2014"), ids.age), operator("+"), variable(f("months"), ids.age)],
    },
    {
      result: variable(f("months"), ids.age),
      expression: [
        group([variable(f("lifeExpectancy"), ids.estimate), operator("−"), number(values.base)]),
        operator("×"),
        number("12"),
        operator("×"),
        fraction([number("2")], [number("3")]),
      ],
    },
  ];

  const note = (key: string, id: string): GuideTerm => ({
    term: guide(`${key}Term`),
    body: guide(`${key}Body`, values),
    id,
  });

  const table: RetirementAgeTableRow[] = PUBLISHED_RETIREMENT_AGES.map((row) => ({
    year: row.year, age: age(row.months), act: row.act, url: row.url,
  }));
  if (projected.basis === "projection") {
    table.push({ year: PROJECTED_YEAR, age: age(projected.months), act: null, url: LATEST_LIFE_EXPECTANCY.url });
  }

  return {
    values,
    flow,
    operators: ["+", "="],
    formulas,
    notes: [
      note("age", ids.age),
      note("year", ids.year),
      note("birthday", ids.birthday),
      note("estimate", ids.estimate),
      note("update", ids.update),
      note("scope", ids.scope),
    ],
    table,
  };
}
