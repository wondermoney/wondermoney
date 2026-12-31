import { demoBudget } from '@app/database/seeders/demo/demo-budget';
import { demoAccounts } from '@app/database/seeders/demo/demo-fixtures';
import { demoLoans } from '@app/database/seeders/demo/demo-loans';

/**
 * The fixtures of the store-screenshot households (`pnpm screenshots:seed:dev`): two people with
 * neutral, made-up names, the merchants and amounts layered over the demo's sample data, and the
 * names people give their own things (accounts, goals, budget, portfolios) in each language.
 *
 * Profiles:
 * - `store` (default): Ana & Rui, with Portuguese banks and merchants, for the pt-PT store images.
 * - `eu`: Clara & Lukas, with banks and merchants found across Europe and accounts in EUR, GBP,
 *   CHF and USD, for the other store languages and for social and ad images.
 *
 * Nothing here is anyone's real data: all addresses are on `example.com` and account numbers are
 * placeholders, not IBANs.
 */

export const STORE_SCREENSHOT_LOCALES = ['en', 'pt-PT', 'es', 'it', 'fr', 'de'] as const;
export type StoreScreenshotLocale = (typeof STORE_SCREENSHOT_LOCALES)[number];

export const STORE_SCREENSHOT_PROFILES = ['store', 'eu'] as const;
export interface ScreenshotPersona {
  readonly householdName: string;
  readonly owner: Readonly<{ email: string; firstName: string; lastName: string }>;
  readonly partner: Readonly<{ email: string; firstName: string; lastName: string }>;
  readonly primaryCurrency: string;
}

export type StoreScreenshotProfile = (typeof STORE_SCREENSHOT_PROFILES)[number];

export const storeScreenshotPersona: ScreenshotPersona = {
  householdName: 'Ana & Rui',
  owner: { email: 'ana@example.com', firstName: 'Ana', lastName: 'Costa' },
  partner: { email: 'rui@example.com', firstName: 'Rui', lastName: 'Costa' },
  primaryCurrency: 'EUR',
};

export const euScreenshotPersona: ScreenshotPersona = {
  householdName: 'Clara & Lukas',
  owner: { email: 'clara@example.com', firstName: 'Clara', lastName: 'Weber' },
  partner: { email: 'lukas@example.com', firstName: 'Lukas', lastName: 'Weber' },
  primaryCurrency: 'EUR',
};

export interface PartnerAccountFixture {
  readonly accountId: string;
  readonly accountNumber: string;
  readonly balance: number;
  readonly institutionName: string;
}

/** The partner's own everyday account, shared with the household. */
export const partnerAccount: PartnerAccountFixture = {
  accountId: 'STORE-SHOTS-PARTNER-CURRENT',
  accountNumber: 'STORE-SHOTS-001',
  balance: 2140.35,
  institutionName: 'Millennium BCP',
};

export const euPartnerAccount: PartnerAccountFixture = {
  accountId: 'STORE-SHOTS-EU-PARTNER-CURRENT',
  accountNumber: 'STORE-SHOTS-EU-001',
  balance: 3240.5,
  institutionName: 'bunq',
};

/** How far back the household's accounts and investments go, so charts show a whole year. */
export const HISTORY_MONTHS = 13;

/** Made-up rates to the euro for every day of that history: a local stack's own end years ago. */
export const ratesToEur: Readonly<Record<'CHF' | 'GBP' | 'USD', number>> = { CHF: 1.06, GBP: 1.18, USD: 0.86 };

export interface ForeignAccountFixture {
  readonly accountId: string;
  readonly accountName: string;
  readonly accountNumber: string;
  readonly balance: number;
  readonly currencyCode: 'CHF' | 'GBP';
  readonly institutionName: string;
  readonly rateToEur: number;
  readonly sampleTransaction: Readonly<{
    amount: number;
    category: string;
    day: number;
    description: string;
    descriptionDirty: string;
    key: string;
    merchant: string;
  }>;
}

/** Multi-currency accounts layered onto the `eu` profile alongside EUR and Revolut USD. */
export const euForeignAccounts: readonly ForeignAccountFixture[] = [
  {
    accountId: 'STORE-SHOTS-EU-GBP',
    accountName: 'Wise GBP',
    accountNumber: 'STORE-SHOTS-EU-GBP-001',
    balance: 2450.0,
    currencyCode: 'GBP',
    institutionName: 'Wise',
    rateToEur: ratesToEur.GBP,
    sampleTransaction: {
      amount: -84.5,
      category: 'TRAVEL',
      day: 4,
      description: 'Eurostar',
      descriptionDirty: 'CARD GBP 84.50 EUROSTAR LONDON',
      key: 'EU-GBP-EUROSTAR',
      merchant: 'Eurostar',
    },
  },
  {
    accountId: 'STORE-SHOTS-EU-CHF',
    accountName: 'UBS CHF',
    accountNumber: 'STORE-SHOTS-EU-CHF-001',
    balance: 4800.0,
    currencyCode: 'CHF',
    institutionName: 'UBS',
    rateToEur: ratesToEur.CHF,
    sampleTransaction: {
      amount: 400.0,
      category: 'SALARY',
      day: 2,
      description: 'UBS',
      descriptionDirty: 'SEPA CREDIT UBS SWITZERLAND CHF 400.00',
      key: 'EU-CHF-DEPOSIT',
      merchant: 'UBS',
    },
  },
];

