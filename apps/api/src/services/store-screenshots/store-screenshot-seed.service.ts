import { randomUUID } from 'node:crypto';

import type { EntityManager as CoreEntityManager, RequiredEntityData } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { addMonths, subMonths } from 'date-fns';

import { DI } from '@app/database/di';
import { demoBudget } from '@app/database/seeders/demo/demo-budget';
import { demoAccounts } from '@app/database/seeders/demo/demo-fixtures';
import { upsertDemoRow as upsert } from '@app/database/seeders/demo/demo-upsert';
import { hasReferenceData } from '@app/database/seeders/ReferenceDataSeeder';
import { createSeedRandom } from '@app/database/utils/seed';
import { CURRENT_ONBOARDING_VERSION } from '@app/onboarding-version';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution } from '@entity/AccountFinancialInstitution';
import { Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { AppuserMerchantCategory, Source as MerchantCategorySource } from '@entity/AppuserMerchantCategory';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { AssistantProposal, AssistantProposalKind, AssistantProposalSource, AssistantProposalStatus } from '@entity/AssistantProposal';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { BudgetTemplateIncome } from '@entity/BudgetTemplateIncome';
import { Category } from '@entity/Category';
import { Currency } from '@entity/Currency';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ExchangeRate } from '@entity/ExchangeRate';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetPrice } from '@entity/FinancialAssetPrice';
import { FinancialBroker } from '@entity/FinancialBroker';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { Goal, GoalType } from '@entity/Goal';
import { GoalActivity, GoalActivityType } from '@entity/GoalActivity';
import { Loan } from '@entity/Loan';
import { ManualAsset } from '@entity/ManualAsset';
import { ManualAssetValuation } from '@entity/ManualAssetValuation';
import { Onboarding } from '@entity/Onboarding';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Tenant, TenantType } from '@entity/Tenant';
import { TenantStatus } from '@entity/TenantStatus';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionStatus } from '@entity/TransactionStatus';
import { TransactionType } from '@entity/TransactionType';
import { createProposal } from '@service/assistant-proposal/assistant-proposal.service';
import { betterAuthReviewUserPort } from '@service/auth/better-auth';
import { getBudgetRowSpending } from '@service/budget/spending';
import type { DemoRefreshIdentityResolution } from '@service/demo-data/demo-data-refresh-identity';
import { DemoDataRefreshService } from '@service/demo-data/demo-data-refresh.service';
import { upsertDemoHouseholdCore } from '@service/demo-data/demo-household-core';
import { ensureDemoStockPrices } from '@service/demo-data/demo-household-seed.service';
import { rebuildSampleBalances } from '@service/demo-data/sample-balances';
import portfolioSnapshotService from '@service/portfolio/portfolio-snapshot.service';
import { normalizeRecurringMerchant } from '@service/recurring/recurring-detection.utils';
import { RecurringSeriesSource, RecurringSeriesStatus, RecurringSeriesType } from '@service/recurring/recurring-types';
import type { ReviewAuthUserPort } from '@service/review-account/review-auth-user';
import { normalizeMerchantName } from '@service/transaction/merchant-normalization';
import { Recurrency } from '@utils/budget';

import {
  accountLanguageFor,
  type BankConnectionFixture,
  bankConnections,
  budgetUsage,
  EMPTY_CATEGORY_LIMIT,
  euAccountInstitutions,
  euBankConnections,
  euExtraRecurring,
  euExtraTransactionPatterns,
  euForeignAccounts,
  euHolidayGoal,
  euPartnerAccount,
  euScreenshotPersona,
  EXTRA_MONTHS,
  extraRecurring,
  type ExtraRecurringFixture,
  type ExtraTransactionPattern,
  extraTransactionPatterns,
  type ForeignAccountFixture,
  HISTORY_MONTHS,
  holidayGoal,
  type HolidayGoalFixture,
  homeValuations,
  type HouseholdNames,
  householdNames,
  type InvestmentFixture,
  investments,
  INVESTMENTS_PORTFOLIO,
  partnerAccount,
  type PartnerAccountFixture,
  ratesToEur,
  type ScreenshotPersona,
  type StoreScreenshotLocale,
  storeScreenshotPersona,
  type StoreScreenshotProfile,
} from './store-screenshot-fixtures';

/**
 * The household the App Store, Google Play, and social/ad screenshots are taken from (`pnpm
 * screenshots:seed:dev`), on a local database only. It is the demo's sample data in a regular
 * household of two people who can both sign in, with more of what a lived-in account has:
 *
 * - `profile: 'store'` (default): Ana & Rui (`ana@example.com`, `rui@example.com`), with
 *   Portuguese banks and merchants.
 * - `profile: 'eu'`: Clara & Lukas (`clara@example.com`, `lukas@example.com`), with banks and
 *   merchants found across Europe and accounts in EUR, GBP, CHF and USD.
 *
 * Either names its own things in the language asked for.
 *
 * It refuses, changing nothing, when either address belongs to an account outside this household.
 */

export interface StoreScreenshotSeedResult {
  ownerEmail: string;
  partnerEmail: string;
  tenantKey: number;
}

interface ProfileConfig {
  readonly bankConnections: readonly BankConnectionFixture[];
  readonly extraRecurring: readonly ExtraRecurringFixture[];
  readonly extraTransactionPatterns: readonly ExtraTransactionPattern[];
  readonly foreignAccounts: readonly ForeignAccountFixture[];
  readonly holidayGoal: HolidayGoalFixture;
  readonly idPrefix: string;
  readonly names: HouseholdNames;
  readonly partnerAccount: PartnerAccountFixture;
  readonly persona: ScreenshotPersona;
  readonly profile: StoreScreenshotProfile;
}

export class StoreScreenshotSeedRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoreScreenshotSeedRefusedError';
  }
}

