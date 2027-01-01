/**
 * Portuguese family allowance (abono de família para crianças e jovens) for a household, in
 * integer cents: the reference income, the income band it puts the household in, and the
 * monthly amount of each child with the increases the law adds to it.
 *
 * The figures are kept per year (`FAMILY_ALLOWANCE_TABLES`), so a 2026 result never changes:
 *
 * - 2026: Portaria n.º 60/2026/1, de 5 de fevereiro (Diário da República, 1.ª série, n.º 25),
 *   with effects from 1 January 2026.
 * - 2027: Portaria n.º 620-F/2026/1, de 31 de dezembro (1.ª série, n.º 252, suplemento), with
 *   effects from 1 January 2027 (article 8.º); it revokes the 2026 one (article 7.º).
 *
 * In both, article 2.º n.º 1 fixes the monthly amount of a child by band and age group, article
 * 3.º the increase for the second child and the following ones, article 4.º the single-parent
 * increase and article 5.º the Garantia para a Infância's reference value. The reference
 * income's steps are in Decreto-Lei n.º 176/2003, article 9.º n.º 1, and in the Instituto da
 * Segurança Social's "Guia Prático – Abono de Família para Crianças e Jovens" (4001, version
 * 4.82, published 17 December 2026), section D2,
 * https://www.seg-social.pt/ptss/pssd/documento/cmc1z3qdt00j1kl2ya2677byz. Its 2026 table
 * swaps the third band's amount over 72 months and the fourth band's from 37 to 72; this module
 * follows the Portaria, which fixes them.
 *
 * The bands are 0,5, 1, 1,7 and 2,5 times fourteen times the IAS "em vigor à data a que se
 * reportam os rendimentos apurados" (Decreto-Lei n.º 176/2003, article 14.º n.os 2 and 3,
 * consolidated text read on 1 January 2027,
 * https://diariodarepublica.pt/dr/legislacao-consolidada/decreto-lei/2003-34567175). So the IAS
 * that counts is the one of the year of the incomes, not of the request nor of the amounts:
 *
 * - a first request is assessed on the previous calendar year's incomes: 2025's and the IAS of
 *   522,50 euros for a request made in 2026, 2026's and the IAS of 537,13 euros for one made in
 *   2027. Guide 4001 tabulates both sets of limits.
 * - a household already receiving is assessed on the incomes proved the October before, which are
 *   those of the year before that one, with effects from 1 January (article 40.º n.os 1 and 5):
 *   2024's incomes and the IAS of 509,26 euros in 2026, 2025's and 522,50 in 2027. Guide 4001
 *   says the same of 2026 (sections C and D2) and has the limits of both years; its 12 120,36 euros for
 *   the third band on 2024's incomes should be 12 120,39 (1,7 times 14 times 509,26).
 *
 * Two increases are modelled, both from the Portaria and the Instituto's "Guia Prático –
 * Majorações do Abono de Família para Crianças e Jovens, do Abono de Família Pré-Natal e da
 * Bonificação por Deficiência" (N08, version 40, published 3 July 2026),
 * https://www.seg-social.pt/ptss/pssd/documento/cmc20n3ls00rakl2y86kfmthu:
 *
 * - the second child and the following ones, while they are 36 months old or younger, at the
 *   article 3.º amount for a household with two children or with more than two (its heading is
 *   "majorações … do segundo titular e seguintes", so the household's eldest child is the
 *   first titular and takes none of it);
 * - 50% for a single-parent household (article 4.º n.º 1), on the child's amount and on the
 *   increase that comes with it, in the fourth band only while the child is under 72 months.
 *
 * Not modelled, and said on the page: the abono de família pré-natal (a pregnancy's allowance,
 * still in force in 2027 at article 2.º n.º 2's amounts), the Garantia para a Infância, the
 * bonificação por deficiência, the doubled payment of September for children between 6 and 16
 * in the first band, arrears, the interaction with the rendimento social de inserção, the
 * household's património mobiliário test, and an income that changes during the year. Not
 * legal or Social Security advice.
 */

import { IAS_CENTS, IAS_SOURCES } from "./data/ias";