export type ExtraTransactionOwner = 'owner' | 'partner';

/**
 * One merchant's monthly pattern. `amounts` cycles over the months (index 0 is the current
 * month), so months differ the way real ones do; `months` limits it to some of them.
 */
export interface ExtraTransactionPattern {
  amounts: readonly number[];
  category: string;
  day: number;
  description: string;
  descriptionDirty: string;
  key: string;
  merchant: string;
  months?: readonly number[];
  owner: ExtraTransactionOwner;
  /** Money moved to the person's own savings: a transfer out, with no category. */
  ownTransfer?: boolean;
  /** Left uncategorized, for the pending changes an AI client proposes. */
  pendingProposal?: boolean;
  /** Marks the transaction as attributed to the whole household. */
  shared?: boolean;
}

/** How many complete months before the current one get transactions, like the demo's. */
export const EXTRA_MONTHS = 4;

export const extraTransactionPatterns: readonly ExtraTransactionPattern[] = [
  // The partner's account.
  { amounts: [1850], category: 'SALARY', day: 25, description: 'Vencimento Norte Engenharia', descriptionDirty: 'TRF. VENCIMENTO NORTE ENGENHARIA LDA', key: 'PARTNER-SALARY', merchant: 'Norte Engenharia', owner: 'partner' },
  { amounts: [1500], category: 'SAVINGS', day: 26, description: 'Transfer to Emergency Fund', descriptionDirty: 'TRF. POUPANCA', key: 'PARTNER-SAVINGS', merchant: 'Emergency Fund', owner: 'partner', ownTransfer: true },
  { amounts: [29.99], category: 'TV_PHONE_INTERNET', day: 3, description: 'Vodafone', descriptionDirty: 'DD PT51227733 VODAFONE PORTUGAL 99182', key: 'VODAFONE', merchant: 'Vodafone', owner: 'partner' },
  { amounts: [34.9], category: 'GYM_AND_SPORTS', day: 5, description: 'Fitness Hut', descriptionDirty: 'DD PT77120034 FITNESS HUT 220931', key: 'GYM', merchant: 'Fitness Hut', owner: 'partner' },
  { amounts: [7.99], category: 'STREAMING_SERVICES', day: 8, description: 'Spotify', descriptionDirty: 'COMPRA 4417 SPOTIFY P1A2B3C4', key: 'SPOTIFY', merchant: 'Spotify', owner: 'partner' },
  { amounts: [38.4, 44.1, 35.75, 41.2, 39.9], category: 'GROCERIES', day: 6, description: 'Lidl', descriptionDirty: 'COMPRA 4417 LIDL MATOSINHOS CONTACTLESS', key: 'LIDL-1', merchant: 'Lidl', owner: 'partner' },
  { amounts: [52.1, 47.6, 58.3, 49.95, 55.4], category: 'GROCERIES', day: 13, description: 'Lidl', descriptionDirty: 'COMPRA 4417 LIDL MATOSINHOS CONTACTLESS', key: 'LIDL-2', merchant: 'Lidl', owner: 'partner' },
  { amounts: [8.6, 9.4, 7.85, 10.2, 8.1], category: 'PUBLIC_TRANSPORT', day: 9, description: 'Uber', descriptionDirty: 'COMPRA 4417 UBER *TRIP HELP.UBER.COM', key: 'UBER-1', merchant: 'Uber', owner: 'partner' },
  { amounts: [6.9, 7.3, 6.4, 8.05, 7.1], category: 'PUBLIC_TRANSPORT', day: 17, description: 'Bolt', descriptionDirty: 'COMPRA 4417 BOLT.EU/O/2611', key: 'BOLT', merchant: 'Bolt', owner: 'partner' },
  { amounts: [48, 51.3, 45.6, 49.2, 50.1], category: 'FUEL', day: 12, description: 'Galp', descriptionDirty: 'COMPRA 4417 GALP MATOSINHOS', key: 'PARTNER-GALP', merchant: 'Galp', owner: 'partner' },
  { amounts: [18.75, 12.4, 23.9, 9.8, 15.6], category: 'HEALTH', day: 15, description: 'Farmácia da Avenida', descriptionDirty: 'COMPRA 4417 FARMACIA DA AVENIDA', key: 'PHARMACY', merchant: 'Farmácia da Avenida', owner: 'partner' },
  { amounts: [16.4, 19.2, 14.85, 21.3, 17.6], category: 'FOOD_DELIVERY', day: 19, description: 'Uber Eats', descriptionDirty: 'COMPRA 4417 UBER *EATS HELP.UBER.COM', key: 'UBER-EATS', merchant: 'Uber Eats', owner: 'partner' },
  { amounts: [11.2, 12.6, 9.95, 13.4, 10.7], category: 'PUBLIC_TRANSPORT', day: 23, description: 'Uber', descriptionDirty: 'COMPRA 4417 UBER *TRIP HELP.UBER.COM', key: 'UBER-2', merchant: 'Uber', owner: 'partner' },
  // The owner's current account, beside the demo's own merchants.
  { amounts: [61.3, 58.9, 66.45, 54.2, 63.1], category: 'GROCERIES', day: 4, description: 'Mercadona', descriptionDirty: 'COMPRA 1192 MERCADONA GAIA CONTACTLESS', key: 'MERCADONA', merchant: 'Mercadona', owner: 'owner', shared: true },
  { amounts: [40], category: 'PUBLIC_TRANSPORT', day: 2, description: 'Metro do Porto', descriptionDirty: 'COMPRA 1192 METRO DO PORTO ANDANTE', key: 'METRO', merchant: 'Metro do Porto', owner: 'owner' },
  { amounts: [18.9, 24.5, 14.99, 21.3, 16.9], category: 'HOBBIES_AND_LEISURE', day: 22, description: 'Bertrand', descriptionDirty: 'COMPRA 1192 BERTRAND CHIADO', key: 'BERTRAND', merchant: 'Bertrand', owner: 'owner' },
  { amounts: [129], category: 'MAINTENANCE', day: 20, description: 'IKEA', descriptionDirty: 'COMPRA 1192 IKEA MATOSINHOS', key: 'IKEA', merchant: 'IKEA', months: [2], owner: 'owner' },
  { amounts: [246.4], category: 'TRAVEL', day: 11, description: 'TAP Air Portugal', descriptionDirty: 'COMPRA 1192 TAP AIR PORTUGAL LISBOA', key: 'TAP', merchant: 'TAP Air Portugal', months: [3], owner: 'owner' },
  { amounts: [55], category: 'EDUCATION', day: 7, description: 'Escola de Música', descriptionDirty: 'DD PT33018822 ESCOLA DE MUSICA 4471', key: 'MUSIC-SCHOOL', merchant: 'Escola de Música', owner: 'owner' },
  // This month's, for the AI client's proposals.
  { amounts: [45.9], category: 'GYM_AND_SPORTS', day: 1, description: 'Decathlon', descriptionDirty: 'COMPRA 1192 DECATHLON GAIA', key: 'DECATHLON', merchant: 'Decathlon', months: [0], owner: 'owner', pendingProposal: true },
  { amounts: [24.99], category: 'HOBBIES_AND_LEISURE', day: 1, description: 'Fnac', descriptionDirty: 'COMPRA 1192 FNAC NORTESHOPPING', key: 'FNAC', merchant: 'Fnac', months: [0], owner: 'owner', pendingProposal: true },
];

