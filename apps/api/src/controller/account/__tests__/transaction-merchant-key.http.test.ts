import { beforeEach, describe, expect, it, vi } from 'vitest';

const completeJson = vi.hoisted(() => vi.fn());
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/ai/complete-json', () => ({ completeJson }));

import { addAccount, addMerchant, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { Transaction } from '@entity/Transaction';
import type { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionOCRImport, TransactionOCRImportStatus } from '@entity/TransactionOCRImport';
import accountRoutes from '@route/account';

/*
 * A transaction entered by hand or from a receipt takes the key of a merchant the member is shown. A
 * merchant their merchant list leaves out answers like one that does not exist.
 */
describe('the merchant key of a transaction a member enters', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const accounts = tenantHttp('/v1/account', accountRoutes);
  const UNKNOWN_KEY = 2_000_000_000;

  beforeEach(() => {
    completeJson.mockReset();
    vi.stubEnv('AI_BASE_URL', 'https://ai.example.com/v1');
    vi.stubEnv('AI_API_KEY', 'test-key');
    vi.stubEnv('AI_MODEL', 'test-model');
    return () => { vi.unstubAllEnvs(); };
  });

  const spend = (household: Household, merchant: TransactionMerchant, account?: Account) =>
    addTransaction(db.em(), household, { account, amount: -20, date: new Date('2026-07-10T12:00:00Z'), merchant, status: 'BOOKED' });

  async function world() {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const privateAccount = await addAccount(em, household, { isPrivate: true });
    const neighbour = await seedHousehold(em);
    const clinic = await addMerchant(em, household, 'Private Clinic');
    const bakery = await addMerchant(em, household, 'Bakery');
    const theirs = await addMerchant(em, neighbour, 'Their Pharmacy');
    await spend(household, clinic, privateAccount);
    await spend(household, bakery);
    await spend(neighbour, theirs);
    return { bakery, clinic, household, owner: household.appuser, partner, theirs };
  }

  const entry = (household: Household, transactionMerchantId: number) => ({
    settlementAmount: 12.99,
    settlementCurrencyId: household.currency.currencyKey,
    transactionDate: '2026-07-20T12:00:00Z',
    transactionMerchantId,
    transactionTypeId: household.types.cardPayment.transactionTypeKey,
  });
  const enter = (user: Appuser, household: Household, merchantId: number) =>
    accounts.as(user).post(`/v1/account/${household.account.accountKey}/transaction`).send(entry(household, merchantId));
  const answer = ({ body, status }: { body: unknown; status: number }) => ({ body, status });
  const transactions = () => db.em().fork().count(Transaction, {}, { filters: false });

  it('answers a merchant left out of the member\'s list, or another household\'s, like an unknown one, and stores nothing', async () => {
    const { clinic, household, partner, theirs } = await world();
    const before = await transactions();
    const unknown = answer(await enter(partner, household, UNKNOWN_KEY));
    expect(unknown.status).toBe(404);

    expect(answer(await enter(partner, household, clinic.transactionMerchantKey))).toEqual(unknown);
    expect(answer(await enter(partner, household, theirs.transactionMerchantKey))).toEqual(unknown);
    expect(await transactions()).toBe(before);
  });

  it('takes a merchant the member is shown, the owner\'s from their private account included', async () => {
    const { bakery, clinic, household, owner, partner } = await world();

    expect((await enter(partner, household, bakery.transactionMerchantKey)).status).toBe(201);
    expect((await enter(owner, household, clinic.transactionMerchantKey)).status).toBe(201);
  });

  it('confirms a receipt by the same rule, and keeps the receipt open when it refuses', async () => {
    const em = db.em();
    const { bakery, clinic, household, partner } = await world();
    const receipt = em.create(TransactionOCRImport, { appuserKey: partner, fileUrl: '', status: TransactionOCRImportStatus.STARTED, tenantKey: household.tenant, tokensSpent: 0 }, { partial: true });
    await em.flush();
    const confirm = (merchantId: number) => accounts.as(partner).put(`/v1/account/transaction/ocr/${receipt.transactionOCRImportKey}/confirm`).send({ ...entry(household, merchantId), accountId: household.account.accountKey, settlementAmount: '12.99' });
    const unknown = answer(await confirm(UNKNOWN_KEY));
    expect(unknown.status).toBe(404);

    expect(answer(await confirm(clinic.transactionMerchantKey))).toEqual(unknown);
    expect((await confirm(bakery.transactionMerchantKey)).status).toBe(201);
  });

  it('gives a scanned receipt the key of its merchant only when the member is shown that merchant', async () => {
    const { bakery, clinic, owner, partner } = await world();
    const scan = async (user: Appuser, transactionMerchantName: string) => {
      completeJson.mockResolvedValue({ object: { settlementAmount: 12.5, settlementCurrency: 'EUR', transactionDate: '2026-07-01', transactionMerchantName }, tokens: { completionTokens: 5, promptTokens: 20, totalTokens: 25 } });
      const response = await accounts.as(user).post('/v1/account/transaction/ocr').attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), { contentType: 'image/png', filename: 'receipt.png' });
      expect(response.status).toBe(200);
      return response.body.transactionInfo as Record<string, unknown>;
    };

    for (const name of ['Nowhere', 'Private Clinic', 'Their Pharmacy']) {
      const info = await scan(partner, name);
      expect(info).toMatchObject({ transactionMerchantName: name });
      expect(info).not.toHaveProperty('transactionMerchantId');
    }
    expect(await scan(partner, 'Bakery')).toMatchObject({ transactionMerchantId: bakery.transactionMerchantKey });
    expect(await scan(owner, 'Private Clinic')).toMatchObject({ transactionMerchantId: clinic.transactionMerchantKey });
  });
});
