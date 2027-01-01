/**
 * Porta 65 Jovem: the conditions a household must meet, the score the programme gives it and the
 * monthly grant it pays, estimated in integer cents. Educational estimate only.
 *
 * The rules are read from Decreto-Lei n.º 308/2007, de 3 de setembro, in the wording of Decreto-Lei
 * n.º 42/2024, de 2 de julho (in force since 2024-09-01), and from Portaria n.º 277-A/2010, de 21
 * de maio, as republished in the annex to Portaria n.º 238/2024/1, de 2 de outubro. Both were read
 * on 2026-12-01 on the Diário da República
 * (https://diariodarepublica.pt/dr/legislacao-consolidada/decreto-lei/2007-34564575 and
 * https://diariodarepublica.pt/dr/legislacao-consolidada/portaria/2010-114457615) and in the
 * Portaria as published on the Portal da Habitação
 * (https://www.portaldahabitacao.pt/opencms/export/sites/porta65j2/pt/porta65j/docs_porta65/legislacao_porta65/Portaria_277A_2010.pdf),
 * whose Quadros I, III and V this module transcribes, and the programme's own page
 * (https://www.portaldahabitacao.pt/porta-65-jovem1) for how the conditions read in practice.
 *
 * The reference rent the conditions and the grant use is the highest rent admitted for the
 * dwelling's typology and municipality. Until 2026-09-01 that was the ceiling Decreto-Lei n.º
 * 68/2019 art. 10.º n.º 1, alínea a), fixed, the table the Portal da Habitação still publishes for
 * 2026 (351 to 1 900 euros). Decreto-Lei n.º 97/2026, de 20 de maio, revoked that decree (art. 17.º)
 * with effects from 2026-09-01 (art. 18.º n.º 1, alínea a)) and reads every reference to those rent
 * limits as the maxima of the Regime Simplificado de Arrendamento Acessível (art. 14.º, alínea b)),
 * which Portaria n.º 454/2026/1, de 13 de outubro, fixes per municipality and typology, 224 to
 * 2 066 euros, in force since 2026-10-14 with effects from 2026-09-01 (its art. 7.º, whose n.º 3
 * keeps the earlier ceilings in force until then). `data/porta65ReferenceRents.ts` carries that
 * table and where it was read; the page tells the visitor what changed, and the manual field takes
 * the earlier figure when an application was decided on it.
 *
 * Who may apply (art. 4.º): young people aged 18 to 35, living alone or in cohabitation, or a
 * couple of young people where one of them may be up to 37. The household is those young people
 * plus their dependents: children, adopted children and stepchildren who are not emancipated,
 * minors under guardianship and siblings who earn no income (art. 4.º n.º 2).
 *
 * What it must satisfy (art. 7.º n.º 1 and n.º 2): the monthly income (RM) not above four times
 * the reference rent of the dwelling's typology (alínea d), read on the uncorrected income, the
 * way the article writes it, while the programme's questions and answers apply the equivalence
 * scale to both ceilings); the gross income compatible with a maximum effort rate of 60%, the rent
 * over that income (alínea e)); the RM corrected for the number of people not above four times the
 * minimum wage (alínea f)); and a typology no larger than Quadro III allows for the household's
 * size (n.º 2, alínea c)). Nobody in the household may own or rent another home (alínea b)) nor be
 * related to the landlord (alínea c)): this module reports those two as conditions the visitor has
 * to confirm, since no input settles them.
 *
 * The income (art. 5.º) is the gross category A and B income of every member, per month. The
 * correction of n.º 3 weighs 1 for the first adult, 0,7 for each other adult and 0,25 for each
 * dependent, and the corrected income is the income divided by that scale. The 0,25 the same
 * paragraph gives each person with a disability of 60% or more is not modelled: no input asks it,
 * and the page says so.
 *
 * The grant (Portaria art. 2.º n.º 2, Quadro I): a percentage of the lower of the reference rent
 * and the rent paid, taken from the band the application's score falls in, and falling with each
 * 12 months of support. The score (Quadro V) adds four criteria, out of 240 points: the household's
 * size and make-up (A), the effort rate against its 60% ceiling (B), the monthly income against the
 * reference rent (C), and the rent against the reference rent (D). Criterion A is its own sum: 1
 * for the young applicant, 0,7 for each other young applicant, 0,25 for each dependent and one more
 * 0,25 for a single-parent household, each point worth 30, up to 90. That single-parent 0,25 is
 * A's, not the equivalence scale's, which art. 5.º n.º 3 writes as 1 + 0,7 + 0,25 and nothing
 * else. Portaria n.º 238/2024/1 revoked the fifth criterion (the ascendants' means) and pointed D
 * at the reference rent; this module keeps A to D and reads D's formula, which turns negative
 * above a rent equal to the reference, as stopping at zero.
 *
 * Not modelled, and said so on the page: the increases of art. 13.º (20% in historic or
 * rehabilitation areas, 10% in the interior, 15% with one dependent or a disability of 60% or more,
 * 20% with two or more, and 10% or 5% more for a single-parent household); the coarser NUTS III
 * limits of Quadro II, which the programme may use when they beat the municipal table but which the
 * portal publishes only for 2010; the 0,25 per person with a disability in the equivalence scale;
 * the order the applications are approved in and the year's budget (art. 7.º-B); the priority the
 * programme gives to lower incomes; the documents and the annual renewal. Not advice: the IHRU
 * decides.
 */
