import pg from 'pg';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import loanRoutes from '@route/loan';
import { LoanAllocationSource, LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';

const REFUSED = [400, 'principalAmount exceeds outstanding principal'];
const resultOf = (answer: { body: { message?: string }; status: number }): [number, string | undefined] => [answer.status, answer.body.message];
const day = (date: string) => new Date(`${date}T12:00:00Z`);

/*
 * A loan's balance is a dated series. A change to it is refused when it would take the balance
 * below zero on any date, not only on the date of the row that changed; a loan already below zero
 * can still be corrected by a change that makes no date worse.
 */
describe('a loan balance never goes below zero', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });
  useRequestContextEm(db);
  const loans = tenantHttp('/v1/loan', loanRoutes);
  const accounts = tenantHttp('/v1/account', accountRoutes);

  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    const loan = em.create(Loan, {
      amortizationMethod: LoanAmortizationMethod.FRENCH,
      annualInterestRateBps: 500,
      currencyKey: household.currency,
      includeInNetWorth: true,
      name: 'Car',
      openingBalanceDate: new Date('2026-01-01T00:00:00Z'),
      openingPrincipalBalance: 1000,
      ownerAppuserKey: household.appuser,
      paymentFrequency: LoanPaymentFrequency.MONTHLY,
      rateType: LoanRateType.FIXED,
      status: LoanStatus.ACTIVE,
      tenantKey: household.tenant,
      type: LoanType.AUTO_LOAN,
    }, { partial: true });
    await em.flush();
    const url = `/v1/loan/${loan.loanKey}`;
    const loanApi = loans.as(household.appuser);
    const accountApi = accounts.as(household.appuser);
    const pay = (date: string, amount: number) => addTransaction(db.em(), household, { amount: -amount, date: day(date), status: 'BOOKED' });
    const link = async (transaction: Transaction, amount: number) => {
      const answer = await loanApi.post(`${url}/repayments/link?transactionKey=${transaction.transactionKey}`).send({ feeAmount: 0, interestAmount: 0, principalAmount: amount, totalPaymentAmount: amount });
      return { key: answer.body.repayment?.loanRepaymentLinkKey as number, result: resultOf(answer) };
    };
    /** Links written directly, as a version without the check could leave them. */
    const store = async (transaction: Transaction, amount: number) => {
      const writer = db.em();
      const row = writer.create(LoanRepaymentLink, {
        allocationSource: LoanAllocationSource.MANUAL, feeAmount: 0, interestAmount: 0, linkedByAppuserKey: household.appuser, loanKey: loan,
        paymentDate: transaction.transactionDate!, principalAmount: amount, tenantKey: household.tenant, totalPaymentAmount: amount, transactionKey: transaction,
      }, { partial: true });
      await writer.flush();
      return row.loanRepaymentLinkKey;
    };
    const editRepayment = async (key: number, amount: number) => {
      const answer = await loanApi.patch(`${url}/repayments/${key}`).send({ principalAmount: amount, totalPaymentAmount: amount });
      return resultOf(answer);
    };
    /** The code of each refused transaction edit. */
    const refusalCodes: string[] = [];
    const editTransaction = async (transaction: Transaction, body: object, api = accountApi) => {
      const answer = await api.patch(`/v1/account/transaction/${transaction.transactionKey}`).send(body);
      if (answer.status >= 400) refusalCodes.push(answer.body.code);
      return resultOf(answer);
    };
    const editLoan = async (body: object) => {
      const answer = await loanApi.patch(url).send(body);
      return resultOf(answer);
    };
    const outstanding = async () => (await loanApi.get(url)).body.loan.outstandingPrincipal as number;
    return { editLoan, editRepayment, editTransaction, household, link, loan, loanApi, outstanding, pay, refusalCodes, store, url };
  }

  it('refuses a back-dated repayment that a later one leaves no room for', async () => {
    const { link, outstanding, pay } = await setup();
    expect((await link(await pay('2026-06-01', 700), 700)).result[0]).toBe(201);
    expect((await link(await pay('2026-05-01', 700), 700)).result).toEqual(REFUSED);
    expect((await link(await pay('2026-05-02', 300), 300)).result[0]).toBe(201);
    expect(await outstanding()).toBe(0);
  });

  it('counts a repayment dated in the future', async () => {
    const { link, pay } = await setup();
    expect((await link(await pay('2030-01-01', 700), 700)).result[0]).toBe(201);
    expect((await link(await pay('2026-05-01', 700), 700)).result).toEqual(REFUSED);
  });

  it('allows a repayment before a lender statement replaces the balance', async () => {
    const { link, loanApi, pay, url } = await setup();
    await loanApi.post(`${url}/adjustments`).send({ amount: 800, effectiveDate: '2026-05-15', type: 'BALANCE_CORRECTION' }).expect(201);
    expect((await link(await pay('2026-06-01', 700), 700)).result[0]).toBe(201);
    expect((await link(await pay('2026-05-01', 700), 700)).result[0]).toBe(201);
  });

  it('refuses raising an earlier repayment past what later ones leave', async () => {
    const { editRepayment, link, pay } = await setup();
    const { key } = await link(await pay('2026-05-01', 700), 300);
    await link(await pay('2026-06-01', 700), 700);
    expect(await editRepayment(key, 400)).toEqual(REFUSED);
    expect((await editRepayment(key, 200))[0]).toBe(200);
  });

  it('refuses moving a repayment before a correction that no longer covers it', async () => {
    const { editTransaction, link, loanApi, pay, refusalCodes, url } = await setup();
    await loanApi.post(`${url}/adjustments`).send({ amount: 500, effectiveDate: '2026-05-15', type: 'PRINCIPAL_INCREASE' }).expect(201);
    const payment = await pay('2026-06-01', 1300);
    await link(payment, 1300);
    expect(await editTransaction(payment, { transactionDate: '2026-05-01' })).toEqual(REFUSED);
    expect(refusalCodes).toEqual(['transaction_has_loan_repayment']);
    expect((await editTransaction(payment, { transactionDate: '2026-05-20' }))[0]).toBe(200);
  });

  it('refuses an amount edit that brings a suspended repayment back past the balance', async () => {
    const { editTransaction, link, pay, refusalCodes, store } = await setup();
    const payment = await pay('2026-05-01', 700);
    expect((await editTransaction(payment, { updatedAmount: -100 }))[0]).toBe(200);
    await store(payment, 700);
    expect((await link(await pay('2026-06-01', 700), 700)).result[0]).toBe(201);
    expect(await editTransaction(payment, { updatedAmount: -700 })).toEqual(REFUSED);
    expect(refusalCodes).toEqual(['transaction_has_loan_repayment']);
  });

  it('gives the loan as the reason for an amount sent with a transfer, and undoes both', async () => {
    const { editTransaction, link, pay, refusalCodes, store } = await setup();
    const payment = await pay('2026-05-01', 700);
    expect((await editTransaction(payment, { updatedAmount: -100 }))[0]).toBe(200);
    await store(payment, 700);
    expect((await link(await pay('2026-06-01', 700), 700)).result[0]).toBe(201);
    const types = db.em();
    types.create(TransactionType, { displayName: 'Transfer', name: 'TRANSFER_OUT' }, { partial: true });
    await types.flush();
    expect(await editTransaction(payment, { transactionType: 'TRANSFER_OUT', updatedAmount: -700 })).toEqual(REFUSED);
    expect(refusalCodes).toEqual(['transaction_has_loan_repayment']);
    const stored = await db.em().fork().findOneOrFail(Transaction, { transactionKey: payment.transactionKey }, { filters: false, populate: ['transactionTypeKey'] });
    expect(stored).toMatchObject({ settlementAmount: -100, transactionTypeKey: { name: 'card_payment' } });
  });

  it('refuses the change to a member who does not own the loan too', async () => {
    const { editTransaction, household, link, loanApi, pay, url } = await setup();
    const partner = await addPartner(db.em(), household);
    await loanApi.post(`${url}/adjustments`).send({ amount: 500, effectiveDate: '2026-05-15', type: 'PRINCIPAL_INCREASE' }).expect(201);
    const payment = await pay('2026-06-01', 1300);
    await link(payment, 1300);
    expect(await editTransaction(payment, { transactionDate: '2026-05-01' }, accounts.as(partner))).toEqual(REFUSED);
  });

  it('refuses a starting amount below what was repaid, and an earlier start that brings repayments in', async () => {
    const { editLoan, link, loanApi, outstanding, pay, store, url } = await setup();
    await link(await pay('2026-05-01', 700), 700);
    expect(await editLoan({ openingPrincipalBalance: 600 })).toEqual(REFUSED);
    expect((await editLoan({ openingPrincipalBalance: 700 }))[0]).toBe(200);
    await store(await pay('2025-12-01', 100), 100);
    expect(await outstanding()).toBe(0);
    expect(await editLoan({ openingBalanceDate: '2025-11-01' })).toEqual(REFUSED);
    expect((await loanApi.get(url)).body.loan.openingBalanceDate).toContain('2026-01-01');
  });

  it('refuses adjustments that leave later repayments uncovered', async () => {
    const { link, loanApi, pay, url } = await setup();
    const increase = await loanApi.post(`${url}/adjustments`).send({ amount: 500, effectiveDate: '2026-04-01', type: 'PRINCIPAL_INCREASE' }).expect(201);
    const key = increase.body.adjustment.loanAdjustmentKey as number;
    await link(await pay('2026-06-01', 1300), 1300);

    const created = await loanApi.post(`${url}/adjustments`).send({ amount: 300, effectiveDate: '2026-05-01', type: 'WRITE_OFF' });
    expect([created.status, created.body.message]).toEqual(REFUSED);
    const edited = await loanApi.patch(`${url}/adjustments/${key}`).send({ amount: 200 });
    expect([edited.status, edited.body.message]).toEqual(REFUSED);
    const removed = await loanApi.delete(`${url}/adjustments/${key}`);
    expect([removed.status, removed.body.message]).toEqual(REFUSED);

    expect((await loanApi.get(`${url}/adjustments`)).body.adjustments).toEqual([expect.objectContaining({ amount: 500, loanAdjustmentKey: key })]);
  });

  describe('a loan already below zero', () => {
    async function overpaid() {
      const context = await setup();
      const may = await context.pay('2026-05-01', 700);
      const june = await context.pay('2026-06-01', 700);
      const [mayKey, juneKey] = [await context.store(may, 700), await context.store(june, 700)];
      expect(await context.outstanding()).toBe(-400);
      return { ...context, june, juneKey, may, mayKey };
    }

    it('accepts changes that make no date worse', async () => {
      const { editLoan, editRepayment, editTransaction, june, juneKey, loanApi, mayKey, outstanding, url } = await overpaid();
      expect((await editRepayment(juneKey, 600))[0]).toBe(200);
      expect((await editTransaction(june, { transactionDate: '2026-06-20' }))[0]).toBe(200);
      expect((await editLoan({ openingPrincipalBalance: 1100 }))[0]).toBe(200);
      expect((await editLoan({ name: 'Renamed' }))[0]).toBe(200);
      expect(await outstanding()).toBe(-200);
      await loanApi.delete(`${url}/repayments/${mayKey}`).expect(204);
      expect(await outstanding()).toBe(500);
    });

    it('refuses changes that make a date worse', async () => {
      const { editLoan, editRepayment, editTransaction, june, link, mayKey, pay } = await overpaid();
      expect((await editRepayment(mayKey, 600))[0]).toBe(200);
      expect(await editRepayment(mayKey, 650)).toEqual(REFUSED);
      expect(await editTransaction(june, { transactionDate: '2026-04-20' })).toEqual(REFUSED);
      expect(await editLoan({ openingPrincipalBalance: 900 })).toEqual(REFUSED);
      expect((await link(await pay('2026-07-01', 10), 10)).result).toEqual(REFUSED);
    });
  });

  describe.runIf(process.env['TEST_POSTGRES_URL'])('with concurrent requests', () => {
    it('lets only one of two repayments that together overpay through', async () => {
      const { link, outstanding, pay } = await setup();
      const [may, june] = [await pay('2026-05-01', 700), await pay('2026-06-01', 700)];
      const answers = await Promise.all([link(june, 700), link(may, 700)]);
      expect(answers.map(({ result }) => result[0]).sort()).toEqual([201, 400]);
      expect(await outstanding()).toBe(300);
    });

    it('lets only one of a repayment and a lower starting amount through', async () => {
      const { editLoan, link, outstanding, pay } = await setup();
      const payment = await pay('2026-06-01', 700);
      const [{ result }, loanEdit] = await Promise.all([link(payment, 700), editLoan({ openingPrincipalBalance: 600 })]);
      expect([result[0], loanEdit[0]].sort()).not.toEqual([200, 201]);
      expect(await outstanding()).toBeGreaterThanOrEqual(0);
    });

    it('lets only one of a repayment and a date edit through', async () => {
      const { editTransaction, link, loanApi, pay, url } = await setup();
      await loanApi.post(`${url}/adjustments`).send({ amount: 500, effectiveDate: '2026-05-15', type: 'PRINCIPAL_INCREASE' }).expect(201);
      const moved = await pay('2026-06-01', 700);
      await link(moved, 700);
      const other = await pay('2026-05-02', 700);
      const [edit, linked] = await Promise.all([editTransaction(moved, { transactionDate: '2026-05-01' }), link(other, 700)]);
      expect([edit[0], linked.result[0]].filter((status) => status < 300)).toHaveLength(1);
      expect([edit[0], linked.result[0]]).toContain(400);
    });

    it.each(['change', 'unlink'])('a date edit survives a link made while it waits, and its %s', async (kind) => {
      const { editTransaction, household, link, loanApi, pay, url } = await setup();
      const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
      const [{ name }] = await db.em().getConnection().execute<[{ name: string }]>('select current_database() as name');
      const server = new URL(process.env['TEST_POSTGRES_URL']!);
      server.pathname = `/${name}`;
      const blocker = new pg.Client({ connectionString: server.href });
      await blocker.connect();
      try {
        for (let round = 0; round < 10; round += 1) {
          const payment = await pay('2026-05-09', 20);
          await blocker.query('begin');
          await blocker.query('select 1 from account where account_key = $1 for update', [household.account.accountKey]);
          const edit = editTransaction(payment, { transactionDate: '2026-05-08' });
          await wait(50);
          const { key } = await link(payment, 20);
          const repayment = `${url}/repayments/${key}`;
          const change = (kind === 'change' ? loanApi.patch(repayment).send({ notes: 'Edited' }) : loanApi.delete(repayment)).then((answer) => answer.status);
          await wait(round);
          await blocker.query('commit');

          expect([(await edit)[0], await change]).toEqual([200, kind === 'change' ? 200 : 204]);
          const stored = await db.em().findOneOrFail(Transaction, { transactionKey: payment.transactionKey });
          expect(stored.transactionDate?.toISOString().slice(0, 10)).toBe('2026-05-08');
          expect(await db.em().count(TransactionAuditLog, { transactionKey: payment })).toBe(1);
        }
      } finally {
        await blocker.end();
      }
    }, 30_000);
  });
});
