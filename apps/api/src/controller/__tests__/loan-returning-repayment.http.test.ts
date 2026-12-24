import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { HouseholdRole } from '@entity/AppuserTenant';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import loanRoutes from '@route/loan';
import syncService, { type BankSyncTransaction } from '@service/account/account-initial-sync-transaction.service';
import { connectionRef, providerFromClient } from '@service/bank-providers/__tests__/helpers';
import { LoanAllocationSource, LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { listTransactions } from '@service/transaction/transaction-list.service';

const REFUSED = [400, 'principalAmount exceeds outstanding principal'];

/*
 * A bank can pause a linked repayment (a lower amount, a cancelled payment) and later put it back,
 * when other repayments have taken its place on the loan. The bank's transaction always stands, so
 * the repayment that no longer fits needs review and counts for nothing until a person corrects it.
 */
describe('a repayment the bank brings back', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });
  useRequestContextEm(db);
  const loans = tenantHttp('/v1/loan', loanRoutes);
  const accounts = tenantHttp('/v1/account', accountRoutes);

  interface Payment { amount: number; date: string; id: string; status?: string }

  /** A loan of 1000 and a bank account whose feed the test decides. */
  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['DEPOSIT', 'PAYMENT', 'CARD_PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    const credential = em.create(EnableBankingCredential, { applicationId: `app-${household.appuser.appuserKey}`, appuserKey: household.appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', tenantKey: household.tenant }, { partial: true });
    const connection = em.create(EnableBankingConnection, { accessValidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Bank', enableBankingCredentialKey: credential, sessionId: `session-${household.tenant.tenantKey}`, state: `state-${household.tenant.tenantKey}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    const account = await addAccount(em, household, { balance: 5000, name: 'Synced' });
    account.accountId = `acc-${household.tenant.tenantKey}`;
    account.enableBankingConnectionKey = connection;
    const loan = em.create(Loan, {
      amortizationMethod: LoanAmortizationMethod.FRENCH, annualInterestRateBps: 500, currencyKey: household.currency, includeInNetWorth: true, name: 'Car',
      openingBalanceDate: new Date('2026-01-01T00:00:00Z'), openingPrincipalBalance: 1000, ownerAppuserKey: household.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY,
      rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: household.tenant, type: LoanType.AUTO_LOAN,
    }, { partial: true });
    await em.flush();

    const url = `/v1/loan/${loan.loanKey}`;
    const loanApi = loans.as(household.appuser);
    const accountApi = accounts.as(household.appuser);
    const sync = async (...payments: Payment[]) => {
      const rows = payments.map(({ amount, date, id, status }): BankSyncTransaction => ({
        bookingDate: date, creditDebitIndicator: 'debit', entryReference: id, transactionAmount: { amount: String(-amount), currency: 'EUR' }, ...(status ? { status } : {}),
      }));
      const client = { account: () => ({ getTransactions: () => Promise.resolve({ transactions: { booked: rows, pending: [] } }) }) };
      const { appuserKey } = household.appuser;
      const result = await syncService.syncTransactionsForRequisition({ connection: connectionRef(connection.enableBankingConnectionKey, { appuserId: appuserKey, tenantId: household.tenant.tenantKey }), fetchWindowDays: 3650 }, { em: db.em(), provider: providerFromClient(client) });
      expect(result.status).toBe('completed');
    };
    const stored = (id: string) => db.em().findOneOrFail(Transaction, { enableBankingTransactionId: id, tenantKey: household.tenant }, { filters: false, populate: ['transactionStatusKey'] });
    const link = async (id: string, principalAmount: number, interestAmount = 0) => {
      const { transactionKey } = await stored(id);
      return loanApi.post(`${url}/repayments/link?transactionKey=${transactionKey}`).send({ feeAmount: 0, interestAmount, principalAmount, totalPaymentAmount: principalAmount + interestAmount });
    };
    const linked = async (id: string, principalAmount: number, interestAmount = 0) => (await link(id, principalAmount, interestAmount).then((answer) => { expect(answer.status).toBe(201); return answer; })).body.repayment.loanRepaymentLinkKey as number;
    const outstanding = async () => (await loanApi.get(url).expect(200)).body.loan.outstandingPrincipal as number;
    const repayments = async () => (await loanApi.get(`${url}/repayments`).expect(200)).body.repayments as { loanRepaymentLinkKey: number; needsReview: boolean }[];
    const inReview = async () => (await repayments()).filter((row) => row.needsReview).map((row) => row.loanRepaymentLinkKey);
    const save = (key: number, body: object) => loanApi.patch(`${url}/repayments/${key}`).send(body).then((answer) => [answer.status, answer.body.message] as const);
    const listed = async () => {
      const page = await listTransactions({ filters: { excludeNonSpending: true }, householdRole: HouseholdRole.OWNER, limit: 50, scope: 'all-accounts', tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });
      return page as unknown as { totalAmount: number; transactions: { appuserSettlementAmount: null | number; fxStatus: null | string; loanRepayment?: { paused: boolean; principalAmount: number; spendingAmount: number }; transactionKey: number }[] };
    };
    return { accountApi, household, inReview, link, linked, listed, loan, loanApi, outstanding, repayments, save, stored, sync, url };
  }

  const MAY = { amount: 700, date: '2026-05-01', id: 'may' };
  const JUNE = { amount: 700, date: '2026-06-01', id: 'june' };

  /** May's repayment, paused by a lower bank amount, comes back after June's took its place. */
  async function returned() {
    const context = await setup();
    await context.sync(MAY);
    const may = await context.linked('may', 650, 50);
    expect(await context.outstanding()).toBe(350);
    await context.sync({ ...MAY, amount: 100 }, JUNE);
    expect(await context.outstanding()).toBe(1000);
    const june = await context.linked('june', 700);
    expect(await context.outstanding()).toBe(300);
    await context.sync(MAY, JUNE);
    return { ...context, june, may };
  }

  it('needs review when it no longer fits, and leaves the loan as it was', async () => {
    const { inReview, loanApi, may, outstanding, repayments, stored, sync } = await returned();

    expect(await outstanding()).toBe(300);
    expect(await inReview()).toEqual([may]);
    expect(await repayments()).toContainEqual(expect.objectContaining({ interestAmount: 50, loanRepaymentLinkKey: may, maximumPaymentAmount: 700, principalAmount: 650, totalPaymentAmount: 700 }));
    expect((await loanApi.get('/v1/loan/overview').expect(200)).body.overview).toMatchObject({ repaymentsNeedingReviewCount: 1, totalOutstandingDebt: 300 });
    expect(await stored('may')).toMatchObject({ deletedAt: null, settlementAmount: -700 });

    await sync(MAY, JUNE);
    expect([await outstanding(), await inReview()]).toEqual([300, [may]]);
  });

  it('counts its payment as ordinary spending until it is corrected', async () => {
    const { listed, may, save, stored } = await returned();
    const { transactionKey } = await stored('may');
    const row = async () => (await listed()).transactions.find((transaction) => transaction.transactionKey === transactionKey)?.loanRepayment;

    expect((await listed()).totalAmount).toBe(-700);
    expect(await row()).toMatchObject({ paused: true, principalAmount: 650, spendingAmount: 700 });

    expect(await save(may, { feeAmount: 0, interestAmount: 400, principalAmount: 300, totalPaymentAmount: 700 })).toEqual([200, undefined]);
    expect((await listed()).totalAmount).toBe(-400);
    expect(await row()).toMatchObject({ paused: false, principalAmount: 300, spendingAmount: 400 });
  });

  it('claims no converted spending for a paused payment no exchange rate converts', async () => {
    const { household, listed, loan } = await setup();
    const em = db.em();
    const usd = await currencyFor(em, 'USD');
    const payment = await addTransaction(em, household, { amount: -700, currency: usd, date: new Date(MAY.date), status: 'BOOKED' });
    Object.assign(payment, { appuserCurrencyKey: household.currency, appuserSettlementAmount: null, fxStatus: FxStatus.MISSING });
    em.create(LoanRepaymentLink, {
      allocationSource: LoanAllocationSource.MANUAL, feeAmount: 0, interestAmount: 50, linkedByAppuserKey: household.appuser, loanKey: loan, needsReview: true,
      paymentDate: new Date(MAY.date), principalAmount: 650, tenantKey: household.tenant, totalPaymentAmount: 700, transactionKey: payment,
    }, { partial: true });
    await em.flush();

    const row = (await listed()).transactions.find((transaction) => transaction.transactionKey === payment.transactionKey);
    expect(row).toMatchObject({ appuserSettlementAmount: null, fxStatus: 'missing', loanRepayment: { paused: true, spendingAmount: 0 } });
  });

  it.each([['the returning one first', false], ['the lowered one first', true]])('counts again when the same sync lowers the repayment in its place, %s', async (_order, loweredFirst) => {
    const { inReview, linked, outstanding, sync } = await setup();
    await sync(MAY);
    await linked('may', 700);
    await sync({ ...MAY, amount: 100 }, JUNE);
    const june = await linked('june', 700);

    const rows = [MAY, { ...JUNE, amount: 100 }];
    await sync(...(loweredFirst ? rows.reverse() : rows));

    expect([await outstanding(), await inReview()]).toEqual([300, [june]]);
  });

  it('stays in review when a later sync makes room for it', async () => {
    const { inReview, june, may, outstanding, sync } = await returned();
    await sync({ ...MAY, date: '2026-05-02' }, { ...JUNE, amount: 100 });
    expect([await outstanding(), (await inReview()).sort((a, b) => a - b)]).toEqual([1000, [may, june]]);
  });

  it('is corrected by an allocation that fits', async () => {
    const { inReview, may, outstanding, save } = await returned();
    const unchanged = { feeAmount: 0, interestAmount: 50, principalAmount: 650, totalPaymentAmount: 700 };

    expect(await save(may, unchanged)).toEqual(REFUSED);
    expect(await save(may, { notes: 'Ask the bank' })).toEqual([200, undefined]);
    expect([await outstanding(), await inReview()]).toEqual([300, [may]]);

    expect(await save(may, { ...unchanged, interestAmount: 400, principalAmount: 300 })).toEqual([200, undefined]);
    expect([await outstanding(), await inReview()]).toEqual([0, []]);
  });

  it('is corrected by making room and saving the same allocation, or by removing it', async () => {
    const { inReview, june, loanApi, may, outstanding, save, url } = await returned();

    await loanApi.delete(`${url}/repayments/${june}`).expect(204);
    expect([await outstanding(), await inReview()]).toEqual([1000, [may]]);
    expect(await save(may, { feeAmount: 0, interestAmount: 50, principalAmount: 650, totalPaymentAmount: 700 })).toEqual([200, undefined]);
    expect([await outstanding(), await inReview()]).toEqual([350, []]);

    await loanApi.delete(`${url}/repayments/${may}`).expect(204);
    expect([await outstanding(), await inReview()]).toEqual([1000, []]);
  });

  it('counts again on its own while it still fits', async () => {
    const { inReview, linked, outstanding, sync } = await setup();
    await sync(MAY);
    await linked('may', 700);
    await sync({ ...MAY, amount: 100 }, { ...JUNE, amount: 300 });
    await linked('june', 300);
    await sync(MAY, { ...JUNE, amount: 300 });
    expect([await outstanding(), await inReview()]).toEqual([0, []]);
  });

  it('needs review when the bank books a cancelled payment again', async () => {
    const { household, inReview, linked, outstanding, stored, sync } = await setup();
    await sync(MAY);
    const may = await linked('may', 700);
    await db.em().nativeUpdate(Transaction, { transactionKey: (await stored('may')).transactionKey }, { transactionStatusKey: household.statuses.EXPIRED });
    await sync(JUNE);
    await linked('june', 700);

    await sync(MAY, JUNE);

    expect((await stored('may')).transactionStatusKey?.name).toBe('BOOKED');
    expect([await outstanding(), await inReview()]).toEqual([300, [may]]);
  });

  it('needs review when the bank moves it to a day the loan cannot take it', async () => {
    const { inReview, linked, loanApi, stored, sync, url } = await setup();
    await loanApi.post(`${url}/adjustments`).send({ amount: 500, effectiveDate: '2026-05-15', type: 'PRINCIPAL_INCREASE' }).expect(201);
    await sync({ ...JUNE, amount: 1300 });
    const june = await linked('june', 1300);
    await sync({ ...JUNE, amount: 1300, date: '2026-05-20' });
    expect(await inReview()).toEqual([]);

    await sync({ ...JUNE, amount: 1300, date: '2026-05-10' });

    expect((await stored('june')).transactionDate?.toISOString().slice(0, 10)).toBe('2026-05-10');
    expect(await inReview()).toEqual([june]);
  });

  it('needs review on a hidden transaction too, which showing it again does not change', async () => {
    const { accountApi, inReview, linked, outstanding, stored, sync } = await setup();
    await sync(MAY);
    const may = await linked('may', 700);
    const { transactionKey } = await stored('may');
    const hide = (hidden: boolean) => accountApi.patch('/v1/account/transaction').send({ hidden, transactionIds: [transactionKey] }).expect(200);
    await hide(true);
    await sync({ ...MAY, amount: 100 }, JUNE);
    await linked('june', 700);

    await sync(MAY, JUNE);
    expect([await outstanding(), await inReview()]).toEqual([300, [may]]);
    await hide(false);
    expect([await outstanding(), await inReview()]).toEqual([300, [may]]);
  });

  it('needs review when the loan was lowered while it was paused', async () => {
    const { inReview, linked, loanApi, outstanding, sync, url } = await setup();
    await sync(MAY);
    const may = await linked('may', 700);
    await sync({ ...MAY, amount: 100 });
    await loanApi.patch(url).send({ openingPrincipalBalance: 600 }).expect(200);

    await sync(MAY);
    expect([await outstanding(), await inReview()]).toEqual([600, [may]]);

    await loanApi.patch(url).send({ openingPrincipalBalance: 1000 }).expect(200);
    expect([await outstanding(), await inReview()]).toEqual([1000, [may]]);
  });

  it('leaves a loan that was already below zero alone', async () => {
    const { household, inReview, linked, loan, outstanding, stored, sync } = await setup();
    await sync(MAY, JUNE);
    await linked('may', 700);
    const em = db.em();
    em.create(LoanRepaymentLink, {
      allocationSource: LoanAllocationSource.MANUAL, feeAmount: 0, interestAmount: 0, linkedByAppuserKey: household.appuser, loanKey: loan,
      paymentDate: new Date(JUNE.date), principalAmount: 700, tenantKey: household.tenant, totalPaymentAmount: 700, transactionKey: await stored('june'),
    }, { partial: true });
    await em.flush();

    await sync(MAY, JUNE);
    await sync(MAY, { ...JUNE, date: '2026-06-03' });
    expect([await outstanding(), await inReview()]).toEqual([-400, []]);
  });

  it('refuses the person\'s own edit that would bring it back past the balance', async () => {
    const { accountApi, household, inReview, linked, loan, outstanding, sync } = await setup();
    const payment = await addTransaction(db.em(), household, { amount: -700, date: new Date('2026-05-01T12:00:00Z'), status: 'BOOKED' });
    const edit = (updatedAmount: number) => accountApi.patch(`/v1/account/transaction/${payment.transactionKey}`).send({ updatedAmount });
    await edit(-100).expect(200);
    const em = db.em();
    em.create(LoanRepaymentLink, {
      allocationSource: LoanAllocationSource.MANUAL, feeAmount: 0, interestAmount: 0, linkedByAppuserKey: household.appuser, loanKey: loan,
      paymentDate: new Date(MAY.date), principalAmount: 700, tenantKey: household.tenant, totalPaymentAmount: 700, transactionKey: payment,
    }, { partial: true });
    await em.flush();
    await sync(JUNE);
    await linked('june', 700);

    const answer = await edit(-700);
    expect([answer.status, answer.body.message]).toEqual(REFUSED);
    expect(await outstanding()).toBe(300);
    expect(await inReview()).toHaveLength(1);
  });

  it.runIf(process.env['TEST_POSTGRES_URL'])('never takes the loan below zero while another repayment is linked at the same time', async () => {
    const { inReview, link, linked, loanApi, outstanding, sync, url } = await setup();
    await sync(MAY, JUNE);
    await linked('may', 700);
    for (let round = 0; round < 8; round += 1) {
      await sync({ ...MAY, amount: 100 }, JUNE);
      const [, answer] = await Promise.all([sync(MAY, JUNE), new Promise((resolve) => { setTimeout(resolve, round * 6); }).then(() => link('june', 700))]);
      expect(await outstanding()).toBe(300);
      // Whichever came second gave way: the link was refused, or the returning one needs review.
      expect([answer.status, (await inReview()).length]).toEqual(answer.status === 201 ? [201, 1] : [400, 0]);
      if (answer.status !== 201) continue;
      await loanApi.delete(`${url}/repayments/${answer.body.repayment.loanRepaymentLinkKey}`).expect(204);
      const [may] = await inReview();
      await sync(MAY, JUNE);
      await loanApi.patch(`${url}/repayments/${may}`).send({ feeAmount: 0, interestAmount: 0, principalAmount: 700, totalPaymentAmount: 700 }).expect(200);
    }
  }, 60_000);
});
