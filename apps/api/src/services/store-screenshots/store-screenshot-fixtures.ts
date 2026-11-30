import { demoBudget } from '@app/database/seeders/demo/demo-budget';
import { demoAccounts } from '@app/database/seeders/demo/demo-fixtures';
import { demoLoans } from '@app/database/seeders/demo/demo-loans';

/**
 * The fixtures of the store-screenshot household (`pnpm screenshots:seed:dev`): two people with
 * neutral, made-up names, the merchants and amounts layered over the demo's sample data, and the
 * names people give their own things (accounts, goals, budget, portfolios) in each store language.
 *
 * Nothing here is anyone's real data: the addresses are on `example.com`, account numbers are
 * placeholders, not IBANs, and the merchants are household names any Portuguese shopper knows.
 */

export const STORE_SCREENSHOT_LOCALES = ['en', 'pt-PT', 'es', 'it'] as const;
export type StoreScreenshotLocale = (typeof STORE_SCREENSHOT_LOCALES)[number];

export const storeScreenshotPersona = {
  householdName: 'Ana & Rui',
  owner: { email: 'ana@example.com', firstName: 'Ana', lastName: 'Costa' },
  partner: { email: 'rui@example.com', firstName: 'Rui', lastName: 'Costa' },
  primaryCurrency: 'EUR',
} as const;

/** The partner's own everyday account, shared with the household. */
export const partnerAccount = {
  accountId: 'STORE-SHOTS-PARTNER-CURRENT',
  accountNumber: 'STORE-SHOTS-001',
  balance: 2140.35,
  institutionName: 'Millennium BCP',
} as const;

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
  /** Left uncategorized, for the pending changes an AI client proposes. */
  pendingProposal?: boolean;
}

/** How many complete months before the current one get transactions, like the demo's. */
export const EXTRA_MONTHS = 4;

export const extraTransactionPatterns: readonly ExtraTransactionPattern[] = [
  // The partner's account.
  { amounts: [1850], category: 'SALARY', day: 25, description: 'Vencimento Norte Engenharia', descriptionDirty: 'TRF. VENCIMENTO NORTE ENGENHARIA LDA', key: 'PARTNER-SALARY', merchant: 'Norte Engenharia', owner: 'partner' },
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
  { amounts: [61.3, 58.9, 66.45, 54.2, 63.1], category: 'GROCERIES', day: 4, description: 'Mercadona', descriptionDirty: 'COMPRA 1192 MERCADONA GAIA CONTACTLESS', key: 'MERCADONA', merchant: 'Mercadona', owner: 'owner' },
  { amounts: [40], category: 'PUBLIC_TRANSPORT', day: 2, description: 'Metro do Porto', descriptionDirty: 'COMPRA 1192 METRO DO PORTO ANDANTE', key: 'METRO', merchant: 'Metro do Porto', owner: 'owner' },
  { amounts: [18.9, 24.5, 14.99, 21.3, 16.9], category: 'HOBBIES_AND_LEISURE', day: 22, description: 'Bertrand', descriptionDirty: 'COMPRA 1192 BERTRAND CHIADO', key: 'BERTRAND', merchant: 'Bertrand', owner: 'owner' },
  { amounts: [129], category: 'MAINTENANCE', day: 20, description: 'IKEA', descriptionDirty: 'COMPRA 1192 IKEA MATOSINHOS', key: 'IKEA', merchant: 'IKEA', months: [2], owner: 'owner' },
  { amounts: [246.4], category: 'TRAVEL', day: 11, description: 'TAP Air Portugal', descriptionDirty: 'COMPRA 1192 TAP AIR PORTUGAL LISBOA', key: 'TAP', merchant: 'TAP Air Portugal', months: [3], owner: 'owner' },
  { amounts: [55], category: 'EDUCATION', day: 7, description: 'Escola de Música', descriptionDirty: 'DD PT33018822 ESCOLA DE MUSICA 4471', key: 'MUSIC-SCHOOL', merchant: 'Escola de Música', owner: 'owner' },
  // This month's, for the AI client's proposals.
  { amounts: [45.9], category: 'GYM_AND_SPORTS', day: 1, description: 'Decathlon', descriptionDirty: 'COMPRA 1192 DECATHLON GAIA', key: 'DECATHLON', merchant: 'Decathlon', months: [0], owner: 'owner', pendingProposal: true },
  { amounts: [24.99], category: 'HOBBIES_AND_LEISURE', day: 1, description: 'Fnac', descriptionDirty: 'COMPRA 1192 FNAC NORTESHOPPING', key: 'FNAC', merchant: 'Fnac', months: [0], owner: 'owner', pendingProposal: true },
];

/** Recurring payments among the extra merchants, beside the demo's (Netflix, EDP, MEO). */
export const extraRecurring = [
  { merchant: 'Vodafone', type: 'bill' },
  { merchant: 'Fitness Hut', type: 'subscription' },
  { merchant: 'Spotify', type: 'subscription' },
] as const;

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

/** A second goal, funded by monthly contributions, about half way. */
export const holidayGoal = {
  contributions: [400, 350, 300, 350, 300],
  monthlyContributionTarget: 350,
  name: 'Holiday in the Azores',
  targetAmount: 3500,
  targetMonthsAhead: 7,
} as const;

/** The bank connections the owner made, with the accounts each one syncs. */
export const bankConnections = [
  { accountIds: [demoAccounts.current.accountId, demoAccounts.savings.accountId], aspspName: 'ActivoBank', key: 'activobank' },
  { accountIds: [demoAccounts.usd.accountId], aspspName: 'Revolut', key: 'revolut' },
] as const;

