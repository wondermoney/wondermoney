import { randomUUID } from 'node:crypto';

import type { EntityManager as CoreEntityManager, RequiredEntityData } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { addMonths } from 'date-fns';

import { DI } from '@app/database/di';
import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { demoBudget } from '@app/database/seeders/demo/demo-budget';
import { demoAccounts } from '@app/database/seeders/demo/demo-fixtures';
import { upsertDemoRow as upsert } from '@app/database/seeders/demo/demo-upsert';
import { hasReferenceData } from '@app/database/seeders/ReferenceDataSeeder';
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
import { Category } from '@entity/Category';
import { Currency } from '@entity/Currency';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Goal, GoalType } from '@entity/Goal';
import { GoalActivity, GoalActivityType } from '@entity/GoalActivity';
import { Loan } from '@entity/Loan';
import { ManualAsset } from '@entity/ManualAsset';
import { Onboarding } from '@entity/Onboarding';
import { Portfolio } from '@entity/Portfolio';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Tenant, TenantType } from '@entity/Tenant';
import { TenantStatus } from '@entity/TenantStatus';
import { Transaction } from '@entity/Transaction';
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
import { normalizeRecurringMerchant } from '@service/recurring/recurring-detection.utils';
import { RecurringSeriesSource, RecurringSeriesStatus, RecurringSeriesType } from '@service/recurring/recurring-types';
import type { ReviewAuthUserPort } from '@service/review-account/review-auth-user';
import { normalizeMerchantName } from '@service/transaction/merchant-normalization';
import { Recurrency } from '@utils/budget';

import {
  accountLanguageFor,
  bankConnections,
  budgetUsage,
  EMPTY_CATEGORY_LIMIT,
  EXTRA_MONTHS,
  extraRecurring,
  type ExtraTransactionPattern,
  extraTransactionPatterns,
  holidayGoal,
  localizedNames,
  partnerAccount,
  storeScreenshotPersona as persona,
  type StoreScreenshotLocale,
} from './store-screenshot-fixtures';

/**
 * The household the App Store and Google Play screenshots are taken from (`pnpm
 * screenshots:seed:dev`), on a local database only. It is the demo's sample data in a regular
 * household of two people who can both sign in, with more of what a lived-in account has:
 *
 * 1. Ana (the owner) and Rui (an admin), with email-and-password logins and onboarding done, in a
 *    household of their own.
 * 2. The demo's accounts, transactions, budget, goal, loans, portfolios, rules and recurring bills,
 *    through the same refresh the demo runs, dated up to `asOfDate`.
 * 3. On top: Rui's own account with his salary and spending at Portuguese merchants, more of Ana's,
 *    recurring subscriptions, a second goal about half way, this month's budget near but under each
 *    limit, bank connections that are synced, and changes an AI client proposed and nobody has
 *    applied yet.
 * 4. The names people give their own things (accounts, goals, budget, portfolios) in `locale`, so
 *    each store language's screenshots read in that language. Rerun it with another locale to
 *    switch; a rerun puts the fixture names back first, so it converges instead of duplicating.
 *
 * It refuses, changing nothing, when either address belongs to an account outside this household.
 */

