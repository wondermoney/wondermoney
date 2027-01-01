/**
 * What a creche costs a family a month after the public support it is entitled to, in integer
 * cents. Educational estimate only.
 *
 * The free creche ("Creche Feliz"). Lei n.º 2/2022, de 3 de janeiro, has the Government widen the
 * gratuitidade of creche and creche familiar from 1 September 2022, and Portaria n.º 198/2022,
 * de 27 de julho, regulates it: article 2.º, n.º 1 makes it apply to every child born on or after
 * 1 September 2021, whatever the household's income, in the creches and creches familiares of the
 * sistema de cooperação and in the amas of the ISS; article 2.º, n.º 2 keeps the earlier rule,
 * which Portaria n.º 271/2020, de 24 de novembro, began and Portaria n.º 199/2021, de 21 de
 * setembro, widened to both low bands, for the children born before that date: they are covered
 * when their household sits in the 1.º or 2.º escalão of the comparticipação familiar. Article 3.º
 * lists what the gratuitidade carries (the creche's services under Portaria n.º 262/2011, the
 * meals, the inscription and insurance, the extended hours), leaving out the optional activities
 * outside the pedagogical project and the uniforms; article 5.º has the ISS pay the institution an
 * amount that replaces the family's comparticipação in full.
 *
 * Portaria n.º 305/2022, de 22 de dezembro, in the wording of Portarias n.º 426/2023 and
 * n.º 158/2024/1, extends the same gratuitidade to children born from 1 September 2021 who attend
 * licensed private creches and public ones that joined the bolsa de creches aderentes, in the
 * parishes of the household's residence or work, when the rede social e solidária has no free
 * place there (articles 1.º, 2.º and 5.º). Article 4.º of that portaria excludes the optional
 * activities, the nappies, the uniforms, the transport and the caução the creche may keep a place
 * with (at most 25 euros, returned at the contract); article 6.º, n.º 5 says nothing else may be
 * charged to the family. So in a creche the programme covers, the family pays nothing of the
 * monthly fee: this module estimates 0 for it.
 *
 * The comparticipação familiar. In a creche of the rede social e solidária with a cooperation
 * agreement, the family's share is the comparticipação familiar of the Regulamento annexed to
 * Portaria n.º 196-A/2015, de 1 de julho, in its current wording: the household is placed in one
 * of six income bands indexed to the RMMG by its per-capita income, and a percentage of the
 * creche's row applies to that income, as the ISS's Guia Prático "Apoios Sociais — Crianças e
 * Jovens" lists the bands and the percentages. The per-capita income is the household's income
 * less its fixed expenses over its number of people; the fixed expenses are the taxes that form
 * the net income, the rent or the mortgage on the permanent home, the transport up to the zone's
 * fare and the health expenses, and their sum is capped at the RMMG. This module takes the income
 * already net of taxes (so the taxes' deduction is the visitor's figure), deducts the rent or
 * mortgage, and never deducts more than the income itself; the transport and health lines are
 * left to the visitor as well. Two caps belong to this estimate rather than to the rule: the
 * housing deduction stops at the RMMG, and the comparticipação never comes to more than the
 * creche's own monthly fee.
 *
 * From 1 September 2021 the income test only decides anything for a child born before it, and a
 * creche takes children up to 3 years of age (Portaria n.º 262/2011, art. 3.º), so no child in a
 * creche today was born before it: in a creche the programme covers, the family pays nothing, and
 * the band decides nothing. The module still puts the household in its band and computes the
 * comparticipação, because that is the figure the page shows as the price a creche outside the
 * programme would charge were it inside it.
 *
 * Tables, read on 2026-12-01 and again on 2027-01-01: the RMMG, 920 euros in 2026 and 970 in 2027
 * (`data/minimumWage.ts`), taken from the year the child starts, since n.º 10.1 of the Regulamento
 * has the comparticipação revised "em regra" at the start of the school or civil year; the bands and their
 * percentages, from the Regulamento annexed to Portaria n.º 196-A/2015 (the ISS's Guia Prático
 * "Apoios Sociais — Crianças e Jovens", pages 11 and 12); the value the ISS pays for a free
 * place, 551,50 euros a month from January 2026, with none found for 2027 (adenda of 14 April 2026 to the Compromisso de
 * Cooperação para o Setor Social e Solidário 2025-2026: 515,90 euros to 551,50 euros, a 6,9%
 * rise); and the creche's age limit, 3 years (Portaria n.º 262/2011, art. 3.º).
 *
 * Not supported: the IRS deduction for education expenses, the reduction of the comparticipação
 * for a second child in the same creche (each institution sets it, from 10% to 20%), a creche's
 * own regulamento interno setting different percentages, the meals and extras a creche may
 * charge, the caução, the transport, the nappies, the monthly IRS withholding of whoever pays,
 * and the regional regimes of the Azores and Madeira.
 *
 * A creche charges a whole month for a part of one, or bills the days: the law sets no rule for
 * the family's share, so `partMonth` says which one the visitor's creche does and the estimate
 * follows it. The days billed are the calendar days of the month, which is the denominator the
 * estimate divides by. The creche ends on the third birthday (the age Portaria n.º 262/2011 gives
 * it), and its month is counted up to the day before.
 */