/** The law's three age groups, as the Portaria's article 2.º names them. */
export const AGE_GROUPS = ["upTo36", "from36To72", "over72"] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number];

/** The band of reference income a household falls in; the fifth one pays nothing. */
export const BANDS = [1, 2, 3, 4, 5] as const;
export type Band = (typeof BANDS)[number];

/** The years the calculator knows. Add one here and in the tables; never change a past year's figures. */
export const FAMILY_ALLOWANCE_YEARS = [2026, 2027] as const;
export type FamilyAllowanceYear = (typeof FAMILY_ALLOWANCE_YEARS)[number];
/** The year the calculator and its guide start from. */
export const FAMILY_ALLOWANCE_YEAR: FamilyAllowanceYear = 2027;

/**
 * Whether the household asks for the allowance for the first time in the year, or already received
 * it before the year began: it decides which incomes, and which IAS, the band comes from.
 */
export const FAMILY_ALLOWANCE_SITUATIONS = ["firstRequest", "receiving"] as const;
export type FamilyAllowanceSituation = (typeof FAMILY_ALLOWANCE_SITUATIONS)[number];

/** Monthly payments of the allowance in a year. */
export const PAYMENTS_PER_YEAR = 12;

interface FamilyAllowanceTable {
	readonly year: FamilyAllowanceYear;
	/** The first day the year's amounts apply. */
	readonly effectiveFrom: string;
	/** The year of the incomes a first request made during `year` is assessed on. */
	readonly incomeYear: number;
	/** The IAS of `incomeYear`, which the bands of that request are built from. */
	readonly iasCents: number;
	/** The IAS of `year` itself, for the limit on movable property. */
	readonly iasOfYearCents: number;
	/** The incomes a household already receiving in `year` is assessed on, and that year's IAS. */
	readonly receivingIncomeYear: number;
	readonly receivingIasCents: number;
	/** The monthly amount of one child, in cents, per band: article 2.º n.º 1 of the year's Portaria. */
	readonly amounts: ReadonlyArray<{ readonly band: Band } & Readonly<Record<AgeGroup, number>>>;
	/**
	 * The monthly increase of the second child and the following ones, in cents, for each of the
	 * first four bands: article 3.º, alíneas a) (a household with two children) and b) (with more
	 * than two). It goes to a child of 36 months or less.
	 */
	readonly secondChildIncrease: {
		readonly twoChildren: ReadonlyArray<number>;
		readonly moreThanTwo: ReadonlyArray<number>;
	};
	/** The Garantia para a Infância's reference value for the year, in cents: article 5.º. Not modelled. */
	readonly guaranteeReferenceCents: number;
	readonly reviewed: string;
}

/** The fifth band pays no family allowance at all. */
const NO_ALLOWANCE = { band: 5, upTo36: 0, from36To72: 0, over72: 0 } as const;

/** The dated figures, by the year the request is made in and the amounts belong to. */
export const FAMILY_ALLOWANCE_TABLES: Readonly<Record<FamilyAllowanceYear, FamilyAllowanceTable>> = {
	// Portaria n.º 60/2026/1. IAS: 522,50 euros in 2025, 537,13 in 2026, 509,26 in 2024 (guide 4001).
	2026: {
		year: 2026,
		effectiveFrom: "2026-01-01",
		incomeYear: 2025,
		iasCents: 52_250,
		iasOfYearCents: IAS_CENTS[2026],
		receivingIncomeYear: 2024,
		receivingIasCents: 50_926,
		amounts: [
			{ band: 1, upTo36: 19_098, from36To72: 7_513, over72: 7_513 },
			{ band: 2, upTo36: 16_165, from36To72: 7_513, over72: 7_513 },
			{ band: 3, upTo36: 13_207, from36To72: 5_933, over72: 5_435 },
			// Nothing for a child over 72 months: article 2.º n.º 1 d) has no line for it.
			{ band: 4, upTo36: 8_843, from36To72: 4_477, over72: 0 },
			NO_ALLOWANCE,
		],
		// The Instituto's guide prints 9,28 euros for the fourth band of a two-children household;
		// the Portaria, which is the act that fixes the amounts, has 39,28.
		secondChildIncrease: {
			twoChildren: [6_496, 5_764, 5_435, 3_928],
			moreThanTwo: [10_696, 9_232, 8_576, 5_570],
		},
		guaranteeReferenceCents: 152_800,
		reviewed: "2026-12-01",
	},
	// Portaria n.º 620-F/2026/1. IAS: 537,13 euros in 2026, 555,39 in 2027, 522,50 in 2025.
	2027: {
		year: 2027,
		effectiveFrom: "2027-01-01",
		incomeYear: 2026,
		iasCents: IAS_CENTS[2026],
		iasOfYearCents: IAS_CENTS[2027],
		receivingIncomeYear: 2025,
		receivingIasCents: 52_250,
		amounts: [
			{ band: 1, upTo36: 19_650, from36To72: 7_730, over72: 7_730 },
			{ band: 2, upTo36: 16_632, from36To72: 7_730, over72: 7_730 },
			{ band: 3, upTo36: 13_589, from36To72: 6_104, over72: 5_592 },
			{ band: 4, upTo36: 9_099, from36To72: 4_606, over72: 0 },
			NO_ALLOWANCE,
		],
		secondChildIncrease: {
			twoChildren: [6_684, 5_931, 5_592, 4_042],
			moreThanTwo: [11_005, 9_499, 8_824, 5_731],
		},
		guaranteeReferenceCents: 157_216,
		reviewed: "2027-01-01",
	},
};

