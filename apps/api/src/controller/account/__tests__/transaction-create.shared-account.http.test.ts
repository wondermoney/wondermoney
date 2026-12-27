import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
// A follow-up job after a create; it has no bearing on the stored row.
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addCategory, addPartner, addShare, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import type { Category } from '@entity/Category';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionOCRImport, TransactionOCRImportStatus } from '@entity/TransactionOCRImport';
import accountRoutes from '@route/account';
import { ERROR_CODE } from '@utils/errors';

/*
 * Adding a transaction by hand, or by confirming a scanned receipt, the way the web and mobile
 * clients do. Anyone who may write to the account may add one: its owner, and a member on a
 * shared account or on a private one shared with them for writing. The row belongs to the
 * account's owner, as an imported or synced one does; the audit trail names who added it. A
 * viewer, a member with a view-only share, and someone from another household may not.
 */
describe('adding a transaction to an account the caller may write to', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  const DATE = '2026-09-02T00:00:00.000Z';

  /** What the person entered beyond the amount: a category, the currency it was paid in (default the household's) and notes. */
  interface Choices {
    category?: Category;
    currency?: Currency;
    notes?: string;
    original?: { amount: string; currency: Currency };
  }

  function manualBody(household: Household, choices: Choices) {
    return {
      ...(choices.notes === undefined ? {} : { notes: choices.notes }),
      ...(choices.original ? { originalAmount: choices.original.amount, originalCurrencyId: String(choices.original.currency.currencyKey) } : {}),
      settlementAmount: '42.50',
      settlementCurrencyId: String((choices.currency ?? household.currency).currencyKey),
      transactionDate: DATE,
      transactionMerchantName: 'Corner Shop',
      transactionTypeId: String(household.types.cardPayment.transactionTypeKey),
    };
  }

  const addByHand = (user: Appuser, account: Account, household: Household, choices: Choices = {}) =>
    http.as(user).post(`/v1/account/${account.accountKey}/transaction`).send({
      ...manualBody(household, choices),
      ...(choices.category ? { categoryId: String(choices.category.categoryKey) } : {}),
    });

  /** A receipt `user` scanned, waiting to be confirmed. */
  async function scannedReceipt(user: Appuser, household: Household): Promise<TransactionOCRImport> {
    const em = db.em();
    const receipt = em.create(TransactionOCRImport, { appuserKey: user, fileUrl: 'receipt.jpg', status: TransactionOCRImportStatus.STARTED, tenantKey: household.tenant, tokensSpent: 0 }, { partial: true });
    await em.flush();
    return receipt;
  }

  async function confirmReceipt(user: Appuser, account: Account, household: Household, choices: Choices = {}) {
    const receipt = await scannedReceipt(user, household);
    const { settlementCurrencyId, transactionTypeId, ...body } = manualBody(household, choices);
    return http.as(user).put(`/v1/account/transaction/ocr/${receipt.transactionOCRImportKey}/confirm`).send({
      accountId: account.accountKey,
      ...(choices.category ? { categoryIds: [String(choices.category.categoryKey)] } : {}),
      ...body,
      settlementCurrencyId: Number(settlementCurrencyId),
      transactionTypeId: Number(transactionTypeId),
    });
  }

  const storedRows = (account: Account) =>
    db.em().fork().find(Transaction, { accountKey: { accountKey: account.accountKey } }, { filters: false, populate: ['appuserCurrencyKey', 'appuserKey'] });

  const creationAudit = (transaction: Transaction | undefined) =>
    db.em().fork().findOneOrFail(TransactionAuditLog, { eventType: TransactionAuditEventType.CREATED, transactionKey: { transactionKey: transaction?.transactionKey ?? 0 } }, { filters: false });

  const keyOf = (ref: unknown) => (ref as null | undefined | { appuserKey: number })?.appuserKey;

  it('leaves a receipt open to confirm again when it asks for the amount charged', async () => {
    const household = await seedHousehold(db.em());
    const usd = await currencyFor(db.em(), 'USD');

    const response = await confirmReceipt(household.appuser, household.account, household, { currency: usd });

    expect(response.status).toBe(422);
    const receipts = await db.em().fork().find(TransactionOCRImport, {}, { filters: false });
    expect(receipts.map((receipt) => receipt.status)).toEqual([TransactionOCRImportStatus.STARTED]);
  });

  describe.each([
    ['by hand', addByHand],
    ['from a scanned receipt', confirmReceipt],
  ])('%s', (_how, add) => {
    it('lets a member add one to another member\'s shared account, as the owner\'s row added by the member', async () => {
      const household = await seedHousehold(db.em());
      // The member keeps their money in another currency: the row is still in the owner's.
      const member = await addPartner(db.em(), household, { currency: await currencyFor(db.em(), 'USD') });

      const response = await add(member, household.account, household);

      expect(response.status).toBe(201);
      const rows = await storedRows(household.account);
      expect(rows.map((row) => ({ appuserCurrency: row.appuserCurrencyKey?.code, appuserSettlementAmount: row.appuserSettlementAmount, balance: row.balance, owner: keyOf(row.appuserKey), settlementAmount: row.settlementAmount }))).toEqual([
        { appuserCurrency: 'EUR', appuserSettlementAmount: -42.5, balance: 957.5, owner: household.appuser.appuserKey, settlementAmount: -42.5 },
      ]);
      const audit = await creationAudit(rows[0]);
      expect(keyOf(audit.actorAppuserKey)).toBe(member.appuserKey);
      expect(keyOf(audit.appuserKey)).toBe(household.appuser.appuserKey);
    });

    it('lets a member add one to a private account shared with them for writing', async () => {
      const household = await seedHousehold(db.em());
      const member = await addPartner(db.em(), household);
      const shared = await addAccount(db.em(), household, { balance: 100, isPrivate: true });
      await addShare(db.em(), household, shared, member, 'write');

      const response = await add(member, shared, household);

      expect(response.status).toBe(201);
      const rows = await storedRows(shared);
      expect(rows.map((row) => [keyOf(row.appuserKey), row.settlementAmount, row.balance])).toEqual([[household.appuser.appuserKey, -42.5, 57.5]]);
      expect(keyOf((await creationAudit(rows[0])).actorAppuserKey)).toBe(member.appuserKey);
    });

    it('lets the owner add one to their own account', async () => {
      const household = await seedHousehold(db.em());

      const response = await add(household.appuser, household.account, household);

      expect(response.status).toBe(201);
      const rows = await storedRows(household.account);
      expect(rows.map((row) => keyOf(row.appuserKey))).toEqual([household.appuser.appuserKey]);
      expect(keyOf((await creationAudit(rows[0])).actorAppuserKey)).toBe(household.appuser.appuserKey);
    });

    it('keeps the notes, and refuses ones that are too long', async () => {
      const household = await seedHousehold(db.em());

      expect((await add(household.appuser, household.account, household, { notes: 'x'.repeat(1001) })).status).toBe(400);
      expect(await storedRows(household.account)).toEqual([]);

      expect((await add(household.appuser, household.account, household, { notes: '  client dinner ' })).status).toBe(201);
      expect((await storedRows(household.account)).map((row) => row.notes)).toEqual(['client dinner']);
    });

    it('asks for the amount charged when no rate puts it in the account\'s currency, and stores nothing', async () => {
      const household = await seedHousehold(db.em());
      const usd = await currencyFor(db.em(), 'USD');

      const response = await add(household.appuser, household.account, household, { currency: usd });

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: ERROR_CODE.ACCOUNT_AMOUNT_REQUIRED, details: { accountCurrency: 'EUR', transactionCurrency: 'USD' } });
      expect(await storedRows(household.account)).toEqual([]);
    });

    it('stores the amount charged as the person states it, with the purchase\'s own amount beside it', async () => {
      const household = await seedHousehold(db.em());
      const usd = await currencyFor(db.em(), 'USD');

      const response = await add(household.appuser, household.account, household, { original: { amount: '46.20', currency: usd } });

      expect(response.status).toBe(201);
      const rows = await db.em().fork().find(Transaction, { accountKey: { accountKey: household.account.accountKey } }, { filters: false, populate: ['originalCurrencyKey', 'settlementCurrencyKey'] });
      expect(rows.map((row) => [row.settlementAmount, row.settlementCurrencyKey?.code, row.originalAmount, row.originalCurrencyKey?.code, row.balance])).toEqual([[-42.5, 'EUR', -46.2, 'USD', 957.5]]);
    });

    describe('paid in a currency other than the account owner\'s', () => {
      /**
       * The owner keeps their money in EUR; their shared account is in USD, with a running balance
       * of 80 EUR. The member adding the row keeps theirs in GBP, a currency nothing converts to.
       */
      async function dollarAccount() {
        const household = await seedHousehold(db.em());
        const usd = await currencyFor(db.em(), 'USD');
        const member = await addPartner(db.em(), household, { currency: await currencyFor(db.em(), 'GBP') });
        const account = await addAccount(db.em(), household, { appuserCurrencyBalance: 80, balance: 100, currency: usd });
        return { account, household, member, usd };
      }

      async function addRate(from: Currency, to: Currency, rate: number, date: string) {
        const em = db.em();
        em.create(ExchangeRate, { date: new Date(date), fromCurrency: from, rate, toCurrency: to }, { partial: true });
        await em.flush();
      }

      const inOwnerCurrency = (row: Transaction | undefined) => ({
        appuserCurrency: row?.appuserCurrencyKey?.code,
        appuserCurrencyBalance: row?.appuserCurrencyBalance,
        appuserSettlementAmount: row?.appuserSettlementAmount,
        balance: row?.balance,
        fxStatus: row?.fxStatus,
        rate: row?.appuserCurrencyExchangeRate,
      });

      it('converts it into the owner\'s currency at the rate for the transaction\'s date', async () => {
        const { account, household, member, usd } = await dollarAccount();
        // The transaction is on 2 September: the rate of 1 September applies, not an older or a later one.
        await addRate(usd, household.currency, 0.6, '2026-08-01T00:00:00.000Z');
        await addRate(usd, household.currency, 0.8, '2026-09-01T00:00:00.000Z');
        await addRate(usd, household.currency, 0.5, '2026-09-05T00:00:00.000Z');

        const response = await add(member, account, household, { currency: usd });

        expect(response.status).toBe(201);
        const rows = await storedRows(account);
        expect(rows.map(inOwnerCurrency)).toEqual([
          { appuserCurrency: 'EUR', appuserCurrencyBalance: 46, appuserSettlementAmount: -34, balance: 57.5, fxStatus: FxStatus.EXACT, rate: 0.8 },
        ]);
      });

      it('leaves the converted amount and the running balance in the owner\'s currency empty when there is no rate', async () => {
        const { account, household, member, usd } = await dollarAccount();

        const response = await add(member, account, household, { currency: usd });

        expect(response.status).toBe(201);
        const rows = await storedRows(account);
        expect(rows.map(inOwnerCurrency)).toEqual([
          { appuserCurrency: 'EUR', appuserCurrencyBalance: null, appuserSettlementAmount: null, balance: 57.5, fxStatus: FxStatus.MISSING, rate: null },
        ]);
      });
    });

    it('shows the category a member picked on the owner\'s list of the account', async () => {
      const household = await seedHousehold(db.em());
      const member = await addPartner(db.em(), household);
      const groceries = await addCategory(db.em(), household, 'Groceries');

      const response = await add(member, household.account, household, { category: groceries });

      expect(response.status).toBe(201);
      const list = await http.as(household.appuser).get(`/v1/account/${household.account.accountKey}/transaction`);
      expect(list.status).toBe(200);
      // The account's opening balance is listed below its transactions, under a negative key.
      const rows = (list.body as { transactions: { appuserTransactionCategories: { categoryKey: number }[]; transactionKey: number }[] }).transactions.filter((row) => row.transactionKey > 0);
      expect(rows.map((row) => row.appuserTransactionCategories.map((category) => category.categoryKey))).toEqual([[groceries.categoryKey]]);
    });

    it('refuses a household viewer as read-only', async () => {
      const household = await seedHousehold(db.em());
      const viewer = await addPartner(db.em(), household, { role: HouseholdRole.VIEWER });

      const response = await add(viewer, household.account, household);

      expect(response.status).toBe(403);
      expect((response.body as { code?: string }).code).toBe(ERROR_CODE.HOUSEHOLD_READ_ONLY);
      expect(await storedRows(household.account)).toEqual([]);
    });

    it('refuses a member a private account shared with them for viewing only', async () => {
      const household = await seedHousehold(db.em());
      const member = await addPartner(db.em(), household);
      const readOnly = await addAccount(db.em(), household, { isPrivate: true });
      await addShare(db.em(), household, readOnly, member, 'read');

      const response = await add(member, readOnly, household);

      expect(response.status).toBe(403);
      expect((response.body as { code?: string }).code).toBe(ERROR_CODE.ACCOUNT_READ_ONLY);
      expect(await storedRows(readOnly)).toEqual([]);
    });

    it('answers not found for another member\'s private account and for another household\'s account', async () => {
      const household = await seedHousehold(db.em());
      const member = await addPartner(db.em(), household);
      const ownersPrivate = await addAccount(db.em(), household, { isPrivate: true });
      const neighbour = await seedHousehold(db.em());

      for (const [user, account, home] of [[member, ownersPrivate, household], [neighbour.appuser, household.account, neighbour]] as const) {
        const response = await add(user, account, home);
        expect(response.status).toBe(404);
        expect(await storedRows(account)).toEqual([]);
      }
    });
  });
});
