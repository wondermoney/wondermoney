/**
 * The family allowance guide's content for one locale (FamilyAllowanceGuide.astro): the worked
 * example's figures, the method's formulas with the notes they link to, the two amount tables,
 * the scope and the sources. Every figure comes from `computeFamilyAllowance` on the example
 * the calculator starts from, and the tables from the same module and year, so the page follows
 * the calculator when a new year is added.
 */
import { Baby, CalendarClock, Coins, HandCoins, Percent, Users } from "lucide-react";
import {
	AGE_GROUPS,
	FAMILY_ALLOWANCE_EXAMPLE,
	FAMILY_ALLOWANCE_TABLES,
	PATRIMONY_IAS_MULTIPLE,
	PAYMENTS_PER_YEAR,
	bandLimitsCents,
	computeFamilyAllowance,
	type AgeGroup,
} from "@/lib/calculators/familyAllowance";
import { formatMoney, formatNumber } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import {
	fraction,
	number,
	operator,
	variable,
	type GuideFigure,
	type GuideFormulaLine,
	type GuideTerm,
} from "./guideBlocks";

/** Stable ids of the notes the formulas link to: the same in every locale. */
export const FAMILY_ALLOWANCE_GUIDE_IDS = {
	reference: "family-allowance-note-reference",
	incomes: "family-allowance-note-incomes",
	bands: "family-allowance-note-bands",
	amounts: "family-allowance-note-amounts",
	secondChild: "family-allowance-note-second-child",
	singleParent: "family-allowance-note-single-parent",
	annual: "family-allowance-note-annual",
	table: "family-allowance-table",
	increases: "family-allowance-increases",
} as const;