export const euExtraTransactionPatterns: readonly ExtraTransactionPattern[] = [
  // The partner's everyday account.
  { amounts: [3650], category: 'SALARY', day: 25, description: 'Salary Nordic Tech', descriptionDirty: 'SEPA CREDIT NORDIC TECH GMBH PAYROLL', key: 'EU-PARTNER-SALARY', merchant: 'Nordic Tech', owner: 'partner' },
  { amounts: [3200], category: 'SAVINGS', day: 26, description: 'Transfer to Emergency Fund', descriptionDirty: 'SEPA TRANSFER SAVINGS', key: 'EU-PARTNER-SAVINGS', merchant: 'Emergency Fund', owner: 'partner', ownTransfer: true },
  { amounts: [39.99], category: 'TV_PHONE_INTERNET', day: 3, description: 'Vodafone', descriptionDirty: 'SEPA DD VODAFONE EUROPE 99182', key: 'EU-VODAFONE', merchant: 'Vodafone', owner: 'partner' },
  { amounts: [29.99], category: 'GYM_AND_SPORTS', day: 5, description: 'Basic-Fit', descriptionDirty: 'SEPA DD BASIC-FIT EUROPE 220931', key: 'EU-GYM', merchant: 'Basic-Fit', owner: 'partner' },
  { amounts: [10.99], category: 'STREAMING_SERVICES', day: 8, description: 'Spotify', descriptionDirty: 'CARD 4417 SPOTIFY AB STOCKHOLM', key: 'EU-SPOTIFY', merchant: 'Spotify', owner: 'partner' },
  { amounts: [44.2, 49.8, 39.6, 46.1, 43.5], category: 'GROCERIES', day: 6, description: 'Lidl', descriptionDirty: 'CARD 4417 LIDL CONTACTLESS', key: 'EU-LIDL-1', merchant: 'Lidl', owner: 'partner' },
  { amounts: [58.4, 53.2, 62.7, 56.1, 60.4], category: 'GROCERIES', day: 13, description: 'Lidl', descriptionDirty: 'CARD 4417 LIDL CONTACTLESS', key: 'EU-LIDL-2', merchant: 'Lidl', owner: 'partner' },
  { amounts: [12.4, 14.1, 11.2, 15.6, 13.0], category: 'PUBLIC_TRANSPORT', day: 9, description: 'Uber', descriptionDirty: 'CARD 4417 UBER *TRIP HELP.UBER.COM', key: 'EU-UBER-1', merchant: 'Uber', owner: 'partner' },
  { amounts: [9.8, 10.5, 8.9, 11.4, 9.6], category: 'PUBLIC_TRANSPORT', day: 17, description: 'Bolt', descriptionDirty: 'CARD 4417 BOLT.EU/O/2611', key: 'EU-BOLT', merchant: 'Bolt', owner: 'partner' },
  { amounts: [58.0, 62.4, 54.9, 60.1, 59.5], category: 'FUEL', day: 12, description: 'Shell', descriptionDirty: 'CARD 4417 SHELL STATION', key: 'EU-SHELL', merchant: 'Shell', owner: 'partner' },
  { amounts: [21.5, 14.8, 27.4, 12.6, 18.9], category: 'HEALTH', day: 15, description: 'City Pharmacy', descriptionDirty: 'CARD 4417 CITY PHARMACY', key: 'EU-PHARMACY', merchant: 'City Pharmacy', owner: 'partner' },
  { amounts: [22.4, 26.8, 19.5, 28.1, 24.2], category: 'FOOD_DELIVERY', day: 19, description: 'Uber Eats', descriptionDirty: 'CARD 4417 UBER *EATS HELP.UBER.COM', key: 'EU-UBER-EATS', merchant: 'Uber Eats', owner: 'partner' },
  { amounts: [14.2, 15.8, 12.6, 16.4, 13.9], category: 'PUBLIC_TRANSPORT', day: 23, description: 'Uber', descriptionDirty: 'CARD 4417 UBER *TRIP HELP.UBER.COM', key: 'EU-UBER-2', merchant: 'Uber', owner: 'partner' },
  // The owner's everyday account.
  { amounts: [78.4, 74.2, 82.6, 69.8, 76.5], category: 'GROCERIES', day: 4, description: 'Carrefour', descriptionDirty: 'CARD 1192 CARREFOUR MARKET CONTACTLESS', key: 'EU-CARREFOUR', merchant: 'Carrefour', owner: 'owner', shared: true },
  { amounts: [49], category: 'PUBLIC_TRANSPORT', day: 2, description: 'Deutsche Bahn', descriptionDirty: 'SEPA DD DEUTSCHE BAHN DEUTSCHLANDTICKET', key: 'EU-TRANSIT', merchant: 'Deutsche Bahn', owner: 'owner' },
  { amounts: [24.9, 29.5, 19.99, 26.3, 21.8], category: 'HOBBIES_AND_LEISURE', day: 22, description: 'Thalia', descriptionDirty: 'CARD 1192 THALIA BUCHHANDLUNG', key: 'EU-BOOKS', merchant: 'Thalia', owner: 'owner' },
  { amounts: [149], category: 'MAINTENANCE', day: 20, description: 'IKEA', descriptionDirty: 'CARD 1192 IKEA EUROPE', key: 'EU-IKEA', merchant: 'IKEA', months: [2], owner: 'owner' },
  { amounts: [284.5], category: 'TRAVEL', day: 11, description: 'Lufthansa', descriptionDirty: 'CARD 1192 LUFTHANSA FRANKFURT', key: 'EU-FLIGHT', merchant: 'Lufthansa', months: [3], owner: 'owner' },
  { amounts: [65], category: 'EDUCATION', day: 7, description: 'Music School', descriptionDirty: 'SEPA DD MUSIC ACADEMY 4471', key: 'EU-EDUCATION', merchant: 'Music School', owner: 'owner' },
  // This month's, for the AI client's MCP proposals.
  { amounts: [49.9], category: 'GYM_AND_SPORTS', day: 1, description: 'Decathlon', descriptionDirty: 'CARD 1192 DECATHLON EUROPE', key: 'EU-DECATHLON', merchant: 'Decathlon', months: [0], owner: 'owner', pendingProposal: true },
  { amounts: [34.99], category: 'HOBBIES_AND_LEISURE', day: 1, description: 'MediaMarkt', descriptionDirty: 'CARD 1192 MEDIAMARKT ONLINE', key: 'EU-MEDIAMARKT', merchant: 'MediaMarkt', months: [0], owner: 'owner', pendingProposal: true },
];