import {
	PORTA65_REFERENCE_RENTS,
	PORTA65_REFERENCE_RENTS_SOURCE,
} from "./data/porta65ReferenceRents";
import { RMMG_CENTS } from "./data/minimumWage";
import { RENT_UPDATE_COEFFICIENTS } from "./rentUpdate";

/** The years an application can be made in: the year sets the minimum wage and the reference rents. */
export const PORTA65_YEARS = [2026, 2027] as const;
export type Porta65Year = (typeof PORTA65_YEARS)[number];

/**
 * What the 2026 table is multiplied by in each year, in basis points. Portaria n.º 454/2026/1,
 * art. 3.º n.º 2, has the limits follow the rent update coefficient from 1 January whenever no
 * revision of the table is published, and the Diário da República listed none on 2027-01-01. The
 * article sets no rounding, so the updated rents are kept to the cent.
 */
const REFERENCE_RENT_FACTOR_BP: Record<Porta65Year, number> = {
	2026: 10_000,
	2027: 10_000 + (RENT_UPDATE_COEFFICIENTS.find((row) => row.year === 2027)?.rateBp ?? 0),
};

/** The increase over the published 2026 table, in basis points. */
export const referenceRentUpdateBp = (year: Porta65Year): number => REFERENCE_RENT_FACTOR_BP[year] - 10_000;

/** The rules behind the estimate, each with the act it was read in; the minimum wage is in `data/minimumWage.ts`. */
export const PORTA65_LIMITS = {
	/** Decreto-Lei n.º 308/2007, art. 7.º n.º 1, alínea f): four times the minimum wage. */
	incomeRmmgMultiple: 4,
	/** Decreto-Lei n.º 308/2007, art. 7.º n.º 1, alínea d): four times the reference rent. */
	incomeReferenceMultiple: 4,
	/** Decreto-Lei n.º 308/2007, art. 7.º n.º 1, alínea e): the rent at most 60% of the income. */
	maxEffortRateBp: 6_000,
	/** Decreto-Lei n.º 308/2007, art. 4.º n.º 1: the ages of the young people, and of a couple's older half. */
	minAge: 18,
	maxAge: 35,
	coupleMaxAge: 37,
	/** Decreto-Lei n.º 308/2007, art. 12.º n.º 1: 12 months at a time, up to 60. */
	monthsPerApplication: 12,
	maxMonths: 60,
	/** Art. 5.º n.º 3: the equivalence scale, in hundredths, with no single-parent term. */
	scaleHundredths: { firstAdult: 100, otherAdult: 70, dependent: 25 },
	/** Quadro V, criterion A: the 0,25 a single-parent household adds to its own sum. */
	singleParentCriterionHundredths: 25,
	/** The acts, the tables and the pages the figures come from. */
	rmmgSourceUrl: "https://www.portaldahabitacao.pt/retribuicao-minima-mensal-garantida-rmmg",
	programmeUrl: "https://www.portaldahabitacao.pt/porta-65-jovem",
	faqUrl: "https://www.portaldahabitacao.pt/porta-65-jovem1",
	decreeUrl: "https://diariodarepublica.pt/dr/legislacao-consolidada/decreto-lei/2007-34564575",
	portariaUrl: "https://diariodarepublica.pt/dr/legislacao-consolidada/portaria/2010-114457615",
	portariaPdfUrl:
		"https://www.portaldahabitacao.pt/opencms/export/sites/porta65j2/pt/porta65j/docs_porta65/legislacao_porta65/Portaria_277A_2010.pdf",
	/** Decreto-Lei n.º 97/2026, de 20 de maio: the RSAA and the redirection of the rent limits. */
	rsaaUrl: "https://diariodarepublica.pt/dr/detalhe/decreto-lei/97-2026-1124493227",
	/** The reference rents in force: Portaria n.º 454/2026/1, and the table it replaced. */
	referenceRentsUrl: PORTA65_REFERENCE_RENTS_SOURCE.url,
	referenceRentsPdfUrl: PORTA65_REFERENCE_RENTS_SOURCE.pdfUrl,
	referenceRentsEarlierUrl: PORTA65_REFERENCE_RENTS_SOURCE.earlierTableUrl,
	reviewed: "2026-12-01",
} as const;