export async function seedStoreScreenshots(options: {
  asOfDate?: Date;
  auth?: ReviewAuthUserPort;
  em?: EntityManager;
  locale: StoreScreenshotLocale;
  password: string;
  profile?: StoreScreenshotProfile;
}): Promise<StoreScreenshotSeedResult> {
  const em = options.em ?? DI.em;
  const auth = options.auth ?? betterAuthReviewUserPort;
  const asOfDate = options.asOfDate ?? new Date();
  const config = getProfileConfig(options.profile ?? 'store');
  const { persona } = config;

  if (!(await hasReferenceData(em))) {
    throw new StoreScreenshotSeedRefusedError('The database has no reference data. Run the migrations first (`pnpm migrate:dev`).');
  }
  await assertOwnHousehold(em.fork(), persona);

  const owner = persona.owner;
  const partner = persona.partner;
  const ids = await em.transactional(async (tx) => {
    const ownerUser = await ensureAppuser(tx, owner, persona.primaryCurrency, asOfDate);
    const partnerUser = await ensureAppuser(tx, partner, persona.primaryCurrency, asOfDate);
    const tenant = await ensureTenant(tx, ownerUser, persona);
    await ensureMembership(tx, ownerUser, tenant, HouseholdRole.OWNER);
    await ensureMembership(tx, partnerUser, tenant, HouseholdRole.ADMIN);
    await restoreFixtureNames(tx, tenant, config.names);
    await upsertDemoHouseholdCore(tx, ownerUser, tenant);
    // A local stack seldom has market data: price the sample stocks the way the demo does.
    await ensureDemoStockPrices(tx, asOfDate);
    await ensureRates(tx, asOfDate);
    await tx.flush();
    return {
      ownerKey: ownerUser.appuserKey,
      ownerUserId: ownerUser.externalUserId,
      partnerKey: partnerUser.appuserKey,
      partnerUserId: partnerUser.externalUserId,
      tenantKey: tenant.tenantKey,
    };
  });

  await new DemoDataRefreshService({
    em,
    portfolioInternalIdPrefix: `${config.idPrefix}-${ids.tenantKey}-PORTFOLIO-INTERNAL-`,
    resolveIdentity: (refreshEm) => resolveIdentity(refreshEm, ids.ownerKey, ids.tenantKey),
    withCompanion: false,
  }).refresh({ asOfDate });

  await em.transactional(async (tx) => {
    const ownerUser = await tx.findOneOrFail(Appuser, { appuserKey: ids.ownerKey }, { filters: false });
    const partnerUser = await tx.findOneOrFail(Appuser, { appuserKey: ids.partnerKey }, { filters: false });
    const tenant = await tx.findOneOrFail(Tenant, { tenantKey: ids.tenantKey }, { filters: false });
    const context = { asOfDate, config, ownerUser, partnerUser, tenant };
    await addLivedInExtras(tx, context);
    await addInvestments(tx, context);
    await addHomeValuations(tx, context);
    await applyNames(tx, tenant, config, options.locale);
    const language = SupportedLanguages[accountLanguageFor[options.locale]];
    for (const person of [ownerUser, partnerUser]) person.language = language;
    await tx.flush();
  });
  await rebuildPortfolioHistory(em.fork(), ids.tenantKey, asOfDate);
  await tuneBudgetLimits(em, { ownerKey: ids.ownerKey, tenantKey: ids.tenantKey }, asOfDate);

  // Last, so a run that failed earlier leaves no way in.
  for (const [person, id] of [[owner, ids.ownerUserId], [partner, ids.partnerUserId]] as const) {
    const existing = await auth.findUserById(id);
    await auth.ensureUser({
      email: person.email,
      id,
      name: `${person.firstName} ${person.lastName}`,
      // Kept on a rerun, so a signed-in simulator stays signed in.
      ...(existing?.hasPassword ? {} : { password: options.password }),
    });
  }

  return { ownerEmail: owner.email, partnerEmail: partner.email, tenantKey: ids.tenantKey };
}

function getProfileConfig(profile: StoreScreenshotProfile): ProfileConfig {
  if (profile === 'eu') {
    return {
      bankConnections: euBankConnections,
      extraRecurring: euExtraRecurring,
      extraTransactionPatterns: euExtraTransactionPatterns,
      foreignAccounts: euForeignAccounts,
      holidayGoal: euHolidayGoal,
      idPrefix: 'STORE-SHOTS-EU',
      names: householdNames.eu,
      partnerAccount: euPartnerAccount,
      persona: euScreenshotPersona,
      profile,
    };
  }
  return {
    bankConnections,
    extraRecurring,
    extraTransactionPatterns,
    foreignAccounts: [],
    holidayGoal,
    idPrefix: 'STORE-SHOTS',
    names: householdNames.store,
    partnerAccount,
    persona: storeScreenshotPersona,
    profile,
  };
}

/** Refuses when either address is already an account outside the screenshot household. */
async function assertOwnHousehold(em: EntityManager, persona: ScreenshotPersona): Promise<void> {
  for (const person of [persona.owner, persona.partner]) {
    const appuser = await em.findOne(Appuser, { emailAddress: person.email }, { filters: false });
    if (!appuser) continue;
    const memberships = await em.find(
      AppuserTenant,
      { appuserKey: appuser, deletedAt: null, recordActive: true },
      { filters: false, populate: ['tenantKey'] },
    );
    const ours = memberships.length === 1 && memberships[0]?.tenantKey.name === persona.householdName;
    if (appuser.accountType !== AppuserAccountType.REGULAR || !ours) {
      throw new StoreScreenshotSeedRefusedError(`${person.email} belongs to an account outside the screenshot household; it was left alone.`);
    }
  }
}

async function ensureAppuser(
  em: EntityManager,
  person: { email: string; firstName: string; lastName: string },
  primaryCurrency: string,
  now: Date,
): Promise<Appuser> {
  const profile = {
    accountType: AppuserAccountType.REGULAR,
    emailAddress: person.email,
    firstName: person.firstName,
    lastName: person.lastName,
    onboarding: await em.find(Onboarding, {}),
    onboardingCompletedVersion: CURRENT_ONBOARDING_VERSION,
  };
  const existing = await em.findOne(Appuser, { emailAddress: person.email }, { filters: false });
  if (existing) {
    em.assign(existing, { ...profile, onboardingCompletedAt: existing.onboardingCompletedAt ?? now });
    return existing;
  }
  const currency = await em.findOneOrFail(Currency, { code: primaryCurrency });
  const created = em.create(
    Appuser,
    {
      ...profile,
      currencyKey: currency,
      emailAuthenticated: now,
      externalUserId: randomUUID(),
      marketingOptOut: now,
      onboardingCompletedAt: now,
      recordActive: true,
    },
    { partial: true },
  );
  await em.flush();
  return created;
}

