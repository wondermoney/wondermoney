import { RequestContext } from '@mikro-orm/core';
import type { transactionImport } from '@wondermoney/shared';
import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addPartner, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { emptyHousehold, exportBytes, scopeOf } from '@app/__tests__/__helpers__/restore-fixtures';
import { updateAccount } from '@app/controller/account/accounts';
import { updateTransaction } from '@app/controller/account/transactions';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { Tenant } from '@entity/Tenant';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionImportRow } from '@entity/TransactionImportRow';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionType } from '@entity/TransactionType';
import { recalculateAccount } from '@service/account/account-recalculation.service';
import { getBalanceSeries } from '@service/account/balance-series.service';
import { getCreditCardStatementDetail, getCreditCardStatements } from '@service/account/credit-card-statement.service';
import { reconvertFx, reconvertFxForOverride } from '@service/currency/fx-reconvert.service';
import { restoreHousehold } from '@service/data-restore/household-restore';
import { type ParsedExport, readRestoreArchive } from '@service/data-restore/restore-reader';
import { loadLoanBalances } from '@service/loan/loan-balance';
import { LoanAllocationSource, LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { TransactionImportService } from '@service/transaction-import/transaction-import.service';
import { recalculateChainFromAccountBalance } from '@service/transaction/balance-chain.service';
import { answerBankWait } from '@service/transaction/bank-wait.service';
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
  const importer = (account: Account, lines: { amount?: number; currency?: Currency; date: number; id?: string }[], savings?: { amount: number; currency: string; date: number }[]) => {
    const text = ['date,amount,transactionTypeKey,currencyKey,merchant,description,internalTransactionId', ...lines.map(({ amount = 42.5, currency = usd, date, id }) => `2026-09-${String(date).padStart(2, '0')},${amount},${types.payment},${currency.currencyKey},Shop,Shop,${id ?? `id-${date}`}`)].join('\n');
    const sent: { correlationId: string; mode: 'commit' | 'parse' }[] = [];
    // A file of one named account, `Savings`, for an import that creates it.
    const named: transactionImport.ImportAdapter<never> = {
      format: 'generic-csv',
      parse: () => Promise.resolve({
        rows: (savings ?? []).map(({ amount, currency, date }, index) => ({ normalized: { amount, currency, date: midnight(date).toISOString(), description: 'Shop', externalId: `savings-${index}`, sourceAccountLabel: 'Savings' }, raw: {}, sourceRow: index + 1 })),
        sourceAccounts: [{ label: 'Savings', rowCount: savings?.length ?? 0 }],
        warnings: [],
      }),
    };
    const service = () => new TransactionImportService(DI.em.fork(), {
      ...(savings ? { adapters: { 'generic-csv': named } } : {}),
      enqueue: { send: (_queue, data) => Promise.resolve(`job-${sent.push(data as (typeof sent)[number])}`), sendAfter: () => Promise.resolve(null) },
      storage: { getAccountCsvBucketName: () => 'csv', getObjectBuffer: () => Promise.resolve(Buffer.from(text)), getObjectSize: () => Promise.resolve(text.length), presignAccountUpload: () => Promise.reject(new Error('no')) },
    });
    const run = () => { const job = sent.at(-1)!; return service().run(job.correlationId, `job-${sent.length}`, job.mode); };
    const scope = { appuserKey: h.appuser.appuserKey, tenantKey: h.tenant.tenantKey };
    return {
      commit: async (id: string) => { await service().commit(scope, id); await run(); },
      create: (id: string) => service().setAccountMapping(scope, id, {}, { create: ['Savings'] }),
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
  const refresh = () => reconvertFx(db.em(), { now: NOW });
  /** A row from before conversions were stamped, whose stored conversion is its own amount. */
  const unstamped = async (account: Account, date: number, balance: number) => {
    const key = await legacyRow(account, date, { balance, converted: null, owned: balance });
    await db.em().nativeUpdate(Transaction, { transactionKey: key }, { appuserSettlementAmount: -42.5, fxStatus: null });
    return key;
  };
  /** Link the row as a repayment of a new loan of 1,000; returns what is owed on it, read now. */
  const repay = async (transactionKey: number, principalAmount: number) => {
    const em = db.em();
    const loan = em.create(Loan, {
      amortizationMethod: LoanAmortizationMethod.FRENCH, annualInterestRateBps: 500, currencyKey: h.currency, includeInNetWorth: true, name: 'Loan', openingBalanceDate: new Date('2026-01-01T00:00:00Z'), openingPrincipalBalance: 1000,
      ownerAppuserKey: h.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.VARIABLE, status: LoanStatus.ACTIVE, tenantKey: h.tenant, type: LoanType.MORTGAGE,
    }, { partial: true });
    em.create(LoanRepaymentLink, { allocationSource: LoanAllocationSource.MANUAL, feeAmount: 0, interestAmount: 0, linkedByAppuserKey: h.appuser, loanKey: loan, paymentDate: midnight(5), principalAmount, tenantKey: h.tenant, totalPaymentAmount: principalAmount, transactionKey: await em.findOneOrFail(Transaction, { transactionKey }) }, { partial: true });
    await em.flush();
    return async () => {
      const fresh = db.em();
      const owed = await fresh.findOneOrFail(Loan, { loanKey: loan.loanKey }, { filters: false });
      return (await loadLoanBalances(fresh, [owed])).outstandingPrincipal(owed, NOW);
    };
  };

  /** `PATCH /v1/account/:accountId` with an opening balance, and the recalculation it queues. */
  const stateOpening = async (account: Account, openingBalance: number, { recalculated = true } = {}) => {
    await RequestContext.create(DI.em, async () => {
      const user = await DI.em.findOneOrFail(Appuser, { appuserKey: h.appuser.appuserKey });
      const res = { json: vi.fn(), sendStatus: vi.fn(), status: vi.fn().mockReturnThis() };
      await updateAccount({ body: { openingBalance }, enqueue: { send: vi.fn().mockResolvedValue('job-1'), sendAfter: vi.fn() }, params: { accountId: String(account.accountKey) }, query: {}, user } as unknown as Request, res as unknown as Response);
    });
    if (recalculated) await recalculate(account);
  };
  /** Everything stored so far, an hour earlier than it was. */
  const anHourLater = async () => {
    for (const statement of [
      "update account set created_at = created_at - interval '1 hour', opening_balance_date = opening_balance_date - interval '1 hour', opening_balance_stated_at = opening_balance_stated_at - interval '1 hour'",
      "update transaction set created_at = created_at - interval '1 hour'",
      "update transaction_import_session set created_at = created_at - interval '1 hour', committed_at = committed_at - interval '1 hour'",
    ]) await db.em().getConnection().execute(statement);
  };
  /** An export of the account's household, restored into an empty one: the account there. */
  const restored = async (account: Account, change: (parsed: ParsedExport) => void = () => undefined) => {
    const parsed = await readRestoreArchive(await exportBytes(db.em(), scopeOf(h), {}));
    change(parsed);
    const target = await emptyHousehold(db.em(), { currency: (await db.em().findOneOrFail(Appuser, { appuserKey: h.appuser.appuserKey }, { populate: ['currencyKey'] })).currencyKey.code });
    await restoreHousehold(db.em(), scopeOf(target), parsed, { dryRun: false });
    const { accountName } = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
    return db.em().findOneOrFail(Account, { accountName, tenantKey: { tenantKey: target.tenant.tenantKey } }, { filters: false });
  };
  /** What becomes of an import's staged rows: kept for a week, then swept, and never exported. */
  const LATER = ['with its staged rows', 'with them swept', 'restored from an export'] as const;
  const later = async (state: (typeof LATER)[number], account: Account) => {
    if (state === 'with its staged rows') return account;
    if (state === 'restored from an export') return restored(account);
    expect(await db.em().nativeDelete(TransactionImportRow, {}, { filters: false })).toBeGreaterThan(0);
    return account;
  };
  const DAYS_OF_THE_ACCOUNT = { createdAt: new Date('2026-08-01T10:00:00.000Z'), openingBalanceDate: new Date('2026-08-01T10:00:00.012Z') };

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
      expect(await patch(key, { updatedAmount: -39 })).toMatchObject({ code: 'transaction_amount_above_original', details: { currency: 'EUR', max: '38.4' }, status: 400 });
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

    it('names the most an older row takes in the currency it is shown in', async () => {
      await rate(usd, h.currency, 0.9);
      const account = await open();
      const key = await legacyRow(account, 5, { balance: 957.5, converted: -38.25, owned: 961.75 });
      expect(await patch(key, { updatedAmount: -50 })).toMatchObject({ code: 'transaction_amount_above_original', details: { currency: 'USD', max: '42.5' }, status: 400 });
    });

    it('says that an older row has to be unlinked before it takes the amount charged', async () => {
      const account = await open();
      const key = await legacyRow(account, 5, { amount: -100, balance: 900, converted: -90, owned: 910 });
      await repay(key, 40);
      expect(await patch(key, { settlementCurrency: 'EUR', updatedAmount: -80 })).toMatchObject({ code: 'transaction_linked_in_own_currency', status: 409 });
    });

    it('takes the amount charged for a row not converted yet', async () => {
      const account = await open();
      await enter(account, 3, 10, h.currency);
      await importFile(account, [{ date: 5 }]);
      const [, row] = await db.em().find(Transaction, { accountKey: account }, { orderBy: { transactionDate: 'ASC' } });
      expect(await patch(row!.transactionKey, { settlementCurrency: 'EUR', updatedAmount: -39 })).toBeNull();
      expect(await stored(account)).toMatchObject({ balance: 951, owned: 951, rows: [{}, { amount: '-39 EUR', fx: 'exact', original: '-42.5 USD' }] });
    });

    it.each([
      { amount: 42.5, balance: 961.75, charged: 38.25, name: 'an expense typed without its sign', saved: '-38.25 EUR' },
      { amount: -42.5, balance: 1038.25, charged: -38.25, name: 'a refund typed with a minus', saved: '38.25 EUR' },
    ])('gives the amount charged for $name the row\'s direction', async ({ amount, balance, charged, saved }) => {
      const account = await open();
      const key = await legacyRow(account, 5, { amount: -amount, balance: 1000 - amount, converted: null, owned: null });
      expect(await patch(key, { settlementCurrency: 'EUR', updatedAmount: charged })).toBeNull();
      expect(await stored(account)).toMatchObject({ balance, opening: 1000, rows: [{ amount: saved, fx: 'exact', original: `${-amount} USD` }] });
    });

    it('refuses an amount in a third currency', async () => {
      await rate(usd, h.currency, 0.9);
      const gbp = await currencyFor(db.em(), 'GBP');
      const account = await open();
      const key = await enter(account, 5, 42.5);
      expect(await patch(key, { settlementCurrency: gbp.code, updatedAmount: -39 })).toMatchObject({ code: 'transaction_currency_mismatch', status: 400 });
      // Sent by a screen that still shows the row as it was before it was converted.
      expect(await patch(key, { settlementCurrency: 'USD', updatedAmount: -40 })).toMatchObject({ code: 'transaction_currency_mismatch', status: 400 });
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

  describe.each(LATER)('settled after an import, %s', (state) => {
    /** An account a person opened at 1,000. */
    const opened = async () => {
      const account = await open();
      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, DAYS_OF_THE_ACCOUNT);
      return account;
    };
    const settle = async (account: Account) => {
      await rate(usd, h.currency, 0.9);
      await refresh();
      const at = await stored(account);
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toEqual(at);
      return at;
    };

    it('moves the balance, not the opening one, for a row dated after a typed one', async () => {
      const before = await opened();
      await enter(before, 2, 10, h.currency);
      await importFile(before, [{ date: 5 }]);
      const account = await later(state, before);
      expect(await stored(account)).toMatchObject({ balance: 990, opening: 1000, rows: [{}, { amount: '-42.5 USD', fx: 'missing' }] });
      expect(await settle(account)).toMatchObject({ balance: 951.75, opening: 1000, rows: [{ balance: 990 }, { amount: '-38.25 EUR', balance: 951.75 }] });
    });

    it('moves the balance for a row dated after another import\'s', async () => {
      const before = await opened();
      await importFile(before, [{ amount: 10, currency: h.currency, date: 2 }]);
      await anHourLater();
      await importFile(before, [{ date: 5 }]);
      const account = await later(state, before);
      expect(await stored(account)).toMatchObject({ balance: 1000, opening: 1010 });
      expect(await settle(account)).toMatchObject({ balance: 961.75, opening: 1010 });
    });

    it('keeps the balance the person stated for rows older than all there was', async () => {
      const before = await opened();
      await importFile(before, [{ date: 5 }, { currency: h.currency, date: 6 }]);
      await anHourLater();
      await importFile(before, [{ amount: 20, date: 3 }]);
      const account = await later(state, before);
      expect(await stored(account)).toMatchObject({ balance: 1000, opening: 1042.5 });
      expect(await settle(account)).toMatchObject({ balance: 1000, opening: 1098.75 });
    });

    it('moves the balance, not an opening balance a person states after the import', async () => {
      const before = await opened();
      await importFile(before, [{ date: 5 }]);
      await stateOpening(before, 500);
      const account = await later(state, before);
      expect(await stored(account)).toMatchObject({ balance: 500, opening: 500, rows: [{ fx: 'missing' }] });
      expect(await settle(account)).toMatchObject({ balance: 461.75, opening: 500, rows: [{ amount: '-38.25 EUR', balance: 461.75 }] });
    });

    it('still counts an older file imported after that back from the balance', async () => {
      const before = await opened();
      await importFile(before, [{ date: 5 }]);
      await stateOpening(before, 500);
      await anHourLater();
      await importFile(before, [{ amount: 20, date: 3 }]);
      const account = await later(state, before);
      expect(await stored(account)).toMatchObject({ balance: 500, opening: 500 });
      // 500 is what the account held before the 5th: 18 more before the 3rd.
      expect(await settle(account)).toMatchObject({ balance: 461.75, opening: 518, rows: [{ balance: 500 }, { balance: 461.75 }] });
    });

    it('keeps the zero an account opened at when the import created it', async () => {
      const { currencyKey: currency } = await db.em().findOneOrFail(Account, { accountKey: h.account.accountKey }, { populate: ['currencyKey'] });
      const file = importer(h.account, [], [{ amount: 100, currency: currency.code, date: 2 }, { amount: -42.5, currency: 'USD', date: 5 }]);
      const review = await file.review();
      await file.create(review.id);
      await file.commit(review.id);
      const before = await db.em().findOneOrFail(Account, { accountName: 'Savings' }, { filters: false });
      const account = await later(state, before);
      expect(await stored(account)).toMatchObject({ balance: 100, opening: 0, rows: [{}, { fx: 'missing' }] });
      expect(await settle(account)).toMatchObject({ balance: 61.75, opening: 0, rows: [{ balance: 100 }, { balance: 61.75 }] });
    });
  });

  it('keeps the balance when the opening one was stated before the import had counted its rows back', async () => {
    const account = await open();
    await enter(account, 10, 10, h.currency);
    const file = importer(account, [{ date: 3 }]);
    const { id } = await file.review();
    const importing = TransactionImportService.prototype as unknown as { settle: (...args: unknown[]) => Promise<unknown> };
    const settle = importing.settle;
    // Its rows are stored; what they do to the balance is not worked out yet.
    const between = vi.spyOn(importing, 'settle').mockImplementation(async function (this: unknown, ...args: unknown[]) {
      await stateOpening(account, 500);
      return settle.apply(this, args);
    });
    try {
      await file.commit(id);
    } finally {
      between.mockRestore();
    }
    expect(await stored(account)).toMatchObject({ balance: 490, opening: 500, rows: [{ fx: 'missing' }, {}] });
    await rate(usd, h.currency, 0.9);
    await refresh();
    await recalculate(account);
    expect(await stored(account)).toMatchObject({ balance: 490, opening: 538.25, rows: [{ amount: '-38.25 EUR', balance: 500 }, { balance: 490 }] });
  });

  it('settles as before on an account whose opening balance was set before that was recorded', async () => {
    const account = await open();
    await importFile(account, [{ date: 5 }]);
    await stateOpening(account, 500);
    await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { openingBalanceStatedAt: null });
    const upgraded = await stored(account);
    await refresh();
    await recalculate(account);
    expect(await stored(account)).toEqual(upgraded);
    await rate(usd, h.currency, 0.9);
    await refresh();
    expect(await stored(account)).toMatchObject({ balance: 500, opening: 538.25 });
  });

  it('keeps the opening balance for an old import dated after a typed row, by Recalculate', async () => {
    await rate(usd, h.currency, 0.9);
    const account = await open();
    await enter(account, 2, 10, h.currency);
    const key = await legacyRow(account, 5, { balance: 947.5, converted: -38.25, owned: 951.75 });
    await db.em().nativeUpdate(Transaction, { transactionKey: key }, { descriptionDirty: 'Shop' });
    await recalculate(account);
    expect(await stored(account)).toMatchObject({ balance: 951.75, opening: 1000 });
  });

  describe('counted in no balance, and moved to another day', () => {
    it.each(['refund', 'repayment'] as const)('still counts in none while a %s keeps it in its currency', async (kind) => {
      const account = await open();
      const key = await legacyRow(account, 5, { balance: 957.5, converted: null, owned: null });
      await recalculate(account);
      if (kind === 'repayment') await repay(key, 30);
      else {
        const em = db.em();
        const back = await addTransaction(em, h, { account, amount: 0, currency: usd, date: noon(6), status: 'BOOKED' });
        em.create(TransactionReimbursement, { amount: 1, expenseTransactionKey: await em.findOneOrFail(Transaction, { transactionKey: key }), reimbursementTransactionKey: back, tenantKey: h.tenant }, { partial: true });
        await em.flush();
      }
      await rate(usd, h.currency, 0.9, 8);
      const waiting = async () => {
        const at = await stored(account);
        expect([at.balance, at.opening, at.rows.find((row) => row.amount === '-42.5 USD')]).toMatchObject([1000, 1000, { fx: 'missing' }]);
      };
      expect(await patch(key, { transactionDate: '2026-09-09' })).toBeNull();
      await waiting();
      await refresh();
      await recalculate(account);
      await waiting();
    });

    it('keeps the amount its owner\'s currency already had', async () => {
      const owner = await addPartner(db.em(), h, { currency: usd });
      const account = await addAccount(db.em(), h, { appuserCurrencyBalance: 1100, balance: 1000, owner });
      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { openingBalance: 1000 });
      const key = await legacyRow(account, 5, { balance: 957.5, converted: -42.5, owned: 1057.5 });
      await db.em().nativeUpdate(Transaction, { transactionKey: key }, { appuserCurrencyExchangeRate: null, appuserCurrencyKey: usd });
      for (const day of ['2026-09-07', '2026-09-08']) {
        expect(await patch(key, { transactionDate: day })).toBeNull();
        expect(await stored(account)).toMatchObject({ balance: 1000, rows: [{ amount: '-42.5 USD', fx: 'missing', ownAmount: -42.5 }] });
      }
    });
  });

  describe('restored from an export', () => {
    it('counts in no balance as before, though its owner\'s currency has its amount', async () => {
      await db.em().nativeUpdate(Appuser, { appuserKey: h.appuser.appuserKey }, { currencyKey: usd });
      const before = await open();
      await enter(before, 2, 10, h.currency);
      const key = await legacyRow(before, 5, { balance: 947.5, converted: -42.5, owned: null });
      await db.em().nativeUpdate(Transaction, { transactionKey: key }, { appuserCurrencyExchangeRate: null, appuserCurrencyKey: usd });
      await recalculate(before);
      const account = await restored(before);
      const waiting = { balance: 990, opening: 1000, rows: [{ balance: 990 }, { amount: '-42.5 USD', balance: 990, fx: 'missing', ownAmount: -42.5 }] };
      expect(await stored(account)).toMatchObject(waiting);
      await recalculate(account);
      expect(await stored(account)).toMatchObject(waiting);
      await rate(usd, h.currency, 0.9);
      await rate(h.currency, usd, 1.1);
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 951.75, opening: 1000, rows: [{ balance: 990 }, { amount: '-38.25 EUR', balance: 951.75, fx: 'exact' }] });
    });

    /** The file as a server before 1.22 wrote it: it doesn't say which amounts a person stated. */
    const asBefore122 = (parsed: ParsedExport) => {
      parsed.manifest.formatVersion = '1.21';
      for (const row of parsed.rows.transactions) delete row.settlementBasis;
    };
    /** The file as a server before 1.21 wrote it: it says neither which amounts are estimates nor that an opening balance was stated. */
    const asBefore121 = (parsed: ParsedExport) => {
      asBefore122(parsed);
      parsed.manifest.formatVersion = '1.20';
      for (const row of parsed.rows.transactions) delete row.fxStatus;
      for (const row of parsed.rows.accounts) delete row.openingBalanceStatedAt;
    };

    it.each([['an export', undefined], ['one from before 1.22', '1.21'], ['one from before 1.21', '1.20']])('is still an estimate where it was one, and exact where it was not, in %s', async (_label, version) => {
      await rate(usd, h.currency, 0.5, 1);
      const before = await open();
      await enter(before, 5, 10);
      await enter(before, 18, 30, h.currency, { originalAmount: 42.5, originalCurrencyId: usd.currencyKey });
      await enter(before, 19, 42.5);
      // Another household's rate for a nearer day says nothing about this one's.
      await override(0.5, 17, await seedHousehold(db.em()));
      const account = await restored(before, version === '1.20' ? asBefore121 : (version && asBefore122) || undefined);
      const exact = version === '1.20' ? null : 'exact';
      expect(await stored(account)).toMatchObject({ balance: 943.75, rows: [{ amount: '-5 EUR', fx: exact }, { amount: '-30 EUR', fx: exact }, { amount: '-21.25 EUR', fx: 'provisional' }] });
      await rate(usd, h.currency, 0.9, 18);
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 926.75, opening: 1000, rows: [{ amount: '-5 EUR' }, { amount: '-30 EUR' }, { amount: '-38.25 EUR', fx: 'exact' }] });
    });

    /** 100 USD that cost 90 EUR, as the person said, with the rate they typed. */
    const typed = (account: Account, exchangeRate?: number) => enter(account, 19, 90, h.currency, { exchangeRate, originalAmount: 100, originalCurrencyId: usd.currencyKey });

    it('keeps an amount a person stated at a rate that happens to be an old stored one', async () => {
      await rate(usd, h.currency, 0.9, 1);
      const before = await open();
      await typed(before, 0.9);
      const account = await restored(before);
      expect(await stored(account)).toEqual(await stored(before));
      await rate(usd, h.currency, 0.8, 18);
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 910, opening: 1000, rows: [{ amount: '-90 EUR', fx: 'exact' }] });
    });

    it('gives each amount the status it had, on a server without the rates it was worked out at', async () => {
      const gbp = await currencyFor(db.em(), 'GBP');
      await rate(usd, h.currency, 0.5, 1);
      const before = await open();
      const part = await enter(before, 17, 42.5);
      await db.em().nativeUpdate(Transaction, { transactionKey: part }, { editedSettlementAmount: -20, settlementAmount: -20, uneditedSettlementAmount: -21.25 });
      await enter(before, 18, 42.5);
      await importFile(before, [{ currency: gbp, date: 19 }]);
      await db.em().nativeDelete(ExchangeRate, {}, { filters: false });
      const account = await restored(before);
      expect((await stored(account)).rows.map(({ amount, fx }) => [amount, fx])).toEqual([['-20 EUR', 'provisional'], ['-21.25 EUR', 'provisional'], ['-42.5 GBP', 'missing']]);
      await rate(usd, h.currency, 0.9, 16);
      await refresh();
      expect((await stored(account)).rows.map(({ amount, fx }) => [amount, fx])).toEqual([['-36 EUR', 'exact'], ['-38.25 EUR', 'exact'], ['-42.5 GBP', 'missing']]);
    });

    it.each([
      ['with no rate', undefined, 'provisional'],
      ['at another rate than it gives', 0.7, 'provisional'],
      ['with no rate, called unconverted', undefined, 'missing'],
    ] as const)('keeps a stated amount %s, whatever a changed file calls it', async (_label, exchangeRate, fxStatus) => {
      await rate(usd, h.currency, 0.7, 1);
      const before = await open();
      await typed(before, exchangeRate);
      const account = await restored(before, (parsed) => { for (const row of parsed.rows.transactions) row.fxStatus = fxStatus; });
      const at = await stored(account);
      expect(at).toMatchObject({ balance: 910, rows: [{ amount: '-90 EUR', fx: 'exact' }] });
      await rate(usd, h.currency, 0.8, 18);
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toEqual(at);
    });

    it('keeps what a bank charged at an old stored rate, where the owner\'s currency had only an estimate', async () => {
      const gbp = await currencyFor(db.em(), 'GBP');
      await db.em().nativeUpdate(Appuser, { appuserKey: h.appuser.appuserKey }, { currencyKey: gbp });
      await rate(h.currency, gbp, 0.8, 1);
      await rate(usd, h.currency, 0.9, 1);
      const before = await open({ owned: 800 });
      const key = await typed(before, 0.9);
      await db.em().nativeUpdate(Transaction, { transactionKey: key }, { enableBankingTransactionId: 'eb-1' });
      const account = await restored(before);
      await rate(usd, h.currency, 0.8, 18);
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 910, rows: [{ amount: '-90 EUR' }] });
    });

    it.each([
      ['named by the bank, an estimate', 'Shop', FxStatus.PROVISIONAL, 0.5],
      ['an estimate', null, FxStatus.PROVISIONAL, 0.5],
      ['from before conversions were stamped', null, null, null],
    ] as const)('keeps the balance of a linked account whose bank row in another currency is %s', async (_label, bankMerchantName, fxStatus, appuserCurrencyExchangeRate) => {
      await rate(usd, h.currency, 0.5, 1);
      const before = await addAccount(db.em(), h, { appuserCurrencyBalance: 1000, balance: 1000 });
      await link(before);
      const key = await legacyRow(before, 19, { balance: 1000, converted: -21.25, enableBankingTransactionId: 'eb-1', owned: 1000 });
      await db.em().nativeUpdate(Transaction, { transactionKey: key }, { appuserCurrencyExchangeRate, bankMerchantName, fxStatus });
      const account = await restored(before);
      await rate(usd, h.currency, 0.9, 18);
      await refresh();
      await recalculate(account);
      await recalculate(before);
      expect([(await stored(before)).balance, await stored(account)]).toMatchObject([1000, { balance: 1000, opening: 1021.25, rows: [{ amount: '-21.25 EUR', fx: 'exact' }] }]);
    });

    it('takes an amount that is not its original at its rate for stated, whatever a changed file calls it', async () => {
      await rate(usd, h.currency, 0.7, 1);
      const before = await open();
      await typed(before, 0.7);
      const account = await restored(before, (parsed) => { for (const row of parsed.rows.transactions) Object.assign(row, { fxStatus: 'provisional', settlementBasis: 'estimated' }); });
      await rate(usd, h.currency, 0.8, 18);
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 910, rows: [{ amount: '-90 EUR', fx: 'exact' }] });
    });

    it('still waits for a rate where a changed file calls an amount it lacks exact', async () => {
      const before = await open();
      await importFile(before, [{ date: 5 }]);
      const account = await restored(before, (parsed) => { for (const row of parsed.rows.transactions) row.fxStatus = 'exact'; });
      expect(await stored(account)).toMatchObject({ balance: 1000, rows: [{ amount: '-42.5 USD', fx: 'missing', ownAmount: null }] });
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
      const typed = await enter(account, 5, 42.5);
      await answerBankWait(db.em(), { appuserKey: h.appuser.appuserKey, householdRole: HouseholdRole.OWNER, tenantKey: h.tenant.tenantKey }, typed, true);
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

  describe('stored before its amount was settled, with no rate', () => {
    it('keeps its effect through a rate refresh that settles nothing', async () => {
      const account = await open();
      await legacyRow(account, 5, { balance: 957.5, converted: null, owned: null });
      const before = await stored(account);
      expect(await refresh()).toMatchObject({ accountsRebuilt: 0, transactionsReconverted: 0 });
      expect(await stored(account)).toEqual(before);
      expect(await db.em().count(TransactionAuditLog, {}, { filters: false })).toBe(0);
    });

    it('leaves the days before it out of the balance chart, where what it cost is not known', async () => {
      const account = await open();
      await enter(account, 3, 10, h.currency);
      await legacyRow(account, 5, { balance: 947.5, converted: null, owned: null });
      const chart = () => getBalanceSeries(db.em(), { fromDate: midnight(3), now: NOW, scope: { accountKey: account.accountKey }, tenantKey: h.tenant.tenantKey, toDate: noon(6), viewerAppuserKey: h.appuser.appuserKey });
      expect((await chart()).points.map((point) => [point.date, point.balance])).toEqual([['2026-09-05', 947.5], ['2026-09-06', 947.5]]);
      await recalculate(account);
      expect((await chart()).points.map((point) => point.balance)).toEqual([990, 990, 990, 990]);
    });

    it.each([
      { date: 7, imported: 947, settled: 951.25, when: 'after' },
      // The balance already included a row older than every other one, so the opening balance moves.
      { date: 3, imported: 957, settled: 961.25, when: 'before' },
    ])('is counted once by an import of a row $when it, and settled once by a rate', async ({ date, imported, settled: expected }) => {
      const account = await open();
      await legacyRow(account, 5, { balance: 957.5, converted: null, owned: null });
      await legacyRow(account, 6, { amount: 0, balance: 957.5, converted: 0, owned: null });
      await importFile(account, [{ amount: 10, currency: h.currency, date }, { amount: 0.5, currency: h.currency, date: 8 }]);
      expect(await stored(account)).toMatchObject({ balance: imported });
      await rate(usd, h.currency, 0.9);
      await refresh();
      const settled = await stored(account);
      expect(settled).toMatchObject({ balance: expected });
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: expected, opening: settled.opening });
    });

    it('keeps the opening balance when a file adds a newer row', async () => {
      const account = await open();
      await legacyRow(account, 5, { balance: 957.5, converted: null, owned: null });
      await importFile(account, [{ amount: 10, currency: h.currency, date: 7 }]);
      expect(await stored(account)).toMatchObject({ balance: 947.5, opening: 1000 });
      await rate(usd, h.currency, 0.9);
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 951.75, opening: 1000, owned: 951.75, rows: [{ amount: '-38.25 EUR', balance: 961.75 }, { balance: 951.75 }] });
    });

    it('keeps its effect when an earlier row is typed or deleted, and stops counting when recalculated', async () => {
      const account = await open();
      await legacyRow(account, 5, { balance: 957.5, converted: null, owned: null });
      const key = await enter(account, 3, 10, h.currency);
      expect(await stored(account)).toMatchObject({ balance: 947.5 });
      await remove(key);
      expect(await stored(account)).toMatchObject({ balance: 957.5 });
      await recalculate(account);
      const recalculated = await stored(account);
      expect(recalculated).toMatchObject({ balance: 1000, opening: 1000, owned: 1000, rows: [{ amount: '-42.5 USD', fx: 'missing' }] });
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toEqual(recalculated);
      await rate(usd, h.currency, 0.9);
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 961.75, opening: 1000 });
    });

    it('stops counting when edited in its own currency', async () => {
      const account = await open();
      const key = await legacyRow(account, 5, { balance: 957.5, converted: null, owned: null });
      expect(await patch(key, { updatedAmount: -40 })).toBeNull();
      expect(await stored(account)).toMatchObject({ balance: 1000, rows: [{ amount: '-40 USD', fx: 'missing' }] });
    });

    it('is not settled at an unconverted amount stored as its conversion', async () => {
      const account = await open();
      await unstamped(account, 5, 957.5);
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 1000, rows: [{ amount: '-42.5 USD', fx: 'missing', ownAmount: null }] });
      await rate(usd, h.currency, 0.9);
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 961.75, rows: [{ amount: '-38.25 EUR', fx: 'exact' }] });

      const other = await open();
      await unstamped(other, 5, 957.5);
      await recalculate(other);
      expect(await stored(other)).toMatchObject({ balance: 961.75, rows: [{ amount: '-38.25 EUR' }] });

      const edited = await open();
      expect(await patch(await unstamped(edited, 5, 957.5), { updatedAmount: -40 })).toBeNull();
      expect(await stored(edited)).toMatchObject({ balance: 964, rows: [{ amount: '-36 EUR' }] });
    });

    it('keeps the amount its owner\'s currency already had', async () => {
      const owner = await addPartner(db.em(), h, { currency: usd });
      const account = await addAccount(db.em(), h, { appuserCurrencyBalance: 1100, balance: 1000, owner });
      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { openingBalance: 1000 });
      const key = await legacyRow(account, 5, { balance: 957.5, converted: -42.5, owned: 1057.5 });
      await db.em().nativeUpdate(Transaction, { transactionKey: key }, { appuserCurrencyExchangeRate: null, appuserCurrencyKey: usd });
      await recalculate(account);
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 1000, rows: [{ amount: '-42.5 USD', fx: 'missing', ownAmount: -42.5 }] });
      await rate(usd, h.currency, 0.9);
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 961.75, rows: [{ amount: '-38.25 EUR', fx: 'exact', ownAmount: -42.5 }] });
    });
  });

  describe('repaying a loan', () => {
    it('is not moved to a day whose rate no longer covers the repayment', async () => {
      await rate(usd, h.currency, 0.9, 1);
      await rate(usd, h.currency, 0.8, 8);
      await rate(usd, h.currency, 0.95, 12);
      const account = await open();
      const key = await enter(account, 5, 100);
      const owed = await repay(key, 90);
      const before = await stored(account);
      expect(await patch(key, { transactionDate: '2026-09-09' })).toMatchObject({ code: 'transaction_has_loan_repayment', status: 409 });
      expect([await owed(), await stored(account)]).toEqual([910, before]);
      expect(await patch(key, { transactionDate: '2026-09-13' })).toBeNull();
      expect([await owed(), (await stored(account)).balance]).toEqual([910, 905]);
    });

    it('is left as it was by Recalculate and by a rate, whichever it had', async () => {
      const account = await open();
      const converted = await repay(await legacyRow(account, 5, { amount: -100, balance: 900, converted: -90, owned: 910 }), 92);
      const waiting = await repay(await legacyRow(account, 6, { amount: -100, balance: 800, converted: null, owned: null }), 92);
      await recalculate(account);
      expect([await converted(), await waiting(), (await stored(account)).balance]).toEqual([908, 908, 800]);
      await rate(usd, h.currency, 0.9, 1);
      await refresh();
      await recalculate(account);
      expect([await converted(), await waiting(), (await stored(account)).balance]).toEqual([908, 908, 800]);
    });
  });

  describe('converted at an estimated rate', () => {
    const estimated = async () => {
      await rate(usd, h.currency, 0.5, 1);
      const account = await open();
      await enter(account, 3, 10, h.currency);
      return account;
    };
    const purchase = { amount: '-21.25 EUR', fx: 'provisional', original: '-42.5 USD', ownAmount: -21.25 };

    it.each(['typed', 'imported'] as const)('is worked out again for a %s row when a better rate for its day arrives, until it is exact', async (how) => {
      const account = await estimated();
      if (how === 'typed') await enter(account, 19, 42.5);
      else await importFile(account, [{ date: 19 }]);
      const first = await stored(account);
      expect(first).toMatchObject({ balance: 968.75, rows: [{}, purchase] });
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toEqual(first);

      await rate(usd, h.currency, 0.6, 5);
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 964.5, rows: [{}, { amount: '-25.5 EUR', fx: 'provisional' }] });
      await rate(usd, h.currency, 0.9, 18);
      expect(await refresh()).toMatchObject({ transactionsReconverted: 1 });
      const exact = await stored(account);
      expect(exact).toMatchObject({ balance: 951.75, opening: 1000, owned: 951.75, rows: [{}, { amount: '-38.25 EUR', balance: 951.75, fx: 'exact', original: '-42.5 USD', ownAmount: -38.25 }] });
      expect(await db.em().count(TransactionAuditLog, { source: 'fx-reconvert' }, { filters: false })).toBe(2);

      await rate(usd, h.currency, 0.7, 19);
      expect(await refresh()).toMatchObject({ transactionsReconverted: 0 });
      await recalculate(account);
      expect(await stored(account)).toEqual(exact);
    });

    it('is worked out again by Recalculate, and stays estimated where an older row was', async () => {
      const account = await estimated();
      const key = await legacyRow(account, 19, { balance: 947.5, converted: -21.25, owned: 968.75 });
      await db.em().nativeUpdate(Transaction, { transactionKey: key }, { appuserCurrencyExchangeRate: 0.5, fxStatus: FxStatus.PROVISIONAL });
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 968.75, rows: [{}, purchase] });
      await rate(usd, h.currency, 0.9, 18);
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 951.75, rows: [{}, { amount: '-38.25 EUR', fx: 'exact' }] });
    });

    it('keeps the balance a person stated for an account the file filled', async () => {
      await rate(usd, h.currency, 0.5, 1);
      const account = await open();
      await importFile(account, [{ date: 19 }]);
      await rate(usd, h.currency, 0.9, 18);
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 1000, opening: 1038.25, rows: [{ amount: '-38.25 EUR', fx: 'exact' }] });
    });

    it('takes the household\'s own better rate, never another household\'s', async () => {
      const account = await estimated();
      await enter(account, 19, 42.5);
      const other = await seedHousehold(db.em());
      await override(0.7, 18, other);
      await reconvertFxForOverride(db.em(), { fromCurrency: 'USD', tenantKey: other.tenant.tenantKey, toCurrency: 'EUR' }, { now: NOW });
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 968.75, rows: [{}, purchase] });
      await override(0.9, 18);
      await reconvertFxForOverride(db.em(), { fromCurrency: 'USD', tenantKey: h.tenant.tenantKey, toCurrency: 'EUR' }, { now: NOW });
      expect(await stored(account)).toMatchObject({ balance: 951.75, rows: [{}, { amount: '-38.25 EUR', fx: 'exact' }] });
    });

    it('does not touch an amount a person stated, or one a repayment counts on', async () => {
      const account = await estimated();
      const corrected = await enter(account, 17, 42.5);
      await patch(corrected, { updatedAmount: -20 });
      await enter(account, 18, 30, h.currency, { originalAmount: 42.5, originalCurrencyId: usd.currencyKey });
      const owed = await repay(await enter(account, 19, 42.5), 21.25);
      const before = await stored(account);
      expect(before).toMatchObject({ balance: 918.75, rows: [{}, { fx: 'exact' }, { fx: 'exact' }, purchase] });
      await rate(usd, h.currency, 0.9, 16);
      await refresh();
      await recalculate(account);
      expect([await stored(account), await owed()]).toEqual([before, 978.75]);
    });

    it('keeps the part an edit took of an older row, at the better rate', async () => {
      await rate(usd, h.currency, 0.5, 1);
      const account = await open();
      const key = await legacyRow(account, 19, { balance: 957.5, converted: null, owned: null });
      await patch(key, { updatedAmount: -40 });
      expect(await stored(account)).toMatchObject({ balance: 980, rows: [{ amount: '-20 EUR', fx: 'provisional' }] });
      await rate(usd, h.currency, 0.9, 18);
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 964, rows: [{ amount: '-36 EUR', fx: 'exact', original: '-42.5 USD' }] });
    });

    it('is an estimate after a move to a day with no rate, until that day has one', async () => {
      await rate(usd, h.currency, 0.9, 4);
      const account = await open();
      const key = await enter(account, 5, 42.5);
      await patch(key, { transactionDate: '2026-09-02' });
      expect(await stored(account)).toMatchObject({ balance: 961.75, rows: [{ amount: '-38.25 EUR', fx: 'provisional' }] });
      await rate(usd, h.currency, 0.8, 2);
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 966, rows: [{ amount: '-34 EUR', fx: 'exact' }] });
    });

    it('is told apart from an estimate into the owner\'s currency', async () => {
      const gbp = await currencyFor(db.em(), 'GBP');
      const owner = await addPartner(db.em(), h, { currency: gbp });
      const account = await addAccount(db.em(), h, { appuserCurrencyBalance: 800, balance: 1000, owner });
      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { openingBalance: 1000 });
      await rate(h.currency, gbp, 0.8, 1);
      await rate(usd, h.currency, 0.9, 14);
      await enter(account, 15, 42.5);
      await enter(account, 19, 10, h.currency);
      expect(await stored(account)).toMatchObject({ balance: 951.75, rows: [{ amount: '-38.25 EUR', fx: 'provisional', ownAmount: -30.6 }, {}] });
      // Later rates for both pairs: only the owner's amount was an estimate.
      await rate(usd, h.currency, 0.7, 15);
      await rate(h.currency, gbp, 0.9, 15);
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 951.75, rows: [{ amount: '-38.25 EUR', fx: 'exact', ownAmount: -34.425 }, {}] });
    });
  });

  describe('on an account whose owner uses a third currency', () => {
    /** A GBP owner's EUR account; 1 EUR is 0.8 GBP and 1 USD 0.9 EUR, both by old rates only. */
    const abroad = async () => {
      const gbp = await currencyFor(db.em(), 'GBP');
      await db.em().nativeUpdate(Appuser, { appuserKey: h.appuser.appuserKey }, { currencyKey: gbp });
      await rate(h.currency, gbp, 0.8, 1);
      await rate(usd, h.currency, 0.9, 1);
      return { account: await open({ owned: 800 }), gbp };
    };
    /** 100 USD that cost 90 EUR, as the person said, with the rate they typed: an old stored one. */
    const state = (account: Account) => enter(account, 19, 90, h.currency, { exchangeRate: 0.9, originalAmount: 100, originalCurrencyId: usd.currencyKey });
    const newRates = async (gbp: Currency) => {
      await rate(usd, h.currency, 0.8, 18);
      await rate(h.currency, gbp, 0.7, 18);
    };

    it.each(['here', 'restored from an export'] as const)('never changes an amount a person stated, %s', async (where) => {
      const { account: before, gbp } = await abroad();
      await state(before);
      const account = where === 'here' ? before : await restored(before);
      expect(await stored(account)).toMatchObject({ balance: 910, rows: [{ amount: '-90 EUR', fx: 'provisional', ownAmount: -72 }] });
      await newRates(gbp);
      await refresh();
      const at = await stored(account);
      expect(at).toMatchObject({ balance: 910, opening: 1000, owned: 637, rows: [{ amount: '-90 EUR', fx: 'exact', original: '-100 USD', ownAmount: -63 }] });
      await recalculate(account);
      expect(await stored(account)).toEqual(at);
    });

    it('never changes one through the household\'s own rate for either pair', async () => {
      const { account, gbp } = await abroad();
      await state(account);
      await override(0.8, 18);
      await reconvertFxForOverride(db.em(), { fromCurrency: 'USD', tenantKey: h.tenant.tenantKey, toCurrency: 'EUR' }, { now: NOW });
      const em = db.em();
      em.create(ExchangeRateOverride, { date: midnight(2), fromCurrency: h.currency, rate: 0.6, tenantKey: h.tenant, toCurrency: gbp }, { partial: true });
      await em.flush();
      await reconvertFxForOverride(db.em(), { fromCurrency: 'EUR', tenantKey: h.tenant.tenantKey, toCurrency: 'GBP' }, { now: NOW });
      expect(await stored(account)).toMatchObject({ balance: 910, rows: [{ amount: '-90 EUR' }] });
    });

    it.each([['typed', 'here'], ['imported', 'here'], ['typed', 'restored'], ['imported', 'restored']] as const)('works a %s purchase it estimated out again, %s, though the rate it used is gone', async (how, where) => {
      const { account: before, gbp } = await abroad();
      await enter(before, 3, 10, h.currency);
      if (how === 'typed') await enter(before, 19, 100);
      else await importFile(before, [{ amount: 100, date: 19 }]);
      const account = where === 'here' ? before : await restored(before);
      expect(await stored(account)).toMatchObject({ balance: 900, rows: [{}, { amount: '-90 EUR', fx: 'provisional' }] });
      await db.em().nativeDelete(ExchangeRate, { fromCurrency: usd }, { filters: false });
      await newRates(gbp);
      await refresh();
      const at = await stored(account);
      expect(at).toMatchObject({ balance: 910, opening: 1000, rows: [{}, { amount: '-80 EUR', fx: 'exact', original: '-100 USD', ownAmount: -56 }] });
      // Exact now, so it stands.
      await rate(usd, h.currency, 0.5, 19);
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toEqual(at);
    });

    it('takes an amount a person corrected as stated, and a part they took of an estimate as an estimate', async () => {
      const { account, gbp } = await abroad();
      await patch(await enter(account, 18, 100), { updatedAmount: -85 });
      const part = await legacyRow(account, 19, { amount: -100, balance: 815, converted: null, owned: null });
      await db.em().nativeUpdate(Transaction, { transactionKey: part }, { appuserCurrencyKey: gbp });
      await patch(part, { updatedAmount: -50 });
      expect(await stored(account)).toMatchObject({ balance: 870, rows: [{ amount: '-85 EUR' }, { amount: '-45 EUR', fx: 'provisional' }] });
      await newRates(gbp);
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 875, rows: [{ amount: '-85 EUR', fx: 'exact' }, { amount: '-40 EUR', fx: 'exact' }] });
    });

    it('takes a purchase moved to a day with no rate for an estimate, until that day has one', async () => {
      const { account, gbp } = await abroad();
      await rate(usd, h.currency, 0.8, 19);
      const key = await enter(account, 19, 100);
      await db.em().nativeDelete(ExchangeRate, { fromCurrency: usd }, { filters: false });
      await patch(key, { transactionDate: '2026-09-18' });
      expect(await stored(account)).toMatchObject({ balance: 920, rows: [{ amount: '-80 EUR', fx: 'provisional' }] });
      await rate(usd, h.currency, 0.7, 17);
      await rate(h.currency, gbp, 0.7, 17);
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 930, rows: [{ amount: '-70 EUR', fx: 'exact' }] });
    });

    it('can be raised where its rate is a stored one, and is still stated then', async () => {
      const { account, gbp } = await abroad();
      const key = await state(account);
      for (const amount of [95, 97]) {
        expect(await patch(key, { updatedAmount: -amount })).toBeNull();
        expect(await stored(account)).toMatchObject({ balance: 1000 - amount, rows: [{ amount: `-${amount} EUR` }] });
      }
      expect(await db.em().findOneOrFail(Transaction, { transactionKey: key })).toMatchObject({ settlementBasis: 'stated' });
      await newRates(gbp);
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 903, rows: [{ amount: '-97 EUR' }] });
    });

    it.each(['waited for a rate', 'counted unconverted'] as const)('corrects an estimate for a row that %s, whose amount in the owner\'s currency was known and has no rate', async (before) => {
      const gbp = await currencyFor(db.em(), 'GBP');
      await db.em().nativeUpdate(Appuser, { appuserKey: h.appuser.appuserKey }, { currencyKey: gbp });
      const account = await open({ owned: 800 });
      const key = await legacyRow(account, 19, { amount: -100, balance: 900, converted: -75, owned: 725 });
      await db.em().nativeUpdate(Transaction, { transactionKey: key }, { appuserCurrencyExchangeRate: 0.75, appuserCurrencyKey: gbp });
      if (before === 'waited for a rate') await recalculate(account);
      await rate(usd, h.currency, 0.9, 1);
      await recalculate(account);
      expect(await stored(account)).toMatchObject({ balance: 910, rows: [{ amount: '-90 EUR', fx: 'provisional', ownAmount: -75 }] });
      await rate(usd, h.currency, 0.7, 18);
      await refresh();
      const at = await stored(account);
      expect(at).toMatchObject({ balance: 930, rows: [{ amount: '-70 EUR', fx: 'exact', original: '-100 USD', ownAmount: -75 }] });
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toEqual(at);
    });

    it('leaves one from before that was recorded as it was treated', async () => {
      const { account, gbp } = await abroad();
      await state(account);
      await db.em().nativeUpdate(Transaction, { accountKey: account }, { settlementBasis: null });
      const upgraded = await stored(account);
      await refresh();
      await recalculate(account);
      expect(await stored(account)).toEqual(upgraded);
      const copy = await restored(account);
      await newRates(gbp);
      await refresh();
      for (const each of [account, copy]) expect(await stored(each)).toMatchObject({ balance: 920, rows: [{ amount: '-80 EUR', fx: 'exact' }] });
    });

    it('keeps what a bank charged after a restore, through the household\'s own rates', async () => {
      const { account: before, gbp } = await abroad();
      const key = await state(before);
      await db.em().nativeUpdate(Transaction, { transactionKey: key }, { enableBankingTransactionId: 'eb-1', settlementBasis: null });
      const account = await restored(before);
      const { tenantKey: tenant } = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      const em = db.em();
      em.create(ExchangeRateOverride, { date: midnight(2), fromCurrency: h.currency, rate: 0.6, tenantKey: tenant, toCurrency: gbp }, { partial: true });
      await em.flush();
      await reconvertFxForOverride(db.em(), { fromCurrency: 'EUR', tenantKey: tenant.tenantKey, toCurrency: 'GBP' }, { now: NOW });
      await rate(usd, h.currency, 0.8, 18);
      await refresh();
      expect(await stored(account)).toMatchObject({ balance: 910, rows: [{ amount: '-90 EUR', ownAmount: -54 }] });
    });
  });

  it('keeps an amount a person stated when they move it to another day', async () => {
    await rate(usd, h.currency, 0.9, 1);
    const account = await open();
    const key = await enter(account, 5, 90, h.currency, { exchangeRate: 0.9, originalAmount: 100, originalCurrencyId: usd.currencyKey });
    await patch(key, { transactionDate: '2026-09-19' });
    await rate(usd, h.currency, 0.8, 18);
    await refresh();
    await patch(key, { transactionDate: '2026-09-18' });
    expect(await stored(account)).toMatchObject({ balance: 910, rows: [{ amount: '-90 EUR', fx: 'exact' }] });
  });

  describe('imported after a person stated the opening balance of an empty account', () => {
    const purchase = { amount: 42.5, date: 5 };
    const lines = (...each: { amount: number; date: number }[]) => each.map((line) => ({ ...line, currency: h.currency }));
    const stated = async () => {
      const account = await open();
      await stateOpening(account, 500);
      return account;
    };

    it('moves the balance, through the same file again, a recalculation, and deleting it all', async () => {
      const account = await stated();
      await importFile(account, lines(purchase));
      const at = await stored(account);
      expect(at).toMatchObject({ balance: 457.5, opening: 500, owned: 457.5, rows: [{ balance: 457.5, owned: 457.5 }] });
      const again = await importer(account, lines(purchase)).review();
      expect(again.statuses).toEqual(['duplicate']);
      await recalculate(account);
      expect(await stored(account)).toEqual(at);
      const [row] = await db.em().find(Transaction, { accountKey: account });
      await remove(row!.transactionKey);
      expect(await stored(account)).toMatchObject({ balance: 500, opening: 500, rows: [] });
      await importFile(account, lines(purchase));
      expect(await stored(account)).toEqual(at);
    });

    it('ends on the same balance whichever file comes first', async () => {
      const older = { amount: 20, date: 3 };
      const [oneByOne, reversed, together] = [await stated(), await stated(), await stated()];
      await importFile(oneByOne, lines(older));
      await importFile(oneByOne, lines(purchase));
      await importFile(reversed, lines(purchase));
      await importFile(reversed, lines(older));
      await importFile(together, lines(older, purchase));
      const at = await stored(together);
      expect(at).toMatchObject({ balance: 437.5, opening: 500, rows: [{ balance: 480 }, { balance: 437.5 }] });
      expect(await stored(oneByOne)).toEqual(at);
      expect(await stored(reversed)).toEqual(at);
    });

    it('keeps the owner\'s balance in their own currency', async () => {
      const gbp = await currencyFor(db.em(), 'GBP');
      await db.em().nativeUpdate(Appuser, { appuserKey: h.appuser.appuserKey }, { currencyKey: gbp });
      await rate(h.currency, gbp, 0.8, 19);
      await rate(h.currency, gbp, 0.8, 4);
      const account = await stated();
      await importFile(account, lines(purchase));
      const at = { balance: 457.5, opening: 500, owned: 366, rows: [{ balance: 457.5, owned: 366 }] };
      expect(await stored(account)).toMatchObject(at);
      await recalculate(account);
      expect(await stored(account)).toMatchObject(at);
    });

    it.each(LATER)('moves the balance too once a rate for it arrives, %s', async (when) => {
      const before = await stated();
      await anHourLater();
      await importFile(before, [{ date: 5 }]);
      await anHourLater();
      await importFile(before, [{ amount: 20, date: 3 }]);
      const account = await later(when, before);
      expect(await stored(account)).toMatchObject({ balance: 500, opening: 500 });
      await rate(usd, h.currency, 0.9);
      await refresh();
      const at = await stored(account);
      expect(at).toMatchObject({ balance: 443.75, opening: 500, rows: [{ balance: 482 }, { balance: 443.75 }] });
      await recalculate(account);
      expect(await stored(account)).toEqual(at);
    });

    it('keeps one stated while the import was storing its rows', async () => {
      const account = await open();
      const file = importer(account, lines(purchase));
      const { id } = await file.review();
      const importing = TransactionImportService.prototype as unknown as { settle: (...args: unknown[]) => Promise<unknown> };
      const settle = importing.settle;
      const between = vi.spyOn(importing, 'settle').mockImplementation(async function (this: unknown, ...args: unknown[]) {
        await stateOpening(account, 500);
        return settle.apply(this, args);
      });
      try {
        await file.commit(id);
      } finally {
        between.mockRestore();
      }
      expect(await stored(account)).toMatchObject({ balance: 457.5, opening: 500 });
    });

    it('keeps the balance a bank gave once the account is linked to one', async () => {
      const account = await stated();
      await link(account);
      await importFile(account, lines(purchase));
      expect(await stored(account)).toMatchObject({ balance: 500, rows: [{ balance: 500 }] });
    });
  });

  it('keeps an opening balance stated on an account with transactions, though the import comes before its recalculation', async () => {
    const account = await open();
    await enter(account, 2, 10, h.currency);
    await stateOpening(account, 500, { recalculated: false });
    await importFile(account, [{ currency: h.currency, date: 5 }]);
    const at = { balance: 447.5, opening: 500, rows: [{ balance: 490 }, { balance: 447.5 }] };
    expect(await stored(account)).toMatchObject(at);
    await recalculate(account);
    expect(await stored(account)).toMatchObject(at);
  });

  it('moves only the balances it should on an account from before, through a refresh, an import and a typed row', async () => {
    const gbp = await currencyFor(db.em(), 'GBP');
    const account = await open();
    const old = async (date: number, balance: number, fields: Record<string, unknown>, converted: null | number = null) => {
      const key = await legacyRow(account, date, { balance, converted, owned: null });
      await db.em().nativeUpdate(Transaction, { transactionKey: key }, fields);
      return key;
    };
    await old(2, 957.5, { settlementCurrencyKey: gbp });
    await old(3, 915, {}, -38.25);
    await old(12, 872.5, { appuserCurrencyExchangeRate: 0.5, fxStatus: FxStatus.PROVISIONAL }, -21.25);
    await old(13, 830, { appuserSettlementAmount: -42.5, fxStatus: null });
    const owed = await repay(await old(14, 787.5, {}, -38.25), 40);
    const balances = async () => { const at = await stored(account); return { balance: at.balance, opening: at.opening, rows: at.rows.map((row) => row.balance) }; };
    const amounts = async () => (await stored(account)).rows.map((row) => row.amount);

    // The rates arrive for USD: every old row already counts something, so nothing moves by itself.
    await rate(usd, h.currency, 0.9, 11);
    await refresh();
    expect(await balances()).toEqual({ balance: 787.5, opening: 1000, rows: [957.5, 915, 872.5, 830, 787.5] });
    await importFile(account, [{ amount: 10, currency: h.currency, date: 10 }, { amount: 20, date: 15 }]);
    expect(await balances()).toEqual({ balance: 759.5, opening: 1000, rows: [957.5, 915, 905, 862.5, 820, 777.5, 759.5] });
    await enter(account, 1, 5, h.currency);
    expect(await balances()).toEqual({ balance: 754.5, opening: 1000, rows: [995, 952.5, 910, 900, 857.5, 815, 772.5, 754.5] });

    // The rate the first row waited for moves the balance by what it had wrong: 42.50 becomes 51.
    await rate(gbp, h.currency, 1.2, 1);
    await refresh();
    expect(await balances()).toEqual({ balance: 746, opening: 1000, rows: [995, 944, 901.5, 891.5, 849, 806.5, 764, 746] });

    // Recalculate settles the rest, but the one that repays a loan.
    await recalculate(account);
    const after = { balance: 758.75, opening: 1000, rows: [995, 944, 905.75, 895.75, 857.5, 819.25, 776.75, 758.75] };
    expect(await balances()).toEqual(after);
    expect(await amounts()).toEqual(['-5 EUR', '-51 EUR', '-38.25 EUR', '-10 EUR', '-38.25 EUR', '-38.25 EUR', '-42.5 USD', '-18 EUR']);
    await refresh();
    await recalculate(account);
    expect(await balances()).toEqual(after);
    expect(await owed()).toBe(960);
  });

  it('counts in a card statement by what it cost the card, and by nothing while not converted', async () => {
    const account = await open();
    await link(account);
    await legacyRow(account, 2, { balance: 961.75, converted: -38.25, enableBankingTransactionId: 'a', owned: 961.75 });
    await legacyRow(account, 3, { balance: 961.75, converted: null, enableBankingTransactionId: 'b', owned: 961.75 });
    const card = { accountKey: account.accountKey, creditLimit: 1000, currency: 'EUR', cycle: { paymentDueDay: 10, statementCloseDay: 30 }, today: NOW };

    const [statement] = await getCreditCardStatements(db.em(), { ...card, from: noon(2), to: noon(3) });
    const detail = await getCreditCardStatementDetail(db.em(), { ...card, statementDate: '2026-09-30' });

    expect(statement).toMatchObject({ charges: 38.25 });
    expect(detail.transactions.map((row) => row.amount)).toEqual([0, -38.25]);
  });
});
