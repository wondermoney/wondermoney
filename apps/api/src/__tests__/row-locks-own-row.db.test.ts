import { RequestContext } from '@mikro-orm/postgresql';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addMerchant, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { isLocked, TEST_SERVER_URL, whileHeldOpen, withoutWaiting } from '@app/__tests__/__helpers__/row-locks';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Goal } from '@entity/Goal';
import { InstallmentPlan } from '@entity/InstallmentPlan';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { Transaction } from '@entity/Transaction';
import type { TransactionMerchant } from '@entity/TransactionMerchant';
import accountRoutes from '@route/account';
import goalRoutes from '@route/goal';
import loanRoutes from '@route/loan';
import { giveBankConnection } from '@service/bank-providers/__tests__/helpers';
import { EnableBankingProvider } from '@service/bank-providers/enable-banking.provider';
import type { EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { GoalService } from '@service/goal/goal.service';
import { lockTenant } from '@service/household/household-membership.service';
import { createInstallmentPlan, linkInstallment } from '@service/installment/installment-plan.service';
import { LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';

/*
 * A `lockMode` beside `populate` also locks the rows that are populated. A currency, a transaction
 * status or a household locked `for update` stops everyone who writes a row that points at it, in
 * every household. Each write here is stopped with its transaction open while others add transactions.
 *
 * Two transactions side by side need a server: PGlite has one connection.
 */
describe.runIf(TEST_SERVER_URL)('a write locks its own row and lets others add transactions', () => {
  const db = useTestDatabase({ postgresUrl: TEST_SERVER_URL });
  useRequestContextEm(db);
  const accounts = tenantHttp('/v1/account', accountRoutes);
  const goalRoute = tenantHttp('/v1/goals', goalRoutes);
  const loans = tenantHttp('/v1/loan', loanRoutes);
  let household: Household;
  /** Another household, with the same currency, statuses and types. */
  let neighbour: Household;
  let merchant: TransactionMerchant;
  let payment: Transaction;

  beforeEach(async () => {
    household = await seedHousehold(db.em());
    neighbour = await seedHousehold(db.em());
    merchant = await addMerchant(db.em(), household, 'Example Shop');
    payment = await addTransaction(db.em(), household, { amount: -40, date: new Date('2026-11-10'), merchant, status: 'BOOKED' });
  });

  async function othersAddTransactions() {
    for (const [who, from] of [[neighbour, undefined], [household, merchant]] as const) {
      await withoutWaiting(db.em(), (tx) => addTransaction(tx, who, { account: undefined, amount: -12, date: new Date('2026-12-01'), merchant: from, status: 'BOOKED' }));
    }
  }
  const isPaymentLocked = () => isLocked(db.em(), Transaction, { transactionKey: payment.transactionKey });
  const inRequest = <T>(work: () => Promise<T>) => RequestContext.create(db.orm.em, work);

  it('an edit of an amount', async () => {
    const response = await whileHeldOpen(db, 'lock table transaction_audit_log in share mode',
      async () => accounts.as(household.appuser).patch(`/v1/account/transaction/${payment.transactionKey}`).send({ updatedAmount: -35 }),
      async () => {
        await withoutWaiting(db.em(), (tx) => addTransaction(tx, neighbour, { amount: -12, date: new Date('2026-12-01'), status: 'BOOKED' }));
        expect(await isPaymentLocked()).toBe(true);
      });

    expect(response.status).toBe(200);
    expect(response.body.transaction).toMatchObject({ settlementAmount: -35, transactionMerchantKey: expect.anything() });
  });

  it('a loan repayment linked to its transaction', async () => {
    const loan = db.em().create(Loan, {
      amortizationMethod: LoanAmortizationMethod.FRENCH, annualInterestRateBps: 500, currencyKey: household.currency, includeInNetWorth: true, name: 'Car',
      openingBalanceDate: new Date('2026-01-01T00:00:00Z'), openingPrincipalBalance: 1000, ownerAppuserKey: household.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY,
      rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: household.tenant, type: LoanType.AUTO_LOAN,
    }, { partial: true });
    await db.em().persist(loan).flush();

    const response = await whileHeldOpen(db, 'lock table loan_repayment_link in share mode',
      async () => loans.as(household.appuser).post(`/v1/loan/${loan.loanKey}/repayments/link?transactionKey=${payment.transactionKey}`).send({ feeAmount: 0, interestAmount: 0, principalAmount: 40, totalPaymentAmount: 40 }),
      async () => {
        await othersAddTransactions();
        expect(await isPaymentLocked()).toBe(true);
      });

    expect(response.status).toBe(201);
    expect(await db.em().count(LoanRepaymentLink, { deletedAt: null }, { filters: false })).toBe(1);
  });

  it('a goal payment undone', async () => {
    const context = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const goals = () => new GoalService(db.em());
    const { goalKey } = await goals().createGoal({ ...context, currencyKey: household.currency.currencyKey, name: 'Holiday', targetAmount: 1000 });
    await goals().assignMoneyToGoal({ ...context, amount: 100, goalKey });
    const { goalTransactionFundingKey } = await goals().fundTransactionFromGoal({ ...context, amount: 40, goalKey, transactionKey: payment.transactionKey });

    const undone = await whileHeldOpen(db, 'lock table goal_activity in share mode',
      // Through its route: the filters a request sets join the goal and the transaction to the funding.
      async () => goalRoute.as(household.appuser).delete(`/v1/goals/${goalKey}/fund-transaction/${goalTransactionFundingKey}`),
      async () => {
        await othersAddTransactions();
        // An edit that holds an account may name any goal as a transfer's destination, this one too.
        await withoutWaiting(db.em(), async (tx) => {
          const transfer = await addTransaction(tx, household, { amount: -5, date: new Date('2026-12-01'), status: 'BOOKED' });
          transfer.transferDestinationGoalKey = await tx.findOneOrFail(Goal, { goalKey });
          await tx.flush();
        });
        expect(await isLocked(db.em(), Goal, { goalKey })).toBe(true);
      });

    expect(undone.status).toBeLessThan(300);
    expect((await goals().getGoal({ ...context, goalKey })).summary.availableAmount).toBe(100);
  });

  it('a goal payment undone twice at once gives the money back once', async () => {
    const context = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const goals = () => new GoalService(db.em());
    const { goalKey } = await goals().createGoal({ ...context, currencyKey: household.currency.currencyKey, name: 'Holiday', targetAmount: 1000 });
    await goals().assignMoneyToGoal({ ...context, amount: 100, goalKey });
    const { goalTransactionFundingKey } = await goals().fundTransactionFromGoal({ ...context, amount: 40, goalKey, transactionKey: payment.transactionKey });
    const undo = async () => (await goalRoute.as(household.appuser).delete(`/v1/goals/${goalKey}/fund-transaction/${goalTransactionFundingKey}`)).status;

    const statuses = await Promise.all([undo(), undo()]);

    expect(statuses.filter((status) => status < 300)).toHaveLength(1);
    expect(statuses).toContain(400);
    expect((await goals().getGoal({ ...context, goalKey })).summary.availableAmount).toBe(100);
  });

  it('an installment whose payment is replaced', async () => {
    const em = db.em();
    em.create(CreditCardDetail, { accountKey: household.account, paymentDueDay: 10, statementCloseDay: 31, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    const created = await createInstallmentPlan(em, { accountKey: household.account.accountKey, description: 'Example Shop', installmentCount: 3, purchaseDate: new Date('2026-11-10T00:00:00Z'), totalAmount: 120 }, { tenant: household.tenant, tenantKey: household.tenant.tenantKey, user: household.appuser });
    const planOf = (from: typeof em) => from.findOneOrFail(InstallmentPlan, { installmentPlanKey: created.installmentPlanKey }, { populate: ['accountKey', 'accountKey.currencyKey', 'categoryKey'] });
    await linkInstallment(em, await planOf(em), 1, payment.transactionKey);
    // The bank takes the charge back, and sends another.
    await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { transactionStatusKey: household.statuses.EXPIRED });
    const replacement = await addTransaction(db.em(), household, { amount: -40, date: new Date('2026-11-12'), status: 'BOOKED' });

    const linking = db.em();
    await whileHeldOpen(db, `select 1 from "transaction" where transaction_key = ${replacement.transactionKey} for update`,
      async () => linkInstallment(linking, await planOf(linking), 1, replacement.transactionKey),
      async () => {
        for (const status of ['EXPIRED', 'BOOKED'] as const) {
          await withoutWaiting(db.em(), (tx) => addTransaction(tx, neighbour, { amount: -12, date: new Date('2026-12-01'), status }));
        }
        expect(await isPaymentLocked()).toBe(true);
      });

    const rows = await db.em().find(Transaction, { installmentNumber: 1 }, { filters: false });
    expect(rows.map((row) => row.transactionKey)).toEqual([replacement.transactionKey]);
  });

  describe('a bank consent exchanged for a session', () => {
    async function pendingConnection() {
      const em = db.em();
      const connection = em.create(EnableBankingConnection, { appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Bank', state: 'state-1', status: EnableBankingConnectionStatus.CREATED, tenantKey: household.tenant }, { partial: true });
      await em.flush();
      await giveBankConnection(em, connection);
      return connection.enableBankingConnectionKey;
    }

    it('holds its own row and who is in the household, and lets others add transactions', async () => {
      const enableBankingConnectionKey = await pendingConnection();
      const seen: unknown[] = [];
      const exchangeSession = async () => {
        seen.push(await othersAddTransactions().catch((error: unknown) => error));
        seen.push(await isLocked(db.em(), EnableBankingConnection, { enableBankingConnectionKey }));
        // Leaving ends the links it finds, so it waits for this one to be saved.
        seen.push(await withoutWaiting(db.em(), (tx) => lockTenant(tx, household.tenant.tenantKey)).catch((error: unknown) => error));
        throw new Error('the bank did not answer');
      };
      const provider = new EnableBankingProvider({ clientFor: () => ({ exchangeSession }) as unknown as EnableBankingClient });

      await expect(inRequest(() => provider.completeConnection({ code: 'code-1', state: 'state-1' }))).rejects.toThrow();

      expect(seen).toEqual([undefined, true, expect.objectContaining({ message: expect.stringContaining('lock timeout') })]);
      const stored = await db.em().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey });
      expect(stored.status).toBe(EnableBankingConnectionStatus.ERROR);
    });
  });
});
