/**
 * The Porta 65 Jovem guide's content for one locale (Porta65Guide.astro): the worked example's
 * figures, the method's formulas with the notes they link to, the support band table, the scope
 * and the sources. Every figure comes from `computePorta65` on the example the calculator starts
 * from, and the bands and the dates come from the same modules.
 */
import { House, Percent, Receipt, Users, Wallet } from "lucide-react";
import {
	PORTA65_EXAMPLE,
	PORTA65_LIMITS,
	PORTA65_SUPPORT_BANDS,
	computePorta65,
	referenceRentUpdateBp,
} from "@/lib/calculators/porta65";
import { RMMG_2027_URL, RMMG_CENTS } from "@/lib/calculators/data/minimumWage";
import { RENT_UPDATE_LIMITS_2026 } from "@/lib/calculators/rentUpdate";
import { PORTA65_REFERENCE_RENTS_SOURCE } from "@/lib/calculators/data/porta65ReferenceRents";
import { formatMoney, formatNumber, formatPercent } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import {
	call,
	operator,
	variable,
	type GuideFigure,
	type GuideFormulaLine,
	type GuideTerm,
} from "./guideBlocks";

/** Stable ids of the notes the formulas link to: the same in every locale. */
export const PORTA65_GUIDE_IDS = {
	base: "porta65-note-base",
	percentage: "porta65-note-percentage",
	band: "porta65-note-band",
	household: "porta65-note-household",
	effortRate: "porta65-note-effort-rate",
	income: "porta65-note-income",
	rent: "porta65-note-rent",
	scale: "porta65-note-scale",
	typology: "porta65-note-typology",
} as const;