async function ensureMembership(em: EntityManager, appuser: Appuser, tenant: Tenant, role: HouseholdRole): Promise<void> {
  const link = await em.findOne(AppuserTenant, { appuserKey: appuser, deletedAt: null, tenantKey: tenant }, { filters: false });
  if (link) {
    em.assign(link, { recordActive: true, role });
    return;
  }
  em.create(AppuserTenant, { appuserKey: appuser, recordActive: true, role, tenantKey: tenant }, { partial: true });
  await em.flush();
}

async function ensureTenant(em: EntityManager, owner: Appuser, persona: ScreenshotPersona): Promise<Tenant> {
  const existing = await em.findOne(
    Tenant,
    { deletedAt: null, name: persona.householdName, ownerAppuserKey: owner, tenantType: TenantType.REGULAR },
    { filters: false },
  );
  if (existing) return existing;
  const activeStatus = await em.getRepository(TenantStatus).getActiveStatus();
  if (!activeStatus) throw new StoreScreenshotSeedRefusedError("The 'active' tenant status is missing from the reference data.");
  const tenant = em.create(
    Tenant,
    { name: persona.householdName, ownerAppuserKey: owner, tenantType: TenantType.REGULAR, tentantStatusKey: activeStatus },
    { partial: true },
  );
  await em.flush();
  return tenant;
}

async function resolveIdentity(em: CoreEntityManager, appuserKey: number, tenantKey: number): Promise<DemoRefreshIdentityResolution> {
  const appuser = await em.findOneOrFail(Appuser, { appuserKey }, { filters: false });
  const tenant = await em.findOneOrFail(Tenant, { tenantKey }, { filters: false });
  const appuserTenant = await em.findOneOrFail(
    AppuserTenant,
    { appuserKey: appuser, deletedAt: null, recordActive: true, tenantKey: tenant },
    { filters: false },
  );
  return { appuser, appuserTenant, status: 'found', tenant };
}

// ---------------------------------------------------------------------------------------------
// Names in the store language

type NamedEntity = typeof Budget | typeof Goal | typeof Loan | typeof ManualAsset | typeof Portfolio;

async function applyNames(em: EntityManager, tenant: Tenant, config: ProfileConfig, locale: StoreScreenshotLocale): Promise<void> {
  const { names } = config;
  for (const [entity, entries] of namedEntities(names)) {
    for (const [fixture, localized] of Object.entries(entries)) {
      const rows = await em.find(entity as typeof Goal, { name: fixture, tenantKey: tenant }, { filters: false });
      for (const row of rows) row.name = localized[locale];
    }
  }
  for (const [fixture, localized] of Object.entries(names.merchants)) await renameMerchantRow(em, tenant, fixture, localized[locale]);
  for (const [fixture, localized] of Object.entries(names.recurringSeries)) await renameSeries(em, tenant, fixture, localized[locale]);

  const accounts = await em.find(Account, { accountId: { $in: Object.keys(names.accounts) }, tenantKey: tenant }, { filters: false });
  for (const account of accounts) {
    if (!account.accountId) continue;
    const localized = names.accounts[account.accountId];
    if (localized) account.accountName = localized[locale];
    const institutionName = config.profile === 'eu' ? euAccountInstitutions[account.accountId] : undefined;
    const institution = institutionName ? await em.findOne(AccountFinancialInstitution, { name: institutionName }) : null;
    if (institution) account.accountFinancialInstitutionKey = institution;
  }

  const transactions = await em.find(
    Transaction,
    { description: { $in: Object.keys(names.transactionDescriptions) }, tenantKey: tenant },
    { filters: false },
  );
  for (const transaction of transactions) {
    const localized = transaction.description ? names.transactionDescriptions[transaction.description] : undefined;
    if (localized) transaction.description = localized[locale];
  }
}

function namedEntities(names: HouseholdNames): readonly [NamedEntity, HouseholdNames['goals']][] {
  return [
    [Budget, names.budgets],
    [Goal, names.goals],
    [Loan, names.loans],
    [ManualAsset, names.manualAssets],
    [Portfolio, names.portfolios],
  ];
}

async function renameSeries(em: EntityManager, tenant: Tenant, fromName: string, toName: string): Promise<void> {
  const rows = await em.find(RecurringSeries, { displayName: fromName, tenantKey: tenant }, { filters: false });
  for (const row of rows) {
    row.displayName = toName;
    row.merchantDisplayName = toName;
    row.normalizedMerchantKey = normalizeRecurringMerchant(toName);
  }
}

/** Renames a merchant row without colliding when the target merchant already exists in the household. */
async function renameMerchantRow(em: EntityManager, tenant: Tenant, fromName: string, toName: string): Promise<void> {
  if (fromName === toName) return;
  const fromRows = await em.find(TransactionMerchant, { name: fromName, tenantKey: tenant }, { filters: false });
  if (fromRows.length === 0) return;
  const targetNormalized = normalizeMerchantName(toName);
  const existingTarget = await em.findOne(
    TransactionMerchant,
    { name: toName, normalizedName: targetNormalized, tenantKey: tenant },
    { filters: false },
  );
  for (const row of fromRows) {
    if (existingTarget && existingTarget.transactionMerchantKey !== row.transactionMerchantKey) {
      const linked = await em.find(Transaction, { tenantKey: tenant, transactionMerchantKey: row }, { filters: false });
      for (const transaction of linked) transaction.transactionMerchantKey = existingTarget;
    } else {
      row.name = toName;
      row.normalizedName = targetNormalized;
    }
  }
}