/** The official sources the page links. */
export const FAMILY_ALLOWANCE_SOURCES = {
	/** Portaria n.º 620-F/2026/1, de 31 de dezembro: the 2027 amounts. */
	amounts2027: "https://diariodarepublica.pt/dr/detalhe/portaria/620-f-2026-1208661867",
	/** Portaria n.º 60/2026/1, de 5 de fevereiro: the 2026 amounts. */
	amounts2026: "https://files.diariodarepublica.pt/1s/2026/02/02500/0001600019.pdf",
	/** Guia Prático 4001: the reference income's steps, and the incomes and the IAS that count. */
	guide: "https://www.seg-social.pt/ptss/pssd/documento/cmc1z3qdt00j1kl2ya2677byz",
	/** Guia Prático N08 (v40, 3 July 2026): the increases for larger and single-parent households. */
	increases: "https://www.seg-social.pt/ptss/pssd/documento/cmc20n3ls00rakl2y86kfmthu",
	/** Guia Prático do abono pré-natal: the five bands as multiples of the IAS. */
	bands: "https://www.seg-social.pt/ptss/pssd/documento/cmc20h6d800pqkl2y3q3ur06i",
	/** The IAS of 2026 (the 2027 bands) and of 2027 (the limit on movable property). */
	ias2026: IAS_SOURCES[2026].url,
	ias2027: IAS_SOURCES[2027].url,
	/** Decreto-Lei n.º 176/2003, de 2 de agosto, consolidated: articles 9.º, 14.º and 40.º. */
	law: "https://diariodarepublica.pt/dr/legislacao-consolidada/decreto-lei/2003-34567175",
} as const;

/**
 * The upper limit of each of the first four bands, in basis points of the IAS times fourteen
 * monthly payments: 0,5, 1, 1,7 and 2,5. Above the last one the household is in the fifth
 * band. The fourteen is the law's own multiplier for the bands (the year's fourteen monthly
 * payments), and not the twelve payments the allowance is paid in, which are separate.
 */
export const BAND_LIMIT_RATIO_BP = [5_000, 10_000, 17_000, 25_000] as const;

/** The months of a year the bands are indexed over: fourteen, as the Segurança Social tabulates them. */
export const BAND_MONTHS = 14;

/** Article 4.º n.º 1: one adult responsible for the children adds 50% to the child's amount. */
export const SINGLE_PARENT_BP = 5_000;

/**
 * The household's movable property may not exceed 240 times the IAS on the day of the request
 * (guide 4001, section C): 128 911,20 euros with the 2026 IAS, 133 293,60 with the 2027 one.
 */
export const PATRIMONY_IAS_MULTIPLE = 240;

/** The field and array limits the calculator's inputs use. */
export const FAMILY_ALLOWANCE_LIMITS = {
	income: 1_000_000,
	children: 8,
	/** 27 years: the age an allowance can still reach for a young person in higher education. */
	ageMonths: 324,
} as const;