type Localized = Readonly<Record<StoreScreenshotLocale, string>>;

/**
 * Names people give their own things, per store language, keyed by the name the demo fixtures (and
 * this seed) create them with. A rerun puts the fixture names back first, so the demo's refresh
 * finds its rows, then names them for the language asked for.
 */
export const localizedNames = {
  accounts: {
    [demoAccounts.card.accountId]: { en: 'Credit card', es: 'Tarjeta de crédito', it: 'Carta di credito', 'pt-PT': 'Cartão de crédito' },
    [demoAccounts.current.accountId]: { en: 'Current account', es: 'Cuenta corriente', it: 'Conto corrente', 'pt-PT': 'Conta à ordem' },
    [demoAccounts.savings.accountId]: { en: 'Savings', es: 'Ahorros', it: 'Risparmi', 'pt-PT': 'Poupança' },
    [demoAccounts.usd.accountId]: { en: 'Revolut USD', es: 'Revolut USD', it: 'Revolut USD', 'pt-PT': 'Revolut USD' },
    [partnerAccount.accountId]: { en: "Rui's account", es: 'Cuenta de Rui', it: 'Conto di Rui', 'pt-PT': 'Conta do Rui' },
  } as Readonly<Record<string, Localized>>,
  budgets: {
    [demoBudget.name]: { en: 'Household budget', es: 'Presupuesto del hogar', it: 'Budget di casa', 'pt-PT': 'Orçamento da casa' },
  } as Readonly<Record<string, Localized>>,
  goals: {
    'Emergency fund': { en: 'Emergency fund', es: 'Fondo de emergencia', it: 'Fondo di emergenza', 'pt-PT': 'Fundo de emergência' },
    [holidayGoal.name]: { en: 'Holiday in the Azores', es: 'Vacaciones en las Azores', it: 'Vacanze alle Azzorre', 'pt-PT': 'Férias nos Açores' },
  } as Readonly<Record<string, Localized>>,
  loans: {
    [demoLoans.carLoan.name]: { en: 'Car loan', es: 'Préstamo del coche', it: 'Prestito auto', 'pt-PT': 'Crédito automóvel' },
    [demoLoans.mortgage.name]: { en: 'Mortgage', es: 'Hipoteca', it: 'Mutuo casa', 'pt-PT': 'Crédito habitação' },
  } as Readonly<Record<string, Localized>>,
  manualAssets: {
    'Family car': { en: 'Car', es: 'Coche', it: 'Auto', 'pt-PT': 'Carro' },
    'Family home': { en: 'Home', es: 'Vivienda', it: 'Casa', 'pt-PT': 'Casa' },
  } as Readonly<Record<string, Localized>>,
  merchants: {
    'Emergency Fund': { en: 'Savings', es: 'Ahorros', it: 'Risparmi', 'pt-PT': 'Poupança' },
    'Family credit card': { en: 'Credit card', es: 'Tarjeta de crédito', it: 'Carta di credito', 'pt-PT': 'Cartão de crédito' },
  } as Readonly<Record<string, Localized>>,
  portfolios: {
    'Long-term investments': { en: 'Long-term investments', es: 'Inversiones a largo plazo', it: 'Investimenti a lungo termine', 'pt-PT': 'Investimentos a longo prazo' },
    'Short-term opportunities': { en: 'Short-term savings', es: 'Ahorro a corto plazo', it: 'Risparmio a breve termine', 'pt-PT': 'Poupança a curto prazo' },
    'US growth portfolio': { en: 'US stocks', es: 'Acciones de EE. UU.', it: 'Azioni USA', 'pt-PT': 'Ações dos EUA' },
  } as Readonly<Record<string, Localized>>,
  /** The demo's English transaction descriptions; the refresh writes them again on every run. */
  transactionDescriptions: {
    'Credit card payment': { en: 'Credit card payment', es: 'Pago de la tarjeta de crédito', it: 'Pagamento carta di credito', 'pt-PT': 'Pagamento do cartão de crédito' },
    'Dinner reimbursement from Alex': { en: 'Dinner refund from Alex', es: 'Reembolso de la cena de Alex', it: 'Rimborso cena da Alex', 'pt-PT': 'Reembolso do jantar do Alex' },
    'Laptop installment': { en: 'Laptop instalment', es: 'Cuota del portátil', it: 'Rata del portatile', 'pt-PT': 'Prestação do portátil' },
    'Transfer from current account': { en: 'Transfer from current account', es: 'Transferencia de la cuenta corriente', it: 'Bonifico dal conto corrente', 'pt-PT': 'Transferência da conta à ordem' },
    'Transfer to Emergency Fund': { en: 'Transfer to savings', es: 'Transferencia a ahorros', it: 'Bonifico ai risparmi', 'pt-PT': 'Transferência para a poupança' },
    'USD card purchase': { en: 'Card purchase in USD', es: 'Compra con tarjeta en USD', it: 'Acquisto con carta in USD', 'pt-PT': 'Compra com cartão em USD' },
  } as Readonly<Record<string, Localized>>,
} as const;

export const accountLanguageFor: Readonly<Record<StoreScreenshotLocale, 'EN' | 'ES' | 'IT' | 'PT'>> = {
  en: 'EN',
  es: 'ES',
  it: 'IT',
  'pt-PT': 'PT',
};

export function isStoreScreenshotLocale(value: string): value is StoreScreenshotLocale {
  return (STORE_SCREENSHOT_LOCALES as readonly string[]).includes(value);
}
