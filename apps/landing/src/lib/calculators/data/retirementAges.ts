/**
 * The normal age of access to the old-age pension in Portugal's general Social Security regime,
 * by the year the pension starts: one dated table that the retirement date tool
 * (`retirementDate.ts`) and the state pension estimate (`statePension.ts`) both read.
 *
 * The rule (Decreto-Lei n.º 187/2007, art. 20.º, as rewritten by Decreto-Lei n.º 167-E/2013):
 * the age was 66 in 2014 and 2015 (n.º 2); after 2014 it is the 2014 age plus
 * m(n) = Σ (i = 2015..n) (EMV(i−2) − EMV(i−3)) × 12 × 2/3 months (n.º 3), rounded to the
 * nearest month (n.º 5), where EMV is INE's life expectancy at 65 and n the year the pension
 * starts. The sum telescopes to 8 × (EMV(n−2) − EMV(2012)). A portaria publishes each year's
 * age in the second year before it (n.º 9), once INE's provisional figure for year n−2 is out
 * (late November), and art. 21.º, n.º 1 applies the age in force in the year the pension starts.
 *
 * Each row below was read in the act itself on the Diário da República. Every
 * December, when the portaria for the year after next is published: add its row, move
 * `LATEST_LIFE_EXPECTANCY` to INE's new provisional figure (published in late November), bump
 * `RETIREMENT_AGES_REVIEWED`, and run `retirementDate.test.ts` and `statePension.test.ts`. The
 * guide and the result read every year and figure from here, so the copy needs no edit.
 */

/** Date every age, figure and link below was checked against its source. */
export const RETIREMENT_AGES_REVIEWED = "2026-12-26";

export const RETIREMENT_AGE_LAW = {
  /** Decreto-Lei n.º 187/2007, consolidated: art. 20.º (the age and its formula) and art. 21.º. */
  decreeLaw: "https://diariodarepublica.pt/dr/legislacao-consolidada/decreto-lei/2007-34524275",
  /** Decreto-Lei n.º 167-E/2013, which wrote the formula into art. 20.º (the formula is an image in its PDF). */
  amendment: "https://data.dre.pt/eli/dec-lei/167-e/2013/12/31/p/dre/pt/html",
  /** Código Civil, consolidated: art. 279.º, c), a period in months or years that ends on a day the month lacks ends on its last day. */
  civilCode: "https://diariodarepublica.pt/dr/legislacao-consolidada/decreto-lei/1966-34509075",
} as const;

export interface PublishedRetirementAge {
  /** The year the pension starts. */
  readonly year: number;
  /** The normal age, in months (66 years and 9 months is 801). */
  readonly months: number;
  /** The act that sets it, as the Diário da República names it. */
  readonly act: string;
  /** Its date of publication in the Diário da República. */
  readonly published: string;
  readonly url: string;
  /** INE's life expectancy at 65 for year − 2, where the act quotes it. */
  readonly lifeExpectancy?: number;
}

const age = (years: number, months: number) => years * 12 + months;