export function buildPorta65Guide(locale: Lang) {
	const t = getTranslations(locale);
	const tool = (key: string, values?: Record<string, string>) => t(`tools.porta65.${key}`, values);
	const guide = (key: string, values?: Record<string, string>) => t(`tools.porta65.guide.${key}`, values);
	const ids = PORTA65_GUIDE_IDS;

	const calculation = computePorta65(PORTA65_EXAMPLE);
	if (!calculation.ok) throw new Error("Invalid Porta 65 Jovem worked example");
	const result = calculation.result;
	if (result.subsidyCents === null) throw new Error("The Porta 65 Jovem example should be eligible");

	const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 0 });
	const percent = (basisPoints: number, decimals = 0) =>
		formatPercent(locale, basisPoints / 100, { decimals });
	const typology = (value: number) => tool(`typologies.t${value}`);

	const values = {
		municipality: PORTA65_EXAMPLE.municipality ?? "",
		typology: typology(result.typology),
		applicantAge: String(PORTA65_EXAMPLE.applicantAge),
		partnerAge: String(PORTA65_EXAMPLE.otherAges[0]),
		childAge: String(PORTA65_EXAMPLE.otherAges[1]),
		members: String(result.household.members),
		rent: money(result.rentCents),
		referenceRent: money(result.referenceRentCents),
		base: money(result.subsidyBaseCents),
		percentage: percent(result.percentageBp),
		subsidy: money(result.subsidyCents),
		outOfPocket: money(result.outOfPocketCents),
		income: money(result.monthlyIncomeCents),
		correctedIncome: money(result.correctedIncomeCents),
		scale: formatNumber(locale, result.scale, 2),
		effortRate: percent(result.effortRateBp ?? 0, 1),
		effortLimit: percent(result.effortRateLimitBp),
		score: formatNumber(locale, result.score.totalPoints, 1),
		band: tool(`bands.${result.band}`),
		householdPoints: formatNumber(locale, result.score.householdPoints, 1),
		effortPoints: formatNumber(locale, result.score.effortPoints, 1),
		incomePoints: formatNumber(locale, result.score.incomePoints, 0),
		rentPoints: formatNumber(locale, result.score.rentPoints, 1),
		maxTypology: typology(result.maxTypology),
		incomeRmmgLimit: money(result.incomeLimitRmmgCents),
		incomeReferenceLimit: money(result.incomeLimitReferenceCents),
		rmmg: money(RMMG_CENTS[PORTA65_EXAMPLE.year]),
		rmmgMultiple: String(PORTA65_LIMITS.incomeRmmgMultiple),
		referenceMultiple: String(PORTA65_LIMITS.incomeReferenceMultiple),
		minAge: String(PORTA65_LIMITS.minAge),
		maxAge: String(PORTA65_LIMITS.maxAge),
		coupleMaxAge: String(PORTA65_LIMITS.coupleMaxAge),
		monthsPerApplication: String(PORTA65_LIMITS.monthsPerApplication),
		maxMonths: String(PORTA65_LIMITS.maxMonths),
		year: String(PORTA65_EXAMPLE.year),
		date: PORTA65_REFERENCE_RENTS_SOURCE.readOn,
		act: locale === "pt" ? PORTA65_REFERENCE_RENTS_SOURCE.act : PORTA65_REFERENCE_RENTS_SOURCE.actNumber,
		update: percent(referenceRentUpdateBp(PORTA65_EXAMPLE.year), 2),
		reviewed: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
			new Date(PORTA65_LIMITS.reviewed),
		),
	};

	// The grant: the lower of the rent and the reference rent, times the band's percentage.
	const flow: GuideFigure[] = [
		{ label: tool("result.subsidyBase"), value: money(result.subsidyBaseCents), icon: House },
		{ label: tool("result.percentageLabel"), value: percent(result.percentageBp), icon: Percent },
		{ label: tool("result.subsidy"), value: money(result.subsidyCents), icon: Receipt, tone: "positive" },
	];
	const flowOperators = ["×", "="] as const;

	// What the household brings and what the grant leaves to pay.
	const breakdown: GuideFigure[] = [
		{ label: tool("result.effortRate"), value: values.effortRate, icon: Wallet },
		{ label: tool("result.score"), value: values.score, icon: Users, detail: values.band, detailText: true },
		{ label: tool("result.outOfPocket"), value: money(result.outOfPocketCents), icon: House },
	];

	const formulas: GuideFormulaLine[] = [
		{
			result: variable(tool("result.subsidy"), ids.percentage),
			expression: [
				variable(tool("result.subsidyBase"), ids.base),
				operator("×"),
				variable(tool("result.percentageLabel"), ids.band),
			],
		},
		{
			result: variable(tool("result.subsidyBase"), ids.base),
			expression: [
				call(
					"min",
					[variable(tool("fields.rent"), ids.rent)],
					[variable(tool("result.referenceRentShort"), ids.base)],
				),
			],
		},
		{
			result: variable(tool("guide.labels.effortRate"), ids.effortRate),
			expression: [
				variable(tool("fields.rent"), ids.rent),
				operator("÷"),
				variable(tool("fields.monthlyIncome"), ids.income),
			],
		},
		{
			result: variable(tool("guide.labels.correctedIncome"), ids.scale),
			expression: [
				variable(tool("fields.monthlyIncome"), ids.income),
				operator("÷"),
				variable(tool("guide.labels.scale"), ids.household),
			],
		},
		{
			result: variable(tool("result.score"), ids.band),
			expression: [
				variable(tool("guide.labels.householdCriterion"), ids.household),
				operator("+"),
				variable(tool("guide.labels.effortCriterion"), ids.effortRate),
				operator("+"),
				variable(tool("guide.labels.incomeCriterion"), ids.income),
				operator("+"),
				variable(tool("guide.labels.rentCriterion"), ids.rent),
			],
		},
	];

	const notes: GuideTerm[] = [
		{ term: guide("terms.base"), body: guide("method.base", values), id: ids.base },
		{ term: guide("terms.percentage"), body: guide("method.percentage", values), id: ids.percentage },
		{ term: guide("terms.band"), body: guide("method.band", values), id: ids.band },
		{ term: guide("terms.household"), body: guide("method.household", values), id: ids.household },
		{ term: guide("terms.effortRate"), body: guide("method.effortRate", values), id: ids.effortRate },
		{ term: guide("terms.income"), body: guide("method.income", values), id: ids.income },
		{ term: guide("terms.rent"), body: guide("method.rent", values), id: ids.rent },
		{ term: guide("terms.scale"), body: guide("method.scale", values), id: ids.scale },
		{ term: guide("terms.typology"), body: guide("method.typology", values), id: ids.typology },
	];
	const scope: GuideTerm[] = [
		{ term: guide("scopeSupportedTerm"), body: guide("scopeSupportedBody", values) },
		{ term: guide("scopeUnsupportedTerm"), body: guide("scopeUnsupportedBody", values) },
	];

	// Quadro I: the three bands and the three periods of 12 payments.
	const bandRows = PORTA65_SUPPORT_BANDS.map((band) => ({
		band: tool(`bands.${band.band}`),
		points: formatNumber(locale, band.minimumPointsTenths / 10),
		percentages: band.percentagesBp.map((basisPoints) => percent(basisPoints)),
	}));

	const sources = [
		{ label: guide("sourceDecree"), href: PORTA65_LIMITS.decreeUrl },
		{ label: guide("sourcePortaria"), href: PORTA65_LIMITS.portariaUrl },
		{ label: guide("sourcePortariaPdf"), href: PORTA65_LIMITS.portariaPdfUrl },
		{ label: guide("sourceRsaa"), href: PORTA65_LIMITS.rsaaUrl },
		{ label: guide("sourceReferenceRents"), href: PORTA65_LIMITS.referenceRentsUrl },
		{ label: guide("sourceRentUpdate"), href: RENT_UPDATE_LIMITS_2026.coefficientsSourceUrl },
		{ label: guide("sourceReferenceRentsEarlier"), href: PORTA65_LIMITS.referenceRentsEarlierUrl },
		{ label: guide("sourceRmmg"), href: PORTA65_LIMITS.rmmgSourceUrl },
		{ label: guide("sourceRmmg2027"), href: RMMG_2027_URL },
		{ label: guide("sourceProgramme"), href: PORTA65_LIMITS.faqUrl },
	];

	return { values, flow, flowOperators, breakdown, formulas, notes, scope, bandRows, sources, ids };
}