import { RMMG_CENTS } from "./data/minimumWage";

/** One income band of the comparticipação familiar: its ceiling and the share applied over it. */
export interface ChildcareBand {
	/** The band's ceiling, in basis points of the RMMG, or null for the open last band. */
	readonly upToBp: number | null;
	/** The ceiling in cents, for the bands that have one. */
	readonly upToCents: number | null;
	/** The share of the per-capita income the creche's row applies, in basis points. */
	readonly percentBp: number;
}

/** The years a child can start in: the year sets the minimum wage the bands and the housing cap follow. */
export const CHILDCARE_YEARS = [2026, 2027] as const;
export type ChildcareYear = (typeof CHILDCARE_YEARS)[number];

/** The minimum wage of the year, in cents (`data/minimumWage.ts`). */
export const childcareRmmgCents = (year: ChildcareYear): number => RMMG_CENTS[year];

/**
 * The six bands of the comparticipação familiar and the percentage of the per-capita income a
 * creche's row applies (the ISS guide lists 15 %, 22,5 %, 27,5 %, 30 %, 32,5 % and 35 % for
 * creches and creches familiares under the Regulamento annexed to Portaria n.º 196-A/2015). The
 * ceilings are shares of the minimum wage, so they are worked out from the year's own figure
 * below.
 */
const BAND_ROWS: ReadonlyArray<{ upToBp: number | null; percentBp: number }> = [
	{ upToBp: 3000, percentBp: 1500 },
	{ upToBp: 5000, percentBp: 2250 },
	{ upToBp: 7000, percentBp: 2750 },
	{ upToBp: 10_000, percentBp: 3000 },
	{ upToBp: 15_000, percentBp: 3250 },
	{ upToBp: null, percentBp: 3500 },
];

/** The year's bands, with their ceilings in cents worked out from its minimum wage. */
export const childcareBands = (year: ChildcareYear): ReadonlyArray<ChildcareBand> =>
	BAND_ROWS.map((row) => ({
		...row,
		upToCents: row.upToBp === null ? null : Math.round((childcareRmmgCents(year) * row.upToBp) / 10_000),
	}));

