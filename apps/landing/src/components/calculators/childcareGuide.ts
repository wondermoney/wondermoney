/**
 * The childcare guide's content for one locale (ChildcareGuide.astro): the worked example's
 * figures, the method's formulas with the notes they link to, the income test, the scope and the
 * sources. Every figure comes from `computeChildcare` on the example the calculator starts from.
 */
import { CalendarClock, CalendarDays, HandCoins, Percent, Receipt, Wallet } from "lucide-react";
import { CHILDCARE_2026, CHILDCARE_EXAMPLE, childcareRmmgCents, childcareYear, computeChildcare } from "@/lib/calculators/childcare";
import { formatMoney, formatMonthYear, formatNumber } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import {
	fraction,
	number,
	operator,
	sum,
	variable,
	type GuideFigure,
	type GuideFormulaLine,
	type GuideTerm,
} from "./guideBlocks";

/** Stable ids of the notes the formulas link to: the same in every locale. */
export const CHILDCARE_GUIDE_IDS = {
	perCapita: "childcare-note-per-capita",
	band: "childcare-note-band",
	familyShare: "childcare-note-family-share",
	free: "childcare-note-what-you-pay",
	months: "childcare-note-months",
	ageLimit: "childcare-note-age-limit",
} as const;

export function buildChildcareGuide(locale: Lang) {
	const t = getTranslations(locale);
	const tool = (key: string, values?: Record<string, string>) => t(`tools.childcare.${key}`, values);
	const guide = (key: string, values?: Record<string, string>) => t(`tools.childcare.guide.${key}`, values);
	const ids = CHILDCARE_GUIDE_IDS;

	const calculation = computeChildcare(CHILDCARE_EXAMPLE);
	if (!calculation.ok) throw new Error("Invalid childcare worked example");
	const result = calculation.result;
	const year = childcareYear(CHILDCARE_EXAMPLE.startDate);
	const firstMonth = result.months.find((month) => month.attendedDays > 0);
	if (!firstMonth) throw new Error("The childcare example should attend at least one month");

	const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
	const monthOf = (iso: string) => formatMonthYear(locale, new Date(`${iso}T00:00:00Z`));
	const monthRef = (year: number, month: number) =>
		formatMonthYear(locale, new Date(Date.UTC(year, month - 1, 1)));
	const firstMonthDate = `${firstMonth.year}-${String(firstMonth.month).padStart(2, "0")}-01`;
	const values = {
		year: String(year),
		// The twelve months run from the start month: the window is the first year of attendance.
		from: monthRef(result.from.year, result.from.month),
		to: monthRef(result.to.year, result.to.month),
		quoted: money(result.quotedCents),
		monthly: money(result.monthlyCents),
		support: money(result.supportCents),
		total: money(result.totalCents),
		average: money(result.averageCents),
		cf: money(result.cfCents),
		covered: money(result.coveredMonthlyCents),
		escalao: tool(`result.escaloes.${result.escalao}`),
		rc: money(result.rcCents),
		income: money(result.incomeCents),
		deductible: money(result.deductibleCents),
		people: String(result.householdSize),
		rmmg: formatMoney(locale, childcareRmmgCents(year) / 100, { decimals: 0 }),
		stateValue: money(CHILDCARE_2026.stateValueCents),
		ageLimit: String(CHILDCARE_2026.ageLimitYears),
		ageLimitMonth: monthOf(result.ageLimitDate),
		startMonth: monthOf(CHILDCARE_EXAMPLE.startDate),
		firstMonthCost: money(firstMonth.costCents),
		firstMonthDays: String(firstMonth.attendedDays),
		firstMonthDaysInMonth: String(firstMonth.daysInMonth),
		reviewed: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
			new Date(CHILDCARE_2026.reviewed),
		),
	};

	// The example's first year of attendance: what the creche asks, the first month as the creche
	// bills it, and what the twelve months from the start month come to.
	const flow: GuideFigure[] = [
		{ label: tool("fields.quote"), value: values.quoted, icon: Receipt },
		{
			label: monthOf(firstMonthDate),
			value: values.firstMonthCost,
			detail: tool("result.monthPartial", {
				days: values.firstMonthDays,
				total: values.firstMonthDaysInMonth,
			}),
			detailText: true,
			icon: CalendarDays,
		},
		{ label: tool("result.yearTotal", values), value: values.total, icon: CalendarClock },
	];
	const flowOperators = ["→", "→"] as const;

	// What the household pays, what the support is worth, the band's share and the price of a
	// creche the programme covers.
	const breakdown: GuideFigure[] = [
		{ label: tool("result.monthly"), value: values.monthly, icon: Wallet },
		{ label: tool("result.support"), value: values.support, icon: HandCoins },
		{ label: tool("result.familyShare"), value: values.cf, icon: Percent },
		{ label: tool("result.coveredMonthly"), value: values.covered, icon: Receipt },
	];

	const formulas: GuideFormulaLine[] = [
		{
			result: variable(guide("terms.perCapita"), ids.perCapita),
			expression: [
				fraction(
					[variable(tool("fields.income")), operator("−"), variable(tool("fields.housing"))],
					[variable(tool("fields.householdSize"))],
				),
			],
		},
		{
			result: variable(guide("terms.familyShare"), ids.familyShare),
			expression: [
				variable(guide("terms.perCapita"), ids.perCapita),
				operator("×"),
				variable(guide("terms.band"), ids.band),
			],
		},
		{
			result: variable(guide("terms.free"), ids.free),
			expression: [variable(tool("fields.quote")), operator("−"), variable(tool("result.support"))],
		},
		{
			result: variable(guide("terms.months"), ids.months),
			expression: [
				sum(
					[number(formatNumber(locale, 1))],
					[number(formatNumber(locale, 12))],
					[variable(guide("terms.free"), ids.free)],
				),
			],
		},
	];

	const notes: GuideTerm[] = [
		{ term: guide("terms.perCapita"), body: guide("method.perCapita", values), id: ids.perCapita },
		{ term: guide("terms.band"), body: guide("method.band", values), id: ids.band },
		{ term: guide("terms.familyShare"), body: guide("method.familyShare", values), id: ids.familyShare },
		{ term: guide("terms.free"), body: guide("method.free", values), id: ids.free },
		{ term: guide("terms.months"), body: guide("method.months", values), id: ids.months },
		{ term: guide("terms.ageLimit"), body: guide("method.ageLimit", values), id: ids.ageLimit },
	];
	const scope: GuideTerm[] = [
		{ term: guide("scopeSupportedTerm"), body: guide("scopeSupportedBody", values) },
		{ term: guide("scopeUnsupportedTerm"), body: guide("scopeUnsupportedBody", values) },
	];
	const incomeTest: GuideTerm[] = [
		{ term: guide("incomeTestTitle"), body: guide("incomeTest", values) },
	];

	return { values, flow, flowOperators, breakdown, formulas, notes, scope, incomeTest, ids };
}