/** Every localized name back to its fixture name, so the demo's refresh finds its rows by name. */
async function restoreFixtureNames(em: EntityManager, tenant: Tenant, names: HouseholdNames): Promise<void> {
  const others = (fixture: string, localized: HouseholdNames['goals'][string]) =>
    [...new Set(Object.values(localized))].filter((name) => name !== fixture);
  for (const [entity, entries] of namedEntities(names)) {
    for (const [fixture, localized] of Object.entries(entries)) {
      const rows = await em.find(entity as typeof Goal, { name: { $in: others(fixture, localized) }, tenantKey: tenant }, { filters: false });
      for (const row of rows) row.name = fixture;
    }
  }
  for (const [fixture, localized] of Object.entries(names.merchants)) {
    for (const name of others(fixture, localized)) await renameMerchantRow(em, tenant, name, fixture);
  }
  for (const [fixture, localized] of Object.entries(names.recurringSeries)) {
    for (const name of others(fixture, localized)) await renameSeries(em, tenant, name, fixture);
  }
  const fixtureAccountNames: Record<string, string> = Object.fromEntries(
    Object.values(demoAccounts).map((account) => [account.accountId, account.accountName]),
  );
  const accounts = await em.find(Account, { accountId: { $in: Object.keys(fixtureAccountNames) }, tenantKey: tenant }, { filters: false });
  for (const account of accounts) {
    const fixture = account.accountId ? fixtureAccountNames[account.accountId] : undefined;
    if (fixture) account.accountName = fixture;
  }
  await em.flush();
}

// ---------------------------------------------------------------------------------------------
// The lived-in extras

interface ExtrasContext {
  asOfDate: Date;
  config: ProfileConfig;
  ownerUser: Appuser;
  partnerUser: Appuser;
  tenant: Tenant;
}

async function addLivedInExtras(em: EntityManager, context: ExtrasContext): Promise<void> {
  const { config, ownerUser, tenant } = context;
  const ownerName = `${config.persona.owner.firstName} ${config.persona.owner.lastName}`;
  const ownerAccounts = await em.find(Account, { accountOwnerAppuserKey: ownerUser, deletedAt: null, tenantKey: tenant }, { filters: false });
  for (const account of ownerAccounts) account.holderName = ownerName;

  const partnerAcc = await ensurePartnerAccount(em, context);
  const foreignAccs = await ensureForeignAccounts(em, context);
  const ownerCurrent = await em.findOneOrFail(
    Account,
    { accountId: demoAccounts.current.accountId, accountOwnerAppuserKey: ownerUser, tenantKey: tenant },
    { filters: false },
  );
  // Owner's current account and its balance; the refresh keeps it, the extras change the history.
  const ownerCurrentBalance = demoAccounts.current.balance;

  const transactions = await upsertExtraTransactions(em, context, { owner: ownerCurrent, partner: partnerAcc });
  const allAccounts = [...ownerAccounts, ...foreignAccs, partnerAcc];
  await startHistory(em, context.asOfDate, allAccounts);
  await rebuildSampleBalances(em, ownerCurrent, { appuserCurrencyBalance: ownerCurrentBalance, balance: ownerCurrentBalance });
  await rebuildSampleBalances(em, partnerAcc, { appuserCurrencyBalance: config.partnerAccount.balance, balance: config.partnerAccount.balance });

  await upsertExtraRecurring(em, context, transactions);
  await upsertHolidayGoal(em, context);
  await upsertBankConnections(em, context, allAccounts);
  await em.flush();
  await ensureBudgetRows(em, context, [...ownerAccounts, partnerAcc]);
  await em.flush();
  await categorizeDemoLeftovers(em, context);
  await proposeChanges(em, context, transactions);

  // Synced a little while ago, like a bank connection on a schedule.
  const syncedAt = new Date(Math.min(Date.now(), context.asOfDate.getTime()) - 2 * 60 * 60 * 1000);
  for (const account of allAccounts) {
    account.refreshedAt = syncedAt;
    account.transactionsRefreshedAt = syncedAt;
  }
  // Nothing waits in the review queue, so home shows a finished setup rather than its checklist.
  const unreviewed = await em.find(Transaction, { reviewed: false, tenantKey: tenant }, { filters: false });
  for (const transaction of unreviewed) transaction.reviewed = true;
}

/** Every account opened over a year ago, holding what its first transaction starts from. */
async function addHomeValuations(em: EntityManager, { asOfDate, tenant }: ExtrasContext): Promise<void> {
  const names = ['Family home', ...Object.values(householdNames.store.manualAssets['Family home'] ?? {})];
  const home = await em.findOneOrFail(ManualAsset, { name: { $in: names }, tenantKey: tenant }, { filters: false });
  for (const { monthsAgo, value } of homeValuations) {
    const valuationDate = new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth() - monthsAgo, 1));
    await upsert(
      em,
      ManualAssetValuation,
      { manualAssetKey: home, tenantKey: tenant, valuationDate },
      { manualAssetKey: home, tenantKey: tenant, valuationDate, value },
    );
  }
}

async function ensureRates(em: EntityManager, asOfDate: Date): Promise<void> {
  const eur = await em.findOneOrFail(Currency, { code: 'EUR' });
  const from = subMonths(asOfDate, HISTORY_MONTHS + 1);
  from.setUTCHours(0, 0, 0, 0);
  for (const [code, rate] of Object.entries(ratesToEur)) {
    const currency = await em.findOneOrFail(Currency, { code });
    const stored = await em.find(ExchangeRate, { date: { $gte: from }, fromCurrency: currency, toCurrency: eur });
    const known = new Set(stored.map((row) => new Date(row.date).toISOString().slice(0, 10)));
    for (const day = new Date(from); day <= asOfDate; day.setUTCDate(day.getUTCDate() + 1)) {
      if (known.has(day.toISOString().slice(0, 10))) continue;
      em.create(ExchangeRate, { date: new Date(day), fromCurrency: currency, rate, toCurrency: eur }, { partial: true });
    }
  }
}

async function startHistory(em: EntityManager, asOfDate: Date, accounts: Account[]): Promise<void> {
  const openedAt = subMonths(asOfDate, HISTORY_MONTHS);
  for (const account of accounts) {
    account.createdAt = openedAt;
    account.openingBalance ??= 0;
    account.openingBalanceDate = openedAt;
    await rebuildSampleBalances(em, account);
  }
}