export interface ExtraRecurringFixture {
  readonly merchant: string;
  readonly type: 'bill' | 'subscription';
}

/** Recurring payments among the extra merchants, beside the demo's (Netflix, EDP, MEO). */
export const extraRecurring: readonly ExtraRecurringFixture[] = [
  { merchant: 'Vodafone', type: 'bill' },
  { merchant: 'Fitness Hut', type: 'subscription' },
  { merchant: 'Spotify', type: 'subscription' },
];

export const euExtraRecurring: readonly ExtraRecurringFixture[] = [
  { merchant: 'Vodafone', type: 'bill' },
  { merchant: 'Basic-Fit', type: 'subscription' },
  { merchant: 'Spotify', type: 'subscription' },
];

/**
 * This month's budget, as the share of each category's limit already spent: near the limit, never
 * over it. A category with nothing spent yet gets `EMPTY_CATEGORY_LIMIT`.
 */
export const budgetUsage: Readonly<Record<string, number>> = {
  CAFE_RESTAURANTS_BARS: 0.81,
  EDUCATION: 0.92,
  ELECTRICITY: 0.92,
  FOOD_DELIVERY: 0.74,
  FUEL: 0.86,
  GROCERIES: 0.89,
  GYM_AND_SPORTS: 0.97,
  HEALTH: 0.62,
  HOBBIES_AND_LEISURE: 0.77,
  PUBLIC_TRANSPORT: 0.71,
  RENT_MORTGAGE: 0.98,
  STREAMING_SERVICES: 0.91,
  TV_PHONE_INTERNET: 0.94,
  WATER: 0.83,
};
export const EMPTY_CATEGORY_LIMIT = 50;