/** The dated figures the estimate runs on in both years, all read on `reviewed`. */
export const CHILDCARE_2026 = {
	/**
	 * Children born on or after this day are covered whatever the household's income (Portaria
	 * n.º 198/2022, art. 2.º, n.º 1); children born before it are covered in the first two bands
	 * only (arts. 2.º of Portarias n.º 271/2020 and n.º 199/2021, kept by art. 2.º, n.º 2).
	 */
	freeFromBirthDate: "2021-09-01",
	/** The creche takes children up to this age (Portaria n.º 262/2011, art. 3.º). */
	ageLimitYears: 3,
	/**
	 * What the ISS pays an institution for a free place, in cents: 551,50 euros a month from
	 * January 2026 (adenda of 14 April 2026 to the Compromisso de Cooperação 2025-2026, raised
	 * from 515,90 euros),
	 * https://portugal.gov.pt/pt/gc25/comunicacao/comunicados/governo-aumenta-comparticipacoes-para-o-setor-social-e-solidario,
	 * read 2026-12-01.
	 */
	stateValueCents: 55_150,
	/** Portaria n.º 198/2022: the scope of the gratuitidade in the rede solidária. */
	gratuitudeSourceUrl: "https://diariodarepublica.pt/dr/detalhe/portaria/198-2022-186721643",
	/** Portaria n.º 305/2022, consolidated: the private creches and the bolsa de creches aderentes. */
	adherentSourceUrl: "https://diariodarepublica.pt/dr/legislacao-consolidada/portaria/2022-225442070",
	/** Portaria n.º 271/2020: the first two bands, and what the free place replaced. */
	incomeTestSourceUrl: "https://diariodarepublica.pt/dr/detalhe/portaria/271-2020-149220157",
	/** Portaria n.º 199/2021: the second band for every child. */
	secondBandSourceUrl: "https://files.diariodarepublica.pt/1s/2021/09/18400/0001100012.pdf",
	/** Portaria n.º 196-A/2015, consolidated: the Regulamento das comparticipações familiares. */
	familyShareSourceUrl: "https://diariodarepublica.pt/dr/legislacao-consolidada/portaria/2015-149418444",
	/** The ISS's Guia Prático with the formula, the deductible expenses and the table. */
	guideSourceUrl:
		"https://sisscontent.seg-social.pt/documents/10152/14961/N35_A_apoios_sociais_criancas_jovens/37504816-7ca5-4ea0-8197-e29524b380cf",
	/** The Portal da Habitação's list of every minimum wage, with the act that set each one. */
	minimumWageSourceUrl: "https://www.portaldahabitacao.pt/retribuicao-minima-mensal-garantida-rmmg",
	/** The Government's communiqué with the 2026 value of a free place. */
	stateValueSourceUrl:
		"https://portugal.gov.pt/pt/gc25/comunicacao/comunicados/governo-aumenta-comparticipacoes-para-o-setor-social-e-solidario",
	/** Portaria n.º 262/2011: the creche's age limit and the services it covers. */
	crecheSourceUrl: "https://diariodarepublica.pt/dr/detalhe/portaria/262-2011-671660",
	/** The programme's own page, Segurança Social's Creche Feliz. */
	programmeSourceUrl: "https://www.seg-social.pt/ptss/pssd/menu/familia/desenvolvimento-criancas-jovens/creche-feliz",
	/** The day the figures above were read. */
	reviewed: "2026-12-01",
} as const;

/** Whether the creche takes part in the free-creche programme. */
export const CHILDCARE_COVERAGES = ["programme", "none"] as const;
export type ChildcareCoverage = (typeof CHILDCARE_COVERAGES)[number];

/** Whether the creche bills a whole month for a part of one, or the days attended. */
export const CHILDCARE_PART_MONTHS = ["proRata", "fullMonth"] as const;
export type ChildcarePartMonth = (typeof CHILDCARE_PART_MONTHS)[number];

export const CHILDCARE_INPUT_LIMITS = {
	quote: 5_000,
	income: 20_000,
	housing: 5_000,
	householdSize: 15,
} as const;

export interface ChildcareInput {
	/** What the creche asks a month, in euros, before any support. */
	quote: number;
	coverage: ChildcareCoverage;
	/** The child's birth date, ISO. */
	birthDate: string;
	/** The first day of attendance, ISO, in the year the tables cover. */
	startDate: string;
	/** The household's monthly income in euros, already net of the taxes that form it. */
	income: number;
	/** The people the income is shared by. */
	householdSize: number;
	/** What the household pays a month for its rent or its mortgage, in euros; 0 when none. */
	housing: number;
	partMonth: ChildcarePartMonth;
}

/**
 * The example the calculator opens with: a private creche with no agreement at 450 euros a month,
 * a child born on 12 October 2025 who starts on 16 February 2027, and a household of four with
 * 2 600 euros a month and a 800 euro rent, which places it in the second band. The child turns 3
 * long after the first year ends, so the average of the twelve months is close to the monthly fee.
 */
