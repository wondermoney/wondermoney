import { RequestContext } from '@mikro-orm/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { type Appuser, SupportedLanguages } from '@entity/Appuser';
import { Loan } from '@entity/Loan';
import { LoanAdjustment } from '@entity/LoanAdjustment';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { ManualAsset } from '@entity/ManualAsset';
import { ManualAssetValuation } from '@entity/ManualAssetValuation';
import { Portfolio, PortfolioAccountBalanceMode } from '@entity/Portfolio';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import { monthlyStorySubjectPeriod } from '@service/budget/aggregation-periods';
import type { MonthlyStoryFacts } from '@service/budget/aggregation-types';
import { MonthlyStoryNarrativeService } from '@service/budget/monthly-story-narrative.service';
import { LoanAdjustmentType, LoanAllocationSource, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { ManualAssetKind } from '@service/manual-asset/manual-asset-types';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { FinancialEmailUserWorkerService } from '../financial-email-user-worker.service';

type Dep<K extends keyof WorkerDeps> = NonNullable<WorkerDeps[K]>;
type WorkerDeps = NonNullable<ConstructorParameters<typeof FinancialEmailUserWorkerService>[0]>;

/** A month like any other, so that net worth is all the story has to tell. */
const FACTS: MonthlyStoryFacts = { budgetPressure: null, categoryDeltas: [], incomeBaseline: '1000', incomeSubject: '1000', recurringChanges: [], savingsRateBaseline: null, savingsRateSubject: null, spendingBaseline: '500', spendingSubject: '500' };

/*
 * The story tells the month that just ended, so its net worth is that month's: from the close of the
 * month before it to its own close, whenever the email is sent.
 */
describe('the net worth of a monthly story', () => {
  const db = useTestDatabase();
  afterEach(() => { vi.useRealTimers(); });

  /** An account with these balances, each from its moment on. */
  async function balances(rows: [at: string, balance: number][]) {
    const household = await seedHousehold(db.em());
    await db.em().getConnection().execute('update "account" set "created_at" = \'2026-01-01\', "balance" = ?, "appuser_currency_balance" = ?', [rows.at(-1)?.[1] ?? 0, rows.at(-1)?.[1] ?? 0]);
    for (const [at, balance] of rows) await addTransaction(db.em(), household, { amount: 1, appuserCurrencyBalance: balance, date: new Date(at), status: 'BOOKED' });
    return household;
  }

  async function addPortfolio(household: Household, values: [day: string, value: null | number][], options: { addedAt?: string; insideAccount?: boolean } = {}) {
    const em = db.em();
    const portfolio = em.create(Portfolio, { ...(options.insideAccount ? { accountBalanceMode: PortfolioAccountBalanceMode.INCLUDES_HOLDINGS, linkedAccountKey: household.account } : {}), currencyKey: household.currency, name: 'Shares', portfolioOwnerAppuserKey: household.appuser, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    for (const [day, value] of values) em.create(PortfolioSnapshot, { appuserCurrencyKey: value == null ? undefined : household.currency, appuserCurrencyTotalValue: value ?? undefined, currencyKey: household.currency, portfolioKey: portfolio, snapshotDate: new Date(day), totalValue: value ?? undefined }, { partial: true });
    await em.flush();
    await em.getConnection().execute('update "portfolio" set "created_at" = ? where "portfolio_key" = ?', [options.addedAt ?? '2026-01-01', portfolio.portfolioKey]);
  }

  /** An account that already held `balance` when it was added at `addedAt`. */
  async function addExistingAccount(household: Household, addedAt: string, balance: number) {
    const account = await addAccount(db.em(), household, { name: 'Savings' });
    await db.em().getConnection().execute('update "account" set "created_at" = ?, "balance" = ?, "appuser_currency_balance" = ?, "opening_balance" = ?, "opening_balance_date" = ? where "account_key" = ?', [addedAt, balance, balance, balance, addedAt, account.accountKey]);
    return account;
  }

  /** A home with these valuations, each from its day on. */
  async function addHome(household: Household, valuations: [day: string, value: number][], asset: { archivedAt?: Date; isPrivate?: boolean; owner?: Appuser } = {}) {
    const { owner = household.appuser, ...rest } = asset;
    const em = db.em();
    const home = em.create(ManualAsset, { currencyKey: household.currency, kind: ManualAssetKind.PROPERTY, name: 'Home', ownerAppuserKey: owner, tenantKey: household.tenant, ...rest }, { partial: true });
    for (const [day, value] of valuations) em.create(ManualAssetValuation, { manualAssetKey: home, tenantKey: household.tenant, valuationDate: new Date(day), value }, { partial: true });
    await em.flush();
  }

  /** A loan of €1,000 counted from `openedOn`, with these repayments of principal. */
  async function addLoan(household: Household, openedOn: string, options: { owner?: Appuser; repaid?: [day: string, amount: number][]; status?: LoanStatus } = {}) {
    const { owner = household.appuser, repaid = [], status = LoanStatus.ACTIVE } = options;
    const em = db.em();
    const loan = em.create(Loan, { currencyKey: household.currency, name: 'Car', openingBalanceDate: new Date(openedOn), openingPrincipalBalance: 1000, ownerAppuserKey: owner, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status, tenantKey: household.tenant, type: LoanType.AUTO_LOAN }, { partial: true });
    for (const [day, amount] of repaid) em.create(LoanAdjustment, { amount, createdByAppuserKey: owner, effectiveDate: new Date(day), loanKey: loan, tenantKey: household.tenant, type: LoanAdjustmentType.PRINCIPAL_DECREASE }, { partial: true });
    await em.flush();
    return loan;
  }

  /** €400 of principal repaid at `at`, which leaves the account at `balance`. */
  async function repay(household: Household, loan: Loan, at: string, balance: number) {
    const em = db.em();
    const payment = await addTransaction(em, household, { amount: -400, appuserCurrencyBalance: balance, date: new Date(at), status: 'BOOKED' });
    em.create(LoanRepaymentLink, { allocationSource: LoanAllocationSource.MANUAL, feeAmount: 0, interestAmount: 0, linkedByAppuserKey: household.appuser, loanKey: loan, paymentDate: new Date(at), principalAmount: 400, tenantKey: household.tenant, totalPaymentAmount: 400, transactionKey: payment }, { partial: true });
    await em.flush();
  }

  /** The story scheduled for `scheduledFor` and sent at `sentAt`: its net worth, and the text about it. */
  async function story(household: Household, scheduledFor: string, sentAt = scheduledFor) {
    vi.useFakeTimers({ now: new Date(sentAt), toFake: ['Date'] });
    const tenantKey = household.tenant.tenantKey;
    const aggregation = { aggregateMonthlyStory: vi.fn().mockResolvedValue({ appuserKey: household.appuser.appuserKey, diagnostics: {}, facts: FACTS, period: monthlyStorySubjectPeriod(scheduledFor), status: 'ok', tenantKey }) };
    const rendering = { renderMonthlyStory: vi.fn().mockResolvedValue({ headers: {}, html: '<html/>', subject: 'Story', text: 'text' }) };
    const orchestration = { deliverMonthlyStory: vi.fn().mockImplementation(async (input: { render: () => Promise<unknown> }) => { await input.render(); return { result: 'accepted' }; }) };
    const preferences = { getFreshWorkerEligibility: vi.fn().mockResolvedValue({ currencyCode: 'EUR', deliverySupported: true, effectiveEnabled: true, emailAddress: 'member@example.test', firstName: 'Member', language: SupportedLanguages.EN }) };
    // The deterministic text: the model only rewrites it.
    const narrative = new MonthlyStoryNarrativeService();
    const generate = vi.spyOn(narrative, 'generate').mockImplementation((facts, netWorth, monthLabel, language, currencyCode) => MonthlyStoryNarrativeService.prototype.generate.call(new MonthlyStoryNarrativeService(), facts, netWorth, monthLabel, language, currencyCode, { allowModel: false }));

    DI.em = db.orm.em;
    const outcome = await RequestContext.create(DI.em, () => new FinancialEmailUserWorkerService({
      aggregation: aggregation as unknown as Dep<'aggregation'>,
      householdsWithActivity: vi.fn().mockResolvedValue([tenantKey]),
      narrative,
      orchestration: orchestration as unknown as Dep<'orchestration'>,
      preferences: preferences as unknown as Dep<'preferences'>,
      rendering: rendering as unknown as Dep<'rendering'>,
    }).process({ appuserKey: household.appuser.appuserKey, scheduledFor, stream: 'monthlyStory' }));
    expect(outcome).toMatchObject({ result: 'accepted' });

    const [rendered] = rendering.renderMonthlyStory.mock.calls[0] as [{ narrativeSentences: string[]; netWorth: null | { subject: string } }];
    return {
      change: generate.mock.calls[0]?.[1],
      sentence: rendered.narrativeSentences.find((sentence) => sentence.includes('net worth')),
      shown: rendered.netWorth?.subject,
    };
  }

  const JULY_CHANGE = { change: { baseline: '3000', subject: '5000' }, sentence: 'Your net worth increased by €2,000.00 this month.', shown: '5000' };
  // €3,000 at the end of June, €5,000 at the end of July, €900 less on 1 August and €100 less on the 2nd.
  const SUMMER: [string, number][] = [['2026-05-10', 2000], ['2026-06-20', 3000], ['2026-07-10', 4500], ['2026-07-31', 5000], ['2026-08-01', 4100], ['2026-08-02', 4000]];

  it.each([
    ['on the 1st', '2026-08-01T08:00:00Z'],
    ['late, on the 3rd', '2026-08-03T08:00:00Z'],
  ])('is July\'s own change when it is sent %s', async (_name, sentAt) => {
    await expect(story(await balances(SUMMER), '2026-08-01T08:00:00Z', sentAt)).resolves.toEqual(JULY_CHANGE);
  });

  it('is January\'s across the year end', async () => {
    const household = await balances([['2026-11-10', 1000], ['2026-12-31', 2000], ['2027-01-15', 2600], ['2027-02-01', 9000]]);
    await expect(story(household, '2027-02-01T09:00:00Z')).resolves.toMatchObject({ change: { baseline: '2000', subject: '2600' }, shown: '2600' });
  });

  it('is December\'s when January sends it', async () => {
    const household = await balances([['2026-11-30', 1000], ['2026-12-31', 2000], ['2027-01-01', 9000]]);
    await expect(story(household, '2027-01-01T09:00:00Z')).resolves.toMatchObject({ change: { baseline: '1000', subject: '2000' }, shown: '2000' });
  });

  it('closes each month at midnight in Lisbon, as the rest of the story does', async () => {
    // Half past midnight on 1 July and on 1 August there; still the day before in UTC.
    const household = await balances([['2026-06-20T10:00:00Z', 3000], ['2026-06-30T23:30:00Z', 3500], ['2026-07-20T10:00:00Z', 5000], ['2026-07-31T23:30:00Z', 7000]]);
    await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toEqual(JULY_CHANGE);
  });

  it.each([
    ['the month before it', [['2026-07-31', 100]]],
    ['its own month', [['2026-06-30', 100], ['2026-07-31', null]]],
  ] as [string, [string, null | number][]][])('is left out when the close of %s is not fully known', async (_name, values) => {
    const household = await balances(SUMMER);
    await addPortfolio(household, values);
    await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toEqual({ change: null, sentence: undefined, shown: undefined });
  });

  describe('when what is counted changed during the month', () => {
    const FLAT: [string, number][] = [['2026-06-20', 3000], ['2026-07-31', 3000]];
    const UNTOLD = { change: { baseline: null, subject: '8000' }, sentence: undefined, shown: '8000' };

    it.each([
      ['on 10 July', '2026-07-10T10:00:00Z'],
      ['after midnight in Lisbon on 1 July', '2026-06-30T23:30:00Z'],
    ])('tells no change of an account added %s, only the figure', async (_name, addedAt) => {
      const household = await balances(FLAT);
      await addExistingAccount(household, addedAt, 5000);
      await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toEqual(UNTOLD);
    });

    it('tells no change of a portfolio added in the month, only the figure', async () => {
      const household = await balances(FLAT);
      await addPortfolio(household, [['2026-07-10', 5000], ['2026-07-31', 5000]], { addedAt: '2026-07-10T10:00:00Z' });
      await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toEqual(UNTOLD);
    });

    it('still tells it when the added portfolio is counted in an account it had, or the account came after the month', async () => {
      const household = await balances(SUMMER);
      await addPortfolio(household, [['2026-07-31', 700]], { addedAt: '2026-07-10T10:00:00Z', insideAccount: true });
      await addExistingAccount(household, '2026-08-01T07:00:00Z', 9000);
      await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toEqual(JULY_CHANGE);
    });

    it('still tells it when an account or a portfolio was removed, since neither close counts one', async () => {
      const household = await balances(SUMMER);
      const removed = await addExistingAccount(household, '2026-01-01T00:00:00Z', 9000);
      await addPortfolio(household, [['2026-06-30', 700]]);
      await db.em().getConnection().execute('update "account" set "deleted_at" = \'2026-07-20\' where "account_key" = ?', [removed.accountKey]);
      await db.em().getConnection().execute('update "portfolio" set "deleted_at" = \'2026-07-20\'');
      await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toEqual(JULY_CHANGE);
    });

    const only = (figure: string) => ({ change: { baseline: null, subject: figure }, sentence: undefined, shown: figure });
    const told = (baseline: string, subject: string, sentence: string) => ({ change: { baseline, subject }, sentence, shown: subject });

    it.each<[string, (household: Household) => Promise<unknown>, string]>([
      ['a home first valued in it', (household) => addHome(household, [['2026-07-10', 200_000]]), '203000'],
      ['a home archived in it', (household) => addHome(household, [['2026-01-10', 200_000]], { archivedAt: new Date('2026-07-10T10:00:00Z') }), '3000'],
      ['a loan that opens in it', (household) => addLoan(household, '2026-07-10'), '2000'],
      ['a loan closed in it with money still owed', (household) => addLoan(household, '2026-01-10', { repaid: [['2026-07-10', 400]], status: LoanStatus.CLOSED }), '3000'],
    ])('tells no change of %s, only the figure', async (_name, record, figure) => {
      const household = await balances(FLAT);
      await record(household);
      await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toEqual(only(figure));
    });

    it.each<[string, (household: Household) => Promise<unknown>, ReturnType<typeof told>]>([
      ['a home it already had being valued again', (household) => addHome(household, [['2026-01-10', 200_000], ['2026-07-10', 210_000]]), told('203000', '213000', 'Your net worth increased by €10,000.00 this month.')],
      ['a repayment on a loan it already had', (household) => addLoan(household, '2026-06-30', { repaid: [['2026-07-10', 400]] }), told('2000', '2400', 'Your net worth increased by €400.00 this month.')],
      ['the last of a loan being paid off', (household) => addLoan(household, '2026-01-10', { repaid: [['2026-07-10', 1000]], status: LoanStatus.PAID_OFF }), told('2000', '3000', 'Your net worth increased by €1,000.00 this month.')],
    ])('still tells the change of %s', async (_name, record, expected) => {
      const household = await balances(FLAT);
      await record(household);
      await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toEqual(expected);
    });

    it('tells no gain from a repayment after midnight in Lisbon on 1 August', async () => {
      const household = await balances(FLAT);
      await repay(household, await addLoan(household, '2026-01-10'), '2026-07-31T23:00:00Z', 2600);
      await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toMatchObject({ change: { baseline: '2000', subject: '2000' }, shown: '2000' });
    });

    it('tells no change of a loan closed with money still owed, its last repayment on 30 June in Lisbon', async () => {
      const household = await balances([['2026-06-20', 3400]]);
      await repay(household, await addLoan(household, '2026-01-10', { status: LoanStatus.CLOSED }), '2026-06-29T23:00:00Z', 3000);
      await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toEqual(only('3000'));
    });

    it('still tells it when what is new came after the month, or had gone before it', async () => {
      const household = await balances(SUMMER);
      await addHome(household, [['2026-08-01', 200_000]]);
      await addHome(household, [['2026-01-10', 200_000]], { archivedAt: new Date('2026-06-30T10:00:00Z') });
      await addLoan(household, '2026-08-01');
      await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toEqual(JULY_CHANGE);
    });

    it("judges by what each member can see: a partner's private home and loan leave the other's change told", async () => {
      const household = await balances(SUMMER);
      const partner = await addPartner(db.em(), household);
      await addHome(household, [['2026-07-10', 200_000]], { isPrivate: true, owner: partner });
      await addLoan(household, '2026-07-10', { owner: partner });
      const other = await seedHousehold(db.em());
      await addHome(other, [['2026-07-10', 200_000]]);
      await addLoan(other, '2026-07-10', { owner: household.appuser });

      await expect(story(household, '2026-08-01T08:00:00Z')).resolves.toEqual(JULY_CHANGE);
      await expect(story({ ...household, appuser: partner }, '2026-08-01T08:00:00Z')).resolves.toEqual(only('204000'));
    });
  });
});
