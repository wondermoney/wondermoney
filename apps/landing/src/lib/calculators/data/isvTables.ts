/**
 * The ISV (imposto sobre veículos) tables for light passenger cars, as the Código do ISV sets
 * them in 2027: one dated module that the ISV calculator (`isv.ts`) and its guide read.
 *
 * Every value below was read on 2027-01-01 in the consolidated Código do ISV that the AT
 * publishes on its customs portal (`ISV_SOURCES.code`, "Direção de Serviços dos Impostos
 * Especiais de Consumo e do Imposto sobre Veículos", Anexo I to Lei n.º 22-A/2007), which carries
 * the State Budget for 2026 (Lei n.º 73-A/2025, art. 82.º, the new wording of art. 8.º, n.º 1,
 * d)). Page numbers are that PDF's:
 *
 * - art. 7.º, n.º 1, Tabela A (in the wording of Lei n.º 82/2023, art. 256.º): the engine size
 *   part (p. 11) and the CO2 part, NEDC (p. 11) and WLTP (p. 12), petrol and diesel;
 * - art. 7.º, n.º 3 (Lei n.º 2/2020): the €500 diesel surcharge, unless the certificate of
 *   conformity shows particles below 0,001 g/km (p. 13);
 * - art. 7.º, n.º 4 (Lei n.º 7-A/2016): a negative CO2 part is deducted from the engine part, and
 *   the tax is never below €100 (p. 13);
 * - art. 7.º, n.º 8: cars that run only on LPG, natural gas or bioethanol pay the petrol CO2
 *   rates (p. 13);
 * - art. 8.º, n.º 1 (p. 14): the intermediate rates, a share of the Tabela A tax;
 * - art. 11.º, n.º 1, Tabela D (Lei n.º 45-A/2024, art. 99.º): the reduction for a car already
 *   registered in another EU member state, by its time in use (p. 16);
 * - art. 2.º, n.º 2, a): fully electric cars are outside the tax (p. 8).
 *
 * The AT's Ofício Circulado n.º 25099/2026 (`ISV_SOURCES.circular2026`) explains the 2026 change
 * to art. 8.º (the Euro 6e-bis PHEV rule). The State Budget for 2027 (Lei n.º 71-D/2026, art. 101.º)
 * amends only art. 54.º of the code, the CO2 limits of the exemption for people with disabilities, which
 * the calculator leaves out; on that day the AT's consolidated PDF was still the one of January 2026.
 * Re-check every table when the State Budget for 2028 is published (late December 2027): read the new
 * consolidated code, update the values and their comments, bump `ISV_TABLES_REVIEWED`, and run
 * `isv.test.ts` and `isvGuide.test.ts`. The calculator, its guide and its copy read every figure from here.
 */

/** Date every value and link below was read in its source. */
export const ISV_TABLES_REVIEWED = "2027-01-01";
/** The year the tables are in force for. */
export const ISV_TAX_YEAR = 2027;

export const ISV_SOURCES = {
  /** The consolidated Código do ISV on the AT's customs portal (PDF). */
  code: "https://info-aduaneiro.portaldasfinancas.gov.pt/pt/legislacao_aduaneira/codigos_aduaneiros/Documents/CISV.pdf",
  /** Lei n.º 73-A/2025 (State Budget for 2026) in the Diário da República: art. 82.º amends art. 8.º. */
  budget2026: "https://diariodarepublica.pt/dr/detalhe/lei/73-a-2025-993270096",
  /** Lei n.º 71-D/2026 (State Budget for 2027) in the Diário da República: art. 101.º amends only art. 54.º. */
  budget2027: "https://diariodarepublica.pt/dr/detalhe/lei/71-d-2026-1208661855",
  /** AT's Ofício Circulado n.º 25099/2026: the 2026 changes to arts. 8.º and 52.º (PDF). */
  circular2026:
    "https://info-aduaneiro.portaldasfinancas.gov.pt/pt/legislacao_aduaneira/oficios_circulados_doclib/Documents/Oficio-Circulado-25099-2026.pdf",
} as const;

/** One row of Tabela A: up to `upTo` (inclusive), tax = value × rate − deduction, in cents. */
export interface IsvRateBand {
  readonly upTo: number;
  /** Cents per cm³ or per g/km. */
  readonly rateCents: number;
  /** Cents to deduct ("parcela a abater"). */
  readonly deductCents: number;
}

/** Art. 7.º, n.º 1, Tabela A, "componente cilindrada" (p. 11), in cm³. */
export const ISV_ENGINE_BANDS: readonly IsvRateBand[] = [
  { upTo: 1000, rateCents: 109, deductCents: 84903 },
  { upTo: 1250, rateCents: 118, deductCents: 85069 },
  { upTo: Infinity, rateCents: 561, deductCents: 619488 },
];