export function buildFamilyAllowanceGuide(locale: Lang) {
	const t = getTranslations(locale);
	const tool = (key: string, values?: Record<string, string>) => t(`tools.familyAllowance.${key}`, values);
	const guide = (key: string, values?: Record<string, string>) => t(`tools.familyAllowance.guide.${key}`, values);
	const ids = FAMILY_ALLOWANCE_GUIDE_IDS;

	const calculation = computeFamilyAllowance(FAMILY_ALLOWANCE_EXAMPLE);
	if (!calculation.ok) throw new Error("Invalid family allowance worked example");
	const result = calculation.result;
	const table = FAMILY_ALLOWANCE_TABLES[result.year];
	const { amounts, secondChildIncrease } = table;
	const limits = result.bandLimitsCents;
	const receivingLimits = bandLimitsCents(table.receivingIasCents);

	// One child in the first band, with one adult responsible: the single-parent increase's figures.
	const single = computeFamilyAllowance({ ...FAMILY_ALLOWANCE_EXAMPLE, income: 2_000, childrenMonths: [24], singleParent: true });
	if (!single.ok) throw new Error("Invalid single-parent worked example");
	const singleResult = single.result;

	const money = (cents: number, decimals = 2) => formatMoney(locale, cents / 100, { decimals });
	const values = {
		year: String(table.year),
		incomeYear: String(table.incomeYear),
		income: money(result.incomeCents, 0),
		divisor: formatNumber(locale, result.childrenCount + 1),
		reference: money(result.referenceIncomeCents, 0),
		band: String(result.band),
		monthly: money(result.monthlyTotalCents),
		annual: money(result.annualTotalCents),
		count: formatNumber(locale, result.childrenCount),
		ias: money(table.iasCents),
		receivingYear: String(table.receivingIncomeYear),
		receivingIas: money(table.receivingIasCents),
		firstLimit: money(limits[0]),
		fourthLimit: money(limits[3]),
		receivingFirstLimit: money(receivingLimits[0]),
		receivingFourthLimit: money(receivingLimits[3]),
		secondChild: money(secondChildIncrease.twoChildren[result.band - 1] ?? 0),
		singleBase: money(singleResult.children[0].baseCents),
		singleTotal: money(singleResult.children[0].monthlyCents),
		guarantee: money(table.guaranteeReferenceCents),
		patrimony: money(PATRIMONY_IAS_MULTIPLE * table.iasOfYearCents),
		payments: formatNumber(locale, PAYMENTS_PER_YEAR),
		date: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
			new Date(table.reviewed),
		),
	};

	// The reference income: the household's income over the children plus one.
	const flow: GuideFigure[] = [
		{ label: guide("labels.income"), value: values.income, icon: Coins },
		{ label: guide("labels.divisor"), value: values.divisor, icon: Users },
		{ label: guide("labels.reference"), value: values.reference, detail: tool("bands.value", values), icon: Percent },
	];
	const flowOperators = ["÷", "="] as const;

	// What the household takes each month: the children, the month and the year.
	const share = (cents: number) =>
		result.monthlyTotalCents > 0 ? Math.round((cents / result.monthlyTotalCents) * 1000) / 10 : 0;
	const breakdown: GuideFigure[] = [
		...result.children.map((child, index) => ({
			label: guide("labels.child", {
				name: tool("children.label", { n: String(index + 1) }),
				age: formatNumber(locale, child.ageMonths),
				group: tool(`groups.${child.group}`),
			}),
			value: money(child.monthlyCents),
			icon: Baby,
			share: share(child.monthlyCents),
			shareLabel: `${share(child.monthlyCents)}%`,
		})),
		{ label: tool("result.monthlyTotal"), value: values.monthly, icon: HandCoins },
		{ label: tool("result.annualTotal"), value: values.annual, icon: CalendarClock },
	];

	const formulas: GuideFormulaLine[] = [
		{
			result: variable(tool("result.referenceIncome"), ids.reference),
			expression: [
				fraction(
					[variable(guide("labels.income"), ids.incomes)],
					[number(values.count), operator("+"), number("1")],
				),
			],
		},
		{
			result: variable(guide("labels.limit"), ids.bands),
			expression: [
				variable(guide("labels.ratio")),
				operator("×"),
				variable(guide("labels.ias", values), ids.bands),
				operator("×"),
				number("14"),
			],
		},
		{
			result: variable(tool("result.monthlyTotal"), ids.amounts),
			expression: [
				variable(guide("labels.amounts")),
				operator("+"),
				variable(guide("labels.increases"), ids.secondChild),
			],
		},
		{
			result: variable(tool("result.annualTotal"), ids.annual),
			expression: [
				variable(tool("result.monthlyTotal")),
				operator("×"),
				number(values.payments),
			],
		},
	];

	const notes: GuideTerm[] = [
		{ term: guide("terms.reference"), body: guide("method.reference", values), id: ids.reference },
		{ term: guide("terms.incomes"), body: guide("method.incomes", values), id: ids.incomes },
		{ term: guide("terms.bands"), body: guide("method.bands", values), id: ids.bands },
		{ term: guide("terms.amounts"), body: guide("method.amounts", values), id: ids.amounts },
		{ term: guide("terms.secondChild"), body: guide("method.secondChild", values), id: ids.secondChild },
		{ term: guide("terms.singleParent"), body: guide("method.singleParent", values), id: ids.singleParent },
		{ term: guide("terms.annual"), body: guide("method.annual", values), id: ids.annual },
	];
	const scope: GuideTerm[] = [
		{ term: guide("scopeSupportedTerm"), body: guide("scopeSupportedBody", values) },
		{ term: guide("scopeUnsupportedTerm"), body: guide("scopeUnsupportedBody", values) },
		{ term: guide("scopePrenatalTerm"), body: guide("scopePrenatalBody", values) },
		{ term: guide("scopeIncomeTerm"), body: guide("scopeIncomeBody", values) },
	];

	// The year's amount of a child, by the law's age groups and band.
	const amountRows = AGE_GROUPS.map((group: AgeGroup) => ({
		age: tool(`groups.${group}`),
		first: money(amounts[0][group]),
		second: money(amounts[1][group]),
		third: money(amounts[2][group]),
		fourth: amounts[3][group] === 0 ? guide("none") : money(amounts[3][group]),
	}));

	// The increase of the second child and the following ones, while they are 36 months or younger.
	const increaseRows = [0, 1, 2, 3].map((index) => ({
		band: tool("bands.value", { band: String(index + 1) }),
		twoChildren: money(secondChildIncrease.twoChildren[index]),
		moreThanTwo: money(secondChildIncrease.moreThanTwo[index]),
	}));

	return { values, flow, flowOperators, breakdown, formulas, notes, scope, amountRows, increaseRows, ids };
}