/** A made-up year of prices for one investment, ending on the seed day; stored prices win. */
async function ensurePrices(em: EntityManager, asset: FinancialAsset, fixture: InvestmentFixture, asOfDate: Date): Promise<Map<string, number>> {
  const stored = await em.find(FinancialAssetPrice, { financialAssetKey: asset }, { orderBy: { date: 'asc' } });
  const prices = new Map(stored.map((row) => [new Date(row.date).toISOString().slice(0, 10), row.price]));
  const random = createSeedRandom(`store-screenshots:${fixture.symbol}`);
  let price = fixture.startPrice;
  const day = subMonths(asOfDate, HISTORY_MONTHS + 1);
  day.setUTCHours(0, 0, 0, 0);
  for (; day <= asOfDate; day.setUTCDate(day.getUTCDate() + 1)) {
    const key = day.toISOString().slice(0, 10);
    price *= 1 + fixture.dailyDrift + (random() - 0.5) * fixture.dailySwing;
    if (prices.has(key)) continue;
    const rounded = Math.round(price * 100) / 100;
    prices.set(key, rounded);
    em.create(
      FinancialAssetPrice,
      { date: new Date(day), financialAssetKey: asset, price: rounded, volume: 100_000 + Math.floor(random() * 400_000) },
      { partial: true },
    );
  }
  return prices;
}

/** Purchases, each paid for by a deposit of the same day, in the long-term portfolio. */
async function addInvestments(em: EntityManager, { asOfDate, config, ownerUser, tenant }: ExtrasContext): Promise<void> {
  const portfolios = await em.find(Portfolio, { tenantKey: tenant }, { filters: false });
  for (const portfolio of portfolios) {
    // The demo describes them in English only.
    portfolio.description = undefined;
  }
  const portfolio = portfolios.find(({ name }) => name === INVESTMENTS_PORTFOLIO);
  if (!portfolio) throw new Error(`${INVESTMENTS_PORTFOLIO} is missing`);
  const [broker, buy, deposit, cash, currency] = await Promise.all([
    em.findOneOrFail(FinancialBroker, { name: 'degiro' }),
    em.findOneOrFail(FinancialTransactionType, { name: 'BUY' }),
    em.findOneOrFail(FinancialTransactionType, { name: 'DEPOSIT' }),
    em.findOneOrFail(FinancialAsset, { symbol: 'CURRENCY_EUR' }),
    em.findOneOrFail(Currency, { code: 'EUR' }),
  ]);
  const record = async (key: string, date: Date, type: FinancialTransactionType, asset: FinancialAsset, quantity: number, amount: number) => {
    const externalTransactionId = `${config.idPrefix}-INVEST-${key}`;
    const payload = {
      appuserCurrencyExchangeRate: 1,
      appuserKey: ownerUser,
      appuserSettlementAmount: amount,
      appuserUnitAmount: amount / quantity,
      deletedAt: null,
      externalTransactionId,
      feeAmount: 0,
      feeCurrencyKey: currency,
      financialAssetKey: asset,
      financialBrokerKey: broker,
      financialTransactionTypeKey: type,
      internalTransactionId: `${externalTransactionId}-${tenant.tenantKey}`,
      portfolioKey: portfolio,
      quantity,
      settlementAmount: amount,
      settlementCurrencyKey: currency,
      settlementUnitAmount: amount / quantity,
      tenantKey: tenant,
      transactionDate: date,
    };
    await upsert(em, FinancialTransaction, { externalTransactionId, portfolioKey: portfolio, tenantKey: tenant }, payload);
  };

  for (const fixture of investments) {
    const asset = await em.findOneOrFail(FinancialAsset, { symbol: fixture.symbol });
    // The reference data lists European assets without their currency; these three trade in euros.
    asset.currencyKey ??= currency;
    const prices = await ensurePrices(em, asset, fixture, asOfDate);
    for (let monthsAgo = HISTORY_MONTHS - 1; monthsAgo >= 0; monthsAgo -= 1) {
      const quantity = monthsAgo === HISTORY_MONTHS - 1 ? fixture.firstQuantity : fixture.monthlyQuantity;
      const date = patternDate(asOfDate, monthsAgo, 5);
      if (quantity === 0 || !date) continue;
      const price = prices.get(date.toISOString().slice(0, 10));
      if (price === undefined) throw new Error(`No price for ${fixture.symbol} on ${date.toISOString()}`);
      const amount = Math.round(price * quantity * 100) / 100;
      await record(`${fixture.key}-DEPOSIT-M${monthsAgo}`, date, deposit, cash, 1, amount);
      await record(`${fixture.key}-BUY-M${monthsAgo}`, date, buy, asset, quantity, amount);
    }
  }
  await em.flush();
}

async function ensurePartnerAccount(em: EntityManager, { config, partnerUser, tenant }: ExtrasContext): Promise<Account> {
  const fixture = config.partnerAccount;
  const [currency, institution] = await Promise.all([
    em.findOneOrFail(Currency, { code: config.persona.primaryCurrency }),
    em.findOne(AccountFinancialInstitution, { name: fixture.institutionName }),
  ]);
  const defaultName = config.names.accounts[fixture.accountId]?.en ?? fixture.accountId;
  return upsert(
    em,
    Account,
    { accountId: fixture.accountId, accountOwnerAppuserKey: partnerUser, tenantKey: tenant },
    {
      accountFinancialInstitutionKey: institution ?? undefined,
      accountId: fixture.accountId,
      accountName: defaultName,
      accountNumber: fixture.accountNumber,
      accountOwnerAppuserKey: partnerUser,
      appuserCurrencyBalance: fixture.balance,
      balance: fixture.balance,
      currencyKey: currency,
      deletedAt: null,
      holderName: `${config.persona.partner.firstName} ${config.persona.partner.lastName}`,
      tenantKey: tenant,
    },
  );
}

/**
 * Values every portfolio for each day it has had, and counts it from the first of those days: before
 * it, the net worth history would call its months incomplete.
 */
async function rebuildPortfolioHistory(em: EntityManager, tenantKey: number, asOfDate: Date): Promise<void> {
  const portfolios = await em.find(Portfolio, { deletedAt: null, tenantKey: { tenantKey } }, { filters: false });
  for (const portfolio of portfolios) {
    await portfolioSnapshotService.backfillSnapshotsForPortfolio(portfolio.portfolioKey, undefined, asOfDate, em);
    const first = await em.findOne(PortfolioSnapshot, { portfolioKey: portfolio }, { filters: false, orderBy: { snapshotDate: 'asc' } });
    if (first) await em.nativeUpdate(Portfolio, { portfolioKey: portfolio.portfolioKey }, { createdAt: new Date(first.snapshotDate) }, { filters: false });
  }
}