/** Art. 7.º, n.º 1, Tabela A, "componente ambiental", in g/km of CO2, by test cycle and fuel. */
export const ISV_CO2_BANDS = {
  /** NEDC (p. 11). */
  nedc: {
    petrol: [
      { upTo: 99, rateCents: 462, deductCents: 42700 },
      { upTo: 115, rateCents: 809, deductCents: 75099 },
      { upTo: 145, rateCents: 5256, deductCents: 590394 },
      { upTo: 175, rateCents: 6124, deductCents: 714017 },
      { upTo: 195, rateCents: 15597, deductCents: 2362727 },
      { upTo: Infinity, rateCents: 20565, deductCents: 3339012 },
    ],
    diesel: [
      { upTo: 79, rateCents: 578, deductCents: 43904 },
      { upTo: 95, rateCents: 2345, deductCents: 184858 },
      { upTo: 120, rateCents: 7922, deductCents: 719563 },
      { upTo: 140, rateCents: 17573, deductCents: 1892492 },
      { upTo: 160, rateCents: 19543, deductCents: 2172092 },
      { upTo: Infinity, rateCents: 26842, deductCents: 3344790 },
    ],
  },
  /** WLTP (p. 12). */
  wltp: {
    petrol: [
      { upTo: 110, rateCents: 44, deductCents: 4302 },
      { upTo: 115, rateCents: 110, deductCents: 11580 },
      { upTo: 120, rateCents: 138, deductCents: 14779 },
      { upTo: 130, rateCents: 527, deductCents: 61917 },
      { upTo: 145, rateCents: 638, deductCents: 76273 },
      { upTo: 175, rateCents: 4154, deductCents: 581956 },
      { upTo: 195, rateCents: 5138, deductCents: 724739 },
      { upTo: 235, rateCents: 19301, deductCents: 3419052 },
      { upTo: Infinity, rateCents: 23381, deductCents: 4191096 },
    ],
    diesel: [
      { upTo: 110, rateCents: 172, deductCents: 1150 },
      { upTo: 120, rateCents: 1896, deductCents: 190619 },
      { upTo: 140, rateCents: 6504, deductCents: 736085 },
      { upTo: 150, rateCents: 12740, deductCents: 1608057 },
      { upTo: 160, rateCents: 16081, deductCents: 2117606 },
      { upTo: 170, rateCents: 22169, deductCents: 2922738 },
      { upTo: 190, rateCents: 27408, deductCents: 3698798 },
      { upTo: Infinity, rateCents: 28235, deductCents: 3827132 },
    ],
  },
} as const satisfies Record<"nedc" | "wltp", Record<"petrol" | "diesel", readonly IsvRateBand[]>>;

/** Art. 7.º, n.º 3: diesel light cars pay €500 more, unless particles are below 0,001 g/km. */
export const ISV_DIESEL_SURCHARGE_CENTS = 50000;
export const ISV_PARTICLE_LIMIT_G_PER_KM = 0.001;

/** Art. 7.º, n.º 4: the tax to pay is never below €100. */
export const ISV_MINIMUM_CENTS = 10000;

/**
 * Art. 8.º, n.º 1: the intermediate rates, the percentage of the Tabela A tax a car pays.
 * Ranges in km of electric range, CO2 in g/km ("emissões oficiais").
 */
export const ISV_INTERMEDIATE_RATES = {
  /**
   * a) (Lei n.º 75-B/2020): hybrids, petrol or diesel, with an electric range above 50 km and
   * official emissions below 50 g/km. The Euro 6e-bis threshold of d) is not written here.
   */
  hybrid: { percent: 60, rangeAboveKm: 50, co2BelowG: 50 },
  /** c) (Lei n.º 2/2020): cars that run only on natural gas. */
  naturalGas: { percent: 40 },
  /**
   * d) (Lei n.º 73-A/2025, art. 82.º): plug-in hybrids with an electric range of at least 50 km
   * and official emissions below 50 g/km, or below 80 g/km when type-approved under Euro 6e-bis
   * (Regulation (EU) 2023/443).
   */
  phev: { percent: 25, rangeAtLeastKm: 50, co2BelowG: 50, euro6eBisCo2BelowG: 80 },
  /**
   * e) (Lei n.º 45-A/2024, art. 99.º): plug-in hybrids first registered in another EU member state
   * between 1 January 2015 and 31 December 2020, with an electric range of at least 25 km.
   */
  phevEuRegistered2015To2020: { percent: 25, rangeAtLeastKm: 25, from: "2015-01-01", to: "2020-12-31" },
} as const;

/**
 * Art. 11.º, n.º 1, Tabela D: the reduction for a car with an EU registration, by its time in
 * use ("tempo de uso", n.º 2: from its first registration to the end of the period for the
 * customs declaration). `upToYears` is the band's upper bound, inclusive; the last band is
 * "more than 10 years".
 */
export const ISV_AGE_REDUCTIONS: readonly { readonly upToYears: number; readonly percent: number }[] = [
  { upToYears: 1, percent: 10 },
  { upToYears: 2, percent: 20 },
  { upToYears: 3, percent: 28 },
  { upToYears: 4, percent: 35 },
  { upToYears: 5, percent: 43 },
  { upToYears: 6, percent: 52 },
  { upToYears: 7, percent: 60 },
  { upToYears: 8, percent: 65 },
  { upToYears: 9, percent: 70 },
  { upToYears: 10, percent: 75 },
  { upToYears: Infinity, percent: 80 },
];
