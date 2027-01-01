/** Review quarterly and whenever an offer changes. Dates belong to each official source;
 * readOn is a review date, never an invented effective date for an undated web offer.
 * Table rows keep the snapshot in remuneratedAccounts.ts; these supplemental rules are shown separately.
 */
export const ACCOUNT_CONTRIBUTION_REVIEWED = "2026-12-03";
export const ACCOUNT_CONTRIBUTION_SOURCES = [
  { name: "Bankinter · Conta Mais Ordenado", effective: "2026-07-01", url: "https://www.bankinter.pt/documents/20182/501707/FIN%2BConta%2BMais%2BOrdenado%2B-%2BPT%2B01.042024.pdf/ac9ba24e-1890-4021-ae96-60428b6fecf5" },
  { name: "Openbank · Boas-vindas", effective: "2026-09-29", url: "https://www.openbank.pt/assets/static/pt/pdf/Products/Precontratual_ContaPoupancaBoasVindas_PT.pdf" },
  { name: "Openbank · Conta Poupança Ordenado", effective: null, url: "https://www.openbank.pt/conta-poupanca/" },
  { name: "Advanzia · Conditions", effective: null, url: "https://www.advanziakonto.com/conditions?lang=EN" },
  { name: "bunq · MassInterest", effective: "2026-10-15", url: "https://help.bunq.com/articles/whats-massinterest-and-how-does-it-work" },
  { name: "FCM Bank · Top Saver Pro", effective: "2026-09-01", url: "https://www.fcmbank.com.mt/personal-savings-accounts-saving-account-top-saver-pro/" },
  { name: "MeDirect · MeMax", effective: "2026-06-25", url: "https://www.medirect.com.mt/wp-content/uploads/Retail-Banking-Terms-Conditions.pdf" },
] as const;

/** Relative to account opening, except Advanzia which starts at its first qualifying deposit;
 * later deposits never restart a promotion. No salary qualification assumed for Openbank's fallback.
 * Advanzia: December 2026 campaign, 3.60% nominal (3.66% effective),
 * then 1.50% nominal (1.51% effective); no extension of the campaign is assumed.
 */
export const ACCOUNT_RATE_PHASES: Readonly<Record<string, readonly { fromMonth: number; ratePct: number }[]>> = {
  "bankinter-conta-mais-ordenado": [{ fromMonth: 0, ratePct: 5 }, { fromMonth: 12, ratePct: 2 }, { fromMonth: 24, ratePct: 0 }],
  "openbank-conta-poupanca-boas-vindas": [{ fromMonth: 0, ratePct: 2.5 }, { fromMonth: 6, ratePct: 1 }],
  "advanzia-deposit-account": [{ fromMonth: 0, ratePct: 3.6 }, { fromMonth: 3, ratePct: 1.5 }],
};

/** Campaigns with a last day, by account: an account opened after `lastMonth` gets `ratePct` from the
 * start, and neither the campaign's term nor the table's line about it (`note`) applies. */
export const ACCOUNT_CAMPAIGNS: Readonly<Record<string, { lastMonth: string; ratePct: number; note: string }>> = {
  "advanzia-deposit-account": { lastMonth: "2026-12", ratePct: 1.5, note: "1,50% após 3 meses, se não houver prolongamento da taxa inicial" },
};

export const BUNQ_SAVINGS_RATES = { bonus: 3.11, starting: 1.61, base: 1.51, startingCap: 10_000 } as const;
export const MEMAX_MONTHLY_DEPOSIT_LIMIT = 4_000;
