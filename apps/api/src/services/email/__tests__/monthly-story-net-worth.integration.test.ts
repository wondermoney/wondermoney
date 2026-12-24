import { RequestContext } from '@mikro-orm/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { addAccount, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { SupportedLanguages } from '@entity/Appuser';
import { Portfolio, PortfolioAccountBalanceMode } from '@entity/Portfolio';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import { monthlyStorySubjectPeriod } from '@service/budget/aggregation-periods';
import type { MonthlyStoryFacts } from '@service/budget/aggregation-types';
import { MonthlyStoryNarrativeService } from '@service/budget/monthly-story-narrative.service';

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
  });
});
