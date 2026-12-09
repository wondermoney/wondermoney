/**
 * Certificados de Aforro reference data — loyalty-premium schedules and published monthly
 * base-rate history.
 *
 * Read by `seeders/CertificadoAforroReferenceSeeder.ts` (`ensureCertificadoAforroReferenceData`),
 * which adds whatever of it a database is missing on every start, and never changes a row that is
 * already there.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * WHICH SERIES: D, E AND F, NOT C
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * Série C is deliberately left UNPROVISIONED: no rates and no premiums. Nothing IGCP still
 * publishes describes it. Its technical sheet is gone from igcp.pt, the Portaria that revised its
 * rate (268-D/2012) is not there, and its schedule varied by subscription cohort. IGCP's last Série
 * C tables (`sites/default/files/2024-11/Taxa_Anual_Serie%20C_PP.pdf`, `2024-12/Taxa_Anual_C_PP.pdf`)
 * show 5,152%–5,758% while Série D's tables for the same quarters show 4,500%, so C does not follow
 * D's formula either. Its last lots matured in early 2025. Inventing plausible-looking figures for
 * money math is strictly worse than having none: a wrong accrued value is silent, while a missing
 * one is loud. A C holding therefore fails to value and raises a Sentry alert tagged with its
 * symbol (see `certificado-aforro-holdings.service.ts`). Do NOT add C rows without a citable IGCP
 * source.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * PREMIUM SCHEDULES — source
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * Verbatim from IGCP's own fichas técnicas (re-confirmed live on 2026-08-06; Série D's read live on
 * 2026-11-30):
 *
 *   Série D — https://www.igcp.pt/pt/ficha-tecnica-certificados-de-aforro-serie-d
 *     "0,5% - do início do 2.º ano ao final do 5.º ano"
 *     "1,0% - do início do 6.º ano ao final do 10.º ano"
 *     Term 10 years; base rate E3+1%, capped 3.5%, floored 0%. The same schedule and formula are in
 *     the annex of Portaria 17-B/2015, which created the series
 *     (https://www.igcp.pt/sites/default/files/2024-11/Portaria_17B_2015.pdf).
 *
 *   Série E — https://www.igcp.pt/pt/ficha-tecnica-certificados-de-aforro-serie-e
 *     "0.5% — from the beginning of the 2nd year to the end of the 5th year"
 *     "1.0% — from the beginning of the 6th year to the end of the 10th year"
 *     Term 10 years; base rate E3+1%, capped 3.5%, floored 0%.
 *
 *   Série F — https://www.igcp.pt/en/aforristas/produtos-de-aforro/certificados-de-aforro/ficha-tecnica-certificados-de-aforro-serie-f
 *     "0.25% — from the 2nd to the 5th year"   "0.50% — from the 6th to the 9th year"
 *     "1.00% — in the 10th and 11th year"      "1.50% — in the 12th and 13th year"
 *     "1.75% — in the 14th and 15th year"
 *     Term 15 years; base rate E3, capped 2.50%, floored 0%.
 *
 * All three series have a single, cohort-independent schedule, hence `cohortStartDate: null`.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * RATE HISTORY — source, derivation and known gaps
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * Except for the rate-table recoveries described below, figures come from IGCP's own monthly
 * announcement pages
 * (`igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-…-em-<mês>-de-<ano>`), which
 * publish one sentence of the form: "A taxa de juro bruta para novas subscrições de Certificados
 * de Aforro, Série X, em <mês> de <ano> foi fixada em N,NNN%." Because that is the rate for a
 * *new* subscription — holding year 1, where the loyalty premium is still zero — it IS that
 * month's premium-free base rate, already clamped to the series' legal cap/floor. Nothing here is
 * computed from Euribor; we trust IGCP's own published number (design doc, decision 3).
 *
 * IGCP's live site only retains roughly the last two years of announcements, so months older than
 * that were read from the Internet Archive's captures of the same IGCP pages
 * (`web.archive.org/web/<YYYYMM>/<igcp url>`) — the source is still IGCP's own publication, just
 * a preserved copy of it.
 *
 * Subscription windows (which is why each series' history starts where it does):
 *   Série E — created by Portaria 329-A/2017 of 30 Oct 2017; IGCP's first Série E new-subscription
 *             rate announcement is NOVEMBER 2017 (October 2017's names Série D instead). Closed to
 *             new subscriptions by Portaria 149-A/2023 of 2 Jun 2023.
 *   Série F — created by Portaria 149-A/2023 of 2 Jun 2023; first announced rate JUNE 2023.
 *
 * Série E's rate from July 2023 onward is normally DERIVED: once E closed, IGCP
 * stopped announcing a Série E new-subscription rate and publishes only Série F's. The two
 * formulas differ by exactly 1.00pp (E = Euribor 3M + 1%, F = Euribor 3M), and their caps differ by
 * exactly the same 1.00pp (3.50% vs 2.50%), so `min(x, 250) + 100 === min(x + 100, 350)` makes
 * `F + 100bps` E's exact capped base even while F is pinned at its own cap. This is the same
 * derivation the live sync worker applies (`certificado-aforro-rate-sync.worker.ts`). Each derived
 * row is marked in its trailing comment. `jobs/__tests__/certificado-aforro-rate-table.test.ts`
 * checks the derivation against IGCP's own figures: Série D's rows against IGCP's Série D tables,
 * and every D, E and F row from March 2026 on (where IGCP's Euribor figures start) against each
 * series' formula applied to IGCP's monthly Euribor 3M.
 *
 * Série E's 2024-10 and 2024-11 bases were recovered directly from IGCP's own tables (read on
 * 2026-11-30), rather than from Série F:
 *   https://www.igcp.pt/sites/default/files/2024-11/Taxa_Anual_Serie%20E_PP.pdf (nov/24)
 *   https://www.igcp.pt/sites/default/files/2024-12/Taxa_Anual_E_PP.pdf (dez/24)
 * The November table covers quarters beginning in September, October and November 2024; the
 * December table covers October, November and December. In BOTH tables, the rows labelled
 * "desde outubro de 2024" and "desde novembro de 2024" give 4,500% for 2017-2019 cohorts and
 * 4,000% for 2020-2023 cohorts. The technical sheet's year 6-10 premium is 1,00pp, and its year
 * 2-5 premium is 0,50pp: 450 - 100 = 400 - 50 = 350 whole bps for each quarter's start month.
 *
 * Série F's 2024-10 and 2024-11 base rate appears in IGCP's December 2024 annual rate table
 * (https://www.igcp.pt/sites/default/files/2024-12/Taxa_Anual_F_PP.pdf). For both months the
 * 2024 cohorts earned 2,500% and the 2023 cohorts earned 2,750% with the 0,25pp premium.
 *
 * KNOWN GAPS — 2024-06 and 2024-08 remain missing for D, E and F: no verifiable announcement or
 * rate table covers them.
 * Missing months are left out rather than guessed. The accrual engine carries the most recent
 * earlier rate forward across a missing month and logs a warning, so a lot spanning one of these
 * quarters is valued with a stale-but-real rate rather than failing — the resulting error is bounded and diagnosable. If an
 * exact figure is ever needed, insert it as a `MANUAL_OVERRIDE` rate-period row.
 *
 * Precision: IGCP publishes three decimal places in percentage points. Rates here preserve
 * the equivalent precision of one tenth of a basis point.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * SÉRIE D RATE HISTORY — source, derivation and gaps
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * Série D was open for subscription from 1 Feb 2015 (Portaria 17-B/2015, in force that day) until
 * Portaria 329-A/2017 of 30 Oct 2017 closed it, with a 10-year term. A D lot therefore needs a rate
 * for every month from 2015-02 until it matures (the last in late 2027). Every D lot starts before
 * Série E existed, so without D's own 2015-02..2017-10 months no D lot can be valued at all.
 *
 * 2015-02 .. 2017-10 (`SERIE_D_WHILE_OPEN`): Série D's own new-subscription rate, which is
 * its premium-free base rate exactly as for E and F above. IGCP's old site has been replaced, so
 * these were read from the Internet Archive's raw captures (`web.archive.org/web/<capture>id_/<url>`)
 * of IGCP's own pages, never from any other site:
 *   - the monthly announcement
 *     `https://www.igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-a-b-c-e-d-em-<mês>-de-<ano>/`,
 *     whose fixed sentence reads "A taxa de juro bruta para novas subscrições de Certificados de
 *     Aforro, Série D, em <mês> de <ano> foi fixada em N,NNN%". Each row names its capture.
 *   - IGCP's Série D rate tables linked from those announcements,
 *     `http://www.igcp.pt/fotos/editor2/<ano>/CA_Taxa_de_Juros/<MM>_Taxa_Anual_D.pdf` (2015) and
 *     `http://www.igcp.pt/fotos/editor2/<ano>/CA_Taxas_de_Juro/<MM>_Taxa_Anual_D[_]PP.pdf` (2016-17).
 *     Each table holds every cohort's gross rate for the quarters that began in the last three
 *     months; a year-1 cohort's gross is the base itself, a year-2 cohort's is the base + 0,5%.
 *     2015-02, 2015-05 and 2016-03 have no surviving announcement capture, so they are read from
 *     the tables named on their rows, each of which gives the same figure. Every other month whose
 *     tables survive (all but 2017-01 and 2017-02) was checked against them and agrees to the
 *     third decimal. Each month's figures also fit the Portaria 17-B/2015 formula: E3+1% inside
 *     the 0%–3.5% bounds, with E3 between −0.33% and +0.06%.
 *
 * 2017-11 onward: the technical sheets of Séries D and E and Portaria 17-B/2015 give the two series
 * the same base-rate formula — "E3+1%", E3 being the ten-business-day Euribor 3M average fixed on
 * the antepenultimate business day and rounded to the third decimal, bounded to 0%–3.5% — so D's
 * base rate IS E's, month for month, and is derived from `SERIE_E_RATE_HISTORY` below. IGCP's own
 * Série D tables confirm it at both ends: the archived November and December 2017 D tables give
 * 0,671% for 2017-11 and 2017-12 (E's announced figure), and the 24 tables igcp.pt still serves
 * (`sites/default/files/<2024-11 … 2026-07>/Taxa_Anual_{Serie D_PP,D_PP,D+PP}.pdf`) give, after
 * the 1,0% premium every live D cohort earns from year 6, exactly E's figure for all 24 months the
 * two share from 2024-09 to 2026-08.
 *
 * Those same tables independently confirm E's recovered 2024-10 and 2024-11 bases:
 * `sites/default/files/2024-11/Taxa_Anual_Serie%20D_PP.pdf` and `2024-12/Taxa_Anual_D_PP.pdf`
 * read 4,500% for every cohort, so the base was 3,500% (the cap). 2024-06 and 2024-08 stay missing,
 * as for E.
 */