/** A child's age group, from its age in whole months. */
export function ageGroupOf(ageMonths: number): AgeGroup {
	if (ageMonths <= 36) return "upTo36";
	if (ageMonths <= 72) return "from36To72";
	return "over72";
}

/** The upper limit of each band, in whole cents, for the IAS of the incomes' year. */
export function bandLimitsCents(iasCents: number): ReadonlyArray<number> {
	return BAND_LIMIT_RATIO_BP.map((ratioBp) => Math.round((ratioBp * iasCents * BAND_MONTHS) / 10_000));
}

/** The year of the incomes that count for the household in `year`, and that year's IAS. */
export function incomeBasisOf(year: FamilyAllowanceYear, situation: FamilyAllowanceSituation) {
	const table = FAMILY_ALLOWANCE_TABLES[year];
	return situation === "receiving"
		? { incomeYear: table.receivingIncomeYear, iasCents: table.receivingIasCents }
		: { incomeYear: table.incomeYear, iasCents: table.iasCents };
}

/** The band a reference income in cents falls in, with the IAS of the incomes' year. */
export function bandOf(referenceIncomeCents: number, iasCents: number): Band {
	const limits = bandLimitsCents(iasCents);
	const index = limits.findIndex((limit) => referenceIncomeCents <= limit);
	return index === -1 ? 5 : ((index + 1) as Band);
}

export interface FamilyAllowanceInput {
	/** The year the allowance is for, which picks the amounts. */
	year: FamilyAllowanceYear;
	/** With the year, picks the incomes and the IAS (`incomeBasisOf`). */
	situation: FamilyAllowanceSituation;
	/** The household's annual gross income, in euros: every member's, for the year that counts. */
	income: number;
	/** Each child's or young person's age in whole months, in any order. */
	childrenMonths: ReadonlyArray<number>;
	/** One adult responsible for the children, which adds 50% to their amounts. */
	singleParent: boolean;
}

export const FAMILY_ALLOWANCE_EXAMPLE: FamilyAllowanceInput = {
	year: FAMILY_ALLOWANCE_YEAR,
	situation: "firstRequest",
	income: 21_000,
	// Two children: one of 2 and a half years, one of 8. The eldest is the first titular, so
	// the younger one also takes the second child's increase.
	childrenMonths: [30, 96],
	singleParent: false,
};

export type AgeError = "required" | "negative" | "tooLarge" | "whole";
export type FamilyAllowanceFieldError = "required" | "negative" | "tooLarge";

export interface FamilyAllowanceValidation {
	income?: FamilyAllowanceFieldError;
	children?: "required" | "tooMany";
	/** Keyed by the child's position in `childrenMonths`. */
	ages: Record<number, AgeError>;
}

/** What one child pays a month, and where each part of it comes from. */
export interface FamilyAllowanceChild {
	readonly ageMonths: number;
	readonly group: AgeGroup;
	/** The band's amount for the age group, in cents: 0 when the band or the age group pays nothing. */
	readonly baseCents: number;
	/** The second (or later) child's increase, in cents: 0 when the child takes none. */
	readonly secondChildCents: number;
	/** 50% of the two above, in cents, for a single-parent household. */
	readonly singleParentCents: number;
	/** What the child pays a month, all parts together. */
	readonly monthlyCents: number;
	/** The household's eldest child, the first titular, takes no second child's increase. */
	readonly firstTitular: boolean;
}

export interface FamilyAllowanceResult {
	readonly year: FamilyAllowanceYear;
	/** The year of the incomes the band comes from, and that year's IAS. */
	readonly incomeYear: number;
	readonly iasCents: number;
	/** The household's annual income, in cents, as entered. */
	readonly incomeCents: number;
	/** The children entitled to the allowance, which is the divisor below plus one. */
	readonly childrenCount: number;
	/** Income ÷ (children + 1), in cents, rounded to the cent. */
	readonly referenceIncomeCents: number;
	readonly band: Band;
	/** The four band limits in cents, so a page can show where the household sits. */
	readonly bandLimitsCents: ReadonlyArray<number>;
	/** The band is the fifth one: no allowance is paid. */
	readonly withinBands: boolean;
	readonly children: ReadonlyArray<FamilyAllowanceChild>;
	readonly monthlyTotalCents: number;
	readonly annualTotalCents: number;
	readonly singleParent: boolean;
}