/** Creates pan-European multi-currency accounts (GBP, CHF) with exact FX rates and a clean transaction chain. */
interface ExtraTransaction {
  pattern: ExtraTransactionPattern;
  transaction: Transaction;
}

async function ensureForeignAccounts(em: EntityManager, { asOfDate, config, ownerUser, tenant }: ExtrasContext): Promise<Account[]> {
  if (config.foreignAccounts.length === 0) return [];
  const [booked, deposit, payment] = await Promise.all([
    em.findOneOrFail(TransactionStatus, { name: 'BOOKED' }),
    em.findOneOrFail(TransactionType, { name: 'DEPOSIT' }),
    em.findOneOrFail(TransactionType, { name: 'PAYMENT' }),
  ]);
  const created: Account[] = [];

  for (const fixture of config.foreignAccounts) {
    const [currency, institution] = await Promise.all([
      em.findOneOrFail(Currency, { code: fixture.currencyCode }),
      em.findOne(AccountFinancialInstitution, { name: fixture.institutionName }),
    ]);
    const eurBalance = Math.round(fixture.balance * fixture.rateToEur * 100) / 100;
    const account = await upsert(
      em,
      Account,
      { accountId: fixture.accountId, accountOwnerAppuserKey: ownerUser, tenantKey: tenant },
      {
        accountFinancialInstitutionKey: institution ?? undefined,
        accountId: fixture.accountId,
        accountName: fixture.accountName,
        accountNumber: fixture.accountNumber,
        accountOwnerAppuserKey: ownerUser,
        appuserCurrencyBalance: eurBalance,
        balance: fixture.balance,
        currencyKey: currency,
        deletedAt: null,
        fxStatus: FxStatus.EXACT,
        holderName: `${config.persona.owner.firstName} ${config.persona.owner.lastName}`,
        tenantKey: tenant,
      },
    );

    const txDate = patternDate(asOfDate, 0, fixture.sampleTransaction.day) ?? patternDate(asOfDate, 1, fixture.sampleTransaction.day);
    if (txDate) {
      const merchant = await ensureMerchant(em, tenant, fixture.sampleTransaction.merchant);
      const category = await em.findOneOrFail(Category, { isSystemCategory: true, name: fixture.sampleTransaction.category, tenantKey: null });
      const signed = fixture.sampleTransaction.amount;
      const appuserSigned = Math.round(signed * fixture.rateToEur * 100) / 100;
      const externalTransactionId = `${config.idPrefix}-${fixture.sampleTransaction.key}`;
      const transaction = await upsert(
        em,
        Transaction,
        { accountKey: account, externalTransactionId, tenantKey: tenant },
        {
          accountKey: account,
          appuserCurrencyExchangeRate: fixture.rateToEur,
          appuserCurrencyKey: ownerUser.currencyKey,
          appuserKey: ownerUser,
          appuserSettlementAmount: appuserSigned,
          deletedAt: null,
          description: fixture.sampleTransaction.description,
          descriptionDirty: fixture.sampleTransaction.descriptionDirty,
          externalTransactionId,
          fxStatus: FxStatus.EXACT,
          internalTransactionId: `${externalTransactionId}-${tenant.tenantKey}-INTERNAL`,
          originalAmount: signed,
          originalCurrencyKey: currency,
          processed: true,
          reviewed: true,
          settlementAmount: signed,
          settlementCurrencyKey: currency,
          tenantKey: tenant,
          transactionDate: txDate,
          transactionMerchantKey: merchant,
          transactionStatusKey: booked,
          transactionTypeKey: signed > 0 ? deposit : payment,
        },
      );
      await em.flush();
      await upsert(
        em,
        AppuserTransactionCategory,
        { appuserKey: ownerUser, transactionKey: transaction },
        { appuserKey: ownerUser, categoryKey: category, deletedAt: null, source: Source.USER, transactionKey: transaction },
      );
    }

    await rebuildSampleBalances(em, account, { appuserCurrencyBalance: eurBalance, balance: fixture.balance });
    created.push(account);
  }
  return created;
}

async function ensureMerchant(em: EntityManager, tenant: Tenant, name: string): Promise<TransactionMerchant> {
  const normalizedName = normalizeMerchantName(name);
  const existing = await em.findOne(TransactionMerchant, { name, normalizedName, tenantKey: tenant }, { filters: false });
  if (existing) return existing;
  return em.create(TransactionMerchant, { name, normalizedName, tenantKey: tenant } as RequiredEntityData<TransactionMerchant>);
}

/** The UTC noon of `day` in the month `monthOffset` months before `asOfDate`'s, or null when it is still ahead. */
function patternDate(asOfDate: Date, monthOffset: number, day: number): Date | null {
  const date = new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth() - monthOffset, day, 12));
  return date.getTime() > asOfDate.getTime() ? null : date;
}

async function upsertBankConnections(em: EntityManager, { asOfDate, config, ownerUser, tenant }: ExtrasContext, accounts: Account[]): Promise<void> {
  for (const fixture of config.bankConnections) {
    const state = `${config.idPrefix.toLowerCase()}-${tenant.tenantKey}-${fixture.key}`;
    const connection = await upsert(
      em,
      EnableBankingConnection,
      { appuserKey: ownerUser, state, tenantKey: tenant },
      {
        accessValidUntil: addMonths(asOfDate, 5),
        appuserKey: ownerUser,
        aspspCountry: fixture.aspspCountry,
        aspspName: fixture.aspspName,
        deletedAt: null,
        lastSyncAttemptAt: asOfDate,
        state,
        status: EnableBankingConnectionStatus.LINKED,
        tenantKey: tenant,
      },
    );
    for (const account of accounts) {
      if (account.accountId && fixture.accountIds.includes(account.accountId)) {
        account.enableBankingConnectionKey = connection;
      }
    }
  }
}