export interface HolidayGoalFixture {
  readonly contributions: readonly number[];
  readonly monthlyContributionTarget: number;
  readonly name: string;
  readonly targetAmount: number;
  readonly targetMonthsAhead: number;
}

/** A second goal, funded by monthly contributions, about half way. */
export const holidayGoal: HolidayGoalFixture = {
  contributions: [400, 350, 300, 350, 300],
  monthlyContributionTarget: 350,
  name: 'Holiday in the Azores',
  targetAmount: 3500,
  targetMonthsAhead: 7,
};

export const euHolidayGoal: HolidayGoalFixture = {
  contributions: [450, 400, 350, 400, 350],
  monthlyContributionTarget: 400,
  name: 'Summer in Kyoto',
  targetAmount: 4200,
  targetMonthsAhead: 7,
};

export interface InvestmentFixture {
  /** Made-up average daily change of the price. */
  readonly dailyDrift: number;
  /** Made-up size of a day's ups and downs. */
  readonly dailySwing: number;
  readonly firstQuantity: number;
  readonly key: string;
  readonly monthlyQuantity: number;
  /** Near its real price a year before the fixtures were written; every later price is made up. */
  readonly startPrice: number;
  readonly symbol: string;
}

/** Bought in the long-term portfolio: a world fund every month, and two European shares held all year. */
export const investments: readonly InvestmentFixture[] = [
  { dailyDrift: 0.00035, dailySwing: 0.012, firstQuantity: 90, key: 'WORLD-FUND', monthlyQuantity: 4, startPrice: 132, symbol: 'VWCE.DE' },
  { dailyDrift: 0.0003, dailySwing: 0.022, firstQuantity: 5, key: 'ASML', monthlyQuantity: 0, startPrice: 690, symbol: 'ASML.AS' },
  { dailyDrift: 0.0002, dailySwing: 0.02, firstQuantity: 12, key: 'SAP', monthlyQuantity: 0, startPrice: 230, symbol: 'SAP.DE' },
];
export const INVESTMENTS_PORTFOLIO = 'Long-term investments';

/** What the home was valued at, by how many months ago; the demo's own valuation comes before. */
export const homeValuations: readonly { readonly monthsAgo: number; readonly value: number }[] = [
  { monthsAgo: 9, value: 227_000 },
  { monthsAgo: 6, value: 229_500 },
  { monthsAgo: 3, value: 232_000 },
];

export interface BankConnectionFixture {
  readonly accountIds: readonly string[];
  readonly aspspCountry: string;
  readonly aspspName: string;
  readonly key: string;
}