export const CHILDCARE_EXAMPLE: ChildcareInput = {
	quote: 450,
	coverage: "none",
	birthDate: "2025-10-12",
	startDate: "2027-02-16",
	income: 2_600,
	householdSize: 4,
	housing: 800,
	partMonth: "proRata",
};

export type ChildcareField = "quote" | "birthDate" | "startDate" | "income" | "householdSize" | "housing";
export type ChildcareFieldError =
	| "required"
	| "tooSmall"
	| "tooLarge"
	| "whole"
	| "invalidDate"
	| "outOfYear"
	| "beforeBirth"
	| "tooOld";

const DAY_MS = 86_400_000;

/** The table year of a start date, or the latest one while the date is blank or outside the tables. */
export function childcareYear(startDate: string): ChildcareYear {
	const year = parseIsoDay(startDate)?.getUTCFullYear();
	return CHILDCARE_YEARS.find((entry) => entry === year) ?? CHILDCARE_YEARS[CHILDCARE_YEARS.length - 1];
}

/** A date read as a UTC day, or null when the text is not an ISO day. */
export function parseIsoDay(value: string): Date | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!match) return null;
	const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
	const date = new Date(Date.UTC(year, month - 1, day));
	const same = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
	return same && year >= 1900 ? date : null;
}

const toCents = (euros: number) => Math.round(euros * 100);
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** The band the per-capita income falls in: its ceiling counts as the lower band (1 to 6). */
export function childcareEscalao(year: ChildcareYear, rcCents: number): number {
	const bands = childcareBands(year);
	const index = bands.findIndex((band) => band.upToCents === null || rcCents <= band.upToCents);
	return index === -1 ? bands.length : index + 1;
}

/**
 * The comparticipação familiar for a per-capita income: the band's share of it, in cents. The
 * estimate never puts it above the creche's own monthly fee, as no family pays more than the
 * price of the place it uses.
 */
export function familyShareCents(rcCents: number, escalao: number, quoteCents: number): number {
	const band = BAND_ROWS[Math.min(Math.max(escalao, 1), BAND_ROWS.length) - 1];
	const share = Math.round((Math.max(rcCents, 0) * band.percentBp) / 10_000);
	return Math.min(share, quoteCents);
}

/**
 * Whether the programme covers the child: every child born on or after 1 September 2021, and a
 * child born before it only in the first two bands.
 */
export function programmeCovers(birthDate: string, escalao: number): boolean {
	const born = parseIsoDay(birthDate);
	const from = parseIsoDay(CHILDCARE_2026.freeFromBirthDate);
	if (!born || !from) return false;
	return born.getTime() >= from.getTime() || escalao <= 2;
}

export interface ChildcareMonth {
	readonly year: number;
	/** 1 for January. */
	readonly month: number;
	readonly daysInMonth: number;
	/** The calendar days of the month the creche keeps the child, before the age limit. */
	readonly attendedDays: number;
	readonly costCents: number;
	/** The month is billed for part of its days: the first one, or the one of the third birthday. */
	readonly partial: boolean;
}

/**
 * The twelve months of the creche's first year, counted from the month the child starts, each
 * with the calendar days the creche keeps the child and what the family pays for it: the days of
 * a part month when the creche bills them, and nothing from the third birthday on.
 *
 * The window is the first year of attendance, not the calendar year: a start in September runs to
 * the August after it, which is what a family budgets for in the year the creche begins.
 */
export function childcareMonths({
	startDate,
	ageLimitDate,
	monthlyCents,
	partMonth,
}: {
	startDate: string;
	ageLimitDate: string;
	monthlyCents: number;
	partMonth: ChildcarePartMonth;
}): ChildcareMonth[] {
	const start = parseIsoDay(startDate);
	const dayBeforeAgeLimit = new Date(Date.parse(`${ageLimitDate}T00:00:00Z`) - DAY_MS);
	// The start month as an absolute month number, so the window can cross into the next year.
	const first = (start ? start.getUTCFullYear() : 0) * 12 + (start ? start.getUTCMonth() : 0);
	const months: ChildcareMonth[] = [];
	for (let offset = 0; offset < 12; offset += 1) {
		const index = first + offset;
		const year = Math.floor(index / 12);
		const month = index % 12;
		const monthStart = Date.UTC(year, month, 1);
		const monthEnd = Date.UTC(year, month + 1, 0);
		const daysInMonth = Math.round((monthEnd - monthStart) / DAY_MS) + 1;
		const from = Math.max(monthStart, start ? start.getTime() : monthStart);
		const to = Math.min(monthEnd, dayBeforeAgeLimit.getTime());
		const attendedDays = to >= from ? Math.round((to - from) / DAY_MS) + 1 : 0;
		if (attendedDays === 0) {
			months.push({ year, month: month + 1, daysInMonth, attendedDays: 0, costCents: 0, partial: false });
			continue;
		}
		const partial = attendedDays < daysInMonth;
		const costCents =
			partial && partMonth === "proRata"
				? Math.round((monthlyCents * attendedDays) / daysInMonth)
				: monthlyCents;
		months.push({ year, month: month + 1, daysInMonth, attendedDays, costCents, partial });
	}
	return months;
}