async function upsertExtraRecurring(em: EntityManager, { asOfDate, config, tenant }: ExtrasContext, extras: ExtraTransaction[]): Promise<void> {
  for (const fixture of config.extraRecurring) {
    const matches = extras
      .filter(({ pattern }) => pattern.merchant === fixture.merchant)
      .map(({ transaction }) => transaction)
      .sort((left, right) => (left.transactionDate?.getTime() ?? 0) - (right.transactionDate?.getTime() ?? 0));
    const first = matches.at(0);
    const last = matches.at(-1);
    if (!first?.transactionDate || !last?.transactionDate) continue;
    let nextExpectedAt = addMonths(last.transactionDate, 1);
    while (nextExpectedAt <= asOfDate) nextExpectedAt = addMonths(nextExpectedAt, 1);
    const amount = Math.abs(last.settlementAmount ?? 0);
    const series = await upsert(
      em,
      RecurringSeries,
      { displayName: fixture.merchant, tenantKey: tenant },
      {
        accountKey: last.accountKey,
        appuserKey: last.appuserKey,
        currencyKey: last.settlementCurrencyKey,
        displayName: fixture.merchant,
        expectedAmount: amount,
        firstSeenAt: first.transactionDate,
        lastAmount: amount,
        lastSeenAt: last.transactionDate,
        merchantDisplayName: fixture.merchant,
        nextExpectedAt,
        normalizedMerchantKey: normalizeRecurringMerchant(fixture.merchant),
        occurrenceCount: matches.length,
        source: RecurringSeriesSource.user_created,
        status: RecurringSeriesStatus.confirmed,
        tenantKey: tenant,
        type: RecurringSeriesType[fixture.type],
      },
    );
    for (const transaction of matches) {
      await upsert(
        em,
        RecurringOccurrence,
        { recurringSeriesKey: series, transactionKey: transaction },
        {
          amount: Math.abs(transaction.settlementAmount ?? 0),
          currencyKey: transaction.settlementCurrencyKey,
          occurrenceDate: transaction.transactionDate ?? first.transactionDate,
          recurringSeriesKey: series,
          transactionKey: transaction,
        },
      );
    }
  }
}

async function upsertExtraTransactions(
  em: EntityManager,
  { asOfDate, config, tenant }: ExtrasContext,
  accounts: { owner: Account; partner: Account },
): Promise<ExtraTransaction[]> {
  const [booked, deposit, payment, transferOut] = await Promise.all([
    em.findOneOrFail(TransactionStatus, { name: 'BOOKED' }),
    em.findOneOrFail(TransactionType, { name: 'DEPOSIT' }),
    em.findOneOrFail(TransactionType, { name: 'PAYMENT' }),
    em.findOneOrFail(TransactionType, { name: 'TRANSFER_OUT' }),
  ]);
  const results: ExtraTransaction[] = [];
  for (const pattern of config.extraTransactionPatterns) {
    const account = accounts[pattern.owner];
    const appuser = account.accountOwnerAppuserKey;
    if (!appuser) throw new Error(`Account ${account.accountId ?? ''} has no owner`);
    const merchant = await ensureMerchant(em, tenant, pattern.merchant);
    const category = await em.findOneOrFail(Category, { isSystemCategory: true, name: pattern.category, tenantKey: null });
    for (let monthOffset = 0; monthOffset <= EXTRA_MONTHS; monthOffset += 1) {
      if (pattern.months && !pattern.months.includes(monthOffset)) continue;
      const transactionDate = patternDate(asOfDate, monthOffset, pattern.day);
      if (!transactionDate) continue;
      const amount = pattern.amounts[monthOffset % pattern.amounts.length] ?? 0;
      const signed = pattern.category === 'SALARY' ? amount : -amount;
      const externalTransactionId = `${config.idPrefix}-${pattern.key}-M${monthOffset}`;
      const transaction = await upsert(
        em,
        Transaction,
        { accountKey: account, externalTransactionId, tenantKey: tenant },
        {
          accountKey: account,
          appuserCurrencyExchangeRate: 1,
          appuserCurrencyKey: appuser.currencyKey,
          appuserKey: appuser,
          appuserSettlementAmount: signed,
          attributedToShared: Boolean(pattern.shared),
          deletedAt: null,
          description: pattern.description,
          descriptionDirty: pattern.descriptionDirty,
          externalTransactionId,
          internalTransactionId: `${externalTransactionId}-${tenant.tenantKey}-INTERNAL`,
          originalAmount: signed,
          originalCurrencyKey: account.currencyKey,
          processed: true,
          reviewed: true,
          settlementAmount: signed,
          settlementCurrencyKey: account.currencyKey,
          tenantKey: tenant,
          transactionDate,
          transactionMerchantKey: merchant,
          transactionStatusKey: booked,
          transactionTypeKey: pattern.ownTransfer ? transferOut : signed > 0 ? deposit : payment,
        },
      );
      await em.flush();
      if (!pattern.pendingProposal && !pattern.ownTransfer) {
        await upsert(
          em,
          AppuserTransactionCategory,
          { appuserKey: appuser, transactionKey: transaction },
          { appuserKey: appuser, categoryKey: category, deletedAt: null, source: Source.USER, transactionKey: transaction },
        );
        await upsert(
          em,
          AppuserMerchantCategory,
          { appuserKey: appuser, transactionMerchantKey: merchant },
          { appuserKey: appuser, categoryKey: category, source: MerchantCategorySource.USER, transactionMerchantKey: merchant },
        );
      }
      results.push({ pattern, transaction });
    }
  }
  await em.flush();
  return results;
}

async function upsertHolidayGoal(em: EntityManager, { asOfDate, config, ownerUser, tenant }: ExtrasContext): Promise<void> {
  const goalFixture = config.holidayGoal;
  const goal = await upsert(
    em,
    Goal,
    { appuserKey: ownerUser, name: goalFixture.name, tenantKey: tenant },
    {
      appuserKey: ownerUser,
      currencyKey: ownerUser.currencyKey,
      description: null,
      monthlyContributionTarget: goalFixture.monthlyContributionTarget,
      name: goalFixture.name,
      priority: 1,
      targetAmount: goalFixture.targetAmount,
      targetDate: addMonths(asOfDate, goalFixture.targetMonthsAhead),
      tenantKey: tenant,
      type: GoalType.SAVE_UP,
    },
  );
  for (const [index, amount] of goalFixture.contributions.entries()) {
    const note = `${config.idPrefix}-HOLIDAY-${index}`;
    await upsert(
      em,
      GoalActivity,
      { goalKey: goal, note, tenantKey: tenant },
      {
        amount,
        appuserKey: ownerUser,
        createdByAppuserKey: ownerUser,
        currencyKey: ownerUser.currencyKey,
        goalKey: goal,
        note,
        occurredAt: new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth() - index, 1, 9)),
        tenantKey: tenant,
        type: GoalActivityType.ASSIGNED,
      },
    );
  }
}

