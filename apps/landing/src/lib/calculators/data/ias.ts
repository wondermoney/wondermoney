/**
 * Indexante dos apoios sociais (IAS) by year, in cents. Kept independent of calculation engines.
 * 2026: Portaria n.º 480-A/2025/1, art. 2.º, effective 2026-01-01.
 * 2027: Portaria n.º 620-E/2026/1, de 31 de dezembro, art. 2.º, effective 2027-01-01 (art. 4.º); read 2027-01-01.
 */
export const IAS_CENTS = { 2026: 53_713, 2027: 55_539 } as const;
export const IAS_2026_CENTS = IAS_CENTS[2026];
export const IAS_2027_CENTS = IAS_CENTS[2027];

/** The act that fixes each year's IAS, in the Diário da República. */
export const IAS_SOURCES = {
  2026: { act: "Portaria n.º 480-A/2025/1", url: "https://diariodarepublica.pt/dr/detalhe/portaria/480-a-2025-993056222" },
  2027: { act: "Portaria n.º 620-E/2026/1", url: "https://diariodarepublica.pt/dr/detalhe/portaria/620-e-2026-1208661864" },
} as const;