/** The bank connections the owner made, with the accounts each one syncs. */
export const bankConnections: readonly BankConnectionFixture[] = [
  { accountIds: [demoAccounts.current.accountId, demoAccounts.savings.accountId], aspspCountry: 'PT', aspspName: 'ActivoBank', key: 'activobank' },
  { accountIds: [demoAccounts.usd.accountId], aspspCountry: 'PT', aspspName: 'Revolut', key: 'revolut' },
];

/** Only banks people can really connect: Swiss banks can't be, so the CHF account has no connection. */
export const euBankConnections: readonly BankConnectionFixture[] = [
  { accountIds: [demoAccounts.current.accountId, demoAccounts.savings.accountId], aspspCountry: 'DE', aspspName: 'N26', key: 'n26' },
  { accountIds: [demoAccounts.usd.accountId], aspspCountry: 'LT', aspspName: 'Revolut', key: 'revolut' },
  { accountIds: [euPartnerAccount.accountId], aspspCountry: 'NL', aspspName: 'bunq', key: 'bunq' },
];

type Localized = Readonly<Record<StoreScreenshotLocale, string>>;

/**
 * Names people give their own things, per store language, keyed by the name the demo fixtures (and
 * this seed) create them with. A rerun puts the fixture names back first, so the demo's refresh
 * finds its rows, then names them for the language asked for.
 */
export const localizedNames = {
  accounts: {
    [demoAccounts.card.accountId]: { de: 'Kreditkarte', en: 'Credit card', es: 'Tarjeta de crédito', fr: 'Carte de crédit', it: 'Carta di credito', 'pt-PT': 'Cartão de crédito' },
    [demoAccounts.current.accountId]: { de: 'Girokonto', en: 'Current account', es: 'Cuenta corriente', fr: 'Compte courant', it: 'Conto corrente', 'pt-PT': 'Conta à ordem' },
    [demoAccounts.savings.accountId]: { de: 'Sparkonto', en: 'Savings', es: 'Ahorros', fr: 'Épargne', it: 'Risparmi', 'pt-PT': 'Poupança' },
    [demoAccounts.usd.accountId]: { de: 'Revolut USD', en: 'Revolut USD', es: 'Revolut USD', fr: 'Revolut USD', it: 'Revolut USD', 'pt-PT': 'Revolut USD' },
    [partnerAccount.accountId]: { de: 'Konto von Rui', en: "Rui's account", es: 'Cuenta de Rui', fr: 'Compte de Rui', it: 'Conto di Rui', 'pt-PT': 'Conta do Rui' },
  } as Readonly<Record<string, Localized>>,
  budgets: {
    [demoBudget.name]: { de: 'Haushaltsbudget', en: 'Household budget', es: 'Presupuesto del hogar', fr: 'Budget du foyer', it: 'Budget di casa', 'pt-PT': 'Orçamento da casa' },
  } as Readonly<Record<string, Localized>>,
  goals: {
    'Emergency fund': { de: 'Notgroschen', en: 'Emergency fund', es: 'Fondo de emergencia', fr: 'Fonds d’urgence', it: 'Fondo di emergenza', 'pt-PT': 'Fundo de emergência' },
    [holidayGoal.name]: { de: 'Urlaub auf den Azoren', en: 'Holiday in the Azores', es: 'Vacaciones en las Azores', fr: 'Vacances aux Açores', it: 'Vacanze alle Azzorre', 'pt-PT': 'Férias nos Açores' },
  } as Readonly<Record<string, Localized>>,
  loans: {
    [demoLoans.carLoan.name]: { de: 'Autokredit', en: 'Car loan', es: 'Préstamo del coche', fr: 'Crédit auto', it: 'Prestito auto', 'pt-PT': 'Crédito automóvel' },
    [demoLoans.mortgage.name]: { de: 'Hypothek', en: 'Mortgage', es: 'Hipoteca', fr: 'Prêt immobilier', it: 'Mutuo casa', 'pt-PT': 'Crédito habitação' },
  } as Readonly<Record<string, Localized>>,
  manualAssets: {
    'Family car': { de: 'Auto', en: 'Car', es: 'Coche', fr: 'Voiture', it: 'Auto', 'pt-PT': 'Carro' },
    'Family home': { de: 'Eigenheim', en: 'Home', es: 'Vivienda', fr: 'Maison', it: 'Casa', 'pt-PT': 'Casa' },
  } as Readonly<Record<string, Localized>>,
  merchants: {
    'Emergency Fund': { de: 'Sparkonto', en: 'Savings', es: 'Ahorros', fr: 'Épargne', it: 'Risparmi', 'pt-PT': 'Poupança' },
    'Family credit card': { de: 'Kreditkarte', en: 'Credit card', es: 'Tarjeta de crédito', fr: 'Carte de crédit', it: 'Carta di credito', 'pt-PT': 'Cartão de crédito' },
  } as Readonly<Record<string, Localized>>,
  portfolios: {
    'Long-term investments': { de: 'Langfristige Anlagen', en: 'Long-term investments', es: 'Inversiones a largo plazo', fr: 'Placements à long terme', it: 'Investimenti a lungo termine', 'pt-PT': 'Investimentos a longo prazo' },
    'Short-term opportunities': { de: 'Kurzfristige Rücklagen', en: 'Short-term savings', es: 'Ahorro a corto plazo', fr: 'Épargne à court terme', it: 'Risparmio a breve termine', 'pt-PT': 'Poupança a curto prazo' },
    'US growth portfolio': { de: 'US-Aktien', en: 'US stocks', es: 'Acciones de EE. UU.', fr: 'Actions américaines', it: 'Azioni USA', 'pt-PT': 'Ações dos EUA' },
  } as Readonly<Record<string, Localized>>,
  /** The demo's English transaction descriptions; the refresh writes them again on every run. */
  transactionDescriptions: {
    'Credit card payment': { de: 'Kreditkartenabrechnung', en: 'Credit card payment', es: 'Pago de la tarjeta de crédito', fr: 'Paiement de la carte de crédit', it: 'Pagamento carta di credito', 'pt-PT': 'Pagamento do cartão de crédito' },
    'Dinner reimbursement from Alex': { de: 'Rückzahlung Abendessen von Alex', en: 'Dinner refund from Alex', es: 'Reembolso de la cena de Alex', fr: 'Remboursement du dîner d’Alex', it: 'Rimborso cena da Alex', 'pt-PT': 'Reembolso do jantar do Alex' },
    'Laptop installment': { de: 'Laptop-Rate', en: 'Laptop instalment', es: 'Cuota del portátil', fr: 'Mensualité de l’ordinateur', it: 'Rata del portatile', 'pt-PT': 'Prestação do portátil' },
    'Transfer from current account': { de: 'Überweisung vom Girokonto', en: 'Transfer from current account', es: 'Transferencia de la cuenta corriente', fr: 'Virement du compte courant', it: 'Bonifico dal conto corrente', 'pt-PT': 'Transferência da conta à ordem' },
    'Transfer to Emergency Fund': { de: 'Überweisung aufs Sparkonto', en: 'Transfer to savings', es: 'Transferencia a ahorros', fr: 'Virement vers l’épargne', it: 'Bonifico ai risparmi', 'pt-PT': 'Transferência para a poupança' },
    'USD card purchase': { de: 'Kartenzahlung in USD', en: 'Card purchase in USD', es: 'Compra con tarjeta en USD', fr: 'Achat par carte en USD', it: 'Acquisto con carta in USD', 'pt-PT': 'Compra com cartão em USD' },
  } as Readonly<Record<string, Localized>>,
} as const;