/**
 * Quadro I of the annex to Portaria n.º 277-A/2010, with the third column extended to the 60
 * months Decreto-Lei n.º 308/2007 art. 12.º now allows: the percentage of the reference rent, per
 * band of five score points, for the first 12 monthly payments, the next 12 and the rest.
 */
export const PORTA65_SUPPORT_BANDS = [
	{ band: 1, minimumPointsTenths: 1_200, percentagesBp: [5_000, 3_500, 2_500] },
	{ band: 2, minimumPointsTenths: 900, percentagesBp: [4_000, 3_000, 2_000] },
	{ band: 3, minimumPointsTenths: 0, percentagesBp: [3_000, 2_000, 1_000] },
] as const satisfies ReadonlyArray<{
	band: number;
	minimumPointsTenths: number;
	percentagesBp: readonly [number, number, number];
}>;

export type Porta65Band = (typeof PORTA65_SUPPORT_BANDS)[number]["band"];

/** Quadro III of the same annex: the largest typology a household of this size may rent. */
export function maxTypologyFor(members: number): number {
	if (members <= 2) return 2;
	if (members >= 6) return 6;
	return members;
}

/**
 * The typologies the page offers, T0 to T6. The table prints T0 to T5 as columns and, for each
 * bedroom above five, its own increment, which gives T6: the typology Quadro III allows a household
 * of six or more.
 */
export const PORTA65_TYPOLOGIES = [0, 1, 2, 3, 4, 5, 6] as const;

export const PORTA65_INPUT_LIMITS = {
	age: 120,
	monthlyIncome: 100_000,
	rent: 10_000,
	referenceRent: 10_000,
} as const;

/** The reference rent of one municipality and typology in a year, in cents, or null when it is not in the table. */
export function municipalReferenceRentCents(year: Porta65Year, municipality: string, typology: number): number | null {
	const row = PORTA65_REFERENCE_RENTS.find((entry) => entry.municipality === municipality);
	if (!row) return null;
	if (!Number.isInteger(typology) || typology < 0 || typology > PORTA65_TYPOLOGIES.length - 1) return null;
	// Above T5 the portaria prints an increment per bedroom instead of a column.
	const euros =
		typology <= 5 ? row.rents[typology] : row.rents[5] + row.aboveFiveStepEuros * (typology - 5);
	return Math.round((euros * 100 * REFERENCE_RENT_FACTOR_BP[year]) / 10_000);
}

/** The municipalities the reference rent table covers, alphabetical. */
export const PORTA65_MUNICIPALITIES: ReadonlyArray<string> = PORTA65_REFERENCE_RENTS.map(
	(row) => row.municipality,
);

export interface Porta65Household {
	/** The ages of everyone the household is made of, the applicant's first. */
	readonly ages: ReadonlyArray<number>
	readonly members: number
	/** The young applicants the programme counts: the applicant and any co-applicant. */
	readonly youngCandidates: number
	/** The dependents: everyone under 18. */
	readonly dependents: number
	/** Adults the programme does not put in a young household: 36 or more, past a couple's tolerance. */
	readonly otherAdults: number
}

/**
 * Sorts the household's ages into the people the programme counts. An adult of 36 or 37 counts as a
 * candidate only as the older half of a couple, which the age condition checks.
 */
