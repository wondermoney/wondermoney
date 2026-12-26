import type { EntityManager } from '@mikro-orm/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Loan } from '@entity/Loan';
import { LoanAdjustment } from '@entity/LoanAdjustment';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { Transaction } from '@entity/Transaction';
import loanRoutes from '@route/loan';
import manualAssetRoutes from '@route/manual-asset';
import netWorthRoutes from '@route/net-worth';
import { keepLoanBalancesCovered, writeBankTransaction } from '@service/loan/loan-balance-guard';
import { LoanAdjustmentType, LoanAllocationSource, LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';

interface Asset { linkedDebt: number }

/** What the tests read of the loan endpoints' answers. */
interface Answer {
  candidates: { outstandingPrincipal: number }[];
  loan: { nextPaymentDate: string; outstandingPrincipal: number };
  loans: { outstandingPrincipal: number }[];
  overview: { interestFeesThisMonth: number; totalOutstandingDebt: number };
  projection: { series: { baselineBalance: number; date: string }[] };
  repayments: { paymentDate: string }[];
  schedule: { rows: { date: string; paid: boolean }[] };
}

/*
 * A repayment's day is the one its payment has on the viewer's calendar, as the account's day is.
 * The loan here starts on 1 August 2026 with 10,000 owed, and its schedule is due on the 1st.
 */
describe('loan days on the viewer\'s calendar', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const loans = tenantHttp('/v1/loan', loanRoutes);
  const assets = tenantHttp('/v1/manual-assets', manualAssetRoutes);
  const netWorth = tenantHttp('/v1/net-worth', netWorthRoutes);

  afterEach(() => {
    vi.useRealTimers();
  });

  const clock = (now: string) => vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });

  async function household({ correction, opening = 10_000, opensOn = '2026-08-01', payments }: { correction?: { amount: number; day: string }; opening?: number; opensOn?: string; payments: { date: string; interest?: number; principal: number }[] }) {
    const em = db.em();
    const seeded = await seedHousehold(em);
    const loan = em.create(Loan, {
      amortizationMethod: LoanAmortizationMethod.FRENCH,
      annualInterestRateBps: 300,
      currencyKey: seeded.currency,
      firstPaymentDate: new Date('2026-07-01'),
      includeInNetWorth: true,
      name: 'Car loan',
      openingBalanceDate: new Date(opensOn),
      openingPrincipalBalance: opening,
      ownerAppuserKey: seeded.appuser,
      paymentDayOfMonth: 1,
      paymentFrequency: LoanPaymentFrequency.MONTHLY,
      rateType: LoanRateType.FIXED,
      status: LoanStatus.ACTIVE,
      tenantKey: seeded.tenant,
      termMonths: 12,
      type: LoanType.AUTO_LOAN,
    }, { partial: true });
    if (correction) {
      em.create(LoanAdjustment, { amount: correction.amount, createdByAppuserKey: seeded.appuser, effectiveDate: new Date(correction.day), loanKey: loan, tenantKey: seeded.tenant, type: LoanAdjustmentType.BALANCE_CORRECTION }, { partial: true });
    }
    for (const { date, interest = 0, principal } of payments) {
      const transaction = await addTransaction(em, seeded, { amount: -(principal + interest), date: new Date(date), status: 'BOOKED' });
      em.create(LoanRepaymentLink, {
        allocationSource: LoanAllocationSource.MANUAL,
        feeAmount: 0,
        interestAmount: interest,
        linkedByAppuserKey: seeded.appuser,
        loanKey: loan,
        paymentDate: new Date(date),
        principalAmount: principal,
        tenantKey: seeded.tenant,
        totalPaymentAmount: principal + interest,
        transactionKey: transaction,
      }, { partial: true });
    }
    await em.flush();
    const get = async (path: string, timezone?: string) => {
      const response = await loans.as(seeded.appuser).get(`/v1/loan${path}`).query(timezone ? { timezone } : {}).expect(200);
      return response.body as Answer;
    };
    return {
      ...seeded,
      loan,
      /** What each view says is owed: the loan's page, the list, the overview and net worth. */
      get,
      owed: async (timezone?: string) => {
        const { liabilities } = (await netWorth.as(seeded.appuser).get('/v1/net-worth').query(timezone ? { timezone } : {}).expect(200)).body as { liabilities: { loans: number } };
        return [
          (await get(`/${loan.loanKey}`, timezone)).loan.outstandingPrincipal,
          (await get('', timezone)).loans[0]?.outstandingPrincipal,
          (await get('/overview', timezone)).overview.totalOutstandingDebt,
          liabilities.loans,
        ];
      },
    };
  }

  const everywhere = (amount: number) => [amount, amount, amount, amount];

  /** Local midnight of 1 August, as the web form stored a past day, and local evening of 31 July. */
  const ZONES = [
    ['Pacific/Honolulu', '2026-08-01T10:00:00Z', '2026-07-31T23:59:00Z'],
    ['UTC', '2026-08-01T00:00:00Z', '2026-07-31T23:59:00Z'],
    ['Europe/Lisbon', '2026-07-31T23:00:00Z', '2026-07-31T22:59:00Z'],
    ['Pacific/Tongatapu', '2026-07-31T11:00:00Z', '2026-07-31T10:59:00Z'],
  ] as const;

  describe.each(ZONES)('in %s', (timezone, onStartDay, dayBefore) => {
    it('takes a repayment made on the day the balance starts off the loan', async () => {
      const { owed } = await household({ payments: [{ date: onStartDay, principal: 400 }] });

      expect(await owed(timezone)).toEqual(everywhere(9600));
    });

    it('takes a repayment made on the day of a balance correction off the corrected balance', async () => {
      const { owed } = await household({ correction: { amount: 9000, day: '2026-08-01' }, opensOn: '2026-01-01', payments: [{ date: onStartDay, principal: 400 }] });

      expect(await owed(timezone)).toEqual(everywhere(8600));
    });

    it('leaves out a repayment made the day before, which the balance already holds', async () => {
      const started = await household({ payments: [{ date: dayBefore, principal: 400 }] });
      const corrected = await household({ correction: { amount: 9000, day: '2026-08-01' }, opensOn: '2026-01-01', payments: [{ date: dayBefore, principal: 400 }] });

      expect(await started.owed(timezone)).toEqual(everywhere(10_000));
      expect(await corrected.owed(timezone)).toEqual(everywhere(9000));
    });

    it('counts a bank payment, which has a date and no time, on its own date', async () => {
      const { owed } = await household({ payments: [{ date: '2026-07-31T00:00:00Z', principal: 100 }, { date: '2026-08-01T00:00:00Z', principal: 400 }] });

      expect(await owed(timezone)).toEqual(everywhere(9600));
    });

    it('lists a repayment on its own day and marks that month paid', async () => {
      const { get, loan } = await household({ opensOn: '2026-01-01', payments: [{ date: onStartDay, principal: 400 }] });

      expect((await get(`/${loan.loanKey}/repayments`, timezone)).repayments.map((row) => row.paymentDate.slice(0, 10))).toEqual(['2026-08-01']);
      const { rows } = (await get(`/${loan.loanKey}/schedule`, timezone)).schedule;
      expect(rows.filter((row) => row.paid).map((row) => row.date.slice(0, 10))).toEqual(['2026-08-01']);
    });

    it('counts a repayment\'s interest in its own month', async () => {
      const { get } = await household({ opensOn: '2026-01-01', payments: [{ date: onStartDay, interest: 30, principal: 400 }, { date: dayBefore, interest: 7, principal: 100 }] });

      clock('2026-08-15T12:00:00Z');

      expect((await get('/overview', timezone)).overview.interestFeesThisMonth).toBe(30);
    });

    it('allows a repayment for what is left after one made on the starting day, and no more', async () => {
      const seeded = await household({ payments: [{ date: onStartDay, principal: 400 }] });
      const payment = await addTransaction(db.em(), seeded, { amount: -10_000, date: new Date('2026-08-20T00:00:00Z'), status: 'BOOKED' });
      const link = (principal: number) => loans.as(seeded.appuser).post(`/v1/loan/${seeded.loan.loanKey}/repayments/link`).query({ timezone, transactionKey: payment.transactionKey })
        .send({ feeAmount: 0, interestAmount: 0, principalAmount: principal, totalPaymentAmount: principal });

      await link(9700).expect(400);
      await link(9600).expect(201);
      expect(await seeded.owed(timezone)).toEqual(everywhere(0));
    });
  });

  it.each([
    ['Pacific/Tongatapu', '2026-07-31T19:00:00Z', 8600, 10_000],
    ['Pacific/Honolulu', '2026-08-01T06:00:00Z', 10_000, 8600],
  ] as const)('counts a correction and a date-only payment on their day in %s', async (timezone, now, local, utc) => {
    const { owed } = await household({
      correction: { amount: 9000, day: '2026-08-01' },
      opensOn: '2026-01-01',
      payments: [{ date: '2026-08-01T00:00:00Z', principal: 400 }],
    });
    clock(now);
    expect(await owed(timezone)).toEqual(everywhere(local));
    expect(await owed()).toEqual(everywhere(utc));
  });

  it.each([
    ['Pacific/Tongatapu', '2026-08-01T19:00:00Z', '2026-08-02', '2026-09-01'],
    ['Pacific/Honolulu', '2026-08-02T06:00:00Z', '2026-08-01', '2026-08-01'],
  ])('starts the projection and finds the next payment on the calendar of %s', async (timezone, now, today, next) => {
    const { get, loan } = await household({ payments: [{ date: '2026-08-02T00:00:00Z', principal: 400 }] });
    clock(now);
    const detail = (await get(`/${loan.loanKey}`, timezone)).loan;
    expect(detail.nextPaymentDate.slice(0, 10)).toBe(next);
    const { series } = (await get(`/${loan.loanKey}/projection`, timezone)).projection;
    expect(series[0]).toMatchObject({ baselineBalance: detail.outstandingPrincipal, date: `${today}T00:00:00.000Z` });
    expect(series[1]?.date.slice(0, 10)).toBe(next);
  });

  it('counts a timed payment this evening west of UTC but leaves out a booking for tomorrow', async () => {
    const { owed } = await household({ opensOn: '2026-01-01', payments: [
      { date: '2026-08-01T00:00:00Z', principal: 100 },
      { date: '2026-08-01T04:00:00Z', principal: 400 },
    ] });
    clock('2026-08-01T06:00:00Z');
    expect(await owed('Pacific/Honolulu')).toEqual(everywhere(9600));
    expect(await owed()).toEqual(everywhere(9500));
  });

  it('allows exactly the displayed debt as a final payment on a day already started east of UTC', async () => {
    const timezone = 'Pacific/Tongatapu';
    const seeded = await household({ payments: [{ date: '2026-08-01T00:00:00Z', principal: 400 }] });
    clock('2026-07-31T19:00:00Z');
    const payment = await addTransaction(db.em(), seeded, { amount: -10_000, date: new Date('2026-08-01T00:00:00Z'), status: 'BOOKED' });
    const path = `/${seeded.loan.loanKey}`;
    const { outstandingPrincipal } = (await seeded.get(path, timezone)).loan;
    expect(outstandingPrincipal).toBe(9600);
    const link = (principal: number) => loans.as(seeded.appuser).post(`/v1/loan${path}/repayments/link`).query({ timezone, transactionKey: payment.transactionKey })
      .send({ feeAmount: 0, interestAmount: 0, principalAmount: principal, totalPaymentAmount: principal });
    await link(9601).expect(400);
    await link(outstandingPrincipal).expect(201);
    expect(await seeded.owed(timezone)).toEqual(everywhere(0));
  });

  it('counts the interest of the month it is for the viewer, on either side of UTC', async () => {
    const { get } = await household({ opensOn: '2026-01-01', payments: [{ date: '2026-07-10T00:00:00Z', interest: 7, principal: 100 }, { date: '2026-08-01T00:00:00Z', interest: 30, principal: 100 }] });

    // 1 August, 08:00 in Tongatapu; still 31 July in UTC.
    clock('2026-07-31T19:00:00Z');
    expect((await get('/overview', 'Pacific/Tongatapu')).overview.interestFeesThisMonth).toBe(30);
    expect((await get('/overview', 'UTC')).overview.interestFeesThisMonth).toBe(7);
    // 31 July, 20:00 in Honolulu; already 1 August in UTC.
    clock('2026-08-01T06:00:00Z');
    expect((await get('/overview', 'Pacific/Honolulu')).overview.interestFeesThisMonth).toBe(7);
    expect((await get('/overview', 'UTC')).overview.interestFeesThisMonth).toBe(30);
  });

  it('suggests the split from the balance a correction on the payment\'s own day sets', async () => {
    const seeded = await household({ correction: { amount: 2000, day: '2026-08-01' }, opensOn: '2026-01-01', payments: [] });
    await addTransaction(db.em(), seeded, { amount: -400, date: new Date('2026-07-31T23:00:00Z'), status: 'BOOKED' });

    const { candidates } = await seeded.get(`/${seeded.loan.loanKey}/repayment-candidates`, 'Europe/Lisbon');

    expect(candidates.map((candidate) => candidate.outstandingPrincipal)).toEqual([2000]);
  });

  it('shows the same debt on the asset the loan is secured against', async () => {
    const { appuser, currency, loan } = await household({ payments: [{ date: '2026-07-31T23:00:00Z', principal: 400 }] });
    const created = await assets.as(appuser).post('/v1/manual-assets').send({ currencyKey: currency.currencyKey, kind: 'vehicle', name: 'Car', value: 15_000 }).expect(201);
    const path = `/v1/manual-assets/${created.body.asset.manualAssetKey}`;
    await loans.as(appuser).patch(`/v1/loan/${loan.loanKey}`).send({ securedAssetKey: created.body.asset.manualAssetKey }).expect(200);
    const debt = async (timezone?: string) => {
      const query = timezone ? { timezone } : {};
      const [one, all] = [await assets.as(appuser).get(path).query(query).expect(200), await assets.as(appuser).get('/v1/manual-assets').query(query).expect(200)];
      return [one, all].map(({ body }) => (body as { asset?: Asset; assets?: Asset[] })).map(({ asset, assets: [first] = [] }) => (asset ?? first)?.linkedDebt);
    };

    expect(await debt('Europe/Lisbon')).toEqual([9600, 9600]);
    expect(await debt()).toEqual([10_000, 10_000]);
  });

  it('answers a request that names no time zone as before, on UTC days', async () => {
    const { get, loan, owed } = await household({ payments: [{ date: '2026-07-31T23:00:00Z', interest: 30, principal: 400 }] });

    expect(await owed()).toEqual(everywhere(10_000));
    expect((await get(`/${loan.loanKey}/repayments`)).repayments[0]?.paymentDate.slice(0, 10)).toBe('2026-07-31');
    clock('2026-08-15T12:00:00Z');
    expect((await get('/overview')).overview.interestFeesThisMonth).toBe(0);
  });

  it('never raises a balance: a repayment that has always counted stays off the loan', async () => {
    // 31 July, 20:00 in Honolulu, stored with its time: its UTC day is the starting day.
    const { owed } = await household({ payments: [{ date: '2026-08-01T06:00:00Z', principal: 400 }] });

    expect(await owed('Pacific/Honolulu')).toEqual(everywhere(9600));
    expect(await owed()).toEqual(everywhere(9600));
  });

  it('refuses a time zone it does not know', async () => {
    const { appuser, loan } = await household({ payments: [] });

    const response = await loans.as(appuser).get(`/v1/loan/${loan.loanKey}`).query({ timezone: 'Mars/Olympus' });

    expect(response.status).toBe(400);
  });

  describe('a change that names no time zone', () => {
    /** The last 10,000 are owed on UTC days, and 9,600 in Lisbon. */
    async function paidOff(firstPayment: string) {
      const { loan, tenant, ...seeded } = await household({ payments: [{ date: firstPayment, principal: 400 }, { date: '2026-08-20T00:00:00Z', principal: 10_000 }] });
      const [last] = await db.em().find(LoanRepaymentLink, { loanKey: loan, principalAmount: 10_000 }, { filters: false, populate: ['transactionKey'] });
      const redate = async (em: EntityManager) => {
        const payment = await em.findOneOrFail(Transaction, { transactionKey: last?.transactionKey.transactionKey }, { filters: false });
        payment.transactionDate = new Date('2026-08-19T00:00:00Z');
        await em.flush();
      };
      return { ...seeded, lastPaymentKey: last?.transactionKey.transactionKey ?? 0, loan, redate, tenant };
    }

    it.each(['2026-07-31T23:00:00Z', '2026-07-31T23:30:00Z'])('moves the last payment of a loan first paid at %s by a day', async (firstPayment) => {
      const { loan, owed, redate } = await paidOff(firstPayment);
      const em = db.em();

      await keepLoanBalancesCovered(em, [loan], () => redate(em));

      expect(await owed()).toEqual(everywhere(0));
    });

    it.each(['2026-07-31T23:00:00Z', '2026-07-31T23:30:00Z'])('lets the bank do so for a loan first paid at %s, with nothing left to review', async (firstPayment) => {
      const { lastPaymentKey, owed, redate, tenant } = await paidOff(firstPayment);

      expect(await writeBankTransaction(db.em(), tenant.tenantKey, lastPaymentKey, redate)).toEqual([]);
      expect(await owed()).toEqual(everywhere(0));
    });

    it('links the whole balance an app that names none shows', async () => {
      const seeded = await household({ payments: [{ date: '2026-07-31T23:00:00Z', principal: 400 }] });
      const payment = await addTransaction(db.em(), seeded, { amount: -10_000, date: new Date('2026-08-20T00:00:00Z'), status: 'BOOKED' });

      expect(await seeded.owed()).toEqual(everywhere(10_000));
      const response = await loans.as(seeded.appuser).post(`/v1/loan/${seeded.loan.loanKey}/repayments/link`).query({ transactionKey: payment.transactionKey })
        .send({ feeAmount: 0, interestAmount: 0, principalAmount: 10_000, totalPaymentAmount: 10_000 });

      expect(response.status).toBe(201);
    });
  });

  it.each(ZONES)('links a repayment made on the day a correction raises the balance, in %s', async (timezone, onCorrectionDay) => {
    const seeded = await household({ correction: { amount: 2000, day: '2026-08-01' }, opening: 300, opensOn: '2026-01-01', payments: [] });
    const payment = await addTransaction(db.em(), seeded, { amount: -2100, date: new Date(onCorrectionDay), status: 'BOOKED' });
    const link = async (principal: number) => {
      const response = await loans.as(seeded.appuser).post(`/v1/loan/${seeded.loan.loanKey}/repayments/link`).query({ timezone, transactionKey: payment.transactionKey })
        .send({ feeAmount: 0, interestAmount: 0, principalAmount: principal, totalPaymentAmount: principal });
      return response.status;
    };

    expect(await link(2100)).toBe(400);
    expect(await link(400)).toBe(201);
    expect(await seeded.owed(timezone)).toEqual(everywhere(1600));
  });

  it.each([
    ['Europe/Lisbon', '2026-07-31T23:00:00Z', '2026-07-31T12:00:00Z'],
    ['Pacific/Tongatapu', '2026-07-31T20:00:00Z', '2026-07-31T10:00:00Z'],
  ])('checks a payment of the day before a correction against the balance of that day, in %s', async (timezone, onCorrectionDay, dayBefore) => {
    const seeded = await household({ correction: { amount: 1900, day: '2026-08-01' }, opening: 900, opensOn: '2026-01-01', payments: [{ date: onCorrectionDay, principal: 1000 }] });
    const path = `/v1/loan/${seeded.loan.loanKey}`;
    const payment = await addTransaction(db.em(), seeded, { amount: -2000, date: new Date(dayBefore), status: 'BOOKED' });
    const allocation = (principal: number) => ({ feeAmount: 0, interestAmount: 0, principalAmount: principal, totalPaymentAmount: principal });

    const { candidates } = await seeded.get(`/${seeded.loan.loanKey}/repayment-candidates`, timezone);
    expect(candidates.map((candidate) => candidate.outstandingPrincipal)).toEqual([900]);

    const link = (principal: number) => loans.as(seeded.appuser).post(`${path}/repayments/link`).query({ timezone, transactionKey: payment.transactionKey }).send(allocation(principal));
    expect((await link(901)).status).toBe(400);
    const linked = await link(300);
    expect(linked.status).toBe(201);
    const { repayment } = linked.body as { repayment: { loanRepaymentLinkKey: number } };
    const edit = (principal: number) => loans.as(seeded.appuser).patch(`${path}/repayments/${repayment.loanRepaymentLinkKey}`).query({ timezone }).send(allocation(principal));
    expect((await edit(901)).status).toBe(400);
    expect((await edit(900)).status).toBe(200);
    expect(await seeded.owed(timezone)).toEqual(everywhere(900));
  });
});