export function validateChildcare(input: ChildcareInput): Partial<Record<ChildcareField, ChildcareFieldError>> {
	const errors: Partial<Record<ChildcareField, ChildcareFieldError>> = {};

	if (Number.isNaN(input.quote)) errors.quote = "required";
	else if (input.quote < 0.01) errors.quote = "tooSmall";
	else if (input.quote > CHILDCARE_INPUT_LIMITS.quote) errors.quote = "tooLarge";

	if (Number.isNaN(input.income)) errors.income = "required";
	else if (input.income < 0) errors.income = "tooSmall";
	else if (input.income > CHILDCARE_INPUT_LIMITS.income) errors.income = "tooLarge";

	if (Number.isNaN(input.householdSize)) errors.householdSize = "required";
	else if (!Number.isInteger(input.householdSize)) errors.householdSize = "whole";
	else if (input.householdSize < 1) errors.householdSize = "tooSmall";
	else if (input.householdSize > CHILDCARE_INPUT_LIMITS.householdSize) errors.householdSize = "tooLarge";

	// The rent is optional: an empty field reads as no deduction at all.
	if (!Number.isNaN(input.housing) && input.housing < 0) errors.housing = "tooSmall";
	else if (input.housing > CHILDCARE_INPUT_LIMITS.housing) errors.housing = "tooLarge";

	const birth = input.birthDate === "" ? null : parseIsoDay(input.birthDate);
	if (input.birthDate === "") errors.birthDate = "required";
	else if (!birth) errors.birthDate = "invalidDate";
	else if (birth.getTime() > Date.parse(`${CHILDCARE_YEARS[CHILDCARE_YEARS.length - 1]}-12-31T00:00:00Z`)) errors.birthDate = "invalidDate";

	const start = input.startDate === "" ? null : parseIsoDay(input.startDate);
	if (!start) errors.startDate = "invalidDate";
	else if (!CHILDCARE_YEARS.some((year) => year === start.getUTCFullYear())) errors.startDate = "outOfYear";
	else if (birth && start.getTime() < birth.getTime()) errors.startDate = "beforeBirth";
	else if (birth) {
		// The creche takes children up to 3 years of age, so a child who is already 3 on the first
		// day of attendance is beyond it.
		const thirdBirthday = Date.UTC(
			birth.getUTCFullYear() + CHILDCARE_2026.ageLimitYears,
			birth.getUTCMonth(),
			birth.getUTCDate(),
		);
		if (start.getTime() >= thirdBirthday) errors.startDate = "tooOld";
	}

	return errors;
}

/**
 * Why the family pays what it pays. Two cases only: a child the programme covers from its birth
 * date, and a creche outside it. The income test decides nothing today, since a creche takes
 * children up to 3 years of age and every child in one was born after 1 September 2021.
 */
export type ChildcareEligibility = "bornFrom2021" | "noAgreement";

/** A month of the calendar, as the twelve month rows are labelled. */
export interface ChildcareMonthRef {
	readonly year: number;
	/** 1 for January. */
	readonly month: number;
}