/** Every published age from 2014, oldest first, one row per year. */
export const PUBLISHED_RETIREMENT_AGES: readonly PublishedRetirementAge[] = [
  // Art. 1.º sets 66 years for 2014 and for 2015 (art. 20.º, n.º 2).
  { year: 2014, months: age(66, 0), act: "Portaria n.º 378-G/2013", published: "2013-12-31", url: "https://data.dre.pt/eli/port/378-g/2013/12/31/p/dre/pt/html" },
  { year: 2015, months: age(66, 0), act: "Portaria n.º 378-G/2013", published: "2013-12-31", url: "https://data.dre.pt/eli/port/378-g/2013/12/31/p/dre/pt/html" },
  { year: 2016, months: age(66, 2), act: "Portaria n.º 277/2014", published: "2014-12-26", url: "https://data.dre.pt/eli/port/277/2014/12/26/p/dre/pt/html" },
  { year: 2017, months: age(66, 3), act: "Portaria n.º 67/2016", published: "2016-04-01", url: "https://data.dre.pt/eli/port/67/2016/04/01/p/dre/pt/html" },
  { year: 2018, months: age(66, 4), act: "Portaria n.º 99/2017", published: "2017-03-07", url: "https://data.dre.pt/eli/port/99/2017/03/07/p/dre/pt/html" },
  { year: 2019, months: age(66, 5), act: "Portaria n.º 25/2018", published: "2018-01-18", url: "https://data.dre.pt/eli/port/25/2018/01/18/p/dre/pt/html" },
  { year: 2020, months: age(66, 5), act: "Portaria n.º 50/2019", published: "2019-02-08", url: "https://data.dre.pt/eli/port/50/2019/02/08/p/dre/pt/html" },
  { year: 2021, months: age(66, 6), act: "Portaria n.º 30/2020", published: "2020-01-31", url: "https://data.dre.pt/eli/port/30/2020/01/31/p/dre/pt/html", lifeExpectancy: 19.61 },
  { year: 2022, months: age(66, 7), act: "Portaria n.º 53/2021", published: "2021-03-10", url: "https://data.dre.pt/eli/port/53/2021/03/10/p/dre/pt/html" },
  { year: 2023, months: age(66, 4), act: "Portaria n.º 307/2021", published: "2021-12-17", url: "https://data.dre.pt/eli/port/307/2021/12/17/p/dre/pt/html" },
  { year: 2024, months: age(66, 4), act: "Portaria n.º 292/2022", published: "2022-12-09", url: "https://data.dre.pt/eli/port/292/2022/12/09/p/dre/pt/html" },
  // The title and preamble say 2025; art. 1.º reads "em 2024", a slip in the published text.
  { year: 2025, months: age(66, 7), act: "Portaria n.º 414/2023", published: "2023-12-07", url: "https://data.dre.pt/eli/port/414/2023/12/07/p/dre/pt/html" },
  { year: 2026, months: age(66, 9), act: "Portaria n.º 358/2024/1", published: "2024-12-30", url: "https://data.dre.pt/eli/port/358/2024/12/30/p/dre/pt/html", lifeExpectancy: 20.02 },
  { year: 2027, months: age(66, 11), act: "Portaria n.º 476/2025/1", published: "2025-12-29", url: "https://data.dre.pt/eli/port/476/2025/12/29/p/dre/pt/html", lifeExpectancy: 20.19 },
  { year: 2028, months: age(67, 0), act: "Portaria n.º 583/2026/1", published: "2026-12-23", url: "https://data.dre.pt/eli/port/583/2026/12/23/p/dre/pt/html", lifeExpectancy: 20.29 },
];

/** The age in force in 2014, which the formula adds months to (art. 20.º, n.º 3). */
export const BASE_RETIREMENT_AGE_MONTHS = age(66, 0);

/** Life expectancy at 65 in 2012, the formula's base: Portaria n.º 378-G/2013 quotes INE's 18,84. */
export const BASE_LIFE_EXPECTANCY = {
  year: 2012,
  value: 18.84,
  source: "Portaria n.º 378-G/2013",
  url: "https://data.dre.pt/eli/port/378-g/2013/12/31/p/dre/pt/html",
} as const;

/**
 * INE's latest provisional life expectancy at 65, used until the next INE release
 * even after the corresponding age is published (2026, the three years 2024-2026, gives the age for 2028). Read in INE's
 * release of 27 November 2026 ("O valor provisório da esperança de vida aos 65 anos foi
 * estimado em 20,29 anos").
 */
export const LATEST_LIFE_EXPECTANCY = {
  year: 2026,
  period: "2024-2026",
  value: 20.29,
  published: "2026-11-27",
  url: "https://www.ine.pt/xportal/xmain?xpid=INE&xpgid=ine_destaques&DESTAQUESdest_boui=771954739&DESTAQUESmodo=2&xlang=pt",
} as const;
