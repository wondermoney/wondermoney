import { RequestContext } from '@mikro-orm/core';
import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addPartner, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { updateTransaction } from '@app/controller/account/transactions';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import { Tenant } from '@entity/Tenant';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionType } from '@entity/TransactionType';
import { recalculateAccount } from '@service/account/account-recalculation.service';
import { getBalanceSeries } from '@service/account/balance-series.service';
import { getCreditCardStatementDetail, getCreditCardStatements } from '@service/account/credit-card-statement.service';
import { reconvertFx, reconvertFxForOverride } from '@service/currency/fx-reconvert.service';
import { TransactionImportService } from '@service/transaction-import/transaction-import.service';
import { recalculateChainFromAccountBalance } from '@service/transaction/balance-chain.service';
import { transactionCreationService } from '@service/transaction/transaction-creation.service';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';

/*
 * A purchase in another currency moves the account by what it costs in the account's currency,
 * worked out once, on its day. 42.50 USD at 0.9 is 38.25 EUR throughout.
 */

const noon = (date: number) => new Date(Date.UTC(2026, 8, date, 12));
const midnight = (date: number) => new Date(Date.UTC(2026, 8, date));
const NOW = noon(20);

describe('a transaction in another currency than its account', () => {
  const db = useTestDatabase();
  let h: Household;
  let usd: Currency;
  let types: { deposit: number; payment: number };

  beforeEach(async () => {
    const em = db.em();
    h = await seedHousehold(em);
    usd = await currencyFor(em, 'USD');
    const [payment, deposit] = ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT'].map((name) => em.create(TransactionType, { displayName: name, name }, { partial: true }));
    await em.flush();
    types = { deposit: deposit!.transactionTypeKey, payment: payment!.transactionTypeKey };
  });

  const rate = async (from: Currency, to: Currency, value: number, date = 1) => {
    const em = db.em();
    em.create(ExchangeRate, { date: midnight(date), fromCurrency: from, rate: value, toCurrency: to }, { partial: true });
    await em.flush();
  };
  const override = async (value: number, date: number, household = h) => {
    const em = db.em();
    em.create(ExchangeRateOverride, { date: midnight(date), fromCurrency: usd, rate: value, tenantKey: household.tenant, toCurrency: household.currency }, { partial: true });
    await em.flush();
  };
  const open = async (input: { currency?: Currency; owned?: number } = {}) => {
    const account = await addAccount(db.em(), h, { appuserCurrencyBalance: input.owned ?? 1000, balance: 1000, currency: input.currency });
    await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { openingBalance: 1000 });
    return account;
  };
  const link = async (account: Account) => {
    const em = db.em();
    const connection = em.create(BankConnection, { appuserKey: h.appuser, externalId: 's', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: h.tenant }, { partial: true });
    await em.flush();
    await em.nativeUpdate(Account, { accountKey: account.accountKey }, { bankConnectionKey: connection });
  };
  const enter = (account: Account, date: number, amount: number, currency: Currency = usd, extra: Record<string, unknown> = {}) => RequestContext.create(DI.em, async () => (await transactionCreationService.createTransaction({
    accountId: account.accountKey, appuserKey: h.appuser.appuserKey, enteredByHand: true, settlementAmount: amount, settlementCurrencyId: currency.currencyKey,
    transactionDate: noon(date), transactionMerchantName: 'Cafe', transactionTypeId: types.payment, ...extra,
  })).transactionKey);
  /** The edit's error, or null when it was made. */
  const patch = (transactionKey: number, body: Record<string, unknown>) => RequestContext.create(DI.em, async (): Promise<Error | null> => {
    const user = await DI.em.findOneOrFail(Appuser, { appuserKey: h.appuser.appuserKey }, { populate: ['currencyKey'] });
    const tenant = await DI.em.findOneOrFail(Tenant, { tenantKey: h.tenant.tenantKey });
    let failure: Error | null = null;
    await updateTransaction({ body, householdRole: HouseholdRole.OWNER, params: { transactionId: String(transactionKey) }, query: {}, tenant, user } as unknown as Request, { json: vi.fn() } as unknown as Response, ((error: Error) => { failure = error; }) as NextFunction).catch((error: unknown) => { failure = error as Error; });
    return failure;
  });
  const remove = async (...keys: number[]) => {
    const em = db.em();
    await deleteTransactions(em, { appuserKey: h.appuser.appuserKey, tenantKey: h.tenant.tenantKey }, await em.find(Transaction, { transactionKey: { $in: keys } }, { populate: ['accountKey'] }));
  };
  const importer = (account: Account, lines: { amount?: number; currency?: Currency; date: number; id?: string }[]) => {
    const text = ['date,amount,transactionTypeKey,currencyKey,merchant,description,internalTransactionId', ...lines.map(({ amount = 42.5, currency = usd, date, id }) => `2026-09-${String(date).padStart(2, '0')},${amount},${types.payment},${currency.currencyKey},Shop,Shop,${id ?? `id-${date}`}`)].join('\n');
    const sent: { correlationId: string; mode: 'commit' | 'parse' }[] = [];
    const service = () => new TransactionImportService(DI.em.fork(), {
      enqueue: { send: (_queue, data) => Promise.resolve(`job-${sent.push(data as (typeof sent)[number])}`), sendAfter: () => Promise.resolve(null) },
      storage: { getAccountCsvBucketName: () => 'csv', getObjectBuffer: () => Promise.resolve(Buffer.from(text)), getObjectSize: () => Promise.resolve(text.length), presignAccountUpload: () => Promise.reject(new Error('no')) },
    });
    const run = () => { const job = sent.at(-1)!; return service().run(job.correlationId, `job-${sent.length}`, job.mode); };
    const scope = { appuserKey: h.appuser.appuserKey, tenantKey: h.tenant.tenantKey };
    return {
      commit: async (id: string) => { await service().commit(scope, id); await run(); },
      review: async () => {
        const created = await service().create(scope, { accountId: account.accountKey, format: 'generic-csv', key: `account-${account.accountKey}-generic-1.csv` });
        await run();
        const { rows } = await service().get(scope, created.id, {});
        return { id: created.id, statuses: rows.items.map((row) => row.status) };
      },
    };
  };
  const importFile = async (account: Account, lines: Parameters<typeof importer>[1]) => {
    const file = importer(account, lines);
    await file.commit((await file.review()).id);
  };
  const stored = async (account: Account) => {
    const em = db.em();
    const row = await em.findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
    const rows = await em.find(Transaction, { accountKey: account, deletedAt: null }, { filters: false, orderBy: { transactionDate: 'ASC', transactionKey: 'ASC' }, populate: ['settlementCurrencyKey', 'originalCurrencyKey'] });
    return {
      balance: row.balance,
      opening: row.openingBalance ?? null,
      owned: row.appuserCurrencyBalance ?? null,
      rows: rows.map((entry) => ({ amount: `${entry.settlementAmount} ${entry.settlementCurrencyKey?.code}`, balance: entry.balance ?? null, fx: entry.fxStatus ?? null, original: entry.originalAmount == null ? null : `${entry.originalAmount} ${entry.originalCurrencyKey?.code}`, ownAmount: entry.appuserSettlementAmount ?? null, owned: entry.appuserCurrencyBalance ?? null })),
    };
  };
  /** A row as it was stored before amounts were settled: raw in the balance, converted for reports. */
  const legacyRow = async (account: Account, date: number, input: { amount?: number; balance: number; converted: null | number; enableBankingTransactionId?: string; owned: null | number }) => {
    const em = db.em();
    const row = await addTransaction(em, h, { account, amount: input.amount ?? -42.5, currency: usd, date: noon(date), enableBankingTransactionId: input.enableBankingTransactionId, status: 'BOOKED' });
    await em.nativeUpdate(Transaction, { transactionKey: row.transactionKey }, {
      appuserCurrencyBalance: input.owned, appuserCurrencyExchangeRate: input.converted === null ? null : 0.9, appuserCurrencyKey: h.currency, appuserSettlementAmount: input.converted,
      balance: input.balance, fxStatus: input.converted === null ? FxStatus.MISSING : FxStatus.EXACT, originalAmount: null, originalCurrencyKey: null,
    });
    await em.nativeUpdate(Account, { accountKey: account.accountKey }, { appuserCurrencyBalance: input.owned, balance: input.balance });
    return row.transactionKey;
  };
  const recalculate = (account: Account) => recalculateAccount(db.em(), account.accountKey, { now: NOW });

  describe('typed on a manual account', () => {
    it('moves the balance by the amount converted at its day', async () => {
      await rate(usd, h.currency, 0.9, 1);
      await rate(usd, h.currency, 0.5, 9);
      const account = await open();
      await enter(account, 5, 42.5);
      expect(await stored(account)).toEqual({ balance: 961.75, opening: 1000, owned: 961.75, rows: [{ amount: '-38.25 EUR', balance: 961.75, fx: 'exact', original: '-42.5 USD', ownAmount: -38.25, owned: 961.75 }] });
      const [row] = await db.em().find(Transaction, { accountKey: account });
      expect(row?.settlementExchangeRate).toBe(0.9);
    });

    it('adds a refund', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      await enter(account, 5, 42.5, usd, { transactionTypeId: types.deposit });
      expect(await stored(account)).toMatchObject({ balance: 1038.25, rows: [{ amount: '38.25 EUR', original: '42.5 USD' }] });
    });

    it('leaves a row in the account\'s currency as it was', async () => {
      const account = await open();
      await enter(account, 5, 42.5, h.currency);
      expect(await stored(account)).toMatchObject({ balance: 957.5, owned: 957.5, rows: [{ amount: '-42.5 EUR', original: null }] });
    });

    it.each([
      { code: 'JPY', expected: -1553.7, value: 155.37 },
      { code: 'KWD', expected: -3.0715, value: 0.307_15 },
    ])('keeps the usual four decimals in $code', async ({ code, expected, value }) => {
      const currency = await currencyFor(db.em(), code);
      await rate(usd, currency, value);
      await rate(currency, h.currency, 2);
      const account = await open({ currency, owned: 2000 });
      await enter(account, 5, 10);
      expect(await stored(account)).toMatchObject({ balance: 1000 + expected, owned: 2000 + 2 * expected, rows: [{ amount: `${expected} ${code}`, original: '-10 USD', ownAmount: 2 * expected }] });
    });

    it('converts into the account\'s currency, not its owner\'s', async () => {
      const gbp = await currencyFor(db.em(), 'GBP');
      await rate(usd, h.currency, 0.9);
      await rate(gbp, h.currency, 1.2);
      await rate(usd, gbp, 0.76);
      const account = await open({ currency: gbp, owned: 1200 });
      await enter(account, 5, 42.5);
      expect(await stored(account)).toMatchObject({ balance: 967.7, owned: 1161.24, rows: [{ amount: '-32.3 GBP', ownAmount: -38.76 }] });
    });

    it('is refused with no rate, and stores nothing', async () => {
      const account = await open();
      await expect(enter(account, 5, 42.5)).rejects.toMatchObject({ code: 'account_amount_required', details: { accountCurrency: 'EUR', transactionCurrency: 'USD' }, status: 422 });
      expect(await stored(account)).toMatchObject({ balance: 1000, owned: 1000, rows: [] });
    });

    it('takes the amount charged as the person states it', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      await enter(account, 5, 38.4, h.currency, { originalAmount: 42.5, originalCurrencyId: usd.currencyKey });
      expect(await stored(account)).toMatchObject({ balance: 961.6, rows: [{ amount: '-38.4 EUR', original: '-42.5 USD' }] });
    });

    it('never uses another household\'s rate', async () => {
      const other = await seedHousehold(db.em());
      await override(0.7, 1, other);
      const account = await open();
      await expect(enter(account, 5, 42.5)).rejects.toMatchObject({ code: 'account_amount_required' });
      await override(0.9, 1);
      await enter(account, 5, 42.5);
      expect(await stored(account)).toMatchObject({ balance: 961.75 });
    });

    it('stays as charged when a rate or an override comes later, and through every rebuild', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      await enter(account, 5, 42.5);
      await enter(account, 3, 10);
      const before = await stored(account);
      expect(before).toMatchObject({ balance: 952.75 });
      await override(0.5, 2);
      await reconvertFxForOverride(db.em(), { fromCurrency: 'USD', tenantKey: h.tenant.tenantKey, toCurrency: 'EUR' }, { now: NOW });
      await reconvertFx(db.em(), { now: NOW });
      await recalculate(account);
      await recalculate(account);
      expect(await stored(account)).toEqual(before);
    });

    it('gives the balance back when deleted', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      const key = await enter(account, 5, 42.5);
      await enter(account, 7, 10, h.currency);
      await remove(key);
      expect(await stored(account)).toMatchObject({ balance: 990, owned: 990, rows: [{ balance: 990 }] });
    });
  });

  describe('edited', () => {
    it('takes a corrected amount in the account\'s currency, upwards too', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      const key = await enter(account, 5, 42.5);
      expect(await patch(key, { updatedAmount: -39.1 })).toBeNull();
      expect(await stored(account)).toMatchObject({ balance: 960.9, owned: 960.9, rows: [{ amount: '-39.1 EUR', original: '-42.5 USD' }] });
      expect(await patch(key, { updatedAmount: -39.5 })).toBeNull();
      expect(await stored(account)).toMatchObject({ balance: 960.5 });
    });

    it('still refuses more than the person stated', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      const key = await enter(account, 5, 38.4, h.currency, { originalAmount: 42.5, originalCurrencyId: usd.currencyKey });
      expect(await patch(key, { updatedAmount: -39 })).toMatchObject({ status: 400 });
      expect(await stored(account)).toMatchObject({ balance: 961.6 });
    });

    it('works an amount it converted out again for a new date, and only such an amount', async () => {
      await rate(usd, h.currency, 0.9, 1);
      await rate(usd, h.currency, 0.8, 8);
      const account = await open();
      const converted = await enter(account, 5, 42.5);
      expect(await patch(converted, { transactionDate: '2026-09-09' })).toBeNull();
      expect(await stored(account)).toMatchObject({ balance: 966, rows: [{ amount: '-34 EUR', original: '-42.5 USD' }] });

      const other = await open();
      const stated = await enter(other, 5, 38.4, h.currency, { originalAmount: 42.5, originalCurrencyId: usd.currencyKey });
      await patch(stated, { transactionDate: '2026-09-09' });
      const corrected = await enter(other, 5, 10);
      await patch(corrected, { updatedAmount: -9.2 });
      await patch(corrected, { transactionDate: '2026-09-10' });
      expect(await stored(other)).toMatchObject({ balance: 952.4, rows: [{ amount: '-38.4 EUR' }, { amount: '-9.2 EUR' }] });
    });

    it('keeps the amount when the new date has no rate', async () => {
      await rate(usd, h.currency, 0.9, 4);
      const account = await open();
      const key = await enter(account, 5, 42.5);
      expect(await patch(key, { transactionDate: '2026-09-02' })).toBeNull();
      expect(await stored(account)).toMatchObject({ balance: 961.75, rows: [{ amount: '-38.25 EUR' }] });
    });

    it('settles an older row, whose amount an app still shows in its own currency', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      const key = await legacyRow(account, 5, { balance: 957.5, converted: -38.25, owned: 961.75 });
      expect(await patch(key, { updatedAmount: -40 })).toBeNull();
      expect(await stored(account)).toMatchObject({ balance: 964, opening: 1000, owned: 964, rows: [{ amount: '-36 EUR', original: '-42.5 USD' }] });
    });

    it('takes the amount charged for a row not converted yet', async () => {
      const account = await open();
      await enter(account, 3, 10, h.currency);
      await importFile(account, [{ date: 5 }]);
      const [, row] = await db.em().find(Transaction, { accountKey: account }, { orderBy: { transactionDate: 'ASC' } });
      expect(await patch(row!.transactionKey, { settlementCurrencyId: h.currency.currencyKey, updatedAmount: -39 })).toBeNull();
      expect(await stored(account)).toMatchObject({ balance: 951, owned: 951, rows: [{}, { amount: '-39 EUR', fx: 'exact', original: '-42.5 USD' }] });
    });

    it('refuses an amount in a third currency', async () => {
      await rate(usd, h.currency, 0.9);
      const gbp = await currencyFor(db.em(), 'GBP');
      const account = await open();
      const key = await enter(account, 5, 42.5);
      expect(await patch(key, { settlementCurrencyId: gbp.currencyKey, updatedAmount: -39 })).toMatchObject({ status: 400 });
      expect(await stored(account)).toMatchObject({ balance: 961.75 });
    });
  });

  describe('imported from a file', () => {
    it('moves the balance by the converted amount', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      await enter(account, 3, 10, h.currency);
      await importFile(account, [{ date: 5 }]);
      expect(await stored(account)).toMatchObject({ balance: 951.75, opening: 1000, owned: 951.75, rows: [{ balance: 990 }, { amount: '-38.25 EUR', balance: 951.75, original: '-42.5 USD' }] });
    });

    it('is not counted without a rate, and is once one arrives, once', async () => {
      const account = await open();
      await enter(account, 3, 10, h.currency);
      await importFile(account, [{ date: 5 }]);
      await enter(account, 7, 10, h.currency);
      expect(await stored(account)).toMatchObject({ balance: 980, owned: 980, rows: [{ balance: 990 }, { amount: '-42.5 USD', balance: 990, fx: 'missing', ownAmount: null, owned: 990 }, { balance: 980 }] });
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 980, owned: 980 });

      await rate(usd, h.currency, 0.9);
      await reconvertFx(db.em(), { now: NOW });
      const settled = await stored(account);
      expect(settled).toMatchObject({ balance: 941.75, opening: 1000, owned: 941.75, rows: [{ balance: 990 }, { amount: '-38.25 EUR', balance: 951.75, fx: 'exact', original: '-42.5 USD', owned: 951.75 }, { balance: 941.75 }] });
      await reconvertFx(db.em(), { now: NOW });
      await recalculate(account);
      expect(await stored(account)).toEqual(settled);
    });

    it('is settled by the household\'s own rate for the account\'s currency', async () => {
      const gbp = await currencyFor(db.em(), 'GBP');
      const partner = await addPartner(db.em(), h, { currency: gbp });
      const account = await addAccount(db.em(), h, { appuserCurrencyBalance: 800, balance: 1000, owner: partner });
      await rate(h.currency, gbp, 0.8);
      await rate(usd, gbp, 0.7);
      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { openingBalance: 1000 });
      await enter(account, 3, 10, h.currency);
      await importFile(account, [{ date: 5 }]);
      expect(await stored(account)).toMatchObject({ balance: 990, rows: [{}, { amount: '-42.5 USD', fx: 'missing', ownAmount: null }] });
      await override(0.9, 1);
      await reconvertFxForOverride(db.em(), { fromCurrency: 'USD', tenantKey: h.tenant.tenantKey, toCurrency: 'EUR' }, { now: NOW });
      expect(await stored(account)).toMatchObject({ balance: 951.75, owned: 761.4, rows: [{}, { amount: '-38.25 EUR', fx: 'exact', ownAmount: -30.6 }] });
    });

    it('leaves another household\'s rows alone when a rate of this one arrives', async () => {
      const neighbour = await seedHousehold(db.em());
      const row = await addTransaction(db.em(), neighbour, { amount: -42.5, currency: usd, date: noon(5), status: 'BOOKED' });
      await db.em().nativeUpdate(Transaction, { transactionKey: row.transactionKey }, { appuserCurrencyKey: neighbour.currency, appuserSettlementAmount: null, fxStatus: FxStatus.MISSING });
      const account = await open();
      await importFile(account, [{ date: 5 }]);
      await override(0.9, 1);
      const result = await reconvertFxForOverride(db.em(), { fromCurrency: 'USD', tenantKey: h.tenant.tenantKey, toCurrency: 'EUR' }, { now: NOW });
      expect(result).toMatchObject({ accountsScanned: 1, transactionsReconverted: 1 });
      expect(await db.em().findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false })).toMatchObject({ fxStatus: FxStatus.MISSING, settlementAmount: -42.5 });
    });

    it('keeps the balance stated for an empty account, before and after the rate arrives', async () => {
      const account = await open();
      await importFile(account, [{ date: 5 }, { currency: h.currency, date: 6 }]);
      expect(await stored(account)).toMatchObject({ balance: 1000, opening: 1042.5, owned: 1000, rows: [{ balance: 1042.5 }, { balance: 1000 }] });
      await rate(usd, h.currency, 0.9);
      await reconvertFx(db.em(), { now: NOW });
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 1000, opening: 1080.75, owned: 1000, rows: [{ balance: 1042.5 }, { balance: 1000 }] });
    });

    it('is recognised when the same file comes again, settled or not', async () => {
      const account = await open();
      await importFile(account, [{ date: 5 }]);
      expect((await importer(account, [{ date: 5 }]).review()).statuses).toEqual(['duplicate']);
      await rate(usd, h.currency, 0.9);
      await reconvertFx(db.em(), { now: NOW });
      expect((await importer(account, [{ date: 5 }]).review()).statuses).toEqual(['duplicate']);
      // The same purchase from another file, under another id, is still a likely repeat.
      expect((await importer(account, [{ date: 6, id: 'another' }]).review()).statuses).toEqual(['possible_duplicate']);
    });

    it('draws the balance chart without a gap', async () => {
      const account = await open();
      await enter(account, 3, 10, h.currency);
      await importFile(account, [{ date: 5 }]);
      const series = await RequestContext.create(DI.em, () => getBalanceSeries(DI.em, { fromDate: midnight(2), now: NOW, scope: { accountKey: account.accountKey }, tenantKey: h.tenant.tenantKey, toDate: noon(6), viewerAppuserKey: h.appuser.appuserKey }));
      expect(series.points.map((point) => point.balance)).toEqual([1000, 990, 990, 990, 990]);
      expect(series.completeness.isComplete).toBe(true);
    });
  });

  describe('stored before its amount was settled', () => {
    it('is corrected by Recalculate, once, and says what changed', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      await legacyRow(account, 5, { balance: 957.5, converted: -38.25, owned: 961.75 });
      expect(await recalculate(account)).toMatchObject({ balanceAfter: 961.75, balanceBefore: 957.5, rowsChanged: 1 });
      const settled = await stored(account);
      expect(settled).toMatchObject({ balance: 961.75, opening: 1000, owned: 961.75, rows: [{ amount: '-38.25 EUR', balance: 961.75, original: '-42.5 USD' }] });
      expect(await recalculate(account)).toMatchObject({ balanceAfter: 961.75, balanceBefore: 961.75, rowsChanged: 0 });
      expect(await stored(account)).toEqual(settled);
    });

    it('does not move the balance for an unrelated change', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      await legacyRow(account, 5, { balance: 957.5, converted: -38.25, owned: 961.75 });
      const key = await enter(account, 3, 10, h.currency);
      expect(await stored(account)).toMatchObject({ balance: 947.5 });
      await remove(key);
      expect(await stored(account)).toMatchObject({ balance: 957.5 });
    });

    it('rescales a split with the amount, and keeps it reviewed', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      const key = await legacyRow(account, 5, { balance: 957.5, converted: -38.25, owned: 961.75 });
      const em = db.em();
      const transactionKey = await em.findOneOrFail(Transaction, { transactionKey: key });
      for (const [position, amount] of [-30, -12.5].entries()) em.create(TransactionSplit, { amount, position, tenantKey: h.tenant, transactionKey }, { partial: true });
      await em.flush();
      await em.nativeUpdate(Transaction, { transactionKey: key }, { reviewed: true });
      await recalculate(account);
      expect((await db.em().find(TransactionSplit, { transactionKey: { transactionKey: key } }, { orderBy: { position: 'ASC' } })).map((line) => line.amount)).toEqual([-27, -11.25]);
      expect((await db.em().findOneOrFail(Transaction, { transactionKey: key })).reviewed).toBe(true);
    });

    it('is left alone while a refund is linked to it, whose amount is in its currency', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      const key = await legacyRow(account, 5, { balance: 957.5, converted: -38.25, owned: 961.75 });
      const refund = await legacyRow(account, 6, { amount: 10, balance: 967.5, converted: 9, owned: 970.75 });
      const em = db.em();
      em.create(TransactionReimbursement, { amount: 10, expenseTransactionKey: await em.findOneOrFail(Transaction, { transactionKey: key }), reimbursementTransactionKey: await em.findOneOrFail(Transaction, { transactionKey: refund }), tenantKey: h.tenant }, { partial: true });
      await em.flush();
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 967.5, rows: [{ amount: '-42.5 USD' }, { amount: '10 USD' }] });
    });
  });

  describe('on a bank-linked account', () => {
    const bankAccount = async () => {
      const account = await addAccount(db.em(), h, { appuserCurrencyBalance: 1000, balance: 1000 });
      await link(account);
      await addTransaction(db.em(), h, { account, amount: -10, appuserCurrencyBalance: 1010, date: noon(2), enableBankingTransactionId: 'a', status: 'BOOKED' });
      await addTransaction(db.em(), h, { account, amount: -10, appuserCurrencyBalance: 1000, date: noon(8), enableBankingTransactionId: 'b', status: 'BOOKED' });
      return account;
    };

    it('is right on both sides of a typed row at once', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await bankAccount();
      await enter(account, 5, 42.5);
      const at = await stored(account);
      expect(at).toMatchObject({ balance: 1000, owned: 1000, rows: [{ balance: 1048.25, owned: 1048.25 }, { amount: '-38.25 EUR', balance: 1010, owned: 1010 }, { balance: 1000, owned: 1000 }] });
      await recalculate(account);
      expect(await stored(account)).toEqual(at);
    });

    it('counts a row the bank sends in another currency at its converted amount, and leaves it as sent', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await bankAccount();
      await legacyRow(account, 5, { balance: 1000, converted: -38.25, enableBankingTransactionId: 'c', owned: 1000 });
      const rebuild = async () => { const em = db.em(); await recalculateChainFromAccountBalance(em, await em.findOneOrFail(Account, { accountKey: account.accountKey })); };
      await rebuild();
      const at = await stored(account);
      expect(at).toMatchObject({ balance: 1000, rows: [{ balance: 1048.25, owned: 1048.25 }, { amount: '-42.5 USD', balance: 1010, original: null, owned: 1010 }, { balance: 1000 }] });
      await rebuild();
      await recalculate(account);
      expect(await stored(account)).toEqual(at);
    });

    it('never counts such a row unconverted when it has no rate', async () => {
      const account = await bankAccount();
      await legacyRow(account, 5, { balance: 1000, converted: null, enableBankingTransactionId: 'c', owned: 1000 });
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 1000, owned: 1000, rows: [{ balance: 1010, owned: 1010 }, { balance: 1010, owned: 1010 }, { balance: 1000, owned: 1000 }] });
    });

    it('keeps the bank\'s balance when another row is edited over balances from before', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await bankAccount();
      await legacyRow(account, 5, { balance: 1000, converted: -38.25, enableBankingTransactionId: 'c', owned: 1000 });
      const [first] = await db.em().find(Transaction, { accountKey: account }, { orderBy: { transactionDate: 'ASC' } });
      expect(await patch(first!.transactionKey, { updatedAmount: -9 })).toBeNull();
      expect(await stored(account)).toMatchObject({ balance: 1001 });
    });
  });

  it('counts in a card statement by what it cost the card, and by nothing while not converted', async () => {
    const account = await open();
    await link(account);
    await legacyRow(account, 2, { balance: 961.75, converted: -38.25, enableBankingTransactionId: 'a', owned: 961.75 });
    await legacyRow(account, 3, { balance: 961.75, converted: null, enableBankingTransactionId: 'b', owned: 961.75 });
    const card = { accountKey: account.accountKey, creditLimit: 1000, cycle: { paymentDueDay: 10, statementCloseDay: 30 }, today: NOW };

    const [statement] = await getCreditCardStatements(db.em(), { ...card, from: noon(2), to: noon(3) });
    const detail = await getCreditCardStatementDetail(db.em(), { ...card, statementDate: '2026-09-30' });

    expect(statement).toMatchObject({ charges: 38.25 });
    expect(detail.transactions.map((row) => row.amount)).toEqual([0, -38.25]);
  });
});