/** This month's row for every budgeted category, over every account; `tuneBudgetLimits` sets the limits. */
async function ensureBudgetRows(em: EntityManager, { asOfDate, config, ownerUser, tenant }: ExtrasContext, accounts: Account[]): Promise<void> {
  const budget = await em.findOneOrFail(Budget, { appuserKey: ownerUser, deletedAt: null, name: demoBudget.name, tenantKey: tenant }, { filters: false });
  const year = asOfDate.getUTCFullYear();
  const month = asOfDate.getUTCMonth() + 1;
  // The demo's describes another family.
  budget.description = undefined;
  // The demo plans with one salary; this household has two.
  const partnerSalary = config.extraTransactionPatterns.find(({ category, owner }) => category === 'SALARY' && owner === 'partner');
  if (partnerSalary) {
    const income = { amount: partnerSalary.amounts[0], budgetKey: budget, name: partnerSalary.description, recurrency: Recurrency.MONTHLY };
    await upsert(em, BudgetTemplateIncome, { budgetKey: budget, name: income.name }, income);
  }
  for (const name of Object.keys(budgetUsage)) {
    const category = await em.findOneOrFail(Category, { deletedAt: null, isSystemCategory: true, name, tenantKey: null });
    const existing = await em.findOne(
      BudgetTemplateCategory,
      { budgetKey: budget, categoryKey: category, month, year },
      { populate: ['accounts'] },
    );
    if (existing) {
      existing.recurrency = Recurrency.MONTHLY;
      existing.accounts.set(accounts);
    } else {
      em.create(BudgetTemplateCategory, {
        accounts,
        amountBudgeted: EMPTY_CATEGORY_LIMIT,
        budgetKey: budget,
        categoryKey: category,
        month,
        recurrency: Recurrency.MONTHLY,
        year,
      } as RequiredEntityData<BudgetTemplateCategory>);
    }
  }
}

/**
 * Every budgeted category's limit this month from what the budget itself counts as spent (the same
 * query as the budget screen, so a mortgage counts its interest, a shared dinner its own share):
 * near the limit, not over it. Runs after the extras are committed, since that query reads them.
 */
async function tuneBudgetLimits(em: EntityManager, ids: { ownerKey: number; tenantKey: number }, asOfDate: Date): Promise<void> {
  // No transaction around the spending query: it reads through its own connection, and on a
  // single-connection database (the tests' PGlite) it would wait on the transaction forever.
  const fork = em.fork();
  const budget = await fork.findOneOrFail(
    Budget,
    {
      appuserKey: { appuserKey: ids.ownerKey },
      deletedAt: null,
      // Named in the store language by now.
      name: { $in: [demoBudget.name, ...Object.values(householdNames.store.budgets[demoBudget.name] ?? {})] },
      tenantKey: { tenantKey: ids.tenantKey },
    },
    { filters: false, populate: ['currencyKey'] },
  );
  const rows = await fork.find(
    BudgetTemplateCategory,
    { budgetKey: budget, month: asOfDate.getUTCMonth() + 1, year: asOfDate.getUTCFullYear() },
    { populate: ['accounts', 'categoryKey'] },
  );
  const spending = await getBudgetRowSpending({
    accountKeys: [...new Set(rows.flatMap((row) => row.accounts.getItems().map((account) => account.accountKey)))],
    currency: { code: budget.currencyKey.code, currencyKey: budget.currencyKey.currencyKey },
    periodStartDay: budget.periodStartDay,
    templateKeys: rows.map((row) => row.budgetTemplateCategoryKey),
    tenantKey: ids.tenantKey,
    viewerAppuserKey: ids.ownerKey,
  });
  for (const row of rows) {
    const usage = budgetUsage[row.categoryKey.name];
    if (usage === undefined) continue;
    const spent = spending.get(row.budgetTemplateCategoryKey)?.spent ?? 0;
    row.amountBudgeted = spent > 0 ? Math.ceil(spent / usage / 5) * 5 : EMPTY_CATEGORY_LIMIT;
  }
  await fork.flush();
}

/** The demo's one uncategorized purchase (a card payment in dollars), so the AI client's proposals are the only open ones. */
async function categorizeDemoLeftovers(em: EntityManager, { ownerUser, tenant }: ExtrasContext): Promise<void> {
  const travel = await em.findOneOrFail(Category, { isSystemCategory: true, name: 'TRAVEL', tenantKey: null });
  const purchases = await em.find(Transaction, { description: 'USD card purchase', tenantKey: tenant }, { filters: false });
  for (const transaction of purchases) {
    await upsert(
      em,
      AppuserTransactionCategory,
      { appuserKey: ownerUser, transactionKey: transaction },
      { appuserKey: ownerUser, categoryKey: travel, deletedAt: null, source: Source.USER, transactionKey: transaction },
    );
  }
}

/** Changes an AI client (over MCP) proposed and nobody has applied yet; a rerun replaces them. */
async function proposeChanges(em: EntityManager, { ownerUser, tenant }: ExtrasContext, extras: ExtraTransaction[]): Promise<void> {
  const previous = await em.find(
    AssistantProposal,
    { appuserKey: ownerUser, deletedAt: null, status: AssistantProposalStatus.PENDING, tenantKey: tenant },
    { filters: false },
  );
  for (const proposal of previous) proposal.deletedAt = new Date();
  await em.flush();

  const viewer = { appuser: ownerUser, tenant };
  for (const { pattern, transaction } of extras.filter((extra) => extra.pattern.pendingProposal)) {
    const category = await em.findOneOrFail(Category, { isSystemCategory: true, name: pattern.category, tenantKey: null });
    const result = await createProposal(em, viewer, { source: AssistantProposalSource.MCP }, {
      kind: AssistantProposalKind.CATEGORIZE_TRANSACTIONS,
      payload: { categoryId: category.categoryKey, transactionIds: [transaction.transactionKey] },
    });
    if (result.status !== 'proposed') throw new Error(`The sample proposal was refused: ${result.reason}`);
  }
}
