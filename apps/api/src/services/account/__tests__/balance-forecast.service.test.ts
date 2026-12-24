import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it } from 'vitest';

import { addAccount, addMerchant, addPartner, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Account } from '@entity/Account';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import type { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import { loadRecurringSchedule } from '@service/recurring/recurring-schedule.service';
import { RecurringAmountType, RecurringCadence, RecurringOccurrenceMatchStatus, RecurringSeriesSource, RecurringSeriesStatus, RecurringSeriesType } from '@service/recurring/recurring-types';

import { forecastBalances } from '../balance-forecast.service';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const from = day('2026-03-01');

interface SeriesInput {
  account?: Account;
  amountType?: RecurringAmountType;
  averageAmount?: null | number;
  currencyKey: Currency;
  displayName: string;
  expectedAmount?: null | number;
  expectedAmountMax?: null | number;
  nextExpectedAt: Date;
  tenantKey: Tenant;
}

async function addOccurrence(
  em: EntityManager,
  input: { amount: number; currencyKey: Currency; date: Date; matchStatus: RecurringOccurrenceMatchStatus; series: RecurringSeries; transaction?: Transaction },
) {
  em.create(RecurringOccurrence, {
    amount: input.amount,
    currencyKey: input.currencyKey,
    matchStatus: input.matchStatus,
    occurrenceDate: input.date,
    recurringSeriesKey: input.series,
    transactionKey: input.transaction,
  }, { partial: true });
  await em.flush();
}

async function addSeries(em: EntityManager, input: SeriesInput) {
  const series = em.create(RecurringSeries, {
    accountKey: input.account,
    amountType: input.amountType ?? RecurringAmountType.fixed,
    averageAmount: input.averageAmount,
    cadence: RecurringCadence.monthly,
    cadenceConfidence: 100,
    confidenceScore: 100,
    currencyKey: input.currencyKey,
    detectionVersion: 1,
    displayName: input.displayName,
    expectedAmount: input.expectedAmount,
    expectedAmountMax: input.expectedAmountMax,
    nextExpectedAt: input.nextExpectedAt,
    normalizedMerchantKey: input.displayName.toLowerCase(),
    occurrenceCount: 1,
    source: RecurringSeriesSource.detected,
    status: RecurringSeriesStatus.confirmed,
    tenantKey: input.tenantKey,
    type: RecurringSeriesType.bill,
  }, { partial: true });
  await em.flush();
  return series;
}

describe('forecastBalances', () => {
  const db = useTestDatabase();

  it('excludes closed accounts and the bills that were attached to them', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const closed = await addAccount(em, household, { balance: 825, name: 'Closed account' });
    closed.closed = true;
    await addSeries(em, { account: closed, currencyKey: household.currency, displayName: 'Old bill', expectedAmount: 125, nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });

    const forecast = await forecastBalances(em, { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });

    expect(forecast.accounts.map(({ accountKey }) => accountKey)).toEqual([household.account.accountKey]);
    expect(forecast.total).toMatchObject({ openingBalance: 1000, projected: [] });
  });

  it('returns a daily series and its low point from the current balance and the projected bills', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addSeries(em, { account: household.account, currencyKey: household.currency, displayName: 'Rent', expectedAmount: 100, nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });

    const forecast = await forecastBalances(em, { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });

    expect(forecast.accounts).toHaveLength(1);
    expect(forecast.accounts[0]!.points).toHaveLength(30);
    expect(forecast.accounts[0]!.points[0]).toEqual({ balance: 1000, date: '2026-03-01' });
    expect(forecast.accounts[0]!.points[5]).toEqual({ balance: 900, date: '2026-03-06' });
    expect(forecast.accounts[0]!.lowPoint).toEqual({ balance: 900, date: '2026-03-06' });
    expect(forecast.accounts[0]!.projected).toEqual([
      { accountKey: household.account.accountKey, amount: 100, currency: 'EUR', date: '2026-03-06', name: 'Rent', seriesKey: expect.any(Number) },
    ]);
    expect(forecast.total).toMatchObject({ currency: 'EUR', lowPoint: { balance: 900, date: '2026-03-06' }, openingBalance: 1000 });
  });

  it('drops a bill already paid early, so it never counts twice', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const series = await addSeries(em, { account: household.account, currencyKey: household.currency, displayName: 'Rent', expectedAmount: 100, nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });
    await addOccurrence(em, { amount: 100, currencyKey: household.currency, date: day('2026-03-04'), matchStatus: RecurringOccurrenceMatchStatus.matched, series });

    const forecast = await forecastBalances(em, { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });

    expect(forecast.accounts[0]!.projected).toEqual([]);
    expect(forecast.accounts[0]!.points.every((point) => point.balance === 1000)).toBe(true);
    expect(forecast.accounts[0]!.lowPoint).toEqual({ balance: 1000, date: '2026-03-01' });
    expect(forecast.totals[0]!.projected).toEqual([]);
  });

  it('puts a bill back in the forecast when the bank reverses a linked payment with a saved edit', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const date = day('2026-03-04');
    const series = await addSeries(em, { account: household.account, currencyKey: household.currency, displayName: 'Rent', expectedAmount: 100, nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });
    const payment = await addTransaction(em, household, { amount: -100, date, status: 'BOOKED' });
    await addOccurrence(em, { amount: 100, currencyKey: household.currency, date, matchStatus: RecurringOccurrenceMatchStatus.matched, series, transaction: payment });
    const usd = await currencyFor(em, 'USD');
    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, {
      appuserCurrencyKey: usd, appuserSettlementAmount: -125, editedSettlementAmount: -100, uneditedSettlementAmount: -40,
    });
    await expect(loadRecurringSchedule({ em, from, tenantKey: household.tenant.tenantKey, to: day('2026-03-10') })).resolves.toMatchObject([
      { currency: 'USD', date, expectedAmount: 50, status: 'paid' },
    ]);

    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, {
      editedSettlementAmount: -100, uneditedSettlementAmount: 100,
    });

    const forecast = await forecastBalances(em, { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });

    expect(forecast.accounts[0]?.projected).toMatchObject([{ amount: 100, date: '2026-03-06', name: 'Rent' }]);
  });

  it('puts a bill back in the forecast after its linked payment expires or becomes a transfer', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const date = day('2026-03-04');
    const series = await addSeries(em, { account: household.account, currencyKey: household.currency, displayName: 'Rent', expectedAmount: 100, nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });
    const transaction = await addTransaction(em, household, { amount: -100, date, status: 'PENDING' });
    await addOccurrence(em, { amount: 100, currencyKey: household.currency, date, matchStatus: RecurringOccurrenceMatchStatus.matched, series, transaction });
    const forecast = () => forecastBalances(db.em(), { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });

    await em.nativeUpdate(Transaction, { transactionKey: transaction.transactionKey }, { transactionStatusKey: household.statuses.BOOKED });
    expect((await forecast()).accounts[0]?.projected).toEqual([]);
    await em.nativeUpdate(Transaction, { transactionKey: transaction.transactionKey }, { transactionStatusKey: household.statuses.EXPIRED });
    const unpaid = await forecast();
    expect(unpaid.accounts[0]?.projected).toEqual([expect.objectContaining({ amount: 100, date: '2026-03-06', name: 'Rent' })]);
    expect(unpaid.accounts[0]?.lowPoint).toEqual({ balance: 900, date: '2026-03-06' });
    expect(unpaid.total?.lowPoint).toEqual({ balance: 900, date: '2026-03-06' });

    const transfer = em.create(TransactionType, { displayName: 'Transfer out', name: 'TRANSFER_OUT' }, { partial: true });
    await em.flush();
    await em.nativeUpdate(Transaction, { transactionKey: transaction.transactionKey }, { transactionStatusKey: household.statuses.BOOKED, transactionTypeKey: transfer });
    expect((await forecast()).accounts[0]?.projected).toEqual(unpaid.accounts[0]?.projected);
  });

  it('keeps each account in its own currency and reports a total per currency', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const usd = await currencyFor(em, 'USD');
    const usdAccount = await addAccount(em, household, { balance: 500, currency: usd, name: 'Dollar account' });
    await addSeries(em, { account: household.account, currencyKey: household.currency, displayName: 'Rent', expectedAmount: 100, nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });
    await addSeries(em, { account: usdAccount, currencyKey: usd, displayName: 'Phone', expectedAmount: 50, nextExpectedAt: day('2026-03-07'), tenantKey: household.tenant });

    const forecast = await forecastBalances(em, { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });

    expect(forecast.accounts.map((series) => [series.currency, series.lowPoint])).toEqual([
      ['EUR', { balance: 900, date: '2026-03-06' }],
      ['USD', { balance: 450, date: '2026-03-07' }],
    ]);
    expect(forecast.totals.map((total) => [total.currency, total.openingBalance, total.lowPoint])).toEqual([
      ['EUR', 1000, { balance: 900, date: '2026-03-06' }],
      ['USD', 500, { balance: 450, date: '2026-03-07' }],
    ]);
    expect(forecast.total).toBeNull();
  });

  it('limits the missing amount of an unassigned bill to the bill\'s currency', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const usd = await currencyFor(em, 'USD');
    await addAccount(em, household, { balance: 500, currency: usd, name: 'Dollar account' });
    await addSeries(em, { currencyKey: usd, displayName: 'Unestimated bill', nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });

    const forecast = await forecastBalances(em, { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });

    expect(forecast.totals.map(({ complete, currency }) => ({ complete, currency }))).toEqual([
      { complete: true, currency: 'EUR' },
      { complete: false, currency: 'USD' },
    ]);
  });

  it('counts a series with no account toward the total only', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addSeries(em, { currencyKey: household.currency, displayName: 'Household insurance', expectedAmount: 100, nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });

    const forecast = await forecastBalances(em, {
      accountKeys: [household.account.accountKey],
      days: 30,
      from,
      tenantKey: household.tenant.tenantKey,
      viewerAppuserKey: household.appuser.appuserKey,
    });

    expect(forecast.accounts[0]!.points.every((point) => point.balance === 1000)).toBe(true);
    expect(forecast.accounts[0]!.projected).toEqual([]);
    expect(forecast.totals[0]!.lowPoint).toEqual({ balance: 900, date: '2026-03-06' });
    expect(forecast.totals[0]!.projected).toHaveLength(1);
    expect(forecast.total).toBe(forecast.totals[0]);
  });

  it('uses a variable bill\'s average and a fixed bill\'s expected amount', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addSeries(em, { account: household.account, currencyKey: household.currency, displayName: 'Fixed bill', expectedAmount: 40, nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });
    await addSeries(em, {
      account: household.account,
      amountType: RecurringAmountType.variable,
      averageAmount: 80,
      currencyKey: household.currency,
      displayName: 'Variable bill',
      expectedAmount: 50,
      expectedAmountMax: 120,
      nextExpectedAt: day('2026-03-06'),
      tenantKey: household.tenant,
    });

    const forecast = await forecastBalances(em, { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });

    expect(forecast.accounts[0]!.projected.map((item) => [item.name, item.amount])).toEqual([
      ['Fixed bill', 40],
      ['Variable bill', 80],
    ]);
    expect(forecast.accounts[0]!.lowPoint).toEqual({ balance: 880, date: '2026-03-06' });
  });

  it('shows the owner their private account but never another member or another household', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const privateAccount = await addAccount(em, household, { balance: 500, isPrivate: true, name: 'Private savings' });
    await addSeries(em, { account: household.account, currencyKey: household.currency, displayName: 'Shared rent', expectedAmount: 100, nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });
    await addSeries(em, { account: privateAccount, currencyKey: household.currency, displayName: 'Private gym', expectedAmount: 200, nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });

    const neighbour = await seedHousehold(em);
    await addSeries(em, { account: neighbour.account, currencyKey: neighbour.currency, displayName: 'Neighbour rent', expectedAmount: 999, nextExpectedAt: day('2026-03-06'), tenantKey: neighbour.tenant });

    const asPartner = await forecastBalances(em, { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: partner.appuserKey });
    expect(asPartner.accounts.map((series) => series.accountKey)).toEqual([household.account.accountKey]);
    expect(asPartner.totals).toEqual([expect.objectContaining({ lowPoint: { balance: 900, date: '2026-03-06' }, openingBalance: 1000 })]);
    expect(asPartner.totals[0]!.projected.map((item) => item.name)).toEqual(['Shared rent']);

    const asOwner = await forecastBalances(em, { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });
    expect(asOwner.accounts.map((series) => series.accountKey).sort((a, b) => a - b)).toEqual([household.account.accountKey, privateAccount.accountKey].sort((a, b) => a - b));
    expect(asOwner.totals).toEqual([expect.objectContaining({ lowPoint: { balance: 1200, date: '2026-03-06' }, openingBalance: 1500 })]);
    expect(asOwner.totals[0]!.projected.map((item) => item.name).sort()).toEqual(['Private gym', 'Shared rent']);

    // Asking for the partner's private account explicitly finds nothing: it is invisible.
    const hidden = await forecastBalances(em, {
      accountKeys: [privateAccount.accountKey],
      days: 30,
      from,
      tenantKey: household.tenant.tenantKey,
      viewerAppuserKey: partner.appuserKey,
    });
    expect(hidden.accounts).toEqual([]);
    expect(hidden.totals).toEqual([]);
    expect(hidden.total).toBeNull();
  });

  describe('a bill on an account in another currency than its owner\'s', () => {
    /** A bill the detector stored in the owner's EUR, whose charges settled in the account's USD. */
    async function seedDollarBill(input: { amounts?: number[]; amountType?: RecurringAmountType } = {}) {
      const em = db.em();
      const household = await seedHousehold(em);
      const usd = await currencyFor(em, 'USD');
      const account = await addAccount(em, household, { balance: 1000, currency: usd, name: 'Dollar account' });
      const series = await addSeries(em, { account, amountType: input.amountType, averageAmount: 80, currencyKey: household.currency, displayName: 'Rent', expectedAmount: 80, nextExpectedAt: day('2026-03-06'), tenantKey: household.tenant });
      for (const [index, amount] of (input.amounts ?? []).entries()) {
        const date = new Date(Date.UTC(2026, index, 6));
        const transaction = await addTransaction(em, household, { account, amount: -amount, date, status: 'BOOKED' });
        await em.nativeUpdate(Transaction, { transactionKey: transaction.transactionKey }, { appuserSettlementAmount: -80, originalCurrencyKey: usd, settlementCurrencyKey: usd });
        await addOccurrence(em, { amount: 80, currencyKey: household.currency, date, matchStatus: RecurringOccurrenceMatchStatus.matched, series, transaction });
      }
      const forecast = async () => {
        const result = await forecastBalances(db.em(), { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });
        return { account: result.accounts.find((item) => item.accountKey === account.accountKey)!, totals: result.totals };
      };
      return { em, forecast, household, series, usd };
    }

    it('takes the amount its latest charge settled at, whatever the exchange rate', async () => {
      const { em, forecast, household, usd } = await seedDollarBill({ amounts: [95, 100] });
      em.create(ExchangeRate, { date: day('2026-02-28'), fromCurrency: household.currency, rate: 2, toCurrency: usd }, { partial: true });
      await em.flush();

      const { account, totals } = await forecast();
      expect(account).toMatchObject({ complete: true, lowPoint: { balance: 900, date: '2026-03-06' }, projected: [{ amount: 100, currency: 'USD', date: '2026-03-06' }] });
      expect(totals.map(({ currency, lowPoint }) => [currency, lowPoint?.balance])).toEqual([['EUR', 1000], ['USD', 900]]);
    });

    it.each([
      { amountType: RecurringAmountType.fixed, bank: true, expected: 50 },
      { amountType: RecurringAmountType.variable, bank: true, expected: 75 },
      // A person's own entry is what they say it is.
      { amountType: RecurringAmountType.fixed, bank: false, expected: 20 },
    ])('projects $expected for a $amountType bill whose latest charge of 50 was edited to 20 (sent by the bank: $bank)', async ({ amountType, bank, expected }) => {
      const { em, forecast, household } = await seedDollarBill({ amounts: [100, 50], amountType });
      const latest = await em.findOneOrFail(Transaction, { tenantKey: household.tenant, transactionDate: day('2026-02-06') });
      await em.nativeUpdate(Transaction, { transactionKey: latest.transactionKey }, {
        editedSettlementAmount: -20, enableBankingTransactionId: bank ? 'bill-charge' : undefined, settlementAmount: -20, uneditedSettlementAmount: -50,
      });

      expect((await forecast()).account.projected).toMatchObject([{ amount: expected, currency: 'USD' }]);
    });

    it('averages the charges of a variable bill', async () => {
      const { forecast } = await seedDollarBill({ amounts: [100, 150], amountType: RecurringAmountType.variable });
      expect((await forecast()).account.projected).toMatchObject([{ amount: 125, currency: 'USD' }]);
    });

    it('converts the stored amount at the latest rate when no charge states one', async () => {
      const { em, forecast, household, usd } = await seedDollarBill();
      for (const [date, rate] of [['2026-02-01', 3], ['2026-02-28', 1.25], ['2026-03-15', 9]] as const) {
        em.create(ExchangeRate, { date: day(date), fromCurrency: household.currency, rate, toCurrency: usd }, { partial: true });
      }
      await em.flush();
      expect((await forecast()).account).toMatchObject({ complete: true, projected: [{ amount: 100, currency: 'USD' }] });
    });

    it('leaves the bill out and says so with neither a charge nor a rate', async () => {
      const { forecast } = await seedDollarBill();
      expect((await forecast()).account).toMatchObject({ complete: false, lowPoint: { balance: 1000 }, projected: [] });
    });

    it('never takes an amount from another household\'s charges', async () => {
      const { em, forecast, series, usd } = await seedDollarBill();
      const neighbour = await seedHousehold(em);
      const account = await addAccount(em, neighbour, { balance: 1, currency: usd });
      const transaction = await addTransaction(em, neighbour, { account, amount: -777, currency: usd, date: day('2026-02-06'), status: 'BOOKED' });
      await addOccurrence(em, { amount: 777, currencyKey: usd, date: day('2026-02-06'), matchStatus: RecurringOccurrenceMatchStatus.matched, series, transaction });
      expect((await forecast()).account).toMatchObject({ complete: false, projected: [] });
    });
  });

  describe('a bill whose payment is pending', () => {
    /** 800 of rent pending on an account whose balance of 1000 is a booked figure, unless `includesPending` says otherwise. */
    async function seedPendingRent(input: { bankLinked?: boolean; expected?: string; includesPending?: boolean | null; paid?: string } = {}) {
      const em = db.em();
      const household = await seedHousehold(em);
      const { account } = household;
      if (input.bankLinked ?? true) {
        account.bankConnectionKey = em.create(BankConnection, { appuserKey: household.appuser, externalId: `pending-${household.tenant.tenantKey}`, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
      }
      account.balanceIncludesPending = input.includesPending === undefined ? false : input.includesPending;
      await em.flush();
      const merchant = await addMerchant(em, household, 'Landlord');
      const pendingBill = async (bill: { amount: number; date: Date; expected: Date; name: string }) => {
        const series = await addSeries(em, { account, currencyKey: household.currency, displayName: bill.name, expectedAmount: bill.amount, nextExpectedAt: bill.expected, tenantKey: household.tenant });
        const transaction = await addTransaction(em, household, { amount: -bill.amount, date: bill.date, merchant, status: 'PENDING' });
        await addOccurrence(em, { amount: bill.amount, currencyKey: household.currency, date: bill.date, matchStatus: RecurringOccurrenceMatchStatus.matched, series, transaction });
        return { series, transaction };
      };
      const { series, transaction } = await pendingBill({ amount: 800, date: day(input.paid ?? '2026-03-01'), expected: day(input.expected ?? '2026-03-02'), name: 'Rent' });
      const forecast = async () => (await forecastBalances(db.em(), { days: 30, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey })).accounts[0]!;
      const setBalance = async (balance: number) => {
        account.balance = balance;
        await em.flush();
      };
      return { em, forecast, household, merchant, pendingBill, series, setBalance, transaction };
    }

    it.each([
      ['a bank-linked account with a booked balance', { bankLinked: true }],
      ['an account that lost its bank after a booked balance', { bankLinked: false }],
    ])('is still to be paid, once, on %s, and paid when it books', async (_case, input) => {
      const { em, forecast, household, setBalance, transaction } = await seedPendingRent(input);
      expect(await forecast()).toMatchObject({ lowPoint: { balance: 200, date: '2026-03-02' }, projected: [{ amount: 800, date: '2026-03-02' }] });

      await em.nativeUpdate(Transaction, { transactionKey: transaction.transactionKey }, { transactionStatusKey: household.statuses.BOOKED });
      await setBalance(200);
      expect(await forecast()).toMatchObject({ lowPoint: { balance: 200 }, projected: [] });
    });

    it.each([
      ['a bank balance that already includes it', { bankLinked: true, includesPending: true }],
      ['a bank balance not known to leave it out', { bankLinked: true, includesPending: null }],
      ['an account that lost its bank after a balance that includes it', { bankLinked: false, includesPending: true }],
      ['a restored account, whose balance has no known origin', { bankLinked: false, includesPending: null }],
    ])('counts as paid on %s', async (_case, input) => {
      const { forecast, setBalance } = await seedPendingRent(input);
      await setBalance(200);
      expect(await forecast()).toMatchObject({ lowPoint: { balance: 200 }, projected: [] });
    });

    describe('when a booked charge does not replace the pending row', () => {
      it.each([
        ['at an amount too far off to promote', { amount: 1040, paid: '2026-02-27' }, '2026-02-28'],
        ['too many days later to promote', { amount: 800, paid: '2026-02-23' }, '2026-03-01'],
        ['at another amount, dated a day before', { amount: 1040, paid: '2026-02-23' }, '2026-02-22'],
        ['at another amount, dated five days before', { amount: 1040, paid: '2026-02-23' }, '2026-02-18'],
      ])('is paid once it books %s', async (_case, { amount, paid }, bookedOn) => {
        const { em, forecast, household, merchant, setBalance } = await seedPendingRent({ expected: '2026-04-02', paid });
        await addTransaction(em, household, { amount: -amount, date: day(bookedOn), merchant, status: 'BOOKED' });
        await setBalance(-40);
        expect(await forecast()).toMatchObject({ lowPoint: { balance: -40 }, projected: [] });
      });

      it.each([
        ['with the same amount under another name', 800, 'TRF 0091 IMOB SA', '2026-02-21'],
        ['with the merchant inside the bank\'s text', 830, 'DD 0091 LANDLORD SA', '2026-02-21'],
        ['dated a day before the pending row', 800, 'TRF 0091 IMOB SA', '2026-02-19'],
      ])('is paid once a statement import books it %s', async (_case, amount, description, bookedOn) => {
        const { em, forecast, household, setBalance } = await seedPendingRent({ expected: '2026-04-02', paid: '2026-02-20' });
        const imported = await addTransaction(em, household, { amount: -amount, date: day(bookedOn), status: 'BOOKED' });
        await em.nativeUpdate(Transaction, { transactionKey: imported.transactionKey }, { description, descriptionDirty: description });
        await setBalance(200);
        expect(await forecast()).toMatchObject({ lowPoint: { balance: 200 }, projected: [] });
      });

      it('settles one of two bills at the same merchant, the one closest in amount', async () => {
        const { em, forecast, household, merchant, pendingBill } = await seedPendingRent();
        await pendingBill({ amount: 50, date: day('2026-02-27'), expected: day('2026-03-27'), name: 'Parking' });
        await addTransaction(em, household, { amount: -65, date: day('2026-03-01'), merchant, status: 'BOOKED' });
        expect((await forecast()).projected.map(({ amount, date, name }) => [name, amount, date])).toEqual([['Rent', 800, '2026-03-02'], ['Parking', 50, '2026-03-27']]);
      });

      it('settles both of two bills at the same merchant when both have booked', async () => {
        const { em, forecast, household, merchant, pendingBill } = await seedPendingRent({ expected: '2026-04-02', paid: '2026-02-26' });
        await pendingBill({ amount: 500, date: day('2026-02-20'), expected: day('2026-04-20'), name: 'Parking' });
        // The later charge is the closest to both; the earlier one can only be the parking.
        await addTransaction(em, household, { amount: -640, date: day('2026-02-27'), merchant, status: 'BOOKED' });
        await addTransaction(em, household, { amount: -100, date: day('2026-02-21'), merchant, status: 'BOOKED' });
        expect((await forecast()).projected.map(({ date, name }) => [name, date])).toEqual([['Parking', '2026-03-20']]);
      });

      it('keeps the bill when the booked charge is another bill\'s at the same merchant', async () => {
        const { em, forecast, household, merchant } = await seedPendingRent();
        const parking = await addSeries(em, { account: household.account, currencyKey: household.currency, displayName: 'Parking', expectedAmount: 50, nextExpectedAt: day('2026-04-01'), tenantKey: household.tenant });
        const transaction = await addTransaction(em, household, { amount: -50, date: day('2026-03-01'), merchant, status: 'BOOKED' });
        await addOccurrence(em, { amount: 50, currencyKey: household.currency, date: day('2026-03-01'), matchStatus: RecurringOccurrenceMatchStatus.matched, series: parking, transaction });
        expect((await forecast()).projected).toMatchObject([{ amount: 800, name: 'Rent' }]);
      });

      it('keeps the bill when the other rows are not its charge', async () => {
        const { em, forecast, household, merchant } = await seedPendingRent();
        const row = (amount: number, date: string, input: Partial<Parameters<typeof addTransaction>[2]> = {}) => addTransaction(em, household, { amount, date: day(date), merchant, status: 'BOOKED', ...input });
        await row(-800, '2026-02-23'); // six days before the pending row
        await row(800, '2026-03-01'); // money in
        await row(-30, '2026-03-01', { merchant: await addMerchant(em, household, 'Grocer') });
        await row(-800, '2026-03-01', { status: 'EXPIRED' });
        await row(-800, '2026-03-01', { account: await addAccount(em, household, { name: 'Other account' }) });
        const deleted = await row(-800, '2026-03-01');
        await em.nativeUpdate(Transaction, { transactionKey: deleted.transactionKey }, { deletedAt: new Date() });
        expect((await forecast()).projected).toMatchObject([{ amount: 800, name: 'Rent' }]);
      });

      it.each([
        [RecurringCadence.weekly, '2026-02-20', false],
        [RecurringCadence.weekly, '2026-02-23', false],
        [RecurringCadence.weekly, '2026-02-24', true],
        [RecurringCadence.biweekly, '2026-02-21', false],
        [RecurringCadence.biweekly, '2026-02-22', true],
      ])('a %s bill pending on the 27th and a charge booked on %s: settled is %s', async (cadence, bookedOn, settled) => {
        const { em, forecast, household, merchant, series } = await seedPendingRent({ expected: '2026-02-27', paid: '2026-02-27' });
        await em.nativeUpdate(RecurringSeries, { recurringSeriesKey: series.recurringSeriesKey }, { cadence });
        await addTransaction(em, household, { amount: -800, date: day(bookedOn), merchant, status: 'BOOKED' });
        expect((await forecast()).projected.filter(({ date }) => date === '2026-03-01')).toHaveLength(settled ? 0 : 1);
      });

      it('keeps a weekly bill when the booked charge is its next cycle\'s', async () => {
        const { em, forecast, household, merchant, series } = await seedPendingRent({ expected: '2026-02-27', paid: '2026-02-20' });
        await em.nativeUpdate(RecurringSeries, { recurringSeriesKey: series.recurringSeriesKey }, { cadence: RecurringCadence.weekly });
        await addTransaction(em, household, { amount: -800, date: day('2026-02-27'), merchant, status: 'BOOKED' });
        expect((await forecast()).projected.filter(({ date }) => date === '2026-03-01')).toHaveLength(1);
        await addTransaction(em, household, { amount: -800, date: day('2026-02-26'), hidden: true, merchant, status: 'BOOKED' });
        expect((await forecast()).projected.filter(({ date }) => date === '2026-03-01')).toHaveLength(0);
      });

      it('never reads another household\'s charges', async () => {
        const { em, forecast, household, merchant } = await seedPendingRent();
        const neighbour = await seedHousehold(em);
        await addTransaction(em, neighbour, { account: household.account, amount: -800, date: day('2026-03-01'), merchant, status: 'BOOKED' });
        expect((await forecast()).projected).toMatchObject([{ amount: 800, name: 'Rent' }]);
      });
    });

    it.each([
      ['30 days', '2026-01-30', ['2026-03-01', '2026-03-30']],
      ['31 days, more than a sync looks back', '2026-01-29', ['2026-03-29']],
    ])('after %s', async (_case, paid, dates) => {
      const { forecast } = await seedPendingRent({ expected: dates.at(-1), paid });
      expect((await forecast()).projected.map(({ date }) => date)).toEqual(dates);
    });

    it('counts today when its expected date has passed', async () => {
      const { forecast } = await seedPendingRent({ expected: '2026-02-27', paid: '2026-02-26' });
      const { points, projected } = await forecast();
      expect(points[0]).toEqual({ balance: 200, date: '2026-03-01' });
      // The next cycle's payment is still ahead.
      expect(projected.map(({ date }) => date)).toEqual(['2026-03-01', '2026-03-27']);
    });

    it('comes off at the pending amount when that differs from the expected one', async () => {
      const { em, forecast, transaction } = await seedPendingRent();
      await em.nativeUpdate(Transaction, { transactionKey: transaction.transactionKey }, { appuserSettlementAmount: -750, settlementAmount: -750 });
      expect((await forecast()).projected).toMatchObject([{ amount: 750 }]);
    });

    it('comes off at the bank\'s amount when a person edited it', async () => {
      const { em, forecast, transaction } = await seedPendingRent();
      await em.nativeUpdate(Transaction, { transactionKey: transaction.transactionKey }, { appuserSettlementAmount: -400, editedSettlementAmount: -400, settlementAmount: -400, uneditedSettlementAmount: -800 });
      expect(await forecast()).toMatchObject({ lowPoint: { balance: 200 }, projected: [{ amount: 800 }] });
    });
  });

  it('rejects a window outside the supported range', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const request = { days: 29, from, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey };

    await expect(forecastBalances(em, request)).rejects.toBeInstanceOf(RangeError);
    await expect(forecastBalances(em, { ...request, days: 91 })).rejects.toBeInstanceOf(RangeError);
  });
});