export interface CertificadoAforroPremiumBracketSeed {
  /** `null` = the series' standard, cohort-independent schedule. */
  cohortStartDate: null | string;
  premiumBps: number;
  yearFrom: number;
  yearTo: null | number;
}

export interface CertificadoAforroRatePeriodSeed {
  baseRateBps: number;
  /** First day of the month the rate applies to, `YYYY-MM-DD`. */
  effectiveMonth: string;
}

export const CERTIFICADO_AFORRO_PREMIUM_SCHEDULES: Record<string, CertificadoAforroPremiumBracketSeed[]> = {
  'CA-SERIE-D': [
    { cohortStartDate: null, premiumBps: 50, yearFrom: 2, yearTo: 5 },
    { cohortStartDate: null, premiumBps: 100, yearFrom: 6, yearTo: 10 },
  ],
  'CA-SERIE-E': [
    { cohortStartDate: null, premiumBps: 50, yearFrom: 2, yearTo: 5 },
    { cohortStartDate: null, premiumBps: 100, yearFrom: 6, yearTo: 10 },
  ],
  'CA-SERIE-F': [
    { cohortStartDate: null, premiumBps: 25, yearFrom: 2, yearTo: 5 },
    { cohortStartDate: null, premiumBps: 50, yearFrom: 6, yearTo: 9 },
    { cohortStartDate: null, premiumBps: 100, yearFrom: 10, yearTo: 11 },
    { cohortStartDate: null, premiumBps: 150, yearFrom: 12, yearTo: 13 },
    { cohortStartDate: null, premiumBps: 175, yearFrom: 14, yearTo: 15 },
  ],
};

