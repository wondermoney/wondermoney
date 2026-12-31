import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addCategory, addPartner, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { Transaction } from '@entity/Transaction';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import accountRoutes from '@route/account';
import loanRoutes from '@route/loan';
import { LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { getSpendingByCategoryReport } from '@service/reports/spendingByCategory.service';
import { linkReimbursement, suggestReimbursementCounterparts } from '@service/transaction/transaction-reimbursement.service';
import { reportFiltersSchema } from '@validators/reports';

/*
 * Hiding a repayment takes the row out of lists and spending, not off its loan: it can still be
 * listed, edited and unlinked there, and goes with the loan. A link a deleted loan left behind is
 * no link: its payment is ordinary spending again.
 */
describe('loan repayments whose transaction is hidden', () => {
  const db = useTestDatabase({ schema: 'migrations' });
  useRequestContextEm(db);
  const loans = tenantHttp('/v1/loan', loanRoutes);
  const accounts = tenantHttp('/v1/account', accountRoutes);
  const JULY = { filters: reportFiltersSchema.parse({ fromDate: '2026-07-01T00:00:00Z', toDate: '2026-07-31T23:59:59Z' }) };
  const ALLOCATION = { feeAmount: 0, interestAmount: 5, principalAmount: 95, totalPaymentAmount: 100 };

  type Household = Awaited<ReturnType<typeof seedHousehold>>;

  async function addLoan(household: Household, name = 'Car') {
    const em = db.em();
    const loan = em.create(Loan, {
      amortizationMethod: LoanAmortizationMethod.FRENCH,
      annualInterestRateBps: 500,
      currencyKey: household.currency,
      includeInNetWorth: true,
      name,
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
    return loan;
  }

  async function setup({ hidden = true } = {}) {
    const em = db.em();
    const household = await seedHousehold(em);
    const food = await addCategory(em, household, 'Food');
    const car = await addCategory(em, household, 'Car');
    const loan = await addLoan(household);
    const payment = await addTransaction(em, household, { amount: -100, category: car, date: new Date('2026-07-01T12:00:00Z'), status: 'BOOKED' });
    const url = `/v1/loan/${loan.loanKey}`;
    const loanApi = loans.as(household.appuser);
    const accountApi = accounts.as(household.appuser);
    const linked = await loanApi.post(`${url}/repayments/link?transactionKey=${payment.transactionKey}`).send(ALLOCATION).expect(201);
    const setHidden = (value: boolean) => accountApi.patch('/v1/account/transaction').send({ hidden: value, transactionIds: [payment.transactionKey] }).expect(200);
    if (hidden) await setHidden(true);
    return {
      accountApi,
      household,
      linkKey: linked.body.repayment.loanRepaymentLinkKey as number,
      loan,
      loanApi,
      payment,
      setHidden,
      spending: async () => (await getSpendingByCategoryReport({ ...JULY, tenant: household.tenant, user: household.appuser })).data.map((row) => [row.name, row.totalAmount]),
      split: () => accountApi.put(`/v1/account/transaction/${payment.transactionKey}/splits`).send([{ amount: -50, categoryId: food.categoryKey }, { amount: -50, categoryId: car.categoryKey }]),
      url,
    };
  }

  const linkOf = (key: number) => db.em().findOneOrFail(LoanRepaymentLink, { loanRepaymentLinkKey: key }, { filters: false });

  /** A loan deleted by a version that left hidden links behind. */
  async function setupLeftBehind() {
    const context = await setup({ hidden: false });
    await db.em().nativeUpdate(Loan, { loanKey: context.loan.loanKey }, { deletedAt: new Date() });
    return context;
  }

  it('lists, edits and unlinks a hidden repayment', async () => {
    const { linkKey, loanApi, payment, url } = await setup();

    const listed = await loanApi.get(`${url}/repayments`).expect(200);
    expect(listed.body.repayments).toEqual([expect.objectContaining({ loanRepaymentLinkKey: linkKey, transaction: expect.objectContaining({ transactionKey: payment.transactionKey }) })]);

    const edited = await loanApi.patch(`${url}/repayments/${linkKey}`).send({ interestAmount: 10, principalAmount: 90 }).expect(200);
    expect(edited.body.repayment).toMatchObject({ interestAmount: 10, principalAmount: 90 });

    await loanApi.delete(`${url}/repayments/${linkKey}`).expect(204);
    expect((await linkOf(linkKey)).deletedAt).toBeInstanceOf(Date);
    expect((await loanApi.get(url)).body.loan.outstandingPrincipal).toBe(1000);
  });

  it('shows the repayment on a hidden row that a list reveals', async () => {
    const { accountApi, loan, payment } = await setup();
    const listed = await accountApi.get('/v1/account/transaction?includeHidden=true').expect(200);
    const row = (listed.body.transactions as { loanRepayment?: { loanKey: number }; transactionKey: number }[]).find((item) => item.transactionKey === payment.transactionKey);
    expect(row?.loanRepayment).toMatchObject({ loanKey: loan.loanKey });
  });

  it('refuses linking a repayment to a second loan', async () => {
    const { household, loanApi, payment } = await setup({ hidden: false });
    const next = await addLoan(household, 'Second');
    const answer = await loanApi.post(`/v1/loan/${next.loanKey}/repayments/link?transactionKey=${payment.transactionKey}`).send(ALLOCATION);
    expect([answer.status, answer.body.message]).toEqual([409, 'Repayment already linked']);
  });

  it('refuses to split a hidden repayment', async () => {
    const { split } = await setup();
    const answer = await split();
    expect([answer.status, answer.body.code]).toEqual([409, 'transaction_has_loan_repayment']);
  });

  it('refuses an amount below a hidden repayment', async () => {
    const { accountApi, payment } = await setup();
    const answer = await accountApi.patch(`/v1/account/transaction/${payment.transactionKey}`).send({ updatedAmount: -20 });
    expect([answer.status, answer.body.code]).toEqual([409, 'transaction_has_loan_repayment']);
  });

  it('moves the stored payment date of a hidden repayment with its transaction', async () => {
    const { accountApi, linkKey, payment } = await setup();
    await accountApi.patch(`/v1/account/transaction/${payment.transactionKey}`).send({ transactionDate: '2026-07-09' }).expect(200);
    expect((await linkOf(linkKey)).paymentDate.toISOString().slice(0, 10)).toBe('2026-07-09');
  });

  it('keeps the loan currency while a repayment is hidden', async () => {
    const { loanApi, url } = await setup();
    const usd = await currencyFor(db.em(), 'USD');
    expect((await loanApi.patch(url).send({ currencyKey: usd.currencyKey })).status).toBe(409);
  });

  it('removes a hidden repayment link when its transaction is deleted', async () => {
    const { accountApi, linkKey, payment } = await setup();
    await accountApi.delete('/v1/account/transaction').send({ transactionIds: [payment.transactionKey] }).expect(200);
    expect((await linkOf(linkKey)).deletedAt).toBeInstanceOf(Date);
  });

  it('refuses a loan link on an expense whose refund is hidden', async () => {
    const { household, loanApi, url } = await setup();
    const em = db.em();
    const expense = await addTransaction(em, household, { amount: -50, date: new Date('2026-07-02T12:00:00Z'), status: 'BOOKED' });
    const refund = await addTransaction(em, household, { amount: 50, date: new Date('2026-07-03T12:00:00Z'), hidden: true, status: 'BOOKED' });
    em.create(TransactionReimbursement, { amount: 50, expenseTransactionKey: expense, reimbursementTransactionKey: refund, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    const answer = await loanApi.post(`${url}/repayments/link?transactionKey=${expense.transactionKey}`).send({ feeAmount: 0, interestAmount: 0, principalAmount: 50, totalPaymentAmount: 50 });
    expect(answer.status).toBe(409);
  });

  it('removes a hidden repayment with its loan, so the payment is ordinary spending again', async () => {
    const { linkKey, loanApi, setHidden, spending, split, url } = await setup();

    await loanApi.delete(url).expect(204);

    expect((await linkOf(linkKey)).deletedAt).toBeInstanceOf(Date);
    await setHidden(false);
    await expect(spending()).resolves.toEqual([['Car', 100]]);
    await split().then((answer) => { expect(answer.status).toBe(200); });
  });

  it('removes a repayment on an account the loan owner no longer sees with its loan', async () => {
    const { household, linkKey, loanApi, url } = await setup();
    const partner = await addPartner(db.em(), household);
    await db.em().nativeUpdate(Account, { accountKey: household.account.accountKey }, { accountOwnerAppuserKey: partner, isPrivate: true });
    await loanApi.delete(url).expect(204);
    expect((await linkOf(linkKey)).deletedAt).toBeInstanceOf(Date);
  });

  describe('a link a deleted loan left behind', () => {
    it('counts the whole payment as spending, and lists it without a repayment', async () => {
      const { accountApi, payment, spending } = await setupLeftBehind();
      await expect(spending()).resolves.toEqual([['Car', 100]]);
      const listed = await accountApi.get('/v1/account/transaction').expect(200);
      const row = (listed.body.transactions as { loanRepayment?: unknown; transactionKey: number }[]).find((item) => item.transactionKey === payment.transactionKey);
      expect(row?.loanRepayment ?? null).toBeNull();
    });

    it('lets the payment be split', async () => {
      const { split } = await setupLeftBehind();
      expect((await split()).status).toBe(200);
    });

    it('lets the amount change below the old allocation', async () => {
      const { accountApi, payment } = await setupLeftBehind();
      expect((await accountApi.patch(`/v1/account/transaction/${payment.transactionKey}`).send({ updatedAmount: -20 })).status).toBe(200);
    });

    it('offers the payment to another loan and links it', async () => {
      const { household, loanApi, payment } = await setupLeftBehind();
      const next = await addLoan(household, 'Second');
      const url = `/v1/loan/${next.loanKey}`;
      const offered = await loanApi.get(`${url}/repayment-candidates`).expect(200);
      expect((offered.body.candidates as { transaction: { transactionKey: number } }[]).map((item) => item.transaction.transactionKey)).toContain(payment.transactionKey);
      await loanApi.post(`${url}/repayments/link?transactionKey=${payment.transactionKey}`).send(ALLOCATION).expect(201);
      expect((await loanApi.get(url)).body.loan.outstandingPrincipal).toBe(905);
    });

    it('offers and links a refund for the payment', async () => {
      const { household, payment } = await setupLeftBehind();
      const actor = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
      const refund = await addTransaction(db.em(), household, { amount: 100, date: new Date('2026-07-05T12:00:00Z'), status: 'BOOKED' });
      const offered = await suggestReimbursementCounterparts(db.em(), actor, refund.transactionKey, { limit: 10 });
      expect(offered.map((item) => item.transactionKey)).toEqual([payment.transactionKey]);
      await expect(linkReimbursement(db.em(), actor, refund.transactionKey, { amount: 100, expenseTransactionKey: payment.transactionKey })).resolves.toMatchObject({ appliedAmount: 100 });
    });

    it('can still be unlinked by the loan owner only', async () => {
      const { household, linkKey, loanApi, url } = await setupLeftBehind();
      const partner = await addPartner(db.em(), household);
      await loans.as(partner).delete(`${url}/repayments/${linkKey}`).expect(404);
      await loanApi.delete(`${url}/repayments/${linkKey}`).expect(204);
      expect((await linkOf(linkKey)).deletedAt).toBeInstanceOf(Date);
    });
  });

  describe('a repayment on an account the loan owner cannot see', () => {
    async function setupUnseen() {
      const context = await setup();
      const partner = await addPartner(db.em(), context.household);
      const hiddenAway = await addAccount(db.em(), context.household, { isPrivate: true, name: 'Secret savings', owner: partner });
      await db.em().nativeUpdate(Transaction, { transactionKey: context.payment.transactionKey }, { accountKey: hiddenAway, description: 'Secret payment' }, { filters: false });
      return context;
    }

    it.each([true, false])('is in no list, hidden (%s) or not, and cannot be edited or unlinked', async (hidden) => {
      const { linkKey, loanApi, payment, url } = await setupUnseen();
      await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { hidden }, { filters: false });
      expect((await loanApi.get(`${url}/repayments`).expect(200)).body.repayments).toEqual([]);
      await loanApi.patch(`${url}/repayments/${linkKey}`).send({ interestAmount: 10, principalAmount: 90 }).expect(404);
      await loanApi.delete(`${url}/repayments/${linkKey}`).expect(404);
      expect((await linkOf(linkKey)).deletedAt).toBeNull();
    });

    it.each([true, false])('keeps the loan currency, hidden (%s) or not, without naming it', async (hidden) => {
      const { loan, loanApi, payment, url } = await setupUnseen();
      await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { hidden }, { filters: false });
      const usd = await currencyFor(db.em(), 'USD');
      const answer = await loanApi.patch(url).send({ currencyKey: usd.currencyKey });
      expect([answer.status, answer.body]).toEqual([409, { code: 'conflict', message: 'Currency cannot change while the loan has repayments or adjustments' }]);
      const stored = await db.em().findOneOrFail(Loan, { loanKey: loan.loanKey });
      expect(stored.currencyKey.currencyKey).toBe(loan.currencyKey.currencyKey);
    });

    it('is not named when it makes a change to the loan impossible', async () => {
      const { loanApi, payment, url } = await setupUnseen();
      const answer = await loanApi.patch(url).send({ openingPrincipalBalance: 50 });
      expect([answer.status, answer.body]).toEqual([400, { code: 'loan_balance_below_zero', message: 'principalAmount exceeds outstanding principal' }]);
      expect(JSON.stringify(answer.body)).not.toMatch(new RegExp(`Secret|95|${payment.transactionKey}\\b`, 'u'));
    });

    it('keeps another household out', async () => {
      const { linkKey, url } = await setup();
      const stranger = await seedHousehold(db.em());
      const api = loans.as(stranger.appuser);
      await api.get(`${url}/repayments`).expect(404);
      await api.delete(`${url}/repayments/${linkKey}`).expect(404);
      await api.delete(url).expect(404);
      expect((await linkOf(linkKey)).deletedAt).toBeNull();
    });
  });
});