export function validateFamilyAllowance(input: FamilyAllowanceInput): FamilyAllowanceValidation {
	const validation: FamilyAllowanceValidation = { ages: {} };

	if (Number.isNaN(input.income)) validation.income = "required";
	else if (input.income < 0) validation.income = "negative";
	else if (input.income > FAMILY_ALLOWANCE_LIMITS.income) validation.income = "tooLarge";

	if (input.childrenMonths.length === 0) validation.children = "required";
	else if (input.childrenMonths.length > FAMILY_ALLOWANCE_LIMITS.children) validation.children = "tooMany";

	input.childrenMonths.forEach((months, index) => {
		if (Number.isNaN(months)) validation.ages[index] = "required";
		else if (months < 0) validation.ages[index] = "negative";
		else if (months > FAMILY_ALLOWANCE_LIMITS.ageMonths) validation.ages[index] = "tooLarge";
		else if (!Number.isInteger(months)) validation.ages[index] = "whole";
	});

	return validation;
}

function hasErrors(validation: FamilyAllowanceValidation): boolean {
	return (
		validation.income !== undefined ||
		validation.children !== undefined ||
		Object.keys(validation.ages).length > 0
	);
}

export function computeFamilyAllowance(
	input: FamilyAllowanceInput,
): { ok: true; result: FamilyAllowanceResult } | { ok: false; validation: FamilyAllowanceValidation } {
	const validation = validateFamilyAllowance(input);
	if (hasErrors(validation)) return { ok: false, validation };

	const table = FAMILY_ALLOWANCE_TABLES[input.year];
	const { incomeYear, iasCents } = incomeBasisOf(input.year, input.situation);
	const incomeCents = Math.round(input.income * 100);
	const childrenCount = input.childrenMonths.length;
	// Guide 4001, section D2: the household's annual incomes divided by the children entitled
	// to the allowance plus one.
	const referenceIncomeCents = Math.round(incomeCents / (childrenCount + 1));
	const band = bandOf(referenceIncomeCents, iasCents);
	const withinBands = band <= 4;
	const amounts = table.amounts[band - 1];
	// The eldest child is the first titular: the increase belongs to the second one and the
	// following ones, and only while they are 36 months old or younger.
	const eldestFirst = input.childrenMonths
		.map((months, index) => ({ months, index }))
		.sort((a, b) => b.months - a.months || a.index - b.index);
	const positionByIndex = new Map(eldestFirst.map((entry, position) => [entry.index, position]));
	const increaseRow =
		childrenCount === 2 ? table.secondChildIncrease.twoChildren : table.secondChildIncrease.moreThanTwo;

	const children: FamilyAllowanceChild[] = input.childrenMonths.map((ageMonths, index) => {
		const group = ageGroupOf(ageMonths);
		const baseCents = amounts[group];
		const firstTitular = positionByIndex.get(index) === 0;
		const secondChildCents =
			withinBands && !firstTitular && group === "upTo36" ? increaseRow[band - 1] : 0;
		const singleParentCents = input.singleParent
			? Math.round(((baseCents + secondChildCents) * SINGLE_PARENT_BP) / 10_000)
			: 0;
		return {
			ageMonths,
			group,
			baseCents,
			secondChildCents,
			singleParentCents,
			monthlyCents: baseCents + secondChildCents + singleParentCents,
			firstTitular,
		};
	});

	const monthlyTotalCents = children.reduce((total, child) => total + child.monthlyCents, 0);

	return {
		ok: true,
		result: {
			year: input.year,
			incomeYear,
			iasCents,
			incomeCents,
			childrenCount,
			referenceIncomeCents,
			band,
			bandLimitsCents: bandLimitsCents(iasCents),
			withinBands,
			children,
			monthlyTotalCents,
			annualTotalCents: monthlyTotalCents * PAYMENTS_PER_YEAR,
			singleParent: input.singleParent,
		},
	};
}