export function classifyHousehold(applicantAge: number, otherAges: ReadonlyArray<number>): Porta65Household {
	const ages = [applicantAge, ...otherAges];
	const adults = ages.filter((age) => age >= 18);
	const candidates = adults.filter((age) => age <= PORTA65_LIMITS.maxAge);
	const older = adults.filter((age) => age > PORTA65_LIMITS.maxAge);
	const coupleOlder =
		older.length === 1 && adults.length === 2 && older[0] <= PORTA65_LIMITS.coupleMaxAge;
	const youngCandidates = candidates.length + (coupleOlder ? 1 : 0);

	return {
		ages,
		members: ages.length,
		youngCandidates,
		dependents: otherAges.filter((age) => age < 18).length,
		otherAdults: adults.length - youngCandidates,
	};
}

export interface Porta65Input {
	/** The year of the application. */
	year: Porta65Year
	/** The young applicant's age, in years. */
	applicantAge: number
	/** The ages of the other people the programme counts: co-applicants and dependents. */
	otherAges: ReadonlyArray<number>
	/** The household's gross monthly income, in euros, before the equivalence scale. */
	monthlyIncome: number
	/** The municipality as the reference rent table names it, or null to enter the rent by hand. */
	municipality: string | null
	/** The reference rent the visitor enters, in euros, when the table has no such municipality. */
	manualReferenceRent: number
	/** The dwelling's typology, 0 to 5. */
	typology: number
	/** The rent the visitor expects to pay, in euros. */
	rent: number
}

export const PORTA65_EXAMPLE: Porta65Input = {
	year: 2027,
	applicantAge: 28,
	otherAges: [27, 3],
	monthlyIncome: 1_800,
	municipality: "Porto",
	manualReferenceRent: 0,
	typology: 2,
	rent: 900,
};

export type Porta65Field =
	| "applicantAge"
	| "otherAges"
	| "monthlyIncome"
	| "manualReferenceRent"
	| "typology"
	| "municipality"
	| "rent";

export type Porta65FieldError =
	| "required"
	| "negative"
	| "tooSmall"
	| "tooLarge"
	| "unknown"
	/** A rent of nothing leaves nothing for the programme to support. */
	| "rentRequired";

export function validatePorta65(input: Porta65Input): Partial<Record<Porta65Field, Porta65FieldError>> {
	const errors: Partial<Record<Porta65Field, Porta65FieldError>> = {};

	// An age is a whole year; the applicant's is at least one (a blank field reads as zero), while
	// a household's list may hold a newborn.
	const age = (value: number, minimum: number): Porta65FieldError | null => {
		if (Number.isNaN(value)) return "required";
		if (!Number.isInteger(value) || value < minimum) return "tooSmall";
		if (value > PORTA65_INPUT_LIMITS.age) return "tooLarge";
		return null;
	};

	const applicantAge = age(input.applicantAge, 1);
	if (applicantAge) errors.applicantAge = applicantAge;
	for (const value of input.otherAges) {
		const otherAge = age(value, 0);
		if (otherAge) {
			errors.otherAges = otherAge;
			break;
		}
	}

	if (Number.isNaN(input.monthlyIncome)) errors.monthlyIncome = "required";
	else if (input.monthlyIncome < 0) errors.monthlyIncome = "negative";
	else if (input.monthlyIncome > PORTA65_INPUT_LIMITS.monthlyIncome) errors.monthlyIncome = "tooLarge";

	if (Number.isNaN(input.rent)) errors.rent = "required";
	else if (input.rent < 0) errors.rent = "negative";
	// A rent that rounds to no cents has nothing for the programme to support.
	else if (Math.round(input.rent * 100) <= 0) errors.rent = "rentRequired";
	else if (input.rent > PORTA65_INPUT_LIMITS.rent) errors.rent = "tooLarge";

	if (
		!Number.isInteger(input.typology) ||
		input.typology < 0 ||
		input.typology > PORTA65_TYPOLOGIES.length - 1
	) {
		errors.typology = "unknown";
	}

	if (input.municipality === null) {
		if (Number.isNaN(input.manualReferenceRent)) errors.manualReferenceRent = "required";
		else if (input.manualReferenceRent <= 0) errors.manualReferenceRent = "required";
		else if (input.manualReferenceRent > PORTA65_INPUT_LIMITS.referenceRent) errors.manualReferenceRent = "tooLarge";
	} else if (municipalReferenceRentCents(input.year, input.municipality, input.typology) === null) {
		errors.municipality = "unknown";
	}

	return errors;
}

export type Porta65ConditionId =
	| "age"
	| "typology"
	| "effortRate"
	| "incomeRmmg"
	| "incomeReference"
	| "rentReference"
	| "otherHome"
	| "landlord";