/** A name that reads the same in every store language: a brand, or a person. */
function sameInEveryLanguage(name: string): Localized {
  return { de: name, en: name, es: name, fr: name, it: name, 'pt-PT': name };
}

const euCityWater: Localized = { de: 'Stadtwerke', en: 'City Water', es: 'Aguas de la Ciudad', fr: 'Eaux de la Ville', it: 'Acquedotto Comunale', 'pt-PT': 'Águas da Cidade' };
const euCornerCafe: Localized = { de: 'Café am Eck', en: 'Corner Coffee', es: 'Café de la Esquina', fr: 'Café du Coin', it: "Caffè all'Angolo", 'pt-PT': 'Café da Esquina' };
const euMortgagePayment: Localized = { de: 'Hypothekenrate', en: 'Mortgage payment', es: 'Cuota de la hipoteca', fr: 'Mensualité du prêt', it: 'Rata del mutuo', 'pt-PT': 'Prestação da casa' };
const euMusicSchool: Localized = { de: 'Musikschule', en: 'Music School', es: 'Escuela de Música', fr: 'École de Musique', it: 'Scuola di Musica', 'pt-PT': 'Escola de Música' };
const euPharmacy: Localized = { de: 'Stadt-Apotheke', en: 'City Pharmacy', es: 'Farmacia Central', fr: 'Pharmacie du Centre', it: 'Farmacia Centrale', 'pt-PT': 'Farmácia Central' };
const euSalary: Localized = { de: 'Gehalt Acme Consulting', en: 'Salary Acme Consulting', es: 'Nómina Acme Consulting', fr: 'Salaire Acme Consulting', it: 'Stipendio Acme Consulting', 'pt-PT': 'Vencimento Acme Consulting' };
const euPartnerSalary: Localized = { de: 'Gehalt Nordic Tech', en: 'Salary Nordic Tech', es: 'Nómina Nordic Tech', fr: 'Salaire Nordic Tech', it: 'Stipendio Nordic Tech', 'pt-PT': 'Vencimento Nordic Tech' };

