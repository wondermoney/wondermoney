/**
 * The parental leave guide's content for one locale (ParentalLeaveGuide.astro): the worked
 * example's figures, the method's formulas with the notes they link to, and the scope. Every
 * figure comes from `computeParentalLeave` on the example the calculator starts from, so the guide
 * and the calculator cannot disagree.
 */
import { Baby, CalendarDays, Landmark, Percent, TrendingDown } from "lucide-react";
import {
	PARENTAL_LEAVE_EXAMPLE,
	PARENTAL_LEAVE_RULES,
	computeParentalLeave,
} from "@/lib/calculators/parentalLeave";
import { formatMoney, formatNumber, formatPercent } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import {
	fraction,
	number,
	operator,
	sum,
	variable,
	type GuideFigure,
	type GuideFlowOperator,
	type GuideFormulaLine,
	type GuideTerm,
} from "./guideBlocks";

/** Stable ids of the notes the formulas link to: the same in every locale. */
export const PARENTAL_LEAVE_GUIDE_IDS = {
	daily: "parental-leave-note-daily",
	rate: "parental-leave-note-rate",
	days: "parental-leave-note-days",
	household: "parental-leave-note-household",
	monthly: "parental-leave-note-monthly",
	change: "parental-leave-note-change",
	floor: "parental-leave-note-floor",
	social: "parental-leave-note-social",
	partTime: "parental-leave-note-part-time",
	year: "parental-leave-note-year",
} as const;

export function buildParentalLeaveGuide(locale: Lang) {
	const t = getTranslations(locale);
	const tool = (key: string, values?: Record<string, string>) => t(`tools.parentalLeave.${key}`, values);
	const guide = (key: string, values?: Record<string, string>) =>
		t(`tools.parentalLeave.guide.${key}`, values);
	const ids = PARENTAL_LEAVE_GUIDE_IDS;

	const outcome = computeParentalLeave(PARENTAL_LEAVE_EXAMPLE);
	if (!outcome.ok) throw new Error("Invalid parental leave worked example");
	const result = outcome.result;
	// The guide describes the year the example starts in; the 2026 rules have their own note.
	const rules = PARENTAL_LEAVE_RULES[result.year];

	const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
	const change = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2, sign: "always" });
	const percent = (basisPoints: number) => formatPercent(locale, basisPoints / 100, { decimals: 0 });
	const days = (value: number) => formatNumber(locale, value);

	const date = (iso: string) =>
		new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
	const previous = computeParentalLeave({ ...PARENTAL_LEAVE_EXAMPLE, year: 2026, arrangement: "shared150" });
	if (!previous.ok) throw new Error("Invalid parental leave 2026 example");
	const previousMinimum = previous.result.minimumDailyCents;

	const values = {
		arrangement: tool(`arrangementOptions.${result.arrangement.id}`, {
			days: days(result.arrangement.days),
			rate: percent(result.arrangement.rateBp),
		}),
		days: days(result.totalDays),
		rate: percent(result.arrangement.rateBp),
		motherDays: days(result.mother.leaveDays),
		fatherDays: days(result.father.leaveDays),
		motherDaily: money(result.mother.arrangementDailyCents),
		motherFullDaily: money(result.mother.fullDailyCents),
		fatherDaily: money(result.father.fullDailyCents),
		motherTotal: money(result.mother.benefitCents),
		fatherTotal: money(result.father.benefitCents),
		household: money(result.householdBenefitCents),
		normal: money(result.normalMonthlyCents),
		lowestChange: change(result.lowestChangeCents),
		lowestMonth: days(result.lowestChangeMonth),
		windowDays: days(result.partTimeWindowDays),
		halfDays: days(result.partTimeWindowDays * 2),
		minimum: money(result.minimumDailyCents),
		year: String(result.year),
		ias: money(rules.iasCents),
		minimum2026: money(previousMinimum),
		compulsory: days(result.fatherCompulsoryDays),
		optional: days(result.fatherOptionalDays),
		day: days(result.fullTimeDays),
		months: days(result.months.length),
		reviewed: date(rules.reviewed),
		reviewed2026: date(PARENTAL_LEAVE_RULES[2026].reviewed),
	};

	// The mother's side of the worked example: her days at her day's rate, then the household.
	const flow: GuideFigure[] = [
		{ label: guide("figureDays"), value: `${values.motherDays} ${tool("units.days")}`, icon: CalendarDays },
		{ label: guide("figureRate"), value: values.rate, detail: values.motherDaily, icon: Percent },
		{ label: guide("figureMotherTotal"), value: values.motherTotal, icon: Baby, tone: "positive" },
	];
	const flowOperators: GuideFlowOperator[] = ["×", "="];

	// What the leave pays the household, and what the month with the smallest change looks like.
	const grid: GuideFigure[] = [
		{ label: guide("figureFatherTotal"), value: values.fatherTotal, icon: Baby },
		{ label: guide("figureHouseholdTotal"), value: values.household, icon: Landmark },
		{ label: guide("figureNormal"), value: values.normal, icon: CalendarDays },
		{
			label: guide("figureLowestChange"),
			value: values.lowestChange,
			detail: guide("figureLowestMonth", { month: values.lowestMonth }),
			icon: TrendingDown,
			// The month whose income changes least: red when the household lives on less.
			tone: result.lowestChangeCents < 0 ? "negative" : "positive",
		},
	];

	const daily = () => variable(guide("formulaDaily"), ids.daily);
	const formulas: GuideFormulaLine[] = [
		{
			result: daily(),
			expression: [
				fraction(
					[variable(guide("formulaReference"), ids.daily)],
					[number(days(rules.daysPerMonth))],
				),
				operator("×"),
				variable(guide("formulaRate"), ids.rate),
			],
		},
		{
			// The household is what the table's rows add up to: each month's benefit, summed from
			// the leave's first month to its last.
			result: variable(guide("formulaHousehold"), ids.household),
			expression: [
				sum(
					[variable(guide("formulaMonth"), ids.monthly), operator("="), number(days(1))],
					[number(values.months)],
					[variable(guide("formulaMonthRow"), ids.monthly)],
				),
			],
		},
	];

	const note = (key: string, id: string, params: Record<string, string> = values): GuideTerm => ({
		term: guide(`${key}Term`, params),
		body: guide(key, params),
		id,
	});
	const notes: GuideTerm[] = [
		note("methodDaily", ids.daily),
		note("methodRate", ids.rate),
		note("methodDays", ids.days),
		note("methodHousehold", ids.household),
		note("methodMonthly", ids.monthly),
		note("methodChange", ids.change),
		note("methodFloor", ids.floor),
		note("methodSocial", ids.social),
		note("methodPartTime", ids.partTime),
		note("methodYear", ids.year),
	];
	const scope: GuideTerm[] = [
		{ term: guide("scopeSupportedTerm"), body: guide("scopeSupportedBody", values) },
		{ term: guide("scopeUnsupportedTerm"), body: guide("scopeUnsupportedBody", values) },
	];

	return { values, flow, flowOperators, grid, formulas, notes, scope, ids };
}