export interface ChildcareResult {
	/** The first and the last of the twelve months: the first year of attendance, not the civil one. */
	readonly from: ChildcareMonthRef;
	readonly to: ChildcareMonthRef;
	readonly coverage: ChildcareCoverage;
	readonly partMonth: ChildcarePartMonth;
	/** The household's income and the fixed expense deducted, in cents. */
	readonly incomeCents: number;
	readonly householdSize: number;
	readonly deductibleCents: number;
	/** The per-capita income the bands compare, and the band it falls in (1 to 6). */
	readonly rcCents: number;
	readonly escalao: number;
	/** The comparticipação familiar for that band, in cents, capped at the creche's monthly cost. */
	readonly cfCents: number;
	/** The creche's monthly cost as entered, in cents. */
	readonly quotedCents: number;
	/** Whether the programme covers this child, whatever the creche. */
	readonly childCovered: boolean;
	readonly eligibility: ChildcareEligibility;
	/** What the family pays a month once the creche is running, in cents. */
	readonly monthlyCents: number;
	/**
	 * What the family saves a month: the creche's cost less what it pays. Not what the State
	 * pays the institution, which is `CHILDCARE_2026.stateValueCents`.
	 */
	readonly supportCents: number;
	/** What a creche the programme covers would charge this household a month. */
	readonly coveredMonthlyCents: number;
	readonly months: ReadonlyArray<ChildcareMonth>;
	readonly attendedMonths: number;
	/** What the twelve months of the first year of attendance cost in all, and their average. */
	readonly totalCents: number;
	readonly averageCents: number;
	/** The third birthday, the last month's partial days ending the day before it. */
	readonly ageLimitDate: string;
}

export function computeChildcare(
	input: ChildcareInput,
): { ok: true; result: ChildcareResult } | { ok: false; errors: Partial<Record<ChildcareField, ChildcareFieldError>> } {
	const errors = validateChildcare(input);
	if (Object.keys(errors).length > 0) return { ok: false, errors };

	const year = childcareYear(input.startDate);
	const incomeCents = toCents(input.income);
	const housingCents = Number.isNaN(input.housing) ? 0 : toCents(Math.max(input.housing, 0));
	// Never more than the income itself: the estimate does not shade a per-capita income below zero.
	const deductibleCents = Math.min(housingCents, childcareRmmgCents(year), incomeCents);
	const rcCents = Math.max(Math.round((incomeCents - deductibleCents) / input.householdSize), 0);
	const escalao = childcareEscalao(year, rcCents);
	const quotedCents = toCents(input.quote);
	const cfCents = familyShareCents(rcCents, escalao, quotedCents);

	const birth = parseIsoDay(input.birthDate)!;
	const ageLimitDate = isoDay(
		new Date(Date.UTC(birth.getUTCFullYear() + CHILDCARE_2026.ageLimitYears, birth.getUTCMonth(), birth.getUTCDate())),
	);

	const childCovered = programmeCovers(input.birthDate, escalao);
	const coveredMonthlyCents = childCovered ? 0 : cfCents;
	const eligibility: ChildcareEligibility = input.coverage === "none" ? "noAgreement" : "bornFrom2021";
	// A creche the programme covers charges the family nothing; one outside it charges its own
	// price, which is the visitor's figure and the one the estimate follows.
	const monthlyCents = input.coverage === "programme" ? coveredMonthlyCents : quotedCents;

	const months = childcareMonths({
		startDate: input.startDate,
		ageLimitDate,
		monthlyCents,
		partMonth: input.partMonth,
	});
	const totalCents = months.reduce((sum, month) => sum + month.costCents, 0);
	const firstMonth = months[0];
	const lastMonth = months[months.length - 1];

	return {
		ok: true,
		result: {
			from: { year: firstMonth.year, month: firstMonth.month },
			to: { year: lastMonth.year, month: lastMonth.month },
			coverage: input.coverage,
			partMonth: input.partMonth,
			incomeCents,
			householdSize: input.householdSize,
			deductibleCents,
			rcCents,
			escalao,
			cfCents,
			quotedCents,
			childCovered,
			eligibility,
			monthlyCents,
			supportCents: quotedCents - monthlyCents,
			coveredMonthlyCents,
			months,
			attendedMonths: months.filter((month) => month.attendedDays > 0).length,
			totalCents,
			averageCents: Math.round(totalCents / 12),
			ageLimitDate,
		},
	};
}