/**
 * `met` and `unmet` are the conditions the input settles; `warning` is a condition that holds but
 * changes the result (a rent above the reference rent); `check` is one no input can settle and the
 * visitor confirms on the application.
 */
export type Porta65ConditionStatus = "met" | "unmet" | "warning" | "check";

export interface Porta65Condition {
	readonly id: Porta65ConditionId
	readonly status: Porta65ConditionStatus
}

export interface Porta65Score {
	/** Criterion A, the household's size and make-up, out of 90 points. */
	readonly householdPoints: number
	/** Criterion B, the effort rate against its 60% ceiling, out of 90 points. */
	readonly effortPoints: number
	/** Criterion C, the income against the reference rent, out of 30 points. */
	readonly incomePoints: number
	/** Criterion D, the rent against the reference rent, out of 30 points. */
	readonly rentPoints: number
	/** The four added up, out of 240, in tenths of a point so the bands stay exact. */
	readonly totalTenths: number
	readonly totalPoints: number
}

export interface Porta65Result {
	readonly household: Porta65Household
	/** The largest typology the household's size allows (Quadro III). */
	readonly maxTypology: number
	readonly typology: number
	/** The reference rent of the municipality and typology, and where it came from. */
	readonly referenceRentCents: number
	readonly referenceSource: "table" | "manual"
	readonly municipality: string | null
	/** Four times the reference rent, the income ceiling of art. 7.º n.º 1, alínea d). */
	readonly incomeLimitReferenceCents: number
	/** Four times the minimum wage, the ceiling of art. 7.º n.º 1, alínea f), on the corrected income. */
	readonly incomeLimitRmmgCents: number
	readonly monthlyIncomeCents: number
	/** The equivalence scale of art. 5.º n.º 3, and the income divided by it. */
	readonly scale: number
	readonly correctedIncomeCents: number
	/** The rent over the gross monthly income in basis points, unrounded, and the 60% ceiling. */
	readonly effortRateBp: number | null
	readonly effortRateLimitBp: number
	/** The 60% ceiling in cents for this income: the rent it allows, to the cent. */
	readonly effortLimitCents: number
	readonly rentCents: number
	/** The lower of the rent and the reference rent: what the percentage applies to. */
	readonly subsidyBaseCents: number
	readonly conditions: ReadonlyArray<Porta65Condition>
	/** True when every condition the input settles is met. */
	readonly eligible: boolean
	readonly score: Porta65Score
	readonly band: Porta65Band
	/** The band's percentage for the first 12 payments, in basis points. */
	readonly percentageBp: number
	/** The grant for the first 12 months, in cents, or null while a condition fails. */
	readonly subsidyCents: number | null
	/** What the rent leaves to pay after the grant. */
	readonly outOfPocketCents: number
}