/** Série E's base rate, oldest first. See the module docblock for source, derivation and gaps. */
const SERIE_E_RATE_HISTORY: CertificadoAforroRatePeriodSeed[] = [
  { baseRateBps: 67.1, effectiveMonth: '2017-11-01' }, // 0.671%
  { baseRateBps: 67.1, effectiveMonth: '2017-12-01' }, // 0.671%
  { baseRateBps: 67.1, effectiveMonth: '2018-01-01' }, // 0.671%
  { baseRateBps: 67.2, effectiveMonth: '2018-02-01' }, // 0.672%
  { baseRateBps: 67.2, effectiveMonth: '2018-03-01' }, // 0.672%
  { baseRateBps: 67.2, effectiveMonth: '2018-04-01' }, // 0.672%
  { baseRateBps: 67.2, effectiveMonth: '2018-05-01' }, // 0.672%
  { baseRateBps: 67.5, effectiveMonth: '2018-06-01' }, // 0.675%
  { baseRateBps: 67.8, effectiveMonth: '2018-07-01' }, // 0.678%
  { baseRateBps: 67.9, effectiveMonth: '2018-08-01' }, // 0.679%
  { baseRateBps: 68.1, effectiveMonth: '2018-09-01' }, // 0.681%
  { baseRateBps: 68.1, effectiveMonth: '2018-10-01' }, // 0.681%
  { baseRateBps: 68.3, effectiveMonth: '2018-11-01' }, // 0.683%
  { baseRateBps: 68.4, effectiveMonth: '2018-12-01' }, // 0.684%
  { baseRateBps: 68.9, effectiveMonth: '2019-01-01' }, // 0.689%
  { baseRateBps: 69.2, effectiveMonth: '2019-02-01' }, // 0.692%
  { baseRateBps: 69.2, effectiveMonth: '2019-03-01' }, // 0.692%
  { baseRateBps: 69.1, effectiveMonth: '2019-04-01' }, // 0.691%
  { baseRateBps: 68.9, effectiveMonth: '2019-05-01' }, // 0.689%
  { baseRateBps: 68.8, effectiveMonth: '2019-06-01' }, // 0.688%
  { baseRateBps: 67, effectiveMonth: '2019-07-01' }, // 0.67%
  { baseRateBps: 62.9, effectiveMonth: '2019-08-01' }, // 0.629%
  { baseRateBps: 58.4, effectiveMonth: '2019-09-01' }, // 0.584%
  { baseRateBps: 59.8, effectiveMonth: '2019-10-01' }, // 0.598%
  { baseRateBps: 59.2, effectiveMonth: '2019-11-01' }, // 0.592%
  { baseRateBps: 59.6, effectiveMonth: '2019-12-01' }, // 0.596%
  { baseRateBps: 60.3, effectiveMonth: '2020-01-01' }, // 0.603%
  { baseRateBps: 60.8, effectiveMonth: '2020-02-01' }, // 0.608%
  { baseRateBps: 58.9, effectiveMonth: '2020-03-01' }, // 0.589%
  { baseRateBps: 61.2, effectiveMonth: '2020-04-01' }, // 0.612%
  { baseRateBps: 77.9, effectiveMonth: '2020-05-01' }, // 0.779%
  { baseRateBps: 72.9, effectiveMonth: '2020-06-01' }, // 0.729%
  { baseRateBps: 61.1, effectiveMonth: '2020-07-01' }, // 0.611%
  { baseRateBps: 55, effectiveMonth: '2020-08-01' }, // 0.55%
  { baseRateBps: 51.6, effectiveMonth: '2020-09-01' }, // 0.516%
  { baseRateBps: 50.3, effectiveMonth: '2020-10-01' }, // 0.503%
  { baseRateBps: 49.1, effectiveMonth: '2020-11-01' }, // 0.491%
  { baseRateBps: 47.8, effectiveMonth: '2020-12-01' }, // 0.478%
  { baseRateBps: 46, effectiveMonth: '2021-01-01' }, // 0.46%
  { baseRateBps: 45.4, effectiveMonth: '2021-02-01' }, // 0.454%
  { baseRateBps: 45.7, effectiveMonth: '2021-03-01' }, // 0.457%
  { baseRateBps: 46.1, effectiveMonth: '2021-04-01' }, // 0.461%
  { baseRateBps: 46.3, effectiveMonth: '2021-05-01' }, // 0.463%
  { baseRateBps: 45.5, effectiveMonth: '2021-06-01' }, // 0.455%
  { baseRateBps: 45.8, effectiveMonth: '2021-07-01' }, // 0.458%
  { baseRateBps: 45.4, effectiveMonth: '2021-08-01' }, // 0.454%
  { baseRateBps: 45, effectiveMonth: '2021-09-01' }, // 0.45%
  { baseRateBps: 45.5, effectiveMonth: '2021-10-01' }, // 0.455%
  { baseRateBps: 45.2, effectiveMonth: '2021-11-01' }, // 0.452%
  { baseRateBps: 43.4, effectiveMonth: '2021-12-01' }, // 0.434%
  { baseRateBps: 41.1, effectiveMonth: '2022-01-01' }, // 0.411%
  { baseRateBps: 44.4, effectiveMonth: '2022-02-01' }, // 0.444%
  { baseRateBps: 47.5, effectiveMonth: '2022-03-01' }, // 0.475%
  { baseRateBps: 51.1, effectiveMonth: '2022-04-01' }, // 0.511%
  { baseRateBps: 55.5, effectiveMonth: '2022-05-01' }, // 0.555%
  { baseRateBps: 63.3, effectiveMonth: '2022-06-01' }, // 0.633%
  { baseRateBps: 81, effectiveMonth: '2022-07-01' }, // 0.81%
  { baseRateBps: 110.3, effectiveMonth: '2022-08-01' }, // 1.103%
  { baseRateBps: 143.2, effectiveMonth: '2022-09-01' }, // 1.432%
  { baseRateBps: 210.6, effectiveMonth: '2022-10-01' }, // 2.106%
  { baseRateBps: 249.2, effectiveMonth: '2022-11-01' }, // 2.492%
  { baseRateBps: 284.2, effectiveMonth: '2022-12-01' }, // 2.842%
  { baseRateBps: 308.8, effectiveMonth: '2023-01-01' }, // 3.088%
  { baseRateBps: 340.3, effectiveMonth: '2023-02-01' }, // 3.403%
  { baseRateBps: 350, effectiveMonth: '2023-03-01' }, // 3.5%
  { baseRateBps: 350, effectiveMonth: '2023-04-01' }, // 3.5%
  { baseRateBps: 350, effectiveMonth: '2023-05-01' }, // 3.5%
  { baseRateBps: 350, effectiveMonth: '2023-06-01' }, // 3.5%
  { baseRateBps: 350, effectiveMonth: '2023-07-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2023-08-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2023-09-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2023-10-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2023-11-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2023-12-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2024-01-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2024-02-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2024-03-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2024-04-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2024-05-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2024-07-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2024-09-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2024-10-01' }, // 4,500% - 1,00pp = 4,000% - 0,50pp: IGCP's nov/24 and dez/24 Série E tables cited above
  { baseRateBps: 350, effectiveMonth: '2024-11-01' }, // 4,500% - 1,00pp = 4,000% - 0,50pp: IGCP's nov/24 and dez/24 Série E tables cited above
  { baseRateBps: 350, effectiveMonth: '2024-12-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2025-01-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2025-02-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 350, effectiveMonth: '2025-03-01' }, // Série F 2.5% + 1.00pp
  { baseRateBps: 341.5, effectiveMonth: '2025-04-01' }, // Série F 2.415% + 1.00pp
  { baseRateBps: 321.6, effectiveMonth: '2025-05-01' }, // Série F 2.216% + 1.00pp
  { baseRateBps: 307, effectiveMonth: '2025-06-01' }, // Série F 2.07% + 1.00pp
  { baseRateBps: 301.1, effectiveMonth: '2025-07-01' }, // Série F 2.011% + 1.00pp
  { baseRateBps: 298.7, effectiveMonth: '2025-08-01' }, // Série F 1.987% + 1.00pp
  { baseRateBps: 302.8, effectiveMonth: '2025-09-01' }, // Série F 2.028% + 1.00pp
  { baseRateBps: 300.9, effectiveMonth: '2025-10-01' }, // Série F 2.009% + 1.00pp
  { baseRateBps: 304.4, effectiveMonth: '2025-11-01' }, // Série F 2.044% + 1.00pp
  { baseRateBps: 305.7, effectiveMonth: '2025-12-01' }, // Série F 2.057% + 1.00pp
  { baseRateBps: 304.6, effectiveMonth: '2026-01-01' }, // Série F 2.046% + 1.00pp
  { baseRateBps: 303.1, effectiveMonth: '2026-02-01' }, // Série F 2.031% + 1.00pp
  { baseRateBps: 301.2, effectiveMonth: '2026-03-01' }, // Série F 2.012% + 1.00pp
  { baseRateBps: 313.8, effectiveMonth: '2026-04-01' }, // Série F 2.138% + 1.00pp
  { baseRateBps: 319.5, effectiveMonth: '2026-05-01' }, // Série F 2.195% + 1.00pp
  { baseRateBps: 321.5, effectiveMonth: '2026-06-01' }, // Série F 2.215% + 1.00pp
  { baseRateBps: 335.6, effectiveMonth: '2026-07-01' }, // Série F 2.356% + 1.00pp
  { baseRateBps: 347.4, effectiveMonth: '2026-08-01' }, // Série F 2.474% + 1.00pp
];

/**
 * Série D's own new-subscription rate, 2015-02 .. 2017-10, from IGCP's archived announcements and
 * rate tables (module docblock, "Série D rate history"). "announcement" rows cite the capture of
 * `https://www.igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-a-b-c-e-d-em-<mês>-de-<ano>/`
 * and say whether the surviving tables agree ("= table"); "tables" rows cite the
 * `www.igcp.pt/fotos/editor2/<ano>/…/` files and captures they were read from.
 */
const SERIE_D_WHILE_OPEN: CertificadoAforroRatePeriodSeed[] = [
  { baseRateBps: 105.8, effectiveMonth: '2015-02-01' }, // 1,058% tables 03_Taxa_Anual_D.pdf@20150319184840, 04_Taxa_Anual_D.pdf@20150423170052, 2_Taxa_Anual_D.pdf@20161018184915
  { baseRateBps: 104.7, effectiveMonth: '2015-03-01' }, // 1,047% announcement, capture 20170808133713 = table
  { baseRateBps: 102.3, effectiveMonth: '2015-04-01' }, // 1,023% announcement, capture 20170808133142 = table
  { baseRateBps: 100.1, effectiveMonth: '2015-05-01' }, // 1,001% tables 05_Taxa_Anual_D.pdf@20150913133805, 06_Taxa_Anual_D.pdf@20150616051707, 07_Taxa_Anual_D.pdf@20150913132933
  { baseRateBps: 98.9, effectiveMonth: '2015-06-01' }, // 0,989% announcement, capture 20170808132004 = table
  { baseRateBps: 98.6, effectiveMonth: '2015-07-01' }, // 0,986% announcement, capture 20170808131653 = table
  { baseRateBps: 98.1, effectiveMonth: '2015-08-01' }, // 0,981% announcement, capture 20170808131056 = table
  { baseRateBps: 97.1, effectiveMonth: '2015-09-01' }, // 0,971% announcement, capture 20170808130821 = table
  { baseRateBps: 96.2, effectiveMonth: '2015-10-01' }, // 0,962% announcement, capture 20170808130430 = table
  { baseRateBps: 94.4, effectiveMonth: '2015-11-01' }, // 0,944% announcement, capture 20170808130011 = table
  { baseRateBps: 90.7, effectiveMonth: '2015-12-01' }, // 0,907% announcement, capture 20180416132100 = table
  { baseRateBps: 86.9, effectiveMonth: '2016-01-01' }, // 0,869% announcement, capture 20170808125419 = table
  { baseRateBps: 85.3, effectiveMonth: '2016-02-01' }, // 0,853% announcement, capture 20170808124833 = table
  { baseRateBps: 80.9, effectiveMonth: '2016-03-01' }, // 0,809% tables 03_Taxa_Anual_DPP.pdf@20160409003119, 04_Taxa_Anual_DPP.pdf@20160606122559, 05_Taxa_Anual_DPP.pdf@20160606122231
  { baseRateBps: 76.6, effectiveMonth: '2016-04-01' }, // 0,766% announcement, capture 20170808123750 = table
  { baseRateBps: 75, effectiveMonth: '2016-05-01' }, // 0,750% announcement, capture 20170808123324 = table
  { baseRateBps: 74.2, effectiveMonth: '2016-06-01' }, // 0,742% announcement, capture 20170808122730 = table
  { baseRateBps: 73.1, effectiveMonth: '2016-07-01' }, // 0,731% announcement, capture 20170808122339 = table
  { baseRateBps: 70.4, effectiveMonth: '2016-08-01' }, // 0,704% announcement, capture 20170808121500 = table
  { baseRateBps: 70.2, effectiveMonth: '2016-09-01' }, // 0,702% announcement, capture 20170808121036 = table
  { baseRateBps: 69.9, effectiveMonth: '2016-10-01' }, // 0,699% announcement, capture 20170808120604 = table
  { baseRateBps: 68.8, effectiveMonth: '2016-11-01' }, // 0,688% announcement, capture 20170808120143 = table
  { baseRateBps: 68.7, effectiveMonth: '2016-12-01' }, // 0,687% announcement, capture 20170808115551 = table
  { baseRateBps: 68.5, effectiveMonth: '2017-01-01' }, // 0,685% announcement, capture 20170808115320 (no archived table)
  { baseRateBps: 67.2, effectiveMonth: '2017-02-01' }, // 0,672% announcement, capture 20170808114721 (no archived table)
  { baseRateBps: 67.1, effectiveMonth: '2017-03-01' }, // 0,671% announcement, capture 20170808114319 = table
  { baseRateBps: 67.1, effectiveMonth: '2017-04-01' }, // 0,671% announcement, capture 20170808113851 = table
  { baseRateBps: 66.9, effectiveMonth: '2017-05-01' }, // 0,669% announcement, capture 20170808113225 = table
  { baseRateBps: 67, effectiveMonth: '2017-06-01' }, // 0,670% announcement, capture 20170808112911 = table
  { baseRateBps: 67, effectiveMonth: '2017-07-01' }, // 0,670% announcement, capture 20170808112408 = table
  { baseRateBps: 66.9, effectiveMonth: '2017-08-01' }, // 0,669% announcement, capture 20170808111443 = table
  { baseRateBps: 67.1, effectiveMonth: '2017-09-01' }, // 0,671% announcement, capture 20171218221136 = table
  { baseRateBps: 67.1, effectiveMonth: '2017-10-01' }, // 0,671% announcement, capture 20171218220353 = table
];

/**
 * Série D: its own months until it closed, then Série E's base rate (same formula, per both
 * technical sheets and Portaria 17-B/2015).
 */
const SERIE_D_RATE_HISTORY: CertificadoAforroRatePeriodSeed[] = [
  ...SERIE_D_WHILE_OPEN,
  ...SERIE_E_RATE_HISTORY,
].sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));

