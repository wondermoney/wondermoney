/**
 * Retribuição mínima mensal garantida (RMMG, the minimum wage) in mainland Portugal by year, in cents.
 * 2026: Decreto-Lei n.º 139/2025, de 29 de dezembro.
 * 2027: Decreto-Lei n.º 236-B/2026, de 31 de dezembro, art. 3.º, effective 2027-01-01 (art. 7.º); read 2027-01-01.
 */
export const RMMG_CENTS = { 2026: 92_000, 2027: 97_000 } as const;
export const RMMG_2026_CENTS = RMMG_CENTS[2026];
export const RMMG_2027_CENTS = RMMG_CENTS[2027];

/** Decreto-Lei n.º 236-B/2026 in the Diário da República. */
export const RMMG_2027_URL = "https://diariodarepublica.pt/dr/detalhe/decreto-lei/236-b-2026-1208661859";