export interface StoreScreenshotSeedResult {
  ownerEmail: string;
  partnerEmail: string;
  tenantKey: number;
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
}): Promise<StoreScreenshotSeedResult> {
  const em = options.em ?? DI.em;
  const auth = options.auth ?? betterAuthReviewUserPort;
  const asOfDate = options.asOfDate ?? new Date();

  if (!(await hasReferenceData(em))) {
    throw new StoreScreenshotSeedRefusedError('The database has no reference data. Run the migrations first (`pnpm migrate:dev`).');
  }
  await assertOwnHousehold(em.fork());

  const owner = persona.owner;
  const partner = persona.partner;
  const ids = await em.transactional(async (tx) => {
    const ana = await ensureAppuser(tx, owner, asOfDate);
    const rui = await ensureAppuser(tx, partner, asOfDate);
    const tenant = await ensureTenant(tx, ana);
    await ensureMembership(tx, ana, tenant, HouseholdRole.OWNER);
    await ensureMembership(tx, rui, tenant, HouseholdRole.ADMIN);
    await restoreFixtureNames(tx, tenant);
    await upsertDemoHouseholdCore(tx, ana, tenant);
    // A local stack seldom has market data: price the sample stocks the way the demo does.
    await ensureDemoStockPrices(tx, asOfDate);
    await tx.flush();
    return { anaKey: ana.appuserKey, anaUserId: ana.externalUserId, ruiKey: rui.appuserKey, ruiUserId: rui.externalUserId, tenantKey: tenant.tenantKey };
  });

  await new DemoDataRefreshService({
    em,
    portfolioInternalIdPrefix: `STORE-SHOTS-${ids.tenantKey}-PORTFOLIO-INTERNAL-`,
    resolveIdentity: (refreshEm) => resolveIdentity(refreshEm, ids.anaKey, ids.tenantKey),
    withCompanion: false,
  }).refresh({ asOfDate });

  await em.transactional(async (tx) => {
    const ana = await tx.findOneOrFail(Appuser, { appuserKey: ids.anaKey }, { filters: false });
    const rui = await tx.findOneOrFail(Appuser, { appuserKey: ids.ruiKey }, { filters: false });
    const tenant = await tx.findOneOrFail(Tenant, { tenantKey: ids.tenantKey }, { filters: false });
    await addLivedInExtras(tx, { ana, asOfDate, rui, tenant });
    await applyLocalizedNames(tx, tenant, options.locale);
    for (const person of [ana, rui]) person.language = SupportedLanguages[accountLanguageFor[options.locale]];
    await tx.flush();
  });
  await tuneBudgetLimits(em, ids, asOfDate);

  // Last, so a run that failed earlier leaves no way in.
  for (const [person, id] of [[owner, ids.anaUserId], [partner, ids.ruiUserId]] as const) {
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

/** Refuses when either address is already an account outside the screenshot household. */
async function assertOwnHousehold(em: EntityManager): Promise<void> {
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
  const currency = await em.findOneOrFail(Currency, { code: persona.primaryCurrency });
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

async function ensureTenant(em: EntityManager, owner: Appuser): Promise<Tenant> {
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

type NamedEntity = typeof Budget | typeof Goal | typeof Loan | typeof ManualAsset | typeof Portfolio | typeof TransactionMerchant;

const NAMED: readonly [NamedEntity, Readonly<Record<string, Readonly<Record<StoreScreenshotLocale, string>>>>][] = [
  [Budget, localizedNames.budgets],
  [Goal, localizedNames.goals],
  [Loan, localizedNames.loans],
  [ManualAsset, localizedNames.manualAssets],
  [Portfolio, localizedNames.portfolios],
  [TransactionMerchant, localizedNames.merchants],
];

/** Every localized name back to its fixture name, so the demo's refresh finds its rows by name. */
async function applyLocalizedNames(em: EntityManager, tenant: Tenant, locale: StoreScreenshotLocale): Promise<void> {
  for (const [entity, names] of NAMED) {
    for (const [fixture, localized] of Object.entries(names)) {
      const rows = await em.find(entity as typeof Goal, { name: fixture, tenantKey: tenant }, { filters: false });
      for (const row of rows) row.name = localized[locale];
    }
  }
  const accounts = await em.find(Account, { accountId: { $in: Object.keys(localizedNames.accounts) }, tenantKey: tenant }, { filters: false });
  for (const account of accounts) {
    const localized = account.accountId ? localizedNames.accounts[account.accountId] : undefined;
    if (localized) account.accountName = localized[locale];
  }
  const transactions = await em.find(
    Transaction,
    { description: { $in: Object.keys(localizedNames.transactionDescriptions) }, tenantKey: tenant },
    { filters: false },
  );
  for (const transaction of transactions) {
    const localized = transaction.description ? localizedNames.transactionDescriptions[transaction.description] : undefined;
    if (localized) transaction.description = localized[locale];
  }
}

async function restoreFixtureNames(em: EntityManager, tenant: Tenant): Promise<void> {
  for (const [entity, names] of NAMED) {
    for (const [fixture, localized] of Object.entries(names)) {
      const others = [...new Set(Object.values(localized))].filter((name) => name !== fixture);
      if (others.length === 0) continue;
      const rows = await em.find(entity as typeof Goal, { name: { $in: others }, tenantKey: tenant }, { filters: false });
      for (const row of rows) row.name = fixture;
    }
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
  ana: Appuser;
  asOfDate: Date;
  rui: Appuser;
  tenant: Tenant;
}

async function addLivedInExtras(em: EntityManager, context: ExtrasContext): Promise<void> {
  const { ana, tenant } = context;
  const ownerName = `${persona.owner.firstName} ${persona.owner.lastName}`;
  const anaAccounts = await em.find(Account, { accountOwnerAppuserKey: ana, deletedAt: null, tenantKey: tenant }, { filters: false });
  for (const account of anaAccounts) account.holderName = ownerName;

  const ruiAccount = await ensurePartnerAccount(em, context);
  const anaCurrent = await em.findOneOrFail(
    Account,
    { accountId: demoAccounts.current.accountId, accountOwnerAppuserKey: ana, tenantKey: tenant },
    { filters: false },
  );
  // Ana's current account and its balance; the refresh keeps it, the extras change the history.
  const anaCurrentBalance = demoAccounts.current.balance;

  const transactions = await upsertExtraTransactions(em, context, { owner: anaCurrent, partner: ruiAccount });
  await recomputeRunningBalances(em, anaCurrent, anaCurrentBalance);
  await recomputeRunningBalances(em, ruiAccount, partnerAccount.balance);

  await upsertExtraRecurring(em, context, transactions);
  await upsertHolidayGoal(em, context);
  await upsertBankConnections(em, context, [...anaAccounts, ruiAccount]);
  await em.flush();
  await ensureBudgetRows(em, context, [...anaAccounts, ruiAccount]);
  await em.flush();
  await categorizeDemoLeftovers(em, context);
  await proposeChanges(em, context, transactions);

  // Synced a little while ago, like a bank connection on a schedule.
  const syncedAt = new Date(Math.min(Date.now(), context.asOfDate.getTime()) - 2 * 60 * 60 * 1000);
  for (const account of [...anaAccounts, ruiAccount]) {
    account.refreshedAt = syncedAt;
    account.transactionsRefreshedAt = syncedAt;
  }
  // Nothing waits in the review queue, so home shows a finished setup rather than its checklist.
  const unreviewed = await em.find(Transaction, { reviewed: false, tenantKey: tenant }, { filters: false });
  for (const transaction of unreviewed) transaction.reviewed = true;
}

async function ensurePartnerAccount(em: EntityManager, { rui, tenant }: ExtrasContext): Promise<Account> {
  const [currency, institution] = await Promise.all([
    em.findOneOrFail(Currency, { code: persona.primaryCurrency }),
    em.findOne(AccountFinancialInstitution, { name: partnerAccount.institutionName }),
  ]);
  return upsert(
    em,
    Account,
    { accountId: partnerAccount.accountId, accountOwnerAppuserKey: rui, tenantKey: tenant },
    {
      accountFinancialInstitutionKey: institution ?? undefined,
      accountId: partnerAccount.accountId,
      accountName: localizedNames.accounts[partnerAccount.accountId]?.en ?? partnerAccount.accountId,
      accountNumber: partnerAccount.accountNumber,
      accountOwnerAppuserKey: rui,
      appuserCurrencyBalance: partnerAccount.balance,
      balance: partnerAccount.balance,
      currencyKey: currency,
      deletedAt: null,
      holderName: `${persona.partner.firstName} ${persona.partner.lastName}`,
      tenantKey: tenant,
    },
  );
}

/** The UTC noon of `day` in the month `monthOffset` months before `asOfDate`'s, or null when it is still ahead. */
interface ExtraTransaction {
  pattern: ExtraTransactionPattern;
  transaction: Transaction;
}

async function ensureMerchant(em: EntityManager, tenant: Tenant, name: string): Promise<TransactionMerchant> {
  const normalizedName = normalizeMerchantName(name);
  const existing = await em.findOne(TransactionMerchant, { name, normalizedName, tenantKey: tenant }, { filters: false });
  if (existing) return existing;
  return em.create(TransactionMerchant, { name, normalizedName, tenantKey: tenant } as RequiredEntityData<TransactionMerchant>);
}

function patternDate(asOfDate: Date, monthOffset: number, day: number): Date | null {
  const date = new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth() - monthOffset, day, 12));
  return date.getTime() > asOfDate.getTime() ? null : date;
}

async function upsertExtraTransactions(
  em: EntityManager,
  { asOfDate, tenant }: ExtrasContext,
  accounts: { owner: Account; partner: Account },
): Promise<ExtraTransaction[]> {
  const [booked, deposit, payment] = await Promise.all([
    em.findOneOrFail(TransactionStatus, { name: 'BOOKED' }),
    em.findOneOrFail(TransactionType, { name: 'DEPOSIT' }),
    em.findOneOrFail(TransactionType, { name: 'PAYMENT' }),
  ]);
  const results: ExtraTransaction[] = [];
  for (const pattern of extraTransactionPatterns) {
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
      const externalTransactionId = `STORE-SHOTS-${pattern.key}-M${monthOffset}`;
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
          // Groceries at Mercadona are for the whole household.
          attributedToShared: pattern.key === 'MERCADONA',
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
          transactionTypeKey: signed > 0 ? deposit : payment,
        },
      );
      await em.flush();
      if (!pattern.pendingProposal) {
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

/** The running balance of every row on `account`, ending at `balance` (as the demo's refresh does). */
async function recomputeRunningBalances(em: EntityManager, account: Account, balance: number): Promise<void> {
  const transactions = await em.find(
    Transaction,
    { accountKey: account, deletedAt: null, tenantKey: account.tenantKey },
    { filters: { [HIDDEN_FILTER]: false }, orderBy: { externalTransactionId: 'asc', transactionDate: 'asc' } },
  );
  let running = balance - transactions.reduce((sum, transaction) => sum + (transaction.settlementAmount ?? 0), 0);
  for (const transaction of transactions) {
    running += transaction.settlementAmount ?? 0;
    transaction.balance = running;
    transaction.appuserCurrencyBalance = running;
  }
  account.balance = balance;
  account.appuserCurrencyBalance = balance;
}

async function upsertBankConnections(em: EntityManager, { ana, asOfDate, tenant }: ExtrasContext, accounts: Account[]): Promise<void> {
  for (const fixture of bankConnections) {
    const state = `store-shots-${tenant.tenantKey}-${fixture.key}`;
    const connection = await upsert(
      em,
      EnableBankingConnection,
      { appuserKey: ana, state, tenantKey: tenant },
      {
        accessValidUntil: addMonths(asOfDate, 5),
        appuserKey: ana,
        aspspCountry: 'PT',
        aspspName: fixture.aspspName,
        deletedAt: null,
        lastSyncAttemptAt: asOfDate,
        state,
        status: EnableBankingConnectionStatus.LINKED,
        tenantKey: tenant,
      },
    );
    for (const account of accounts) {
      if (account.accountId && (fixture.accountIds as readonly string[]).includes(account.accountId)) {
        account.enableBankingConnectionKey = connection;
      }
    }
  }
}

async function upsertExtraRecurring(em: EntityManager, { asOfDate, tenant }: ExtrasContext, extras: ExtraTransaction[]): Promise<void> {
  for (const fixture of extraRecurring) {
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

async function upsertHolidayGoal(em: EntityManager, { ana, asOfDate, tenant }: ExtrasContext): Promise<void> {
  const goal = await upsert(
    em,
    Goal,
    { appuserKey: ana, name: holidayGoal.name, tenantKey: tenant },
    {
      appuserKey: ana,
      currencyKey: ana.currencyKey,
      description: null,
      monthlyContributionTarget: holidayGoal.monthlyContributionTarget,
      name: holidayGoal.name,
      priority: 1,
      targetAmount: holidayGoal.targetAmount,
      targetDate: addMonths(asOfDate, holidayGoal.targetMonthsAhead),
      tenantKey: tenant,
      type: GoalType.SAVE_UP,
    },
  );
  for (const [index, amount] of holidayGoal.contributions.entries()) {
    const note = `STORE-SHOTS-HOLIDAY-${index}`;
    await upsert(
      em,
      GoalActivity,
      { goalKey: goal, note, tenantKey: tenant },
      {
        amount,
        appuserKey: ana,
        createdByAppuserKey: ana,
        currencyKey: ana.currencyKey,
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
async function ensureBudgetRows(em: EntityManager, { ana, asOfDate, tenant }: ExtrasContext, accounts: Account[]): Promise<void> {
  const budget = await em.findOneOrFail(Budget, { appuserKey: ana, deletedAt: null, name: demoBudget.name, tenantKey: tenant }, { filters: false });
  const year = asOfDate.getUTCFullYear();
  const month = asOfDate.getUTCMonth() + 1;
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
async function tuneBudgetLimits(em: EntityManager, ids: { anaKey: number; tenantKey: number }, asOfDate: Date): Promise<void> {
  // No transaction around the spending query: it reads through its own connection, and on a
  // single-connection database (the tests' PGlite) it would wait on the transaction forever.
  const fork = em.fork();
  const budget = await fork.findOneOrFail(
    Budget,
    {
      appuserKey: { appuserKey: ids.anaKey },
      deletedAt: null,
      // Named in the store language by now.
      name: { $in: [demoBudget.name, ...Object.values(localizedNames.budgets[demoBudget.name] ?? {})] },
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
    viewerAppuserKey: ids.anaKey,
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
async function categorizeDemoLeftovers(em: EntityManager, { ana, tenant }: ExtrasContext): Promise<void> {
  const travel = await em.findOneOrFail(Category, { isSystemCategory: true, name: 'TRAVEL', tenantKey: null });
  const purchases = await em.find(Transaction, { description: 'USD card purchase', tenantKey: tenant }, { filters: false });
  for (const transaction of purchases) {
    await upsert(
      em,
      AppuserTransactionCategory,
      { appuserKey: ana, transactionKey: transaction },
      { appuserKey: ana, categoryKey: travel, deletedAt: null, source: Source.USER, transactionKey: transaction },
    );
  }
}

/** Changes an AI client (over MCP) proposed and nobody has applied yet; a rerun replaces them. */
async function proposeChanges(em: EntityManager, { ana, tenant }: ExtrasContext, extras: ExtraTransaction[]): Promise<void> {
  const previous = await em.find(
    AssistantProposal,
    { appuserKey: ana, deletedAt: null, status: AssistantProposalStatus.PENDING, tenantKey: tenant },
    { filters: false },
  );
  for (const proposal of previous) proposal.deletedAt = new Date();
  await em.flush();

  const viewer = { appuser: ana, tenant };
  for (const { pattern, transaction } of extras.filter((extra) => extra.pattern.pendingProposal)) {
    const category = await em.findOneOrFail(Category, { isSystemCategory: true, name: pattern.category, tenantKey: null });
    const result = await createProposal(em, viewer, { source: AssistantProposalSource.MCP }, {
      kind: AssistantProposalKind.CATEGORIZE_TRANSACTIONS,
      payload: { categoryId: category.categoryKey, transactionIds: [transaction.transactionKey] },
    });
    if (result.status !== 'proposed') throw new Error(`The sample proposal was refused: ${result.reason}`);
  }
}
