import { generateInternalTransactionId } from '@wondermoney/shared';
import { expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import { addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Transaction } from '@entity/Transaction';
import accountRoutes from '@route/account';

const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
useRequestContextEm(db);
const http = tenantHttp('/v1/account', accountRoutes);

it('warns about a matching real payment when entering a transaction by hand', async () => {
  const em = db.em();
  const household = await seedHousehold(em);
  const date = new Date('2026-09-02');
  const amount = -42.5;
  const expired = await addTransaction(em, household, { amount, date, enableBankingTransactionId: 'expired-coffee', status: 'EXPIRED' });
  await em.nativeUpdate(Transaction, { transactionKey: expired.transactionKey }, { internalTransactionId: generateInternalTransactionId(date, amount) });

  const addManual = () => http.as(household.appuser).post(`/v1/account/${household.account.accountKey}/transaction`).send({
    settlementAmount: amount,
    settlementCurrencyId: household.currency.currencyKey,
    transactionDate: date.toISOString(),
    transactionMerchantName: 'Continente',
    transactionTypeId: household.types.cardPayment.transactionTypeKey,
  }).expect(201);

  expect((await addManual()).body).toMatchObject({ possibleDuplicate: false });
  expect((await addManual()).body).toMatchObject({ possibleDuplicate: true });
});

it.each([
  ['typed now, whose id has the sign of its type', undefined],
  ['typed before ids had one', 42.5],
])('warns about an entry %s when the amount is sent without a sign', async (_when, storedIdAmount) => {
  const em = db.em();
  const household = await seedHousehold(em);
  const date = new Date('2026-09-02');
  const addManual = () => http.as(household.appuser).post(`/v1/account/${household.account.accountKey}/transaction`).send({
    settlementAmount: 42.5,
    settlementCurrencyId: household.currency.currencyKey,
    transactionDate: date.toISOString(),
    transactionMerchantName: 'Continente',
    transactionTypeId: household.types.cardPayment.transactionTypeKey,
  }).expect(201);

  expect((await addManual()).body).toMatchObject({ possibleDuplicate: false });
  if (storedIdAmount !== undefined) await em.nativeUpdate(Transaction, { accountKey: household.account }, { internalTransactionId: generateInternalTransactionId(date, storedIdAmount) });
  expect((await addManual()).body).toMatchObject({ possibleDuplicate: true });
});

it('does not warn about a refund of the amount paid', async () => {
  const em = db.em();
  const household = await seedHousehold(em);
  const date = new Date('2026-09-02');
  const refund = await addTransaction(em, household, { amount: 42.5, date, status: 'BOOKED' });
  await em.nativeUpdate(Transaction, { transactionKey: refund.transactionKey }, { internalTransactionId: generateInternalTransactionId(date, 42.5) });

  const { body } = await http.as(household.appuser).post(`/v1/account/${household.account.accountKey}/transaction`).send({
    settlementAmount: 42.5,
    settlementCurrencyId: household.currency.currencyKey,
    transactionDate: date.toISOString(),
    transactionMerchantName: 'Continente',
    transactionTypeId: household.types.cardPayment.transactionTypeKey,
  }).expect(201);
  expect(body).toMatchObject({ possibleDuplicate: false });
});