/** Ordered oldest-first per series. See the module docblock for source, derivation and gaps. */
export const CERTIFICADO_AFORRO_RATE_HISTORY: Record<string, CertificadoAforroRatePeriodSeed[]> = {
  'CA-SERIE-D': SERIE_D_RATE_HISTORY,
  'CA-SERIE-E': SERIE_E_RATE_HISTORY,
  'CA-SERIE-F': [
    { baseRateBps: 250, effectiveMonth: '2023-06-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2023-07-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2023-08-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2023-09-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2023-10-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2023-11-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2023-12-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2024-01-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2024-02-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2024-03-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2024-04-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2024-05-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2024-07-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2024-09-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2024-10-01' }, // 2.5% in IGCP's December 2024 annual rate table
    { baseRateBps: 250, effectiveMonth: '2024-11-01' }, // 2.5% in IGCP's December 2024 annual rate table
    { baseRateBps: 250, effectiveMonth: '2024-12-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2025-01-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2025-02-01' }, // 2.5%
    { baseRateBps: 250, effectiveMonth: '2025-03-01' }, // 2.5%
    { baseRateBps: 241.5, effectiveMonth: '2025-04-01' }, // 2.415%
    { baseRateBps: 221.6, effectiveMonth: '2025-05-01' }, // 2.216%
    { baseRateBps: 207, effectiveMonth: '2025-06-01' }, // 2.07%
    { baseRateBps: 201.1, effectiveMonth: '2025-07-01' }, // 2.011%
    { baseRateBps: 198.7, effectiveMonth: '2025-08-01' }, // 1.987%
    { baseRateBps: 202.8, effectiveMonth: '2025-09-01' }, // 2.028%
    { baseRateBps: 200.9, effectiveMonth: '2025-10-01' }, // 2.009%
    { baseRateBps: 204.4, effectiveMonth: '2025-11-01' }, // 2.044%
    { baseRateBps: 205.7, effectiveMonth: '2025-12-01' }, // 2.057%
    { baseRateBps: 204.6, effectiveMonth: '2026-01-01' }, // 2.046%
    { baseRateBps: 203.1, effectiveMonth: '2026-02-01' }, // 2.031%
    { baseRateBps: 201.2, effectiveMonth: '2026-03-01' }, // 2.012%
    { baseRateBps: 213.8, effectiveMonth: '2026-04-01' }, // 2.138%
    { baseRateBps: 219.5, effectiveMonth: '2026-05-01' }, // 2.195%
    { baseRateBps: 221.5, effectiveMonth: '2026-06-01' }, // 2.215%
    { baseRateBps: 235.6, effectiveMonth: '2026-07-01' }, // 2.356%
    { baseRateBps: 247.4, effectiveMonth: '2026-08-01' }, // 2.474%
  ],
};
