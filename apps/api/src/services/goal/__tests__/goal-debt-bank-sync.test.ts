import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ExchangeRate } from '@entity/ExchangeRate';
import { GoalType } from '@entity/Goal';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { EnableBankingProvider } from '@service/bank-providers/enable-banking.provider';
import type { EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';

import { GoalService } from '../goal.service';

/*
 * A bank sync changes the row a goal paid for: it books a pending payment under another date or
 * amount, or drops it and sends another. What is owed must follow the payment, not its row.
 */
describe('a debt goal whose payment the bank sync changes', () => {
  const db = useTestDatabase();
  let feed: Record<string, unknown>[] = [];
  const client = {
    getAccountBalances: () => Promise.resolve({ balances: [] }),
    getAccountTransactions: () => Promise.resolve({ transactions: feed }),
  } as unknown as EnableBankingClient;
  const provider = new EnableBankingProvider({ clientFor: () => client });
  const on = (day: number, hour = 12) => vi.setSystemTime(Date.UTC(2026, 9, day, hour));
  const october = (day: number) => `2026-10-${String(day).padStart(2, '0')}`;

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 9, 1, 12), toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The bank's row of a payment to the lender: pending, or booked on `booked`. */
  const payment = (input: { amount?: string; booked?: number; currency?: string; day: number; name?: string }) => ({
    ...(input.booked ? { booking_date: october(input.booked), entry_reference: `booked-${input.booked}` } : { transaction_id: `pending-${input.day}` }),
    credit_debit_indicator: 'DBIT',
    creditor: { name: input.name ?? 'Card Lender' },
    remittance_information: [`PAGAMENTO ${(input.name ?? 'Card Lender').toUpperCase()}`],
    status: input.booked ? 'BOOK' : 'PDNG',
    transaction_amount: { amount: input.amount ?? '400.00', currency: input.currency ?? 'EUR' },
    value_date: october(input.booked ?? input.day),
  });

  /** A debt of 1000, its goal made on 1 October with 800 reserved, and a bank account, both in `code`. Their owner's money is in euros. */
  async function setUp(code = 'EUR') {
    const em = db.em();
    const household = await seedHousehold(em);
    const own = await currencyFor(em, code);
    if (own !== household.currency) em.create(ExchangeRate, { date: new Date('2026-10-01T00:00:00Z'), fromCurrency: own, rate: 0.9, toCurrency: household.currency }, { partial: true });
    const { appuser, tenant } = household;
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    const session = `session-${tenant.tenantKey}`;
    const accessValidUntil = new Date('2027-01-01T00:00:00Z');
    const bank = em.create(BankConnection, { accessValidUntil, appuserKey: appuser, externalId: session, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: tenant }, { partial: true });
    const connection = em.create(EnableBankingConnection, { accessValidUntil, appuserKey: appuser, aspspCountry: 'PT', aspspName: 'Test Bank', bankConnectionKey: bank, sessionId: session, state: `state-${session}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: tenant }, { partial: true });
    const account = em.create(Account, { accountId: `eb-${session}`, accountName: 'Checking', accountOwnerAppuserKey: appuser, appuserCurrencyBalance: 10_000, balance: 10_000, bankConnectionKey: bank, closed: false, currencyKey: own, enableBankingConnectionKey: connection, isPrivate: false, tenantKey: tenant, transactionsRefreshedAt: new Date() }, { partial: true });
    await em.flush();

    const context = { appuserKey: appuser.appuserKey, tenantKey: tenant.tenantKey };
    const currency = { currencyKey: own.currencyKey };
    const service = () => new GoalService(db.em());
    const { goalKey } = await service().createGoal({ ...context, ...currency, currentBalance: 1000, name: 'Card', targetAmount: 1000, type: GoalType.DEBT_PAYDOWN });
    await service().assignMoneyToGoal({ ...context, amount: 800, goalKey });
    const rows = () => db.em().find(Transaction, { accountKey: account }, { filters: false, orderBy: { transactionKey: 'asc' }, populate: ['accountKey', 'transactionStatusKey'] });
    return {
      context,
      enterBalance: (currentBalance: number) => service().updateGoal({ ...context, currentBalance, goalKey }),
      household,
      link: (row: Transaction | undefined) => service().fundTransactionFromGoal({ ...context, amount: 400, goalKey, transactionKey: row!.transactionKey }),
      /** What is owed before the reserve is taken off. */
      owed: async () => {
        const { summary } = await service().getGoal({ ...context, goalKey });
        return summary.remainingToTarget + summary.availableAmount;
      },
      rows,
      stored: async () => (await rows()).map((row) => ({ amount: Number(row.settlementAmount), date: row.transactionDate?.toISOString().slice(0, 10), status: row.transactionStatusKey?.name })),
      sync: async (transactions: Record<string, unknown>[]) => {
        feed = transactions;
        await accountInitialSyncTransactionService.syncTransactionsForRequisition(
          { connection: { appuserId: context.appuserKey, bankConnectionKey: bank.bankConnectionKey, externalId: session, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: context.tenantKey }, fetchWindowDays: 30 },
          { em: db.em().fork(), provider },
        );
      },
    };
  }

  it('counts a pending payment once when it is booked with a later date than the balance', async () => {
    const goal = await setUp();
    on(4);
    await goal.sync([payment({ day: 4 })]);
    await goal.link((await goal.rows())[0]);
    on(4, 13);
    await goal.enterBalance(600);
    await expect(goal.owed()).resolves.toBe(600);

    on(6);
    await goal.sync([payment({ booked: 6, day: 4 })]);
    await expect(goal.stored()).resolves.toEqual([{ amount: -400, date: '2026-10-06', status: 'BOOKED' }]);
    await expect(goal.owed()).resolves.toBe(600);
  });

  it('counts a pending payment once when it is linked after the balance is lowered and then booked later', async () => {
    const goal = await setUp();
    on(4);
    await goal.sync([payment({ day: 4 })]);
    await goal.enterBalance(600);
    on(4, 13);
    await goal.link((await goal.rows())[0]);
    await expect(goal.owed()).resolves.toBe(600);

    on(6);
    await goal.sync([payment({ booked: 6, day: 4 })]);
    await expect(goal.stored()).resolves.toEqual([{ amount: -400, date: '2026-10-06', status: 'BOOKED' }]);
    await expect(goal.owed()).resolves.toBe(600);
  });

  it('counts what the bank booked when that is less than the pending amount', async () => {
    const goal = await setUp();
    on(4);
    await goal.sync([payment({ day: 4 })]);
    await goal.link((await goal.rows())[0]);
    await goal.sync([payment({ amount: '398.00', booked: 5, day: 4 })]);
    await expect(goal.stored()).resolves.toEqual([{ amount: -398, date: '2026-10-05', status: 'BOOKED' }]);
    await expect(goal.owed()).resolves.toBe(602);
  });

  it('counts it in the goal\'s currency when that is the account\'s and not the person\'s', async () => {
    const goal = await setUp('USD');
    on(4);
    await goal.sync([payment({ currency: 'USD', day: 4 })]);
    await goal.link((await goal.rows())[0]);
    await expect(goal.owed()).resolves.toBe(600);
    await goal.sync([payment({ amount: '398.00', booked: 5, currency: 'USD', day: 4 })]);
    const [row, ...others] = await goal.rows();
    expect([others.length, Number(row?.settlementAmount), Number(row?.appuserSettlementAmount)]).toEqual([0, -398, -358.2]);
    await expect(goal.owed()).resolves.toBe(602);
  });

  it.each([false, true])('counts a pending payment once when the bank drops it and books another row (balance changed before: %s)', async (changed) => {
    const goal = await setUp();
    on(4);
    await goal.sync([payment({ day: 4 })]);
    await goal.link((await goal.rows())[0]);
    on(4, 13);
    if (changed) await goal.enterBalance(600);

    on(14);
    // Another name and a date too far to be taken for the pending one.
    await goal.sync([payment({ booked: 13, day: 13, name: 'Processor' })]);
    await expect(goal.stored()).resolves.toEqual([{ amount: -400, date: '2026-10-04', status: 'EXPIRED' }, { amount: -400, date: '2026-10-13', status: 'BOOKED' }]);
    await expect(goal.owed()).resolves.toBe(changed ? 600 : 1000);
    if (changed) return;
    await goal.link((await goal.rows())[1]);
    await expect(goal.owed()).resolves.toBe(600);
  });

  it('counts a typed payment once when it is deleted for the row the bank sent', async () => {
    const goal = await setUp();
    on(4);
    await goal.sync([payment({ booked: 4, day: 4 })]);
    const { appuser, currency, tenant } = goal.household;
    const em = db.em();
    const [bankRow] = await goal.rows();
    const typed = em.create(Transaction, { accountKey: bankRow!.accountKey, appuserCurrencyKey: currency, appuserKey: appuser, appuserSettlementAmount: -400, settlementAmount: -400, settlementCurrencyKey: currency, tenantKey: tenant, transactionDate: new Date() }, { partial: true });
    await em.flush();
    await goal.link(typed);
    await deleteTransactions(db.em(), goal.context, (await goal.rows()).filter((row) => row.transactionKey === typed.transactionKey));
    await expect(goal.owed()).resolves.toBe(1000);
    await goal.link(bankRow);
    await expect(goal.owed()).resolves.toBe(600);
  });
});
