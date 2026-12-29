import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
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
import { connectionRef, giveBankConnection, providerFromClient } from '@service/bank-providers/__tests__/helpers';
import { AccountUnavailableError, ProviderTimeoutError } from '@service/bank-providers/errors';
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

  interface Payment { amount: number; date: string; id: string; list?: 'pending' | 'voided'; payee?: string; status?: string }

  /** What the bank answers for one account; a function decides at each request. */
  type Feed = (() => Promise<Payment[]>) | Payment[];

  /** A loan of 1000 and a bank account whose feed the test decides; `second` is on no bank connection yet. */
  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['DEPOSIT', 'PAYMENT', 'CARD_PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    const credential = em.create(EnableBankingCredential, { applicationId: `app-${household.appuser.appuserKey}`, appuserKey: household.appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', tenantKey: household.tenant }, { partial: true });
    const connection = em.create(EnableBankingConnection, { accessValidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Bank', enableBankingCredentialKey: credential, sessionId: `session-${household.tenant.tenantKey}`, state: `state-${household.tenant.tenantKey}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await giveBankConnection(em, connection);
    const account = await addAccount(em, household, { balance: 5000, name: 'Synced' });
    account.accountId = `acc-${household.tenant.tenantKey}`;
    account.enableBankingConnectionKey = connection;
    const second = await addAccount(em, household, { balance: 5000, name: 'Second' });
    second.accountId = `second-${household.tenant.tenantKey}`;
    const loan = em.create(Loan, {
      amortizationMethod: LoanAmortizationMethod.FRENCH, annualInterestRateBps: 500, currencyKey: household.currency, includeInNetWorth: true, name: 'Car',
      openingBalanceDate: new Date('2026-01-01T00:00:00Z'), openingPrincipalBalance: 1000, ownerAppuserKey: household.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY,
      rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: household.tenant, type: LoanType.AUTO_LOAN,
    }, { partial: true });
    await em.flush();

    const url = `/v1/loan/${loan.loanKey}`;
    const loanApi = loans.as(household.appuser);
    const accountApi = accounts.as(household.appuser);
    const syncBoth = async (status: string, first: Feed, other: Feed, window: { fetchWindowDays: number; maxFetchWindowDays?: number } = { fetchWindowDays: 3650 }) => {
      const toRows = (payments: Payment[]) => payments.map(({ amount, date, id, payee, status: rowStatus }): BankSyncTransaction => ({
        bookingDate: date, creditDebitIndicator: 'debit', entryReference: id, transactionAmount: { amount: String(-amount), currency: 'EUR' }, ...(payee ? { creditorName: payee } : {}), ...(rowStatus ? { status: rowStatus } : {}),
      }));
      const client = { account: (id: string) => ({ getTransactions: async () => {
        const feed = id === second.accountId ? other : first;
        const payments = typeof feed === 'function' ? await feed() : feed;
        const listed = (list?: Payment['list']) => toRows(payments.filter((payment) => payment.list === list));
        return { transactions: { booked: listed(), pending: listed('pending'), voided: listed('voided') } };
      } }) };
      const { appuserKey } = household.appuser;
      const result = await syncService.syncTransactionsForRequisition({ connection: connectionRef(connection.enableBankingConnectionKey, { appuserId: appuserKey, tenantId: household.tenant.tenantKey }), ...window }, { em: db.em(), provider: providerFromClient(client) });
      expect(result.status).toBe(status);
      return result;
    };
    const syncAs = async (status: string, ...payments: Payment[]) => { await syncBoth(status, payments, []); };
    const sync = (...payments: Payment[]) => syncAs('completed', ...payments);
    const stored = (id: string) => db.em().findOneOrFail(Transaction, { enableBankingTransactionId: id, tenantKey: household.tenant }, { filters: false, populate: ['transactionStatusKey'] });
    const link = async (id: string, principalAmount: number, interestAmount = 0) => {
      const { transactionKey } = await stored(id);
      return loanApi.post(`${url}/repayments/link?transactionKey=${transactionKey}`).send({ feeAmount: 0, interestAmount, principalAmount, totalPaymentAmount: principalAmount + interestAmount });
    };
    const linked = async (id: string, principalAmount: number, interestAmount = 0) => (await link(id, principalAmount, interestAmount).then((answer) => { expect(answer.status).toBe(201); return answer; })).body.repayment.loanRepaymentLinkKey as number;
    const outstanding = async () => (await loanApi.get(url).expect(200)).body.loan.outstandingPrincipal as number;
    const repayments = async () => (await loanApi.get(`${url}/repayments`).expect(200)).body.repayments as { loanRepaymentLinkKey: number; needsReview: boolean }[];
    const inReview = async () => (await repayments()).filter((row) => row.needsReview).map((row) => row.loanRepaymentLinkKey).sort((a, b) => a - b);
    const save = (key: number, body: object) => loanApi.patch(`${url}/repayments/${key}`).send(body).then((answer) => [answer.status, answer.body.message] as const);
    const listed = async () => {
      const page = await listTransactions({ filters: { excludeNonSpending: true }, householdRole: HouseholdRole.OWNER, limit: 50, scope: 'all-accounts', tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });
      return page as unknown as { totalAmount: number; transactions: { appuserSettlementAmount: null | number; fxStatus: null | string; loanRepayment?: { paused: boolean; principalAmount: number; spendingAmount: number }; transactionKey: number }[] };
    };
    return { account, accountApi, connection, household, inReview, link, linked, listed, loan, loanApi, outstanding, repayments, save, second, stored, sync, syncAs, syncBoth, url };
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
    expect([await outstanding(), await inReview()]).toEqual([1000, [may, june]]);
  });

  /** Run `work` while the database refuses `refused`, every time or only `once`, as a sync that is cut short there. */
  async function whileRefusing<T>(refused: { once?: boolean; table: string; when: string }, work: () => Promise<T>): Promise<T> {
    const connection = db.em().getConnection();
    // A sequence keeps counting when the write it counted is rolled back.
    await connection.execute('create sequence refused_writes');
    await connection.execute(`create function refuse_write() returns trigger language plpgsql as $$ begin if nextval('refused_writes') > 1 and ${refused.once ? 'true' : 'false'} then return new; end if; raise exception 'refused'; end $$`);
    await connection.execute(`create trigger refuse_write before update on "${refused.table}" for each row when (${refused.when}) execute function refuse_write()`);
    try {
      return await work();
    } finally {
      await connection.execute('drop function refuse_write cascade');
      await connection.execute('drop sequence refused_writes');
    }
  }

  /** May's repayment comes back in a sync that would have made room for it, had it finished. */
  async function cutShort(refused: { table: string; when: string }, status: string) {
    const context = await setup();
    await context.sync(MAY);
    const may = await context.linked('may', 700);
    await context.sync({ ...MAY, amount: 100 }, JUNE);
    const june = await context.linked('june', 700);
    await whileRefusing(refused, () => context.syncAs(status, MAY, { ...JUNE, amount: 100 }));
    expect(await context.inReview()).toContain(may);
    return { ...context, june, may };
  }
  const NOT_CHECKED = { table: 'loan_repayment_link', when: 'old.needs_review and not new.needs_review' };
  const JUNE_NOT_STORED = { table: 'transaction', when: `new.enable_banking_transaction_id = 'june'` };

  it.each([['before its check', NOT_CHECKED, 'completed'], ['before the row that makes room', JUNE_NOT_STORED, 'failed']])('is checked again by the next sync when one stopped %s', async (_when, refused, status) => {
    const other = await cutShort(NOT_CHECKED, 'completed');
    const { inReview, june, outstanding, sync } = await cutShort(refused, status);

    await sync(MAY, { ...JUNE, amount: 100 });

    expect([await outstanding(), await inReview()]).toEqual([300, [june]]);
    expect(await other.inReview()).toContain(other.may);
  });

  it('is left to a person once a later sync has checked it and it still does not fit', async () => {
    const { inReview, june, loanApi, may, outstanding, sync, url } = await cutShort(JUNE_NOT_STORED, 'failed');
    await sync(MAY, JUNE);
    expect([await outstanding(), await inReview()]).toEqual([300, [may]]);

    await loanApi.delete(`${url}/repayments/${june}`).expect(204);
    await sync(MAY, JUNE);

    expect([await outstanding(), await inReview()]).toEqual([1000, [may]]);
  });

  /** May's repayment is on the first account, June's, which took its place, on the second. */
  async function onTwoAccounts() {
    const context = await setup();
    await db.em().nativeUpdate(Account, { accountKey: context.second.accountKey }, { enableBankingConnectionKey: context.connection });
    await context.sync(MAY);
    const may = await context.linked('may', 700);
    await context.syncBoth('completed', [{ ...MAY, amount: 100 }], [JUNE]);
    const june = await context.linked('june', 700);
    /** The second account was last read `days` ago, so it is read after the first and owes that much. */
    const secondReadDaysAgo = (days: number) => db.em().nativeUpdate(Account, { accountKey: context.second.accountKey }, { transactionsRefreshedAt: new Date(Date.now() - days * 24 * 60 * 60 * 1000) });
    return { ...context, june, may, secondReadDaysAgo };
  }
  const LOWERED = { ...JUNE, amount: 100 };

  it('is checked again by the next sync when the bank gave no access to an account', async () => {
    const { inReview, june, may, outstanding, syncBoth } = await onTwoAccounts();
    await syncBoth('partial', [MAY], () => Promise.reject(new AccountUnavailableError()));
    expect([await outstanding(), await inReview()]).toEqual([300, [may]]);

    await syncBoth('completed', [MAY], [LOWERED]);
    expect([await outstanding(), await inReview()]).toEqual([300, [june]]);
  });

  it('is checked again by the next sync when an account still owes older days', async () => {
    const { inReview, june, may, outstanding, secondReadDaysAgo, syncBoth } = await onTwoAccounts();
    await secondReadDaysAgo(200);
    const window = { fetchWindowDays: 30, maxFetchWindowDays: 365 };
    const shortWindowOnly = vi.fn<() => Promise<Payment[]>>().mockRejectedValueOnce(new ProviderTimeoutError()).mockResolvedValue([]);
    await syncBoth('completed', [MAY], shortWindowOnly, window);
    expect(shortWindowOnly).toHaveBeenCalledTimes(2);
    expect([await outstanding(), await inReview()]).toEqual([300, [may]]);

    await syncBoth('completed', [MAY], [LOWERED], window);
    expect([await outstanding(), await inReview()]).toEqual([300, [june]]);
  });

  /** A sync whose later rows make room for May's repayment, with `meanwhile` run after it marked it. */
  async function whileMarked(meanwhile: (context: Awaited<ReturnType<typeof onTwoAccounts>>) => Promise<unknown>) {
    const context = await onTwoAccounts();
    await context.secondReadDaysAgo(0);
    const meanwhileOnce = vi.fn(async () => {
      expect(await context.inReview()).toEqual([context.may]);
      await meanwhile(context);
    });
    await context.syncBoth('completed', [MAY], async () => {
      await meanwhileOnce();
      return [LOWERED];
    });
    expect(meanwhileOnce).toHaveBeenCalledOnce();
    return context;
  }

  it('counts again when the sync that marked it makes room, though a shorter one checked it first', async () => {
    const { inReview, june, outstanding } = await whileMarked(({ syncBoth }) => syncBoth('completed', [MAY], []));
    expect([await outstanding(), await inReview()]).toEqual([300, [june]]);
  });

  const MAY_ROW = "new.enable_banking_transaction_id = 'may'";

  it.each([
    ['one that moves the repayment', MAY],
    ['one that does not', { ...MAY, amount: 100, payee: 'Lender' }],
  ])('a stored row whose update is refused fails its own account only: %s', async (_case, may) => {
    const { account, inReview, june, may: mayLink, outstanding, secondReadDaysAgo, stored, syncBoth } = await onTwoAccounts();
    await secondReadDaysAgo(0);
    const refused = { table: 'transaction', when: MAY_ROW };
    const result = await whileRefusing(refused, () => syncBoth('partial', [may], [{ ...JUNE, amount: 650 }, { amount: 20, date: '2026-06-02', id: 'new' }]));

    expect(result.failedAccountIds).toEqual([account.accountId]);
    expect((await stored('june')).settlementAmount).toBe(-650);
    expect((await stored('new')).settlementAmount).toBe(-20);
    expect(await stored('may')).toMatchObject({ bankMerchantName: 'may', settlementAmount: -100 });
    // Both are paused: the bank took less than their allocations.
    expect([await outstanding(), await inReview()]).toEqual([1000, [mayLink, june]]);
  });

  it.each([
    ['the bank cancelled', { amount: 5, date: '2026-05-20', id: 'gone' }, [{ amount: 5, date: '2026-05-20', id: 'gone', list: 'voided' as const }]],
    ['the bank stopped listing', { amount: 5, date: '2026-05-20', id: 'gone', list: 'pending' as const }, []],
  ])('a row %s whose update is refused keeps no other row from being stored', async (_case, gone, listed) => {
    const { stored, sync } = await setup();
    await sync(gone);
    const before = (await stored('gone')).transactionStatusKey?.name;
    await whileRefusing({ table: 'transaction', when: "new.enable_banking_transaction_id = 'gone'" }, () => sync(...listed, { ...MAY, amount: 20 }));
    expect([(await stored('gone')).transactionStatusKey?.name, (await stored('may')).settlementAmount]).toEqual([before, -20]);

    await sync(...listed, { ...MAY, amount: 20 });
    expect((await stored('gone')).transactionStatusKey?.name).toBe('EXPIRED');
  });

  it('is never stored outside the loan check after its update was refused once, and the next sync stores it', async () => {
    const { inReview, may, outstanding, secondReadDaysAgo, stored, syncBoth } = await onTwoAccounts();
    await secondReadDaysAgo(0);
    await whileRefusing({ once: true, table: 'transaction', when: `${MAY_ROW} and new.settlement_amount = -700` }, () => syncBoth('partial', [MAY], [JUNE]));
    expect([(await stored('may')).settlementAmount, await outstanding(), await inReview()]).toEqual([-100, 300, [may]]);

    await syncBoth('completed', [MAY], [JUNE]);
    expect([(await stored('may')).settlementAmount, await outstanding(), await inReview()]).toEqual([-700, 300, [may]]);
  });

  it('does not write over a change made after the update that could not mark it was undone', async () => {
    const { outstanding, secondReadDaysAgo, stored, syncBoth } = await onTwoAccounts();
    await secondReadDaysAgo(0);
    const { transactionKey } = await stored('may');
    await whileRefusing({ table: 'loan_repayment_link', when: 'new.needs_review and not old.needs_review' }, () => syncBoth('partial', [MAY], async () => {
      await db.em().nativeUpdate(Transaction, { transactionKey }, { settlementAmount: -50 });
      return [JUNE];
    }));
    expect([(await stored('may')).settlementAmount, await outstanding()]).toEqual([-50, 300]);
  });

  it('keeps the split a person saved while the sync that marked it was still running', async () => {
    const { inReview, may, outstanding, repayments } = await whileMarked(async ({ may: key, save }) => {
      expect(await save(key, { feeAmount: 0, interestAmount: 500, principalAmount: 200, totalPaymentAmount: 700 })).toEqual([200, undefined]);
    });
    expect(await repayments()).toContainEqual(expect.objectContaining({ interestAmount: 500, loanRepaymentLinkKey: may, needsReview: false, principalAmount: 200 }));
    expect([await outstanding(), (await inReview()).includes(may)]).toEqual([800, false]);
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

  it('is corrected on a closed loan once the loan is reopened, which stays open at zero', async () => {
    const { inReview, loanApi, may, outstanding, save, url } = await returned();
    const fits = { feeAmount: 0, interestAmount: 400, principalAmount: 300, totalPaymentAmount: 700 };
    const setStatus = async (status: LoanStatus) => (await loanApi.patch(url).send({ status }).expect(200)).body.loan as object;

    await setStatus(LoanStatus.CLOSED);
    expect(await save(may, fits)).toEqual([409, 'Cannot modify a closed or paid-off loan']);
    expect((await loanApi.patch(`${url}/repayments/${may}`).send(fits)).body.code).toBe('loan_closed');
    expect(await setStatus(LoanStatus.ACTIVE)).toMatchObject({ outstandingPrincipal: 300, status: LoanStatus.ACTIVE });
    expect(await save(may, fits)).toEqual([200, undefined]);
    expect([await outstanding(), await inReview()]).toEqual([0, []]);

    await setStatus(LoanStatus.PAID_OFF);
    await setStatus(LoanStatus.ACTIVE);
    expect((await loanApi.get(url).expect(200)).body.loan).toMatchObject({ outstandingPrincipal: 0, status: LoanStatus.ACTIVE });
  });

  it('says which rule refused a split', async () => {
    const { linked, loanApi, stored, sync, url } = await setup();
    await sync(MAY);
    const may = await linked('may', 700);
    const code = async (principalAmount: number) => {
      const answer = await loanApi.patch(`${url}/repayments/${may}`).send({ feeAmount: 0, interestAmount: 0, principalAmount, totalPaymentAmount: principalAmount });
      return [answer.status, answer.body.code as string];
    };

    expect(await code(701)).toEqual([400, 'loan_repayment_exceeds_transaction']);
    await loanApi.patch(url).send({ openingPrincipalBalance: 700 }).expect(200);
    await sync({ ...MAY, amount: 900 });
    expect(await code(800)).toEqual([400, 'bad_request']);
    await db.em().nativeUpdate(Transaction, { transactionKey: (await stored('may')).transactionKey }, { settlementAmount: 900 });
    expect(await code(700)).toEqual([400, 'loan_repayment_not_outflow']);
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
