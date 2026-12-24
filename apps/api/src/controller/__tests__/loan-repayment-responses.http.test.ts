import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, addShare, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { storedRowFieldsIn } from '@app/__tests__/__helpers__/response-keys';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { AccountShareAccess } from '@entity/AccountShare';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Loan } from '@entity/Loan';
import { LoanAdjustment } from '@entity/LoanAdjustment';
import { LoanRatePeriod } from '@entity/LoanRatePeriod';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { Transaction } from '@entity/Transaction';
import { TransactionSplit } from '@entity/TransactionSplit';
import accountRoutes from '@route/account';
import loanRoutes from '@route/loan';
import netWorthRoutes from '@route/net-worth';
import { createExpenseGroup, deleteGroupSettlement, recordGroupSettlement } from '@service/expense-group/expense-group.service';
import { LoanAdjustmentType, LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { linkReimbursement, unlinkReimbursement } from '@service/transaction/transaction-reimbursement.service';

/*
 * Linking a payment to a loan, and editing that repayment, answer the repayment as the loan's
 * repayment list shows it, plus its loan, transaction and member by key.
 */

/**
 * The repayment write response as released mobile apps parse it (the loans contract of 1.0.7 to
 * 1.0.13). Under zod 4 a missing `z.unknown()` key fails the parse, so the four keys must be sent.
 */
const releasedMobileRepaymentWriteSchema = (() => {
  const positiveSafeId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
  const finiteMoney = z.number().finite();
  const optionalNullableString = z.string().nullable().optional();
  const date = z.union([z.iso.date(), z.iso.datetime()]);
  return z.object({
    repayment: z.object({
      allocationSource: z.string(),
      feeAmount: finiteMoney,
      interestAmount: finiteMoney,
      linkedByAppuserKey: z.unknown(),
      loanKey: z.unknown(),
      loanRepaymentLinkKey: positiveSafeId,
      needsReview: z.boolean(),
      notes: optionalNullableString,
      paymentDate: date,
      principalAmount: finiteMoney,
      tenantKey: z.unknown(),
      totalPaymentAmount: finiteMoney,
      transaction: z.object({
        description: optionalNullableString,
        merchantName: optionalNullableString,
        settlementAmount: finiteMoney.nullable().optional(),
        transactionDate: z.iso.datetime().nullable().optional(),
        transactionKey: positiveSafeId,
      }),
      transactionKey: z.unknown(),
    }),
  });
})();

const KEYS_FOR_RELEASED_APPS = ['linkedByAppuserKey', 'loanKey', 'tenantKey', 'transactionKey'];
const withoutKeysForReleasedApps = (repayment: Record<string, unknown>) => Object.fromEntries(Object.entries(repayment).filter(([key]) => !KEYS_FOR_RELEASED_APPS.includes(key)));
describe('loan repayment writes answer the repayment the list shows, with its keys', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/loan', loanRoutes);
  const accounts = tenantHttp('/v1/account', accountRoutes);
  const netWorth = tenantHttp('/v1/net-worth', netWorthRoutes);

  async function seedLoan() {
    const em = db.em();
    const household = await seedHousehold(em);
    const loan = em.create(Loan, {
      amortizationMethod: LoanAmortizationMethod.FRENCH,
      annualInterestRateBps: 500,
      currencyKey: household.currency,
      includeInNetWorth: true,
      name: 'Mortgage',
      openingBalanceDate: new Date('2026-01-01T00:00:00Z'),
      openingPrincipalBalance: 1000,
      ownerAppuserKey: household.appuser,
      paymentFrequency: LoanPaymentFrequency.MONTHLY,
      rateType: LoanRateType.VARIABLE,
      status: LoanStatus.ACTIVE,
      tenantKey: household.tenant,
      type: LoanType.MORTGAGE,
    }, { partial: true });
    await em.flush();
    return { em, household, loan };
  }

  async function seedReimbursablePayment() {
    const { em, household, loan } = await seedLoan();
    const payment = await addTransaction(em, household, { amount: -50, date: new Date('2026-03-10'), status: 'BOOKED' });
    const refund = await addTransaction(em, household, { amount: 20, date: new Date('2026-03-15'), status: 'BOOKED' });
    const actor = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;
    const linkRepayment = () => as.post(`${base}/repayments/link?transactionKey=${payment.transactionKey}`)
      .send({ feeAmount: 0, interestAmount: 5, principalAmount: 45, totalPaymentAmount: 50 });
    const reimburse = () => linkReimbursement(em, actor, refund.transactionKey, { amount: 20, expenseTransactionKey: payment.transactionKey });
    return { actor, as, base, em, household, linkRepayment, payment, refund, reimburse };
  }

  it('refuses to link a reimbursed payment until the reimbursement is removed', async () => {
    const { actor, as, base, em, linkRepayment, payment, reimburse } = await seedReimbursablePayment();
    const reimbursement = await reimburse();

    await linkRepayment().expect(409);
    expect((await as.get(`${base}/repayment-candidates`).expect(200)).body.candidates).toEqual([]);

    await unlinkReimbursement(em, actor, payment.transactionKey, reimbursement.transactionReimbursementKey);
    expect((await as.get(`${base}/repayment-candidates`).expect(200)).body.candidates).toHaveLength(1);
    await linkRepayment().expect(201);
  });

  it('removes a linked loan payment from reimbursement suggestions until it is unlinked', async () => {
    const { as, base, em, household, linkRepayment, payment, refund } = await seedReimbursablePayment();
    const purchase = await addTransaction(em, household, { amount: -75, date: new Date('2026-03-10'), status: 'BOOKED' });
    const api = accounts.as(household.appuser);
    const suggestions = async (transaction: Transaction, search?: string) => {
      const { body } = await api.get(`/v1/account/transaction/${transaction.transactionKey}/reimbursements/suggestions`)
        .query(search === undefined ? {} : { search })
        .expect(200);
      return body.suggestions as { transactionKey: number }[];
    };

    expect(await suggestions(refund)).toContainEqual(expect.objectContaining({ transactionKey: payment.transactionKey }));
    const linked = await linkRepayment().expect(201);
    const { repayment: { loanRepaymentLinkKey } } = releasedMobileRepaymentWriteSchema.parse(linked.body);
    expect(await suggestions(refund)).toEqual([expect.objectContaining({ transactionKey: purchase.transactionKey })]);
    expect(await suggestions(refund, payment.description)).toEqual([]);
    expect(await suggestions(payment)).toEqual([]);
    await api.post(`/v1/account/transaction/${refund.transactionKey}/reimbursements`)
      .send({ amount: 20, expenseTransactionId: payment.transactionKey }).expect(400);

    await as.delete(`${base}/repayments/${loanRepaymentLinkKey}`).expect(204);
    expect(await suggestions(refund)).toContainEqual(expect.objectContaining({ transactionKey: payment.transactionKey }));
    expect(await suggestions(payment)).toContainEqual(expect.objectContaining({ transactionKey: refund.transactionKey }));
  });

  it('allows only one link when repayment and reimbursement are submitted together', async () => {
    const { linkRepayment, reimburse } = await seedReimbursablePayment();
    const [repayment, reimbursed] = await Promise.all([
      linkRepayment(),
      reimburse().then(() => true, (error: unknown) => {
        expect(error).toMatchObject({ status: 400 });
        return false;
      }),
    ]);

    expect(repayment.status).toBe(reimbursed ? 409 : 201);
  });

  async function seedGroupPayment() {
    const { em, household, loan } = await seedLoan();
    const actor = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const group = await createExpenseGroup(em, actor, { currencyCode: household.currency.code, members: [{ name: 'Friend' }], name: 'Trip' });
    const payer = group.members.find(({ isYou }) => isYou);
    const recipient = group.members.find(({ isHouseholdMember }) => !isHouseholdMember);
    if (!payer || !recipient) throw new Error('Expected the expense group to have a household payer and an outside recipient');
    const payment = await addTransaction(em, household, { amount: -50, date: new Date('2026-03-10'), status: 'BOOKED' });
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;
    return {
      as,
      base,
      linkRepayment: () => as.post(`${base}/repayments/link?transactionKey=${payment.transactionKey}`)
        .send({ feeAmount: 0, interestAmount: 5, principalAmount: 45, totalPaymentAmount: 50 }),
      removeSettlement: (key: number) => deleteGroupSettlement(db.em(), actor, group.expenseGroupKey, key),
      settle: () => recordGroupSettlement(db.em(), actor, group.expenseGroupKey, {
        amount: 50,
        fromMemberKey: payer.expenseGroupMemberKey,
        settledOn: '2026-03-10',
        toMemberKey: recipient.expenseGroupMemberKey,
        transactionKey: payment.transactionKey,
      }),
    };
  }

  it('refuses to link a payment with an active group settlement and offers it again after removal', async () => {
    const { as, base, linkRepayment, removeSettlement, settle } = await seedGroupPayment();
    const settlement = await settle();

    await linkRepayment().expect(409);
    expect((await as.get(`${base}/repayment-candidates`).expect(200)).body.candidates).toEqual([]);

    await removeSettlement(settlement.expenseGroupSettlementKey);
    expect((await as.get(`${base}/repayment-candidates`).expect(200)).body.candidates).toHaveLength(1);
    await linkRepayment().expect(201);
  });

  it.runIf(process.env['TEST_POSTGRES_URL'])('refuses a repayment while its group settlement is being saved', async () => {
    const { linkRepayment, settle } = await seedGroupPayment();
    const gate = db.em();
    const waitForBlockedRequests = async (count: number) => {
      await vi.waitFor(async () => {
        const [row] = await db.em().getConnection().execute<{ waiting: number }[]>(
          "select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
        );
        expect(row?.waiting).toBe(count);
      }, { timeout: 5000 });
    };

    await gate.begin();
    let settlement: ReturnType<typeof settle> | undefined;
    let repayment: Promise<number> | undefined;
    try {
      // Keep the settlement insert pending so linking arrives while it owns the payment row.
      await gate.getConnection().execute('lock table expense_group_settlement in share mode', [], 'run', gate.getTransactionContext());
      settlement = settle();
      await waitForBlockedRequests(1);
      repayment = linkRepayment().then(({ status }) => status);
      await waitForBlockedRequests(2);
    } finally {
      await gate.rollback();
      await Promise.all([settlement, repayment]);
    }

    expect(await repayment).toBe(409);
  });

  it.runIf(process.env['TEST_POSTGRES_URL']).each(['repayment', 'adjustment', 'rate period'] as const)('removes the %s written while the loan is being deleted', async (kind) => {
    const { em, household, loan } = await seedLoan();
    const payment = await addTransaction(em, household, { amount: -50, date: new Date('2026-03-10'), status: 'BOOKED' });
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;
    const writes = {
      adjustment: {
        body: { amount: 25, effectiveDate: '2026-03-10', type: LoanAdjustmentType.PRINCIPAL_INCREASE },
        path: `${base}/adjustments`,
        table: 'loan_adjustment',
      },
      'rate period': {
        body: { annualInterestRateBps: 475, effectiveDate: '2026-03-10' },
        path: `${base}/rate-periods`,
        table: 'loan_rate_period',
      },
      repayment: {
        body: { feeAmount: 0, interestAmount: 5, principalAmount: 45, totalPaymentAmount: 50 },
        path: `${base}/repayments/link?transactionKey=${payment.transactionKey}`,
        table: 'loan_repayment_link',
      },
    } as const;
    const { body, path, table } = writes[kind];
    const gate = db.em();
    const blockedRequests = async () => {
      const [row] = await db.em().getConnection().execute<{ waiting: number }[]>(
        "select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
      );
      return row?.waiting;
    };

    await gate.begin();
    let writing: Promise<number> | undefined;
    let deleting: Promise<number> | undefined;
    try {
      // Keep the insert pending while the request to delete its loan arrives.
      await gate.getConnection().execute(`lock table ${table} in share mode`, [], 'run', gate.getTransactionContext());
      writing = as.post(path).send(body).then(({ status }) => status);
      await vi.waitFor(async () => { expect(await blockedRequests()).toBe(1); }, { timeout: 5000 });
      let removalFinished = false;
      deleting = as.delete(base).then(({ status }) => { removalFinished = true; return status; });
      await vi.waitFor(async () => { expect(removalFinished || await blockedRequests() === 2).toBe(true); }, { timeout: 5000 });
    } finally {
      await gate.rollback();
      await Promise.all([writing, deleting]);
    }

    expect(await Promise.all([writing, deleting])).toEqual([201, 204]);
    const reader = db.em();
    const active = { deletedAt: undefined, loanKey: loan };
    expect(await reader.count(LoanAdjustment, active)).toBe(0);
    expect(await reader.count(LoanRatePeriod, active)).toBe(0);
    expect(await reader.count(LoanRepaymentLink, active)).toBe(0);
    await as.post(path).send(body).expect(404);
  });

  it('link and edit answer the list entry and its keys, which released apps parse', async () => {
    const { em, household, loan } = await seedLoan();
    const payment = await addTransaction(em, household, { amount: -50, date: new Date('2026-03-10T00:00:00Z'), status: 'BOOKED' });
    const as = http.as(household.appuser);
    const listed = async () => ((await as.get(`/v1/loan/${loan.loanKey}/repayments`).expect(200)).body as { repayments: unknown[] }).repayments;

    const keys = { linkedByAppuserKey: household.appuser.appuserKey, loanKey: loan.loanKey, tenantKey: null, transactionKey: payment.transactionKey };

    const linked = await as.post(`/v1/loan/${loan.loanKey}/repayments/link?transactionKey=${payment.transactionKey}`).send({ feeAmount: 0, interestAmount: 5, principalAmount: 45, totalPaymentAmount: 50 }).expect(201);
    // Released mobile apps still read the answer.
    expect(releasedMobileRepaymentWriteSchema.safeParse(linked.body).error?.issues ?? []).toEqual([]);
    const linkedRepayment = (linked.body as { repayment: Record<string, unknown> }).repayment;
    expect(linkedRepayment).toMatchObject(keys);
    expect(await listed()).toEqual([withoutKeysForReleasedApps(linkedRepayment)]);

    const repaymentLinkId = linkedRepayment['loanRepaymentLinkKey'] as number;
    const edited = await as.patch(`/v1/loan/${loan.loanKey}/repayments/${repaymentLinkId}`).send({ interestAmount: 10, principalAmount: 40 }).expect(200);
    expect(releasedMobileRepaymentWriteSchema.safeParse(edited.body).error?.issues ?? []).toEqual([]);
    const editedRepayment = (edited.body as { repayment: Record<string, unknown> }).repayment;
    expect(editedRepayment).toMatchObject({ ...keys, interestAmount: 10, principalAmount: 40, transaction: { transactionKey: payment.transactionKey } });
    expect(await listed()).toEqual([withoutKeysForReleasedApps(editedRepayment)]);

    for (const body of [linked.body, edited.body]) expect(storedRowFieldsIn(body)).toEqual([]);
    expect(JSON.stringify([linked.body, edited.body])).not.toContain('emailAddress');
  });

  it('offers shared payments only when the member can link them', async () => {
    const { em, household, loan } = await seedLoan();
    const partner = await addPartner(em, household);
    const account = await addAccount(em, household, { isPrivate: true, owner: partner });
    const payment = await addTransaction(em, household, { account, amount: -50, date: new Date('2026-03-10'), status: 'BOOKED' });
    const share = await addShare(em, household, account, household.appuser, 'read');
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;
    const list = (query = '') => as.get(`${base}/repayment-candidates${query}`).expect(200);
    const link = () => as.post(`${base}/repayments/link?transactionKey=${payment.transactionKey}`)
      .send({ feeAmount: 0, interestAmount: 5, principalAmount: 45, totalPaymentAmount: 50 });

    await link().expect(403);
    expect((await list()).body.candidates).toEqual([]);
    expect((await list(`?accountKey=${account.accountKey}`)).body.candidates).toEqual([]);

    share.access = AccountShareAccess.WRITE;
    await em.flush();
    const result = await list();
    expect(result.body.candidates).toEqual([expect.objectContaining({ transaction: expect.objectContaining({ transactionKey: payment.transactionKey }) })]);
    await link().expect(201);
  });

  it('offers only unsplit, unlinked payments and makes a payment eligible again after unlinking', async () => {
    const { em, household, loan } = await seedLoan();
    const paymentDate = new Date('2026-03-10T00:00:00Z');
    const linked = await addTransaction(em, household, { amount: -50, date: paymentDate, status: 'BOOKED' });
    const split = await addTransaction(em, household, { amount: -80, date: paymentDate, status: 'BOOKED' });
    const available = await addTransaction(em, household, { amount: -120, date: paymentDate, status: 'BOOKED' });
    em.create(TransactionSplit, { amount: -60, position: 0, tenantKey: household.tenant, transactionKey: split }, { partial: true });
    em.create(TransactionSplit, { amount: -20, position: 1, tenantKey: household.tenant, transactionKey: split }, { partial: true });
    await em.flush();

    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;
    const keys = async () => ((await as.get(`${base}/repayment-candidates`).expect(200)).body as { candidates: { transaction: { transactionKey: number } }[] }).candidates.map(({ transaction }) => transaction.transactionKey);
    const result = await as.post(`${base}/repayments/link?transactionKey=${linked.transactionKey}`).send({ feeAmount: 0, interestAmount: 5, principalAmount: 45, totalPaymentAmount: 50 }).expect(201);
    const { repayment: { loanRepaymentLinkKey } } = releasedMobileRepaymentWriteSchema.parse(result.body);
    await as.post(`${base}/repayments/link?transactionKey=${split.transactionKey}`).send({ feeAmount: 0, interestAmount: 0, principalAmount: 80, totalPaymentAmount: 80 }).expect(409);

    expect(await keys()).toEqual([available.transactionKey]);

    await as.delete(`${base}/repayments/${loanRepaymentLinkKey}`).expect(204);
    expect(await keys()).toEqual(expect.arrayContaining([available.transactionKey, linked.transactionKey]));

    await em.nativeUpdate(TransactionSplit, { transactionKey: split }, { deletedAt: new Date() });
    expect(await keys()).toHaveLength(3);

    await as.post(`${base}/repayments/link?transactionKey=${linked.transactionKey}`)
      .send({ feeAmount: 1, interestAmount: 9, principalAmount: 40, totalPaymentAmount: 50 }).expect(201);
    expect((await as.get(`${base}/repayments`).expect(200)).body.repayments).toEqual([
      expect.objectContaining({ feeAmount: 1, interestAmount: 9, needsReview: false, principalAmount: 40 }),
    ]);
  });

  it('can link a suggested split for a payment with a fractional cent', async () => {
    const { em, household, loan } = await seedLoan();
    const payment = await addTransaction(em, household, { amount: -10.005, date: new Date('2026-03-10'), status: 'BOOKED' });
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;
    const response = await as.get(`${base}/repayment-candidates`).expect(200);
    const [{ suggestedAllocation }] = response.body.candidates as [{ suggestedAllocation: Record<string, boolean | number> }];

    const linked = await as.post(`${base}/repayments/link?transactionKey=${payment.transactionKey}`).send(suggestedAllocation).expect(201);
    expect(releasedMobileRepaymentWriteSchema.parse(linked.body).repayment).toMatchObject({
      interestAmount: 4.17,
      principalAmount: 5.835,
      totalPaymentAmount: 10.005,
    });
  });

  it('uses the saved edit of a restored payment for candidate filters and repayment limits', async () => {
    const { em, household, loan } = await seedLoan();
    const payment = await addTransaction(em, household, { amount: -50, date: new Date('2026-03-10'), status: 'BOOKED' });
    // Older exports can store the edit separately from the bank settlement.
    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { editedSettlementAmount: -40, uneditedSettlementAmount: -50 });
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;
    const link = (totalPaymentAmount: number) => as.post(`${base}/repayments/link?transactionKey=${payment.transactionKey}`)
      .send({ feeAmount: 0, interestAmount: 0, principalAmount: totalPaymentAmount, totalPaymentAmount });

    const listed = await as.get(`${base}/repayment-candidates?amount=40`).expect(200);
    expect(listed.body.candidates).toEqual([expect.objectContaining({
      amount: 40,
      suggestedAllocation: expect.objectContaining({ totalPaymentAmount: 40 }),
      transaction: expect.objectContaining({ settlementAmount: -40, transactionKey: payment.transactionKey }),
    })]);
    expect((await as.get(`${base}/repayment-candidates?amount=50`).expect(200)).body.candidates).toEqual([]);

    await link(40.0101).expect(400);
    const linked = await link(40.01).expect(201);
    const { repayment } = releasedMobileRepaymentWriteSchema.parse(linked.body);
    expect(repayment.transaction.settlementAmount).toBe(-40);
    const edit = (principalAmount: number) => as.patch(`${base}/repayments/${repayment.loanRepaymentLinkKey}`)
      .send({ principalAmount, totalPaymentAmount: principalAmount });
    await edit(40.0101).expect(400);
    await edit(40).expect(200);
  });

  it('uses the bank amount in the loan currency for suggestions, allocation limits, and edits', async () => {
    const { em, household, loan } = await seedLoan();
    const usd = await currencyFor(em, 'USD');
    const payment = await addTransaction(em, household, { amount: -80, currency: usd, date: new Date('2026-03-10'), status: 'BOOKED' });
    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { enableBankingTransactionId: 'bank-1', originalAmount: -100, originalCurrencyKey: household.currency });
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;
    const allocation = (totalPaymentAmount: number) => ({ feeAmount: 0, interestAmount: 0, principalAmount: totalPaymentAmount, totalPaymentAmount });
    const link = (total: number) => as.post(`${base}/repayments/link?transactionKey=${payment.transactionKey}`).send(allocation(total));

    const listed = await as.get(`${base}/repayment-candidates?amount=80`).expect(200);
    expect(listed.body.candidates).toEqual([expect.objectContaining({
      amount: 80,
      maximumPaymentAmount: 100,
      suggestedAllocation: expect.objectContaining({ totalPaymentAmount: 100 }),
      transaction: expect.objectContaining({ currencyCode: 'USD', settlementAmount: -80 }),
    })]);

    await link(100.0101).expect(400);
    const linked = await link(100).expect(201);
    expect(linked.body.repayment).toMatchObject({ maximumPaymentAmount: 100, needsReview: false });
    const { repayment: { loanRepaymentLinkKey } } = releasedMobileRepaymentWriteSchema.parse(linked.body);
    const edit = (total: number) => as.patch(`${base}/repayments/${loanRepaymentLinkKey}`).send(allocation(total));
    const editPayment = () => accounts.as(household.appuser).patch(`/v1/account/transaction/${payment.transactionKey}`).send({ updatedAmount: -72 });

    await editPayment().expect(409);
    await edit(90).expect(200);
    await editPayment().expect(200);
    await edit(90.0101).expect(400);
    expect((await as.get(`${base}/repayments`).expect(200)).body.repayments).toEqual([
      expect.objectContaining({ maximumPaymentAmount: 90, needsReview: false }),
    ]);

    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { originalAmount: -75, uneditedSettlementAmount: -60 });
    expect((await as.get(`${base}/repayments`).expect(200)).body.repayments).toEqual([
      expect.objectContaining({ maximumPaymentAmount: 75, needsReview: true }),
    ]);
    expect((await as.get(base).expect(200)).body.loan).toMatchObject({ outstandingPrincipal: 1000 });
  });

  it('uses the payment-date rate for foreign estimates and leaves an unknown conversion for manual allocation', async () => {
    const { em, household, loan } = await seedLoan();
    const usd = await currencyFor(em, 'USD');
    em.create(ExchangeRate, { date: new Date('2026-03-10'), fromCurrency: usd, rate: 1.25, toCurrency: household.currency }, { partial: true });
    const earlier = await addTransaction(em, household, { amount: -80, currency: usd, date: new Date('2026-03-09'), status: 'BOOKED' });
    const later = await addTransaction(em, household, { amount: -80, currency: usd, date: new Date('2026-03-11'), status: 'BOOKED' });
    await em.nativeUpdate(Transaction, { transactionKey: later.transactionKey }, { editedSettlementAmount: -80, originalAmount: -72, uneditedSettlementAmount: -72 });
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;

    const listed = await as.get(`${base}/repayment-candidates?includeUnpriced=true`).expect(200);
    expect(listed.body.candidates).toEqual([
      expect.objectContaining({ amount: 80, maximumPaymentAmount: null, suggestedAllocation: expect.objectContaining({ needsReview: true, totalPaymentAmount: 90 }), transaction: expect.objectContaining({ transactionKey: later.transactionKey }) }),
      expect.objectContaining({ maximumPaymentAmount: null, suggestedAllocation: null, transaction: expect.objectContaining({ transactionKey: earlier.transactionKey }) }),
    ]);
    expect((await as.get(`${base}/repayment-candidates`).expect(200)).body.candidates).toEqual([
      expect.objectContaining({ transaction: expect.objectContaining({ transactionKey: later.transactionKey }) }),
    ]);

    await as.post(`${base}/repayments/link?transactionKey=${earlier.transactionKey}`)
      .send({ feeAmount: 0, interestAmount: 5, principalAmount: 95, totalPaymentAmount: 100 }).expect(201);
  });

  it.each([
    { editedSettlementAmount: 0, uneditedSettlementAmount: -50 },
    { editedSettlementAmount: 10, uneditedSettlementAmount: -50 },
    { editedSettlementAmount: -50, uneditedSettlementAmount: 50 },
  ])('excludes the payment when the edited amount is $editedSettlementAmount and the bank amount is $uneditedSettlementAmount', async (amounts) => {
    const { em, household, loan } = await seedLoan();
    const payment = await addTransaction(em, household, { amount: -50, date: new Date('2026-03-10'), status: 'BOOKED' });
    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, amounts);
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;

    const listed = await as.get(`${base}/repayment-candidates`).expect(200);
    expect(listed.body.candidates).toEqual([]);
    await as.post(`${base}/repayments/link?transactionKey=${payment.transactionKey}`)
      .send({ feeAmount: 0, interestAmount: 0, principalAmount: 10, totalPaymentAmount: 10 }).expect(404);
  });

  async function seedLinkedPayment(totalPaymentAmount = 50) {
    const { em, household, loan } = await seedLoan();
    const payment = await addTransaction(em, household, { amount: -50, date: new Date('2026-03-10'), status: 'BOOKED' });
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;
    const linked = await as.post(`${base}/repayments/link?transactionKey=${payment.transactionKey}`)
      .send({ feeAmount: 0, interestAmount: 5, principalAmount: totalPaymentAmount - 5, totalPaymentAmount }).expect(201);
    const { repayment: { loanRepaymentLinkKey } } = releasedMobileRepaymentWriteSchema.parse(linked.body);
    return { as, base, household, loanRepaymentLinkKey, payment };
  }

  it.each([-30, 50])('reviews a locally edited payment when sync changes the bank amount to %s', async (bankAmount) => {
    const { as, base, loanRepaymentLinkKey, payment } = await seedLinkedPayment();
    await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, {
      editedSettlementAmount: -50, originalAmount: bankAmount, settlementAmount: -50, uneditedSettlementAmount: bankAmount,
    });

    expect((await as.get(`${base}/repayments`).expect(200)).body.repayments).toEqual([
      expect.objectContaining({ maximumPaymentAmount: Math.max(0, -bankAmount), needsReview: true }),
    ]);
    expect((await as.get(base).expect(200)).body.loan).toMatchObject({ outstandingPrincipal: 1000 });
    await as.patch(`${base}/repayments/${loanRepaymentLinkKey}`).send({ feeAmount: 0 }).expect(400);
  });

  it('keeps the transaction amount and other edits intact when a new amount would invalidate a repayment', async () => {
    const { as, base, household, loanRepaymentLinkKey, payment } = await seedLinkedPayment();
    const update = (updatedAmount: number, notes?: string) =>
      accounts.as(household.appuser).patch(`/v1/account/transaction/${payment.transactionKey}`).send({ notes, updatedAmount });

    await update(-49.9899, 'This note should roll back').expect(409);
    await update(49.9899).expect(409);
    await update(0).expect(409);
    const stored = await db.em().findOneOrFail(Transaction, { transactionKey: payment.transactionKey });
    expect(stored.settlementAmount).toBe(-50);
    expect(stored.notes ?? null).toBeNull();

    await update(-49.99).expect(200);
    // Without its sign it is still the payment of 50, which covers the repayment.
    await update(50).expect(200);
    await as.delete(`${base}/repayments/${loanRepaymentLinkKey}`).expect(204);
    await update(-25).expect(200);
  });

  it('moves a repayment and its impact on net worth when the bank changes its booking date', async () => {
    const { em, household, loan } = await seedLoan();
    loan.termMonths = 12;
    await em.flush();
    const payment = await addTransaction(em, household, { amount: -50, date: new Date('2026-03-31'), status: 'PENDING' });
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;
    const allocation = { feeAmount: 0, interestAmount: 5, principalAmount: 45, totalPaymentAmount: 50 };
    const linked = await as.post(`${base}/repayments/link?transactionKey=${payment.transactionKey}`).send(allocation).expect(201);
    const { repayment: { loanRepaymentLinkKey } } = releasedMobileRepaymentWriteSchema.parse(linked.body);
    const history = () => netWorth.as(household.appuser).get('/v1/net-worth/history?months=2&toDate=2026-04-30').expect(200);
    expect((await history()).body.points).toEqual(expect.arrayContaining([
      expect.objectContaining({ date: '2026-03-31', loansTotal: 955 }),
    ]));

    // The booked transaction and the older repayment can already have different stored dates.
    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, {
      transactionDate: new Date('2026-04-01'),
      transactionStatusKey: household.statuses.BOOKED,
    });

    const [repayments, schedule, moved] = await Promise.all([
      as.get(`${base}/repayments`).expect(200),
      as.get(`${base}/schedule`).expect(200),
      history(),
    ]);
    expect(repayments.body.repayments).toEqual([expect.objectContaining({
      ...allocation,
      paymentDate: '2026-04-01T00:00:00.000Z',
    })]);
    expect(schedule.body.schedule.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ date: '2026-03-01T00:00:00.000Z', paid: false }),
      expect.objectContaining({ date: '2026-04-01T00:00:00.000Z', paid: true }),
    ]));
    expect(moved.body.points).toEqual(expect.arrayContaining([
      expect.objectContaining({ date: '2026-03-31', loansTotal: 1000 }),
      expect.objectContaining({ date: '2026-04-30', loansTotal: 955 }),
    ]));
    const edited = await as.patch(`${base}/repayments/${loanRepaymentLinkKey}`).send(allocation).expect(200);
    expect(releasedMobileRepaymentWriteSchema.parse(edited.body).repayment.paymentDate).toBe('2026-04-01T00:00:00.000Z');
  });

  it('flags an allocation that exceeds the settled payment and clears the flag after correction', async () => {
    const { as, base, loanRepaymentLinkKey, payment } = await seedLinkedPayment();
    const updateSettlement = (amount: number) => db.em().nativeUpdate(
      Transaction, { transactionKey: payment.transactionKey }, { originalAmount: amount, settlementAmount: amount },
    );
    const repaymentList = () => as.get(`${base}/repayments`).expect(200);
    const outstanding = async () => ((await as.get(base).expect(200)).body as { loan: { outstandingPrincipal: number } }).loan.outstandingPrincipal;

    await updateSettlement(-49.99);
    expect((await repaymentList()).body.repayments).toEqual([expect.objectContaining({ needsReview: false, totalPaymentAmount: 50 })]);
    expect(await outstanding()).toBe(955);

    await updateSettlement(-49.9899);
    expect((await repaymentList()).body.repayments).toEqual([expect.objectContaining({
      feeAmount: 0,
      interestAmount: 5,
      needsReview: true,
      principalAmount: 45,
      totalPaymentAmount: 50,
    })]);
    expect(await outstanding()).toBe(1000);

    const edit = (principalAmount: number, totalPaymentAmount: number) =>
      as.patch(`${base}/repayments/${loanRepaymentLinkKey}`).send({ principalAmount, totalPaymentAmount });
    await edit(45, 50).expect(400);
    const corrected = await edit(44.98, 49.98).expect(200);
    expect(releasedMobileRepaymentWriteSchema.parse(corrected.body).repayment).toMatchObject({ needsReview: false, totalPaymentAmount: 49.98 });
    expect((await repaymentList()).body.repayments).toEqual([expect.objectContaining({ needsReview: false, totalPaymentAmount: 49.98 })]);
    expect(await outstanding()).toBe(955.02);
  });

  it('only totals this month’s valid booked costs and counts payments that need review', async () => {
    const { em, household, loan } = await seedLoan();
    const now = new Date();
    const date = (monthOffset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthOffset, 1));
    const as = http.as(household.appuser);
    const base = `/v1/loan/${loan.loanKey}`;

    const link = (transaction: Transaction) => as.post(`${base}/repayments/link?transactionKey=${transaction.transactionKey}`)
      .send({ feeAmount: 2, interestAmount: 5, principalAmount: 43, totalPaymentAmount: 50 }).expect(201);
    const payments = [
      { amount: -50, date: date(-1), status: 'BOOKED' },
      { amount: -50, date: date(0), status: 'BOOKED' },
      { amount: -50, date: date(0), status: 'PENDING' },
      { amount: -50, date: date(1), status: 'BOOKED' },
    ] as const;
    for (const input of payments) await link(await addTransaction(em, household, input));

    const usd = await currencyFor(em, 'USD');
    const reversed = await addTransaction(em, household, { amount: -50, currency: usd, date: date(0), status: 'BOOKED' });
    const linked = await link(reversed);
    const { repayment: { loanRepaymentLinkKey } } = releasedMobileRepaymentWriteSchema.parse(linked.body);
    await em.nativeUpdate(Transaction, { transactionKey: reversed.transactionKey }, { originalAmount: 50, settlementAmount: 50 });
    expect((await as.get(`${base}/repayments`).expect(200)).body.repayments).toContainEqual(expect.objectContaining({
      loanRepaymentLinkKey, needsReview: true,
    }));
    await as.patch(`${base}/repayments/${loanRepaymentLinkKey}`).send({ feeAmount: 2 }).expect(400);

    expect((await as.get('/v1/loan/overview').expect(200)).body.overview).toMatchObject({
      interestFeesThisMonth: 7,
      repaymentsNeedingReviewCount: 1,
      totalOutstandingDebt: 871,
    });
  });

  it('keeps the amount and allocation consistent when both are edited together', async () => {
    const { as, base, household, loanRepaymentLinkKey, payment } = await seedLinkedPayment(35);
    const [transactionEdit, repaymentEdit] = await Promise.all([
      accounts.as(household.appuser).patch(`/v1/account/transaction/${payment.transactionKey}`).send({ updatedAmount: -40 }),
      as.patch(`${base}/repayments/${loanRepaymentLinkKey}`).send({ principalAmount: 45, totalPaymentAmount: 50 }),
    ]);

    expect([transactionEdit.status, repaymentEdit.status]).toEqual(transactionEdit.status === 200 ? [200, 400] : [409, 200]);
  });

  it.runIf(process.env['TEST_POSTGRES_URL']).each(['linking', 'editing'] as const)(
    'serializes outstanding principal checks while %s payments',
    async (operation) => {
      const { em, household, loan } = await seedLoan();
      const date = new Date('2026-03-10');
      const first = await addTransaction(em, household, { amount: -600, date, status: 'BOOKED' });
      const second = await addTransaction(em, household, { amount: -600, date, status: 'BOOKED' });
      const as = http.as(household.appuser);
      const base = `/v1/loan/${loan.loanKey}`;
      const linkPaths = [first, second].map(({ transactionKey }) => `${base}/repayments/link?transactionKey=${transactionKey}`);
      const editPaths: string[] = [];
      if (operation === 'editing') {
        for (const path of linkPaths) {
          const linked = await as.post(path).send({ feeAmount: 0, interestAmount: 300, principalAmount: 300, totalPaymentAmount: 600 }).expect(201);
          const { repayment: { loanRepaymentLinkKey } } = releasedMobileRepaymentWriteSchema.parse(linked.body);
          editPaths.push(`${base}/repayments/${loanRepaymentLinkKey}`);
        }
      }

      const gate = db.em();
      await gate.begin();
      let results: Promise<number[]> | undefined;
      try {
        // Let both requests reach a conflicting write before either can finish.
        await gate.getConnection().execute('lock table loan_repayment_link in share mode', [], 'run', gate.getTransactionContext());
        const requests = operation === 'editing' ? editPaths.map((path) => as.patch(path)) : linkPaths.map((path) => as.post(path));
        const allocation = { feeAmount: 0, interestAmount: 0, principalAmount: 600, totalPaymentAmount: 600 };
        results = Promise.all(requests.map(async (request) => (await request.send(allocation)).status));
        await vi.waitFor(async () => {
          const [row] = await db.em().getConnection().execute<{ waiting: number }[]>(
            "select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
          );
          expect(row?.waiting).toBe(2);
        }, { timeout: 5000 });
      } finally {
        await gate.rollback();
        await results;
      }

      expect((await results).sort((a, b) => a - b)).toEqual([operation === 'editing' ? 200 : 201, 400]);
      const { body } = await as.get(`${base}/repayments`).expect(200);
      const { repayments } = body as { repayments: { principalAmount: number }[] };
      expect(repayments.map(({ principalAmount }) => principalAmount).sort((a, b) => a - b)).toEqual(operation === 'editing' ? [300, 600] : [600]);
    },
  );
});
