import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';

import type { EntityManager } from '@mikro-orm/postgresql';
import { strFromU8, unzipSync } from 'fflate';
import { assert, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { addAccount, addCategory, addMerchant, addOwnership, addPartner, addShare, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { requireRow } from '@app/__tests__/__helpers__/require-row';
import { linkToSimplefin } from '@app/__tests__/__helpers__/restore-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import type { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { AppuserMerchantCategory, Source } from '@entity/AppuserMerchantCategory';
import { AppuserTenant } from '@entity/AppuserTenant';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { BudgetTemplateIncome } from '@entity/BudgetTemplateIncome';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { CryptoWalletAddress } from '@entity/CryptoWalletAddress';
import { CryptoWalletToken } from '@entity/CryptoWalletToken';
import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { Goal } from '@entity/Goal';
import { GoalAccountLink } from '@entity/GoalAccountLink';
import { GoalActivity, GoalActivityType } from '@entity/GoalActivity';
import { GoalTransactionFunding } from '@entity/GoalTransactionFunding';
import { Installment } from '@entity/Installment';
import { InstallmentPlan } from '@entity/InstallmentPlan';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { ManualAsset } from '@entity/ManualAsset';
import { ManualAssetValuation } from '@entity/ManualAssetValuation';
import { NordigenRequisition, NordigenRequisitionStatus } from '@entity/NordigenRequisition';
import { Portfolio, PortfolioAccountBalanceMode } from '@entity/Portfolio';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Rule } from '@entity/Rule';
import { Tag } from '@entity/Tag';
import { Transaction } from '@entity/Transaction';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionTag } from '@entity/TransactionTag';
import { Watchlist } from '@entity/Watchlist';
import { manifestSchema } from '@service/data-restore/restore-format';
import { LoanAllocationSource, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { ManualAssetKind } from '@service/manual-asset/manual-asset-types';
import { isBankSyncedTransaction } from '@service/transaction/transaction-deletion.service';

import { EXPORT_FORMAT_VERSION } from '../export-format';
import { type ExportScope, writeHouseholdExport } from '../household-export';

/*
 * A member's export holds what that member can see in their household and nothing else: never
 * another household's rows, never the other member's private accounts or anything hanging off
 * them, and never a credential, token or provider id.
 *
 * Every private row below carries the marker SECRET and every row of the neighbouring household
 * the marker NEIGHBOUR, so a scan of the whole archive catches a leak through any file or field.
 */
describe('household export', () => {
  const db = useTestDatabase();

  async function exportFor(scope: ExportScope, deps: Parameters<typeof writeHouseholdExport>[3] = {}) {
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on('data', (chunk: Buffer) => chunks.push(chunk));
    await writeHouseholdExport(db.em(), scope, output, { now: () => new Date('2026-11-08T10:00:00Z'), ...deps });
    const entries = unzipSync(new Uint8Array(Buffer.concat(chunks)));
    function file(path: string) {
      const bytes = entries[path];
      assert.isDefined(bytes, `Missing export file ${path}`);
      return bytes;
    }
    const manifest = manifestSchema.extend({
      household: z.object({ ownerMemberId: z.number().nullable() }),
    }).parse(JSON.parse(strFromU8(file('manifest.json'))));
    const rowSchema = z.array(z.record(z.string(), z.unknown()));
    const tables = new Map<string, Record<string, unknown>[]>();
    const contents: string[] = [];
    for (const [path, bytes] of Object.entries(entries)) {
      const text = strFromU8(bytes);
      contents.push(text);
      if (path.startsWith('data/')) tables.set(path.slice(5, -5), rowSchema.parse(JSON.parse(text)));
    }
    function data(name: string) {
      const rows = tables.get(name);
      assert.isDefined(rows, `Missing export table ${name}`);
      return rows;
    }
    const csv = (name: string) => strFromU8(file(`csv/${name}.csv`));
    return { csv, data, entries, file, manifest, text: contents.join('\n') };
  }

  const scopeOf = (household: Household, member: Appuser = household.appuser): ExportScope => ({ appuserKey: member.appuserKey, tenantKey: household.tenant.tenantKey });

  /**
   * The owner's data in every shape the export covers, on `account`. `prefix` marks every row
   * that belongs to the account, so a scan can find it; the category and tag are household-wide,
   * so they carry it in lower case.
   */
  async function populate(em: EntityManager, household: Household, account: Account, prefix: string) {
    const category = await addCategory(em, household, `category-${prefix.toLowerCase()}`);
    const merchant = await addMerchant(em, household, `${prefix}-MERCHANT`);
    const transaction = await addTransaction(em, household, { account, amount: -42.5, date: new Date('2026-07-11T12:00:00Z'), merchant, status: 'BOOKED' });
    transaction.notes = `${prefix}-NOTE`;
    transaction.description = `${prefix}-DESCRIPTION`;
    const tag = em.create(Tag, { color: '#123456', name: `tag-${prefix.toLowerCase()}`, tenantKey: household.tenant }, { partial: true });
    em.create(TransactionTag, { tagKey: tag, tenantKey: household.tenant, transactionKey: transaction }, { partial: true });
    em.create(TransactionSplit, { amount: -40, categoryKey: category, notes: `${prefix}-SPLIT`, position: 0, tenantKey: household.tenant, transactionKey: transaction }, { partial: true });
    em.create(TransactionSplit, { amount: -2.5, notes: `${prefix}-SPLIT`, position: 1, tenantKey: household.tenant, transactionKey: transaction }, { partial: true });
    const series = em.create(RecurringSeries, { accountKey: account, displayName: `${prefix}-SERIES`, normalizedMerchantKey: `${prefix.toLowerCase()}-series`, tenantKey: household.tenant }, { partial: true });
    em.create(RecurringOccurrence, { amount: -42.5, occurrenceDate: new Date('2026-07-11T12:00:00Z'), recurringSeriesKey: series, transactionKey: transaction }, { partial: true });
    em.create(Rule, { actions: [{ categoryId: category.categoryKey, type: 'set_category' }], conditions: [{ field: 'account', operator: 'in', values: [account.accountKey] }], name: `${prefix}-RULE`, position: await nextRulePosition(em, household), tenantKey: household.tenant }, { partial: true });
    // The account is a card with a purchase in two installments, the first paid by the transaction.
    em.create(CreditCardDetail, { accountKey: account, paymentDueDay: 10, statementCloseDay: 25, tenantKey: household.tenant }, { partial: true });
    const plan = em.create(InstallmentPlan, { accountKey: account, description: `${prefix}-PLAN`, installmentCount: 2, purchaseDate: new Date('2026-07-11T00:00:00Z'), tenantKey: household.tenant, totalAmount: 85 }, { partial: true });
    em.create(Installment, { amount: 42.5, installmentNumber: 1, installmentPlanKey: plan, scheduledDate: new Date('2026-07-11'), tenantKey: household.tenant }, { partial: true });
    em.create(Installment, { amount: 42.5, installmentNumber: 2, installmentPlanKey: plan, scheduledDate: new Date('2026-08-11'), tenantKey: household.tenant }, { partial: true });
    transaction.installmentPlanKey = plan;
    transaction.installmentNumber = 1;
    await em.flush();
    return { category, merchant, series, tag, transaction };
  }

  async function nextRulePosition(em: EntityManager, household: Household): Promise<number> {
    return em.count(Rule, { tenantKey: household.tenant }, { filters: false });
  }

  /** Owner with a private account full of data, partner, and a neighbouring household. */
  async function households() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const sharedAccount = owner.account;
    sharedAccount.accountName = 'Joint current account';
    sharedAccount.accountId = 'PROVIDER-ACCOUNT-ID-shared';
    const privateAccount = await addAccount(em, owner, { isPrivate: true, name: 'SECRET-ACCOUNT' });
    privateAccount.accountId = 'PROVIDER-ACCOUNT-ID-private';

    const shared = await populate(em, owner, sharedAccount, 'SHARED');
    shared.transaction.enableBankingTransactionId = 'EB-TRANSACTION-ID-shared';
    const secret = await populate(em, owner, privateAccount, 'SECRET');
    const partnerOwn = await addTransaction(em, owner, { amount: -9, appuser: partner, date: new Date('2026-07-12T12:00:00Z'), status: 'BOOKED' });
    partnerOwn.description = 'Partner coffee';

    // Household-wide rows linked to the private account: the row stays, the link does not.
    const goal = em.create(Goal, { appuserKey: owner.appuser, currencyKey: owner.currency, name: 'Holiday', targetAmount: 1000, tenantKey: owner.tenant }, { partial: true });
    em.create(GoalAccountLink, { accountKey: sharedAccount, goalKey: goal, tenantKey: owner.tenant }, { partial: true });
    em.create(GoalAccountLink, { accountKey: privateAccount, goalKey: goal, tenantKey: owner.tenant }, { partial: true });
    em.create(GoalTransactionFunding, { amount: 42.5, currencyKey: owner.currency, goalKey: goal, tenantKey: owner.tenant, transactionKey: shared.transaction }, { partial: true });
    em.create(GoalTransactionFunding, { amount: 42.5, currencyKey: owner.currency, goalKey: goal, tenantKey: owner.tenant, transactionKey: secret.transaction }, { partial: true });
    em.create(GoalActivity, { amount: 10, appuserKey: owner.appuser, goalKey: goal, note: 'Holiday pay', tenantKey: owner.tenant, transactionKey: secret.transaction, type: GoalActivityType.ASSIGNED }, { partial: true });
    const budget = em.create(Budget, { appuserKey: owner.appuser, currencyKey: owner.currency, name: 'Home', numAdults: 2, numDependents: 0, tenantKey: owner.tenant }, { partial: true });
    const line = em.create(BudgetTemplateCategory, { amountBudgeted: 300, budgetKey: budget, categoryKey: shared.category, month: 7, year: 2026 }, { partial: true });
    line.accounts.add([sharedAccount, privateAccount]);
    // The owner's personal budget is theirs alone: in their export, never in the partner's.
    const personalBudget = em.create(Budget, { appuserKey: owner.appuser, currencyKey: owner.currency, name: 'SECRET-BUDGET', numAdults: 1, numDependents: 0, ownerAppuserKey: owner.appuser, tenantKey: owner.tenant }, { partial: true });
    em.create(BudgetTemplateCategory, { amountBudgeted: 50, budgetKey: personalBudget, categoryKey: shared.category, month: 7, year: 2026 }, { partial: true });
    em.create(BudgetTemplateIncome, { amount: 10, budgetKey: personalBudget, name: 'SECRET-INCOME' }, { partial: true });
    const portfolio = em.create(Portfolio, { accountBalanceMode: PortfolioAccountBalanceMode.INCLUDES_HOLDINGS, currencyKey: owner.currency, linkedAccountKey: privateAccount, name: 'Shares', portfolioOwnerAppuserKey: owner.appuser, tenantKey: owner.tenant }, { partial: true });

    // The owner's loan is personal: the partner never sees it.
    const loan = em.create(Loan, { currencyKey: owner.currency, name: 'OWNER-LOAN', openingBalanceDate: new Date('2026-01-01'), openingPrincipalBalance: 5000, ownerAppuserKey: owner.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: owner.tenant, type: LoanType.PERSONAL_LOAN }, { partial: true });
    em.create(LoanRepaymentLink, { allocationSource: LoanAllocationSource.MANUAL, feeAmount: 0, interestAmount: 2.5, linkedByAppuserKey: owner.appuser, loanKey: loan, paymentDate: new Date('2026-07-11'), principalAmount: 40, tenantKey: owner.tenant, totalPaymentAmount: 42.5, transactionKey: secret.transaction }, { partial: true });
    em.create(Watchlist, { appuserKey: owner.appuser, symbol: 'OWNERWATCH', tenantKey: owner.tenant }, { partial: true });
    // A household rate either member set: both see it.
    const usd = await currencyFor(em, 'USD');
    em.create(ExchangeRateOverride, { createdByAppuserKey: partner, date: new Date('2026-07-01T00:00:00Z'), fromCurrency: usd, rate: 0.92, tenantKey: owner.tenant, toCurrency: owner.currency }, { partial: true });
    em.create(AppuserMerchantCategory, { appuserKey: owner.appuser, categoryKey: secret.category, source: Source.MANUAL, transactionMerchantKey: secret.merchant }, { partial: true });

    // A shared home with two valuations, and a watch only the owner knows about.
    const home = em.create(ManualAsset, { currencyKey: owner.currency, growthAnnualRatePercent: 2.5, isPrivate: false, kind: ManualAssetKind.PROPERTY, name: 'SHARED-HOME', ownerAppuserKey: owner.appuser, purchaseDate: new Date('2020-03-01'), purchasePrice: 180_000, tenantKey: owner.tenant }, { partial: true });
    em.create(ManualAssetValuation, { manualAssetKey: home, tenantKey: owner.tenant, valuationDate: new Date('2020-03-01'), value: 180_000 }, { partial: true });
    em.create(ManualAssetValuation, { manualAssetKey: home, note: 'SHARED-ESTIMATE', tenantKey: owner.tenant, valuationDate: new Date('2026-05-10'), value: 240_000.5 }, { partial: true });
    const watch = em.create(ManualAsset, { currencyKey: owner.currency, isPrivate: true, kind: ManualAssetKind.VALUABLE, name: 'SECRET-WATCH', ownerAppuserKey: owner.appuser, tenantKey: owner.tenant }, { partial: true });
    em.create(ManualAssetValuation, { manualAssetKey: watch, note: 'SECRET-APPRAISAL', tenantKey: owner.tenant, valuationDate: new Date('2026-02-01'), value: 4000 }, { partial: true });
    const sold = em.create(ManualAsset, { currencyKey: owner.currency, deletedAt: new Date(), isPrivate: false, kind: ManualAssetKind.VEHICLE, name: 'DELETED-CAR', ownerAppuserKey: owner.appuser, tenantKey: owner.tenant }, { partial: true });
    // The owner's loan finances the shared home.
    loan.securedAssetKey = home;
    em.create(ManualAssetValuation, { manualAssetKey: sold, tenantKey: owner.tenant, valuationDate: new Date('2026-02-01'), value: 1 }, { partial: true });
    em.create(ManualAssetValuation, { deletedAt: new Date(), manualAssetKey: home, note: 'DELETED-VALUATION', tenantKey: owner.tenant, valuationDate: new Date('2026-03-01'), value: 2 }, { partial: true });

    // Bank credentials and connection tokens.
    const credential = em.create(EnableBankingCredential, { applicationId: 'EB-APPLICATION-ID', appuserKey: owner.appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'EB-AUTH-TAG', privateKeyCiphertext: 'EB-PRIVATE-KEY-CIPHERTEXT', privateKeyIv: 'EB-PRIVATE-KEY-IV', tenantKey: owner.tenant }, { partial: true });
    const connection = em.create(EnableBankingConnection, { appuserKey: owner.appuser, aspspCountry: 'PT', aspspName: 'Bank', authorizationId: 'EB-AUTHORIZATION-ID', enableBankingCredentialKey: credential, sessionId: 'EB-SESSION-ID', state: 'EB-STATE-TOKEN', tenantKey: owner.tenant }, { partial: true });
    sharedAccount.enableBankingConnectionKey = connection;

    const neighbour = await seedHousehold(em);
    neighbour.account.accountName = 'NEIGHBOUR-ACCOUNT';
    await populate(em, neighbour, neighbour.account, 'NEIGHBOUR');
    const neighbourGoal = em.create(Goal, { appuserKey: neighbour.appuser, currencyKey: neighbour.currency, name: 'NEIGHBOUR-GOAL', targetAmount: 1, tenantKey: neighbour.tenant }, { partial: true });
    em.create(GoalActivity, { amount: 10, appuserKey: neighbour.appuser, goalKey: neighbourGoal, note: 'NEIGHBOUR-NOTE', tenantKey: neighbour.tenant, type: GoalActivityType.ASSIGNED }, { partial: true });
    em.create(Budget, { appuserKey: neighbour.appuser, currencyKey: neighbour.currency, name: 'NEIGHBOUR-BUDGET', numAdults: 1, numDependents: 0, tenantKey: neighbour.tenant }, { partial: true });
    em.create(Portfolio, { currencyKey: neighbour.currency, name: 'NEIGHBOUR-PORTFOLIO', portfolioOwnerAppuserKey: neighbour.appuser, tenantKey: neighbour.tenant }, { partial: true });
    em.create(ExchangeRateOverride, { date: new Date('2026-07-01T00:00:00Z'), fromCurrency: usd, rate: 7.7777, tenantKey: neighbour.tenant, toCurrency: neighbour.currency }, { partial: true });
    const flat = em.create(ManualAsset, { currencyKey: neighbour.currency, isPrivate: false, kind: ManualAssetKind.PROPERTY, name: 'NEIGHBOUR-FLAT', ownerAppuserKey: neighbour.appuser, tenantKey: neighbour.tenant }, { partial: true });
    em.create(ManualAssetValuation, { manualAssetKey: flat, note: 'NEIGHBOUR-ESTIMATE', tenantKey: neighbour.tenant, valuationDate: new Date('2026-02-01'), value: 90_000 }, { partial: true });
    await em.flush();

    const externalIds = (await em.find(Appuser, {}, { filters: false })).map((user) => user.externalUserId);
    return { externalIds, goal, neighbour, owner, partner, partnerOwn, portfolio, privateAccount, secret, shared, sharedAccount };
  }

  describe("the other member's private account", () => {
    it('leaves out the account and everything that hangs off it', async () => {
      const { owner, partner } = await households();

      const archive = await exportFor(scopeOf(owner, partner));

      expect(archive.text).not.toContain('SECRET');
      expect(archive.data('accounts').map((row) => row['name'])).toEqual(['Joint current account']);
      expect(archive.data('transactions').map((row) => row['description']).sort()).toEqual(['Partner coffee', 'SHARED-DESCRIPTION']);
      expect(archive.data('transaction-splits')).toHaveLength(2);
      expect(archive.data('transaction-tags')).toHaveLength(1);
      expect(archive.data('recurring-series').map((row) => row['displayName'])).toEqual(['SHARED-SERIES']);
      expect(archive.data('recurring-occurrences')).toHaveLength(1);
      expect(archive.data('rules').map((row) => row['name'])).toEqual(['SHARED-RULE']);
      expect(archive.data('goal-transaction-fundings')).toHaveLength(1);
      // The private card's settings and plans go with it.
      expect(archive.data('credit-cards')).toHaveLength(1);
      expect(archive.data('installment-plans').map((row) => row['description'])).toEqual(['SHARED-PLAN']);
      expect(archive.data('installments')).toHaveLength(2);
      expect(archive.data('transactions').filter((row) => row['installmentPlanId'] !== null)).toEqual([expect.objectContaining({ description: 'SHARED-DESCRIPTION', installmentNumber: 1, installmentPlanId: 1 })]);
    });

    it('keeps household rows that link to it, without the link', async () => {
      const { owner, partner } = await households();

      const archive = await exportFor(scopeOf(owner, partner));

      const [joint] = archive.data('accounts');
      assert.isDefined(joint);
      expect(archive.data('goals').map((row) => row['name'])).toEqual(['Holiday']);
      expect(archive.data('goal-account-links')).toEqual([{ accountId: joint['id'], goalId: 1 }]);
      expect(archive.data('goal-activities')).toEqual([expect.objectContaining({ note: 'Holiday pay', transactionId: null })]);
      expect(archive.data('budget-categories').map((row) => row['accountIds'])).toEqual([[joint['id']]]);
      expect(archive.data('portfolios')).toEqual([expect.objectContaining({ accountBalanceMode: null, linkedAccountId: null, name: 'Shares' })]);
    });

    it("is all there in its owner's export", async () => {
      const { owner } = await households();

      const archive = await exportFor(scopeOf(owner));

      expect(archive.data('accounts').map((row) => row['name'])).toEqual(['Joint current account', 'SECRET-ACCOUNT']);
      expect(archive.data('transactions').map((row) => row['description'])).toEqual(expect.arrayContaining(['SECRET-DESCRIPTION', 'SHARED-DESCRIPTION', 'Partner coffee']));
      expect(archive.data('rules').map((row) => row['name'])).toEqual(['SHARED-RULE', 'SECRET-RULE']);
      expect(archive.data('transaction-splits')).toHaveLength(4);
      expect(archive.data('goal-transaction-fundings')).toHaveLength(2);
      expect(archive.data('loan-repayments')).toHaveLength(1);
      expect(archive.data('merchant-categories')).toHaveLength(1);
      expect(archive.data('portfolios')).toEqual([expect.objectContaining({ accountBalanceMode: 'includes_holdings', linkedAccountId: 2 })]);
    });
  });

  describe('a private account shared with the member', () => {
    it('is in their export with its transactions, and the owner\'s export says who it is shared with', async () => {
      const { owner, partner, privateAccount } = await households();
      await addShare(db.em(), owner, privateAccount, partner, 'read');

      const theirs = await exportFor(scopeOf(owner, partner));
      expect(theirs.data('accounts').map((row) => row['name'])).toEqual(['Joint current account', 'SECRET-ACCOUNT']);
      expect(theirs.data('transactions').map((row) => row['description'])).toContain('SECRET-DESCRIPTION');

      const mine = await exportFor(scopeOf(owner));
      const partnerId = requireRow(mine.data('members'), (row) => row['id'] !== mine.manifest.exportedBy.memberId)['id'];
      expect(mine.data('accounts').map((row) => ({ name: row['name'], shares: row['shares'] }))).toEqual([
        { name: 'Joint current account', shares: [] },
        { name: 'SECRET-ACCOUNT', shares: [{ access: 'read', memberId: partnerId }] },
      ]);
    });
  });

  it("carries the member's own personal budget, naming its owner, and never the other member's", async () => {
    const { owner, partner } = await households();

    const ownExport = await exportFor(scopeOf(owner));
    const partnerExport = await exportFor(scopeOf(owner, partner));

    expect(ownExport.data('budgets').map((row) => ({ name: row['name'], ownerMemberId: row['ownerMemberId'] }))).toEqual([
      { name: 'Home', ownerMemberId: null },
      { name: 'SECRET-BUDGET', ownerMemberId: ownExport.manifest.exportedBy.memberId },
    ]);
    expect(ownExport.data('budget-categories')).toHaveLength(2);
    expect(ownExport.data('budget-incomes').map((row) => row['name'])).toEqual(['SECRET-INCOME']);
    expect(partnerExport.data('budgets').map((row) => ({ name: row['name'], ownerMemberId: row['ownerMemberId'] }))).toEqual([{ name: 'Home', ownerMemberId: null }]);
    expect(partnerExport.data('budget-categories')).toHaveLength(1);
    expect(partnerExport.data('budget-incomes')).toEqual([]);
  });

  it('carries each member\'s ownership share of an account, a former member\'s as Shared', async () => {
    const { owner, partner, privateAccount } = await households();
    const former = await addPartner(db.em(), owner);
    await addOwnership(db.em(), owner, owner.account, [[owner.appuser, 5000], [partner, 3000], [former, 2000]]);
    await db.em().nativeUpdate(AppuserTenant, { appuserKey: former }, { recordActive: false });

    const mine = await exportFor(scopeOf(owner));
    const ownerId = mine.manifest.exportedBy.memberId;
    const partnerId = requireRow(mine.data('members'), (row) => row['id'] !== ownerId)['id'];

    assert.ok(privateAccount.accountName);
    expect(Object.fromEntries(mine.data('accounts').map((row) => [row['name'], row['ownership']]))).toEqual({
      'Joint current account': [{ basisPoints: 5000, memberId: ownerId }, { basisPoints: 3000, memberId: partnerId }, { basisPoints: 2000, memberId: null }],
      [privateAccount.accountName]: [],
    });
  });

  it("leaves out the other member's personal loans and watchlist", async () => {
    const { owner, partner } = await households();

    const archive = await exportFor(scopeOf(owner, partner));

    expect(archive.text).not.toContain('OWNER-LOAN');
    expect(archive.text).not.toContain('OWNERWATCH');
    expect(archive.data('loans')).toEqual([]);
    expect(archive.data('loan-repayments')).toEqual([]);
    expect(archive.data('watchlist')).toEqual([]);
  });

  describe('app preferences', () => {
    const ownerPreferences = { aiHidden: true, dashboardLayout: [{ hidden: true, id: 'OWNER-SECTION' }, { hidden: false, id: 'networth' }], onboardingGoals: ['credit_card'], previewFeatures: true };

    async function withPreferences() {
      const household = await households();
      const em = db.em();
      await em.nativeUpdate(Appuser, { appuserKey: household.owner.appuser.appuserKey }, { preferences: ownerPreferences });
      await em.nativeUpdate(Appuser, { appuserKey: household.partner.appuserKey }, { preferences: { aiHidden: false, dashboardLayout: [{ hidden: false, id: 'SECRET-PARTNER-SECTION' }], onboardingGoals: ['secret_goal'], previewFeatures: false } });
      await em.nativeUpdate(Appuser, { appuserKey: household.neighbour.appuser.appuserKey }, { preferences: { dashboardLayout: [{ hidden: true, id: 'NEIGHBOUR-SECTION' }] } });
      return household;
    }

    it("carries the member's own home layout, goals and switches, and never another member's", async () => {
      const { owner, partner } = await withPreferences();

      const mine = await exportFor(scopeOf(owner));
      const theirs = await exportFor(scopeOf(owner, partner));

      expect(mine.data('preferences')).toEqual([expect.objectContaining({ appPreferences: ownerPreferences, memberId: mine.manifest.exportedBy.memberId })]);
      expect(mine.text).not.toContain('SECRET-PARTNER-SECTION');
      expect(mine.text).not.toContain('secret_goal');
      expect(mine.text).not.toContain('NEIGHBOUR-SECTION');
      expect(theirs.data('preferences')).toEqual([expect.objectContaining({ appPreferences: { aiHidden: false, dashboardLayout: [{ hidden: false, id: 'SECRET-PARTNER-SECTION' }], onboardingGoals: ['secret_goal'], previewFeatures: false } })]);
      expect(theirs.text).not.toContain('OWNER-SECTION');
    });

    it('writes the document as the app reads it: defaults filled in and unknown keys left out', async () => {
      const { owner } = await households();
      await db.em().nativeUpdate(Appuser, { appuserKey: owner.appuser.appuserKey }, { preferences: { onboardingGoals: ['budget', 'budget', 'NOT A GOAL'], retiredSetting: 'SECRET-RETIRED' } });

      const archive = await exportFor(scopeOf(owner));

      expect(requireRow(archive.data('preferences'))['appPreferences']).toEqual({ aiHidden: false, dashboardLayout: [], onboardingGoals: ['budget'], previewFeatures: false });
      expect(archive.text).not.toContain('SECRET-RETIRED');
    });

    it('writes null for a document the app cannot read', async () => {
      const { owner } = await households();
      await db.em().nativeUpdate(Appuser, { appuserKey: owner.appuser.appuserKey }, { preferences: { dashboardLayout: 'SECRET-DAMAGED' } });

      const archive = await exportFor(scopeOf(owner));

      expect(requireRow(archive.data('preferences'))['appPreferences']).toBeNull();
      expect(archive.text).not.toContain('SECRET-DAMAGED');
    });
  });

  it("holds the household's own exchange rates, never a neighbour's", async () => {
    const { owner, partner } = await households();

    const archive = await exportFor(scopeOf(owner));

    const expected = [{ createdByMemberId: 2, date: '2026-07-01', fromCurrency: 'USD', rate: '0.92', toCurrency: 'EUR' }];
    expect(archive.data('exchange-rate-overrides')).toEqual(expected);
    // The partner sees the same household rate, set by themselves (member 1 of their export).
    expect((await exportFor(scopeOf(owner, partner))).data('exchange-rate-overrides')).toEqual([{ ...expected[0], createdByMemberId: 1 }]);
  });

  describe('manual assets', () => {
    it('holds the shared assets and the member\'s own private ones, each with its live valuations', async () => {
      const { owner } = await households();

      const archive = await exportFor(scopeOf(owner));

      expect(archive.data('manual-assets')).toEqual([
        expect.objectContaining({ archivedAt: null, currency: 'EUR', growthAnnualRatePercent: '2.5', growthStartDate: null, id: 1, isPrivate: false, kind: 'property', name: 'SHARED-HOME', ownerMemberId: 1, purchaseDate: '2020-03-01', purchasePrice: '180000' }),
        expect.objectContaining({ id: 2, isPrivate: true, kind: 'valuable', name: 'SECRET-WATCH', purchasePrice: null }),
      ]);
      expect(archive.data('manual-asset-valuations')).toEqual([
        { date: '2020-03-01', manualAssetId: 1, note: null, value: '180000' },
        { date: '2026-05-10', manualAssetId: 1, note: 'SHARED-ESTIMATE', value: '240000.5' },
        { date: '2026-02-01', manualAssetId: 2, note: 'SECRET-APPRAISAL', value: '4000' },
      ]);
      expect(archive.text).not.toContain('DELETED');
    });

    it('holds a crypto wallet\'s public addresses and tokens, and leaves a private wallet out of the other member\'s', async () => {
      const { owner, partner } = await households();
      const em = db.em();
      const wallet = em.create(ManualAsset, { currencyKey: await currencyFor(em, 'USD'), isPrivate: true, kind: ManualAssetKind.CRYPTO_WALLET, name: 'SECRET-WALLET', ownerAppuserKey: owner.appuser, tenantKey: owner.tenant }, { partial: true });
      const address = em.create(CryptoWalletAddress, { address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', addressKind: 'address', chain: 'bitcoin', label: 'Cold', manualAssetKey: wallet, tenantKey: owner.tenant }, { partial: true });
      em.create(CryptoWalletToken, { cryptoWalletAddressKey: address, decimals: 8, manualAssetKey: wallet, name: 'Bitcoin', rawBalance: '125000000', symbol: 'BTC', tenantKey: owner.tenant, tokenRef: 'native', tracked: true }, { partial: true });
      await em.flush();

      const archive = await exportFor(scopeOf(owner));
      expect(archive.data('crypto-wallet-addresses')).toEqual([{ address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', chain: 'bitcoin', id: 1, kind: 'address', label: 'Cold', manualAssetId: 3 }]);
      expect(archive.data('crypto-wallet-tokens')).toEqual([{ addressId: 1, balance: '125000000', contractAddress: null, decimals: 8, name: 'Bitcoin', symbol: 'BTC', tracked: true }]);

      const theirs = await exportFor(scopeOf(owner, partner));
      expect(theirs.data('crypto-wallet-addresses')).toEqual([]);
      expect(theirs.text).not.toContain('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq');
    });

    it('names the asset a loan is secured against by its export id', async () => {
      const { owner } = await households();

      const archive = await exportFor(scopeOf(owner));

      expect(archive.data('loans')).toEqual([expect.objectContaining({ name: 'OWNER-LOAN', securedAssetId: 1 })]);
    });

    it("leaves the other member's private asset and its valuations out", async () => {
      const { owner, partner } = await households();

      const archive = await exportFor(scopeOf(owner, partner));

      expect(archive.data('manual-assets').map((row) => row['name'])).toEqual(['SHARED-HOME']);
      expect(archive.data('manual-asset-valuations')).toHaveLength(2);
      expect(archive.text).not.toContain('SECRET-WATCH');
      expect(archive.text).not.toContain('SECRET-APPRAISAL');
      // The shared home is the owner's: the partner's export names them as its owner, not the partner.
      expect(requireRow(archive.data('manual-assets'))['ownerMemberId']).toBe(2);
    });
  });

  it("never holds another household's rows", async () => {
    const { neighbour, owner, partner } = await households();

    for (const scope of [scopeOf(owner), scopeOf(owner, partner)]) {
      expect((await exportFor(scope)).text.toUpperCase()).not.toContain('NEIGHBOUR');
    }
    const theirs = await exportFor(scopeOf(neighbour));
    expect(theirs.text.toUpperCase()).not.toContain('SHARED-');
    expect(theirs.text.toUpperCase()).not.toContain('SECRET');
    expect(theirs.data('accounts').map((row) => row['name'])).toEqual(['NEIGHBOUR-ACCOUNT']);
  });

  /*
   * The export holds the household's own merchants the member may use, whatever else (a
   * learned category) names another household's merchant or one the member knows only from the
   * other member's private account: those names may be someone's payee.
   */
  it("holds only the household's own merchants the member may use", async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const privateAccount = await addAccount(em, owner, { isPrivate: true });
    const neighbour = await seedHousehold(em);
    const theirs = await addMerchant(em, neighbour, 'NEIGHBOUR-PAYEE');
    const secret = await addMerchant(em, owner, 'SECRET-PAYEE');
    const shared = await addMerchant(em, owner, 'Global Mart');
    await addTransaction(em, neighbour, { amount: -5, date: new Date('2026-07-10T12:00:00Z'), merchant: theirs, status: 'BOOKED' });
    await addTransaction(em, owner, { account: privateAccount, amount: -80, date: new Date('2026-07-10T12:00:00Z'), merchant: secret, status: 'BOOKED' });
    await addTransaction(em, owner, { amount: -9, date: new Date('2026-07-10T12:00:00Z'), merchant: shared, status: 'BOOKED' });
    // Rows the API used to accept: learned categories naming merchants the member cannot see.
    const category = await addCategory(em, owner, 'Groceries');
    for (const [member, merchant] of [[owner.appuser, theirs], [partner, theirs], [partner, secret]] as const) {
      em.create(AppuserMerchantCategory, { appuserKey: member, categoryKey: category, source: Source.MANUAL, transactionMerchantKey: merchant }, { partial: true });
    }
    await em.flush();

    const mine = await exportFor(scopeOf(owner));
    const partners = await exportFor(scopeOf(owner, partner));

    expect(mine.data('merchants').map((row) => [row['name'], row['global']]).sort()).toEqual([['Global Mart', false], ['SECRET-PAYEE', false]]);
    expect(partners.data('merchants').map((row) => row['name'])).toEqual(['Global Mart']);
    expect(mine.text.toUpperCase()).not.toContain('NEIGHBOUR');
    expect(partners.text.toUpperCase()).not.toContain('NEIGHBOUR');
    expect(partners.text.toUpperCase()).not.toContain('SECRET');
    // The learned categories need the merchant, so they go.
    expect(mine.data('merchant-categories')).toEqual([]);
    expect(partners.data('merchant-categories')).toEqual([]);
  });

  /*
   * The merchant list leaves out a merchant used only on a deleted account; the export does not. The
   * learned categories and rules in it go on naming such a merchant, and a restore needs it to keep them.
   */
  it('names every merchant its transactions, learned categories and rules use, deleted accounts\' included', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const doomed = await addAccount(em, owner);
    const spent = await addMerchant(em, owner, 'Bakery');
    const learned = await addMerchant(em, owner, 'Learned Gym');
    const ruled = await addMerchant(em, owner, 'Ruled Gym');
    const unnamed = await addMerchant(em, owner, 'Unnamed Gym');
    await addTransaction(em, owner, { amount: -9, date: new Date('2026-07-10T12:00:00Z'), merchant: spent, status: 'BOOKED' });
    for (const merchant of [learned, ruled, unnamed]) await addTransaction(em, owner, { account: doomed, amount: -30, date: new Date('2026-07-10T12:00:00Z'), merchant, status: 'BOOKED' });
    em.create(AppuserMerchantCategory, { appuserKey: owner.appuser, categoryKey: await addCategory(em, owner, 'Sports'), source: Source.MANUAL, transactionMerchantKey: learned }, { partial: true });
    em.create(Rule, { actions: [{ merchantId: ruled.transactionMerchantKey, type: 'set_merchant' }], conditions: [{ field: 'description', operator: 'contains', source: 'cleaned', value: 'gym' }], name: 'Gym', position: 0, tenantKey: owner.tenant }, { partial: true });
    doomed.deletedAt = new Date();
    await em.flush();

    const { data } = await exportFor(scopeOf(owner));
    const partners = await exportFor(scopeOf(owner, partner));

    const nameOf = new Map(data('merchants').map((row) => [row['id'], row['name']]));
    expect([...nameOf.values()].sort()).toEqual(['Bakery', 'Learned Gym', 'Ruled Gym']);
    expect(data('transactions').map((row) => nameOf.get(row['merchantId']))).toEqual(['Bakery']);
    expect(data('merchant-categories').map((row) => nameOf.get(row['merchantId']))).toEqual(['Learned Gym']);
    expect(data('rules').flatMap((row) => row['actions'] as { merchantId: number }[]).map((action) => nameOf.get(action.merchantId))).toEqual(['Ruled Gym']);
    // The learned category is the owner's own; the rule is the household's.
    expect(partners.data('merchants').map((row) => row['name']).sort()).toEqual(['Bakery', 'Ruled Gym']);
  });

  it('refuses a member of another household', async () => {
    const { neighbour, owner } = await households();

    await expect(exportFor({ appuserKey: neighbour.appuser.appuserKey, tenantKey: owner.tenant.tenantKey })).rejects.toThrow('does not belong');
  });

  it('holds no credential, token, provider id or auth identifier', async () => {
    const { externalIds, owner } = await households();

    const archive = await exportFor(scopeOf(owner));

    for (const secret of ['PROVIDER-ACCOUNT-ID', 'EB-TRANSACTION-ID', 'EB-APPLICATION-ID', 'EB-AUTH-TAG', 'EB-PRIVATE-KEY', 'EB-AUTHORIZATION-ID', 'EB-SESSION-ID', 'EB-STATE-TOKEN', 'internal-', ...externalIds]) {
      expect(archive.text).not.toContain(secret);
    }
    // A formerly bank-linked account says so, without the connection.
    expect(archive.data('accounts')[0]).toEqual(expect.objectContaining({ bankLinked: true, name: 'Joint current account' }));
    expect(archive.data('transactions').find((row) => row['description'] === 'SHARED-DESCRIPTION')).toEqual(expect.objectContaining({ bankSynced: true }));
  });

  it('says a SimpleFIN account was linked to a bank', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    await addAccount(em, owner, { name: 'Cash' });
    await linkToSimplefin(em, owner, owner.account.accountKey);

    const { data } = await exportFor(scopeOf(owner));

    expect(data('accounts').map((row) => [row['name'], row['bankLinked']])).toEqual([['Current account', true], ['Cash', false]]);
  });

  it('says a transaction is bank-synced only when the bank sent it, as the app does', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const legacy = await addAccount(em, owner, { name: 'Legacy requisition' });
    const moved = await addAccount(em, owner, { name: 'Moved to Enable Banking' });
    moved.legacyBankHistoryThrough = '2026-02-10';
    const requisition = em.create(NordigenRequisition, { appuserKey: owner.appuser, expiresAt: new Date('2026-12-01T00:00:00Z'), internalReference: 'reference', requisitionId: 'requisition', status: NordigenRequisitionStatus.LN, tenantKey: owner.tenant }, { partial: true });
    legacy.nordigenRequisitionKey = requisition;
    const cases: [string, boolean, Partial<Transaction>, Account?, string?][] = [
      ['typed', false, {}],
      ['imported', false, { nordigenInternalTransactionId: 'statement-1' }],
      ['simplefin', true, { nordigenInternalTransactionId: 'simplefin:1' }],
      ['enable banking', true, { enableBankingTransactionId: 'eb-1' }],
      ['gocardless', true, { nordigenInternalTransactionId: 'gc-1' }, legacy],
      ['gocardless before the move', true, { nordigenInternalTransactionId: 'gc-2' }, moved, '2026-02-10T23:30:00Z'],
      ['imported after the move', false, { nordigenInternalTransactionId: 'statement-2' }, moved, '2026-02-11T00:30:00Z'],
    ];
    for (const [description, , ids, account, date] of cases) Object.assign(await addTransaction(em, owner, { account, amount: -1, date: new Date(date ?? '2026-02-01T00:00:00Z'), status: 'BOOKED' }), ids, { description });
    await em.flush();

    const { data } = await exportFor(scopeOf(owner));

    const expected = cases.map(([description, synced]) => [description, synced]);
    expect(data('transactions').map((row) => [row['description'], row['bankSynced']])).toEqual(expected);
    const rows = await em.find(Transaction, { tenantKey: owner.tenant }, { filters: false, orderBy: { transactionKey: 'asc' }, populate: ['accountKey'] });
    expect(rows.map((row) => [row.description, isBankSyncedTransaction(row)])).toEqual(expected);
  });

  describe('a rule that names a deleted account', () => {
    async function exportedRules(naming: (accounts: { gone: number; live: number; partnerGone: number; partnerLive: number }) => number[], operator: 'in' | 'not_in' = 'in') {
      const em = db.em();
      const owner = await seedHousehold(em);
      const partner = await addPartner(em, owner);
      const gone = await addAccount(em, owner, { name: 'Closed card' });
      const partnerGone = await addAccount(em, owner, { isPrivate: true, name: 'Partner old', owner: partner });
      const partnerLive = await addAccount(em, owner, { isPrivate: true, name: 'Partner own', owner: partner });
      const values = naming({ gone: gone.accountKey, live: owner.account.accountKey, partnerGone: partnerGone.accountKey, partnerLive: partnerLive.accountKey });
      em.create(Rule, { actions: [{ type: 'mark_reviewed' }], conditions: [{ field: 'account', operator, values }, { field: 'description', operator: 'contains', source: 'cleaned', value: 'shop' }], name: 'Named', position: 0, tenantKey: owner.tenant }, { partial: true });
      gone.deletedAt = new Date();
      partnerGone.deletedAt = new Date();
      await em.flush();
      return (await exportFor(scopeOf(owner))).data('rules');
    }

    it.each(['in', 'not_in'] as const)('is exported for its live accounts (%s)', async (operator) => {
      const rules = await exportedRules(({ gone, live }) => [live, gone], operator);

      expect(rules).toEqual([expect.objectContaining({ conditions: [{ field: 'account', operator, values: [1] }, expect.objectContaining({ field: 'description' })], name: 'Named' })]);
    });

    it('keeps an account condition naming none when no account is left, never dropping it', async () => {
      const rules = await exportedRules(({ gone }) => [gone]);

      expect(rules).toEqual([expect.objectContaining({ conditions: [{ field: 'account', operator: 'in', values: [] }, expect.objectContaining({ field: 'description' })] })]);
    });

    it("stays out when it also names another member's private account, deleted or not", async () => {
      expect(await exportedRules(({ gone, live, partnerLive }) => [live, gone, partnerLive])).toEqual([]);
      expect(await exportedRules(({ gone, live, partnerGone }) => [live, gone, partnerGone])).toEqual([]);
    });
  });

  it('shows the other member by first name and role only', async () => {
    const { owner, partner } = await households();

    const archive = await exportFor(scopeOf(owner, partner));

    expect(archive.manifest.exportedBy.memberId).toBe(1);
    expect(archive.data('members')).toEqual([
      expect.objectContaining({ email: partner.emailAddress, id: 1, isExporter: true }),
      { email: null, firstName: 'Owner', id: 2, isExporter: false, lastName: null, role: 'owner' },
    ]);
    expect(archive.manifest.household.ownerMemberId).toBe(2);
    expect(archive.text).not.toContain(owner.appuser.emailAddress);
  });

  describe('format', () => {
    it('lists every file with its row count and SHA-256 in the manifest', async () => {
      const { owner } = await households();

      const archive = await exportFor(scopeOf(owner));

      expect(archive.manifest.formatVersion).toBe(EXPORT_FORMAT_VERSION);
      const paths = Object.keys(archive.entries).filter((path) => path !== 'manifest.json').sort();
      expect(archive.manifest.files.map((file) => file.path).sort()).toEqual(paths);
      for (const file of archive.manifest.files) {
        const bytes = archive.file(file.path);
        expect(file.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
        expect(file.bytes).toBe(bytes.length);
        const rows = file.path.endsWith('.json') ? archive.data(file.path.slice(5, -5)).length : archive.csv(file.path.slice(4, -4)).trim().split('\n').length - 1;
        expect(file.rows).toBe(rows);
      }
    });

    it('refers between files by export-local ids, never database keys', async () => {
      const { owner } = await households();

      const archive = await exportFor(scopeOf(owner));

      const transaction = requireRow(archive.data('transactions'), (row) => row['description'] === 'SECRET-DESCRIPTION');
      const account = requireRow(archive.data('accounts'), (row) => row['id'] === transaction['accountId']);
      expect(account['name']).toBe('SECRET-ACCOUNT');
      const merchant = requireRow(archive.data('merchants'), (row) => row['id'] === transaction['merchantId']);
      expect(merchant['name']).toBe('SECRET-MERCHANT');
      const splits = archive.data('transaction-splits').filter((row) => row['transactionId'] === transaction['id']);
      const category = requireRow(archive.data('categories'), (row) => row['id'] === requireRow(splits)['categoryId']);
      expect(category['name']).toBe('category-secret');
      const rule = requireRow(archive.data('rules'), (row) => row['name'] === 'SECRET-RULE');
      expect(rule['conditions']).toEqual([{ field: 'account', operator: 'in', values: [account['id']] }]);
      expect(rule['actions']).toEqual([{ categoryId: category['id'], type: 'set_category' }]);
      expect(Object.keys(transaction)).not.toContain('transactionKey');
    });

    it('writes amounts as exact decimals and dates as ISO strings, in JSON and CSV', async () => {
      const { owner } = await households();

      const archive = await exportFor(scopeOf(owner));

      const transaction = requireRow(archive.data('transactions'), (row) => row['description'] === 'SHARED-DESCRIPTION');
      expect(transaction).toEqual(expect.objectContaining({ date: '2026-07-11T12:00:00.000Z', settlementAmount: '-42.5', settlementCurrency: 'EUR' }));
      const lines = archive.csv('transactions').replace(/^\ufeff/u, '').trim().split('\n');
      expect(lines[0]).toBe('id,date,account,description,merchant,category,tags,amount,currency,original_amount,original_currency,type,status,notes,hidden');
      const row = requireRow(lines, (line) => line.includes('SHARED-DESCRIPTION')).split(',');
      expect(row[1]).toBe('2026-07-11');
      expect(row[5]).toBe('category-shared | ');
      expect(row[6]).toBe('tag-shared');
      expect(row[7]).toBe('-42.5');
    });

    it('uses the edited amount in the spreadsheet and preserves both amounts in the backup', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      const transaction = await addTransaction(em, owner, { amount: -42.5, date: new Date('2026-07-11T12:00:00Z'), status: 'BOOKED' });
      transaction.editedSettlementAmount = 0;
      await em.flush();

      const archive = await exportFor(scopeOf(owner));

      expect(archive.data('transactions')).toEqual([expect.objectContaining({ editedSettlementAmount: '0', settlementAmount: '-42.5' })]);
      const csvRows = archive.csv('transactions').trim().split('\n');
      expect(csvRows[1]?.split(',')[7]).toBe('0');
    });

    it('writes portfolio transactions with assets by symbol and holdings from the portfolio service', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      const { asset, portfolio } = await seedPortfolio(em, owner);
      const buy = await em.findOneOrFail(FinancialTransactionType, { financialTransactionTypeKey: FINANCIAL_TRANSACTION_TYPES.BUY });
      asset.isin = 'US0378331005';
      em.create(FinancialTransaction, { appuserKey: owner.appuser, financialAssetKey: asset, financialTransactionTypeKey: buy, internalTransactionId: 'internal-ft-1', portfolioKey: portfolio, quantity: 3, settlementAmount: 450.75, settlementCurrencyKey: owner.currency, settlementUnitAmount: 150.25, tenantKey: owner.tenant, transactionDate: new Date('2026-03-02T00:00:00Z') }, { partial: true });
      await em.flush();

      const archive = await exportFor(scopeOf(owner), {
        holdings: ({ portfolioKey }) => Promise.resolve(portfolioKey === portfolio.portfolioKey ? [{ averageBuyPrice: 150.25, currency: 'EUR', currentPrice: 160, currentValue: 480, financialAssetName: 'Apple', financialAssetSymbol: 'AAPL', financialAssetType: 'Stock', quantity: 3 }] : []),
      });

      expect(archive.data('portfolio-transactions')).toEqual([expect.objectContaining({ asset: expect.objectContaining({ isin: 'US0378331005', symbol: 'AAPL' }), portfolioId: 1, quantity: '3', settlementAmount: '450.75', type: 'BUY' })]);
      expect(archive.text).not.toContain('internal-ft-1');
      expect(archive.csv('holdings').replace(/^\ufeff/u, '').trim().split('\n')).toEqual([
        'portfolio,symbol,asset,asset_type,quantity,average_buy_price,current_price,current_value,currency',
        'Shares,AAPL,Apple,Stock,3,150.25,160,480,EUR',
      ]);
    });

    it('writes the price, average and quantity of a coin worth far below a cent as plain decimals', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      await seedPortfolio(em, owner);
      const coin = { averageBuyPrice: 1.1e-7, currency: 'EUR', currentPrice: 1.2e-7, currentValue: 0, financialAssetName: 'Coin', financialAssetSymbol: 'COIN', financialAssetType: 'Crypto', quantity: 1e-8 };

      const archive = await exportFor(scopeOf(owner), { holdings: () => Promise.resolve([coin, { ...coin, currentPrice: null }]) });

      expect(archive.csv('holdings').trim().split('\n').slice(1)).toEqual([
        'Shares,COIN,Coin,Crypto,0.00000001,0.00000011,0.00000012,0,EUR',
        'Shares,COIN,Coin,Crypto,0.00000001,0.00000011,,0,EUR',
      ]);
    });

    it('writes a converted price with the decimals of the quote, and under 0.1 at least four significant digits, not the rate\'s', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      await seedPortfolio(em, owner);
      const holding = { averageBuyPrice: 1, currency: 'EUR', currentValue: 1, financialAssetName: 'Asset', financialAssetSymbol: 'A', financialAssetType: 'Stock', quantity: 1 };
      // [price in the reader's currency, price quoted, price written]
      const prices = [
        [122.85401425, 130.25, '122.85'],
        [308.00466424, 268.795, '308.005'],
        [4.95188925, 5.25, '4.95'],
        [0.1234567, 1, '0.12'],
        [0.1, 1, '0.1'],
        [0.0943217, 1, '0.09432'],
        [0.000011318604, 0.000012, '0.00001132'],
        [0.000305, 5, '0.000305'],
        [48213.4567, 52000, '48213.46'],
        [0.123456, 0.123456, '0.123456'],
        [0, 0, '0'],
      ] as const;

      const archive = await exportFor(scopeOf(owner), {
        holdings: () => Promise.resolve(prices.map(([currentPrice, currentPriceInAssetCurrency]) => ({ ...holding, currentPrice, currentPriceInAssetCurrency }))),
      });

      expect(archive.csv('holdings').trim().split('\n').slice(1).map((line) => line.split(',')[6])).toEqual(prices.map(([, , written]) => written));
    });

    it('leaves an average buy price whose trades miss an exchange rate empty, never a mixed figure', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      const { portfolio } = await seedPortfolio(em, owner);
      const holding = { averageBuyPrice: 93.33, currency: 'EUR', currentPrice: 160, currentValue: 480, financialAssetName: 'Apple', financialAssetSymbol: 'AAPL', financialAssetType: 'Stock', quantity: 3 };

      const archive = await exportFor(scopeOf(owner), {
        holdings: ({ portfolioKey }) => Promise.resolve(portfolioKey === portfolio.portfolioKey ? [{ ...holding, completeness: { isComplete: false } }] : []),
      });

      expect(archive.csv('holdings').replace(/^\ufeff/u, '').trim().split('\n')[1]).toBe('Shares,AAPL,Apple,Stock,3,,160,480,EUR');
    });

    it('streams a household larger than one read batch', async () => {
      const em = db.em();
      const owner = await seedHousehold(em);
      for (let index = 0; index < 1205; index += 1) {
        em.create(Transaction, { accountKey: owner.account, appuserKey: owner.appuser, description: `Row ${index}`, settlementAmount: -1, settlementCurrencyKey: owner.currency, tenantKey: owner.tenant, transactionDate: new Date('2026-01-01T00:00:00Z'), transactionStatusKey: owner.statuses.BOOKED }, { partial: true });
      }
      await em.flush();

      const archive = await exportFor(scopeOf(owner));

      const ids = archive.data('transactions').map((row) => row['id']);
      expect(ids).toHaveLength(1205);
      expect(new Set(ids).size).toBe(1205);
      expect(requireRow(archive.manifest.files, (file) => file.path === 'csv/transactions.csv').rows).toBe(1205);
    });
  });

});