/** The demo's Portuguese merchants, as shops and services found across Europe. */
const euMerchantNames: Readonly<Record<string, Localized>> = {
  'Águas de Gaia': euCityWater,
  'Bar da Praia': sameInEveryLanguage('Riverside'),
  'Café do Bairro': euCornerCafe,
  'Churrasqueira da Zona': sameInEveryLanguage('Bistro Central'),
  'Cinema NOS': sameInEveryLanguage('Odeon'),
  'City Pharmacy': euPharmacy,
  Continente: sameInEveryLanguage('REWE'),
  'EDP Comercial': sameInEveryLanguage('Vattenfall'),
  Galp: sameInEveryLanguage('Shell'),
  MEO: sameInEveryLanguage('Deutsche Telekom'),
  'Music School': euMusicSchool,
  'Pag Empréstimo Hipoteca': euMortgagePayment,
  'PayPal Pedro': sameInEveryLanguage('PayPal Daniel'),
  'Pingo Doce': sameInEveryLanguage('Aldi'),
  'Restaurante de Cima': sameInEveryLanguage('Osteria Nord'),
  Worten: sameInEveryLanguage('MediaMarkt'),
};

export interface HouseholdNames {
  readonly accounts: Readonly<Record<string, Localized>>;
  readonly budgets: Readonly<Record<string, Localized>>;
  readonly goals: Readonly<Record<string, Localized>>;
  readonly loans: Readonly<Record<string, Localized>>;
  readonly manualAssets: Readonly<Record<string, Localized>>;
  readonly merchants: Readonly<Record<string, Localized>>;
  readonly portfolios: Readonly<Record<string, Localized>>;
  readonly recurringSeries: Readonly<Record<string, Localized>>;
  readonly transactionDescriptions: Readonly<Record<string, Localized>>;
}

/** What each household calls its things, by the name the fixtures create them with. */
export const householdNames: Readonly<Record<StoreScreenshotProfile, HouseholdNames>> = {
  eu: {
    ...localizedNames,
    accounts: {
      ...localizedNames.accounts,
      [euPartnerAccount.accountId]: { de: 'Konto von Lukas', en: "Lukas's account", es: 'Cuenta de Lukas', fr: 'Compte de Lukas', it: 'Conto di Lukas', 'pt-PT': 'Conta do Lukas' },
    },
    goals: {
      ...localizedNames.goals,
      [euHolidayGoal.name]: { de: 'Sommer in Kyoto', en: 'Summer in Kyoto', es: 'Verano en Kioto', fr: 'Été à Kyoto', it: 'Estate a Kyoto', 'pt-PT': 'Verão em Quioto' },
    },
    merchants: {
      ...localizedNames.merchants,
      ...euMerchantNames,
      'Mb Way Joana': sameInEveryLanguage('Hannah'),
      'Mb Way Tiago': sameInEveryLanguage('Marco'),
    },
    recurringSeries: {
      'EDP Comercial': sameInEveryLanguage('Vattenfall'),
      MEO: sameInEveryLanguage('Deutsche Telekom'),
    },
    transactionDescriptions: {
      ...localizedNames.transactionDescriptions,
      ...euMerchantNames,
      'Salary Nordic Tech': euPartnerSalary,
      'Trf Mb Way de Tiago': sameInEveryLanguage('Marco'),
      'Trf Mb Way para Joana': sameInEveryLanguage('Hannah'),
      'Vencimento Acme Consulting': euSalary,
    },
  },
  store: { ...localizedNames, recurringSeries: {} },
};

/** The bank shown on the demo's accounts in the European household. */
export const euAccountInstitutions: Readonly<Record<string, string>> = {
  [demoAccounts.current.accountId]: 'N26 Bank',
  [demoAccounts.savings.accountId]: 'N26 Bank',
};

export const accountLanguageFor: Readonly<Record<StoreScreenshotLocale, 'DE' | 'EN' | 'ES' | 'FR' | 'IT' | 'PT'>> = {
  de: 'DE',
  en: 'EN',
  es: 'ES',
  fr: 'FR',
  it: 'IT',
  'pt-PT': 'PT',
};

export function isStoreScreenshotLocale(value: string): value is StoreScreenshotLocale {
  return (STORE_SCREENSHOT_LOCALES as readonly string[]).includes(value);
}

export function isStoreScreenshotProfile(value: string): value is StoreScreenshotProfile {
  return (STORE_SCREENSHOT_PROFILES as readonly string[]).includes(value);
}
