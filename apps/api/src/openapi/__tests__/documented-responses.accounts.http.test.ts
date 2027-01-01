import { afterEach, describe, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { randomUUID } from 'node:crypto';

import { addAccount, addMerchant, addOwnership, addPartner, addShare, addTransaction, currencyFor, type Household } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addExchangeRate } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution } from '@entity/AccountFinancialInstitution';
import { AccountType } from '@entity/AccountType';
import { BankSyncFinality, BankSyncIncident, BankSyncResult, BankSyncRolloutMode } from '@entity/BankSyncIncident';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { RecurringSeries } from '@entity/RecurringSeries';
import { BankWait, FxStatus } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import installmentPlanRoutes from '@route/installment-plan';
import { RecurringAmountType, RecurringCadence, RecurringSeriesStatus } from '@service/recurring/recurring-types';

import { type DocumentedCase, itAnswersAsDocumented } from './__helpers__/documented-responses';

const DAY = 86_400_000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

describe('the account responses match the document', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const accounts = tenantHttp('/v1/account', accountRoutes, { enqueue: { send: () => Promise.resolve('job-1'), sendAfter: () => Promise.resolve(null) } });
  const plans = tenantHttp('/v1/installment-plans', installmentPlanRoutes);

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const exampleBank = async () => {
    const em = db.em();
    const bank = em.create(AccountFinancialInstitution, { displayName: 'Example Bank', id: `example-${randomUUID()}`, logoUrl: 'https://logos.example.test/bank.png', name: 'Example Bank' }, { partial: true });
    await em.flush();
    return bank;
  };

  const partnerWithFullName = async (household: Household) => {
    const em = db.em();
    const partner = await addPartner(em, household);
    partner.lastName = 'Example';
    await em.flush();
    return partner;
  };

  /**
   * A bank account the bank stopped serving, whose last sync failed, with a balance
   * worked out from its transactions, converted at an old rate, and an entry typed on it that the bank has not sent.
   */
  const unavailableBankAccount = async (household: Household) => {
    const em = db.em();
    const currency = await currencyFor(em, 'CHF');
    await addExchangeRate(em, currency, household.currency, isoDay(new Date(Date.now() - 20 * DAY)), 1.05);
    const account = await addAccount(em, household, { appuserCurrencyBalance: 315, balance: 300, currency, name: 'Bank account' });
    const sessionId = randomUUID();
    account.accountFinancialInstitutionKey = await exampleBank();
    account.accountId = randomUUID();
    account.accountTypeKey = em.create(AccountType, { description: 'CHECKING' }, { partial: true });
    account.balanceDerivedAt = new Date(Date.now() - DAY);
    account.fxStatus = FxStatus.PROVISIONAL;
    account.bankUnavailableSince = new Date(Date.now() - 2 * DAY);
    account.refreshedAt = new Date(Date.now() - 2 * DAY);
    account.enableBankingConnectionKey = em.create(EnableBankingConnection, { appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Example Bank', sessionId, state: randomUUID(), status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    em.create(BankSyncIncident, { appuserKey: household.appuser, attempts: 1, errorCode: 'provider_error', finality: BankSyncFinality.TERMINAL_FAILURE, incidentId: randomUUID(), requisitionId: sessionId, result: BankSyncResult.FAILURE, rolloutMode: BankSyncRolloutMode.OFF }, { partial: true });
    const entry = await addTransaction(em, household, { account, amount: -20, currency, date: new Date(), merchant: await addMerchant(em, household, 'Corner shop'), status: 'PENDING' });
    entry.bankWait = BankWait.UNANSWERED;
    await em.flush();
    return account;
  };

  /** A card with a limit, purchases in its open and a closed statement, a payment, and installments still to come. */
  const creditCard = async (household: Household) => {
    const em = db.em();
    const card = await addAccount(em, household, { balance: -400, name: 'Credit card' });
    await accounts.as(household.appuser).put(`/v1/account/${card.accountKey}/credit-card`).send({ creditLimit: 2000, minimumPaymentPercent: 5, paymentDueDay: 15, statementCloseDay: 28 }).expect(200);
    const merchant = await addMerchant(em, household, 'Electronics shop');
    for (const [daysAgo, amount] of [[70, -150], [40, 50], [0, -60]] as const) await addTransaction(em, household, { account: card, amount, date: new Date(Date.now() - daysAgo * DAY), merchant, status: 'BOOKED' });
    await plans.as(household.appuser).post('/v1/installment-plans').send({ accountKey: card.accountKey, description: 'Laptop', installmentCount: 6, purchaseDate: isoDay(new Date()), totalAmount: 600 }).expect(201);
    return card;
  };

  const cases: DocumentedCase[] = [
    {
      call: async (household) => accounts.as(household.appuser).get(`/v1/account/${(await unavailableBankAccount(household)).accountKey}`),
      route: 'GET /v1/account/:accountId',
      variant: 'bank account',
    },
    {
      call: async (household) => accounts.as(household.appuser).get(`/v1/account/${(await creditCard(household)).accountKey}`),
      route: 'GET /v1/account/:accountId',
      variant: 'credit card',
    },
    {
      call: async (household) => {
        const em = db.em();
        await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { isPrivate: true });
        await addShare(em, household, household.account, await partnerWithFullName(household), 'read');
        await addPartner(em, household);
        return accounts.as(household.appuser).get(`/v1/account/${household.account.accountKey}/shares`);
      },
      route: 'GET /v1/account/:accountId/shares',
    },
    {
      call: async (household) => {
        const em = db.em();
        await addOwnership(em, household, household.account, [[household.appuser, 6000], [await partnerWithFullName(household), 4000]]);
        return accounts.as(household.appuser).get(`/v1/account/${household.account.accountKey}/ownership`);
      },
      route: 'GET /v1/account/:accountId/ownership',
    },
    {
      call: async (household) => {
        await addTransaction(db.em(), household, { amount: 900, date: new Date(), status: 'BOOKED' });
        return accounts.as(household.appuser).get(`/v1/account/${household.account.accountKey}/metrics`);
      },
      route: 'GET /v1/account/:accountId/metrics',
    },
    {
      call: async (household) => {
        // No rate turns the second account's money into the reader's currency, so the totals are incomplete.
        const em = db.em();
        const currency = await currencyFor(em, 'CHF');
        await addTransaction(em, household, { account: await addAccount(em, household, { balance: 10, currency }), amount: 900, currency, date: new Date(), status: 'BOOKED' });
        return accounts.as(household.appuser).get('/v1/account/metrics');
      },
      route: 'GET /v1/account/metrics',
    },
    {
      call: async (household) => accounts.as(household.appuser).get(`/v1/account/${(await creditCard(household)).accountKey}/statements`),
      route: 'GET /v1/account/:accountId/statements',
    },
    {
      call: async (household) => {
        const card = await creditCard(household);
        const path = `/v1/account/${card.accountKey}/statements`;
        const { body } = await accounts.as(household.appuser).get(path).expect(200);
        const { statements } = body as { statements: { charges: number; periodEnd: string }[] };
        const statement = statements.find(({ charges }) => charges > 0);
        return accounts.as(household.appuser).get(`${path}/${statement?.periodEnd}`);
      },
      route: 'GET /v1/account/:accountId/statements/:statementDate',
    },
    {
      call: async (household) => {
        await creditCard(household);
        return accounts.as(household.appuser).get('/v1/account/credit-cards');
      },
      route: 'GET /v1/account/credit-cards',
    },
    {
      call: async (household) => {
        const em = db.em();
        em.create(AccountType, { description: 'SAVINGS' }, { partial: true });
        await em.flush();
        return accounts.as(household.appuser).get('/v1/account/account-types');
      },
      route: 'GET /v1/account/account-types',
    },
    {
      call: async (household) => {
        const em = db.em();
        Object.assign(await currencyFor(em, 'USD'), { description: 'US dollar', isActive: true });
        await em.flush();
        return accounts.as(household.appuser).get('/v1/account/currencies');
      },
      route: 'GET /v1/account/currencies',
    },
    {
      call: async (household) => {
        await exampleBank();
        return accounts.as(household.appuser).get('/v1/account/financial-institutions');
      },
      route: 'GET /v1/account/financial-institutions',
    },
    ...['month', 'day'].map((groupBy): DocumentedCase => ({
      call: async (household) => {
        await addTransaction(db.em(), household, { amount: 900, date: new Date(), status: 'BOOKED' });
        return accounts.as(household.appuser).get(`/v1/account/cashflow?groupBy=${groupBy}&fromDate=${isoDay(new Date(Date.now() - 40 * DAY))}`);
      },
      route: 'GET /v1/account/cashflow',
      variant: `by ${groupBy}`,
    })),
    {
      call: async (household) => {
        const em = db.em();
        await creditCard(household);
        em.create(RecurringSeries, { accountKey: household.account, amountType: RecurringAmountType.fixed, appuserKey: household.appuser, averageAmount: 12, cadence: RecurringCadence.weekly, confidenceScore: 100, currencyKey: household.currency, displayName: 'Meal box', expectedAmount: 12, nextExpectedAt: new Date(Date.now() + DAY), normalizedMerchantKey: 'meal box', status: RecurringSeriesStatus.confirmed, tenantKey: household.tenant }, { partial: true });
        await em.flush();
        return accounts.as(household.appuser).get('/v1/account/forecast?days=60');
      },
      route: 'GET /v1/account/forecast',
    },
    {
      call: async (household) => {
        // With two currencies there is no single total, and an account with no balance has no line.
        const em = db.em();
        await addAccount(em, household, { balance: 10, currency: await currencyFor(em, 'CHF') });
        const unknown = await addAccount(em, household);
        unknown.balance = undefined;
        await em.flush();
        return accounts.as(household.appuser).get('/v1/account/forecast');
      },
      route: 'GET /v1/account/forecast',
      variant: 'two currencies',
    },
    {
      call: async (household) => {
        const em = db.em();
        vi.stubEnv('MERCHANT_LOGO_URL_TEMPLATE', 'https://logos.example.test/{domain}.png');
        vi.stubGlobal('fetch', () => Promise.resolve(new Response(Buffer.from('image'), { headers: { 'content-type': 'image/png' } })));
        const merchant = await addMerchant(em, household, 'Corner shop');
        merchant.website = 'https://shop.example.test';
        await addTransaction(em, household, { amount: -5, date: new Date(), merchant, status: 'BOOKED' });
        return accounts.as(household.appuser).get(`/v1/account/transaction-merchants/${merchant.transactionMerchantKey}/logo`);
      },
      route: 'GET /v1/account/transaction-merchants/:merchantId/logo',
    },
    ...(['manual', 'bank', 'unavailable', 'review'] as const).map((kind): DocumentedCase => ({
      call: async (household) => {
        const em = db.em();
        const sent = await addTransaction(em, household, { amount: -25, date: new Date(), status: 'BOOKED' });
        const destination = kind === 'bank' ? await unavailableBankAccount(household) : await addAccount(em, household, { balance: 0, name: 'Savings' });
        if (kind === 'unavailable') destination.closed = true;
        // Two deposits of the same amount the same day: either could be the transfer's other side.
        const type = em.create(TransactionType, { displayName: 'Deposit', name: 'DEPOSIT' }, { partial: true });
        if (kind === 'review') for (let deposit = 0; deposit < 2; deposit += 1) await addTransaction(em, household, { account: destination, amount: 25, date: new Date(), status: 'BOOKED', type });
        await em.flush();
        return accounts.as(household.appuser).get(`/v1/account/transaction/${sent.transactionKey}/transfer-preview?accountKey=${destination.accountKey}`);
      },
      route: 'GET /v1/account/transaction/:transactionId/transfer-preview',
      sends: { kind },
      variant: kind,
    })),
  ];

  itAnswersAsDocumented(db, cases);
});