export function computePorta65(
	input: Porta65Input,
): { ok: true; result: Porta65Result } | { ok: false; errors: Partial<Record<Porta65Field, Porta65FieldError>> } {
	const errors = validatePorta65(input);
	if (Object.keys(errors).length > 0) return { ok: false, errors };

	const {
		incomeRmmgMultiple,
		incomeReferenceMultiple,
		maxEffortRateBp,
		scaleHundredths,
		singleParentCriterionHundredths,
	} = PORTA65_LIMITS;
	const household = classifyHousehold(input.applicantAge, input.otherAges);
	// Art. 5.º n.º 3: 1 for the first adult, 0,7 for each other and 0,25 for each dependent, and
	// nothing else. Quadro V's criterion A adds its own single-parent 0,25 to this same sum.
	const scale100 =
		scaleHundredths.firstAdult +
		scaleHundredths.otherAdult * (Math.max(household.youngCandidates, 1) - 1) +
		scaleHundredths.dependent * household.dependents;
	const criterionA100 =
		scale100 +
		(household.youngCandidates === 1 && household.dependents > 0
			? singleParentCriterionHundredths
			: 0);
	const scale = scale100 / 100;

	const monthlyIncomeCents = Math.round(input.monthlyIncome * 100);
	const rentCents = Math.round(input.rent * 100);
	const correctedIncomeCents = Math.round((monthlyIncomeCents * 100) / scale100);
	const referenceRentCents =
		input.municipality === null
			? Math.round(input.manualReferenceRent * 100)
			: (municipalReferenceRentCents(input.year, input.municipality, input.typology) ?? 0);
	const municipalityReferenceCents =
		input.municipality === null
			? null
			: municipalReferenceRentCents(input.year, input.municipality, input.typology);
	const referenceSource: "table" | "manual" = municipalityReferenceCents === null ? "manual" : "table";

	// The rate is kept unrounded, so a rent a cent over the 60% ceiling is not rounded back onto it;
	// the page formats it. The condition below compares it in whole cents.
	const effortRateBp = monthlyIncomeCents > 0 ? (rentCents * 10_000) / monthlyIncomeCents : null;
	const maxTypology = maxTypologyFor(household.members);
	const incomeLimitReferenceCents = incomeReferenceMultiple * referenceRentCents;
	const incomeLimitRmmgCents = incomeRmmgMultiple * RMMG_CENTS[input.year];

	const conditions: Porta65Condition[] = [
		{ id: "age", status: household.youngCandidates > 0 && household.otherAdults === 0 ? "met" : "unmet" },
		{ id: "typology", status: input.typology <= maxTypology ? "met" : "unmet" },
		{
			id: "effortRate",
			status:
				monthlyIncomeCents > 0 && rentCents * 10_000 <= maxEffortRateBp * monthlyIncomeCents ? "met" : "unmet",
		},
		{ id: "incomeRmmg", status: correctedIncomeCents <= incomeLimitRmmgCents ? "met" : "unmet" },
		{ id: "incomeReference", status: monthlyIncomeCents <= incomeLimitReferenceCents ? "met" : "unmet" },
		{
			id: "rentReference",
			status: rentCents <= referenceRentCents ? "met" : "warning",
		},
		{ id: "otherHome", status: "check" },
		{ id: "landlord", status: "check" },
	];
	const eligible = conditions.every((condition) => condition.status !== "unmet");

	// Quadro V, criterion by criterion, in tenths of a point.
	const householdTenths =
		criterionA100 >= 300 ? 900 : Math.round((household.youngCandidates > 0 ? criterionA100 : 100) * 3);
	const effortTenths =
		effortRateBp === null ? 0 : Math.min(900, Math.round((effortRateBp * 900) / maxEffortRateBp));
	const incomeRatioBp =
		referenceRentCents > 0 ? Math.round((monthlyIncomeCents * 10_000) / referenceRentCents) : 0;
	const incomeTenths = incomeRatioBp < 25_000 ? 300 : incomeRatioBp < 35_000 ? 200 : 100;
	const rentRatioBp = referenceRentCents > 0 ? Math.round((rentCents * 10_000) / referenceRentCents) : 10_000;
	const rentTenths =
		rentRatioBp <= 5_000 ? 300 : Math.max(0, Math.round(((10_000 - rentRatioBp) * 600) / 10_000));
	const totalTenths = householdTenths + effortTenths + incomeTenths + rentTenths;

	const score: Porta65Score = {
		householdPoints: householdTenths / 10,
		effortPoints: effortTenths / 10,
		incomePoints: incomeTenths / 10,
		rentPoints: rentTenths / 10,
		totalTenths,
		totalPoints: totalTenths / 10,
	};

	const bandRow =
		PORTA65_SUPPORT_BANDS.find((entry) => totalTenths >= entry.minimumPointsTenths) ??
		PORTA65_SUPPORT_BANDS[PORTA65_SUPPORT_BANDS.length - 1];
	const percentageBp = bandRow.percentagesBp[0];
	const subsidyBaseCents = Math.min(rentCents, referenceRentCents);
	const subsidyCents = eligible ? Math.round((subsidyBaseCents * percentageBp) / 10_000) : null;

	return {
		ok: true,
		result: {
			household,
			maxTypology,
			typology: input.typology,
			referenceRentCents,
			referenceSource,
			municipality: input.municipality,
			incomeLimitReferenceCents,
			incomeLimitRmmgCents,
			monthlyIncomeCents,
			scale,
			correctedIncomeCents,
			effortRateBp,
			effortRateLimitBp: maxEffortRateBp,
			effortLimitCents: Math.floor((monthlyIncomeCents * maxEffortRateBp) / 10_000),
			rentCents,
			subsidyBaseCents,
			conditions,
			eligible,
			score,
			band: bandRow.band as Porta65Band,
			percentageBp,
			subsidyCents,
			outOfPocketCents: rentCents - (subsidyCents ?? 0),
		},
	};
}
