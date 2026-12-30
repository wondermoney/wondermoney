import type { EntityData } from '@mikro-orm/core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { ExchangeRate } from '@entity/ExchangeRate';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import { connectionRef, giveBankConnection, providerFromClient } from '@service/bank-providers/__tests__/helpers';

import accountService, { type BankBalance } from '../account-initial-sync-account.service';
import service, { type BankSyncTransaction } from '../account-initial-sync-transaction.service';

/*
 * A run reads the bank's balance first and the transactions after it. A person can edit an older
 * row in between, which moves the account's balance by the change. The bank's figure already counts
 * the rows still to be stored, so it stays the one the running balances end on.
 */
describe('an amount edited between the balance and the transactions of a bank sync', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  interface Row { amount: number; day: string; id: string }
  const OLD: Row = { amount: -15, day: '2026-06-01', id: 'old' };
  const NEW: Row = { amount: -20, day: '2026-06-02', id: 'new' };

  /** An account in `currencyCode` of a EUR household, one dollar being half a euro. */
  async function setup(currencyCode: string, legacyBankHistoryThrough?: string) {
    const em = db.em();
    const household = await seedHousehold(em);
    const { appuserKey } = household.appuser;
    const { tenantKey } = household.tenant;
    for (const name of ['DEPOSIT', 'PAYMENT', 'CARD_PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    const currency = await currencyFor(em, currencyCode);
    if (currencyCode !== 'EUR') {
      for (const date of [new Date('2026-06-01T00:00:00Z'), new Date('2026-06-02T00:00:00Z'), new Date(Date.now() - 60_000)]) {
        em.create(ExchangeRate, { date, fromCurrency: currency, rate: 0.5, toCurrency: household.currency }, { partial: true });
      }
    }
    const credential = em.create(EnableBankingCredential, { applicationId: `app-${appuserKey}`, appuserKey: household.appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', tenantKey: household.tenant }, { partial: true });
    const connection = em.create(EnableBankingConnection, { accessValidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Bank', enableBankingCredentialKey: credential, sessionId: `session-${tenantKey}`, state: `state-${tenantKey}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await giveBankConnection(em, connection);
    const account = await addAccount(em, household, { currency, name: 'Synced' });
    const accountId = `acc-${tenantKey}`;
    Object.assign(account, { accountId, balance: undefined, enableBankingConnectionKey: connection, legacyBankHistoryThrough });
    await em.flush();

    /** Both phases on one entity manager, as a run has them, with an edit `at` a moment of it. */
    const run = async (balance: null | number, rows: Row[], at: { betweenPhases?: () => Promise<unknown>; listed?: string; whileFetching?: () => Promise<unknown> } = {}) => {
      const shared = db.em();
      const bankBalances = new Map<number, BankBalance>();
      const booked = rows.map(({ amount, day, id }): BankSyncTransaction => ({ bookingDate: day, creditDebitIndicator: 'debit', entryReference: id, transactionAmount: { amount: String(amount), currency: currencyCode } }));
      const provider = providerFromClient({
        account: (id) => ({
          getBalances: () => Promise.resolve({ balances: balance === null ? [] : [{ balanceAmount: { amount: String(balance), currency: currencyCode }, balanceType: 'closingBooked' }] }),
          getDetails: () => Promise.resolve({ account: { currency: currencyCode, name: 'Synced', ownerName: 'Holder' } }),
          getMetadata: () => Promise.resolve({ institution_id: 'BANK' }),
          getTransactions: async () => {
            if (id !== accountId) return { transactions: { booked: [], pending: [] } };
            await at.whileFetching?.();
            return { transactions: { booked, pending: [] } };
          },
        }),
        requisition: { getRequisitionById: () => Promise.resolve({ accounts: [at.listed ?? accountId], institution_id: 'BANK', status: 'LN' }) },
      });
      const target = connectionRef(connection.enableBankingConnectionKey, { appuserId: appuserKey, tenantId: tenantKey });
      const first = await accountService.syncAccountsForRequisition({ connection: { ...target, bankConnectionKey: null as unknown as number } }, { bankBalances, em: shared as unknown as NonNullable<NonNullable<Parameters<typeof accountService.syncAccountsForRequisition>[1]>['em']>, provider });
      expect(first.failedAccountIds).toEqual([]);
      await at.betweenPhases?.();
      const second = await service.syncTransactionsForRequisition({ connection: target, fetchWindowDays: 3650, staleBalanceAccountIds: first.balanceUnavailableAccountIds }, { bankBalances, em: shared, provider });
      expect(second.status).toBe('completed');
    };
    const row = (id: string) => db.em().findOneOrFail(Transaction, { accountKey: account, enableBankingTransactionId: id, tenantKey: household.tenant }, { filters: false });
    const stored = () => db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
    const edit = async (updatedAmount: number) => {
      await http.as(household.appuser).patch(`/v1/account/transaction/${(await row(OLD.id)).transactionKey}`).send({ updatedAmount }).expect(200);
    };
    /** The older row edited to 10 by an earlier edit, and counted so in the bank's 1000. */
    const settled = async () => {
      await run(1000, [OLD]);
      await edit(-10);
      await run(1000, [OLD]);
    };
    /** Each balance beside its value in the household's currency: the older row, the newer one, the account. */
    const balances = async () => [await row(OLD.id), await row(NEW.id), await stored()].map(({ appuserCurrencyBalance, balance }) => [balance, appuserCurrencyBalance]);
    /** What something else writes to the stored account while the run goes on. */
    const write = (changes: EntityData<Account>) => db.em().nativeUpdate(Account, { accountKey: account.accountKey }, changes, { filters: false });
    return { account, balances, currency, edit, em, household, row, run, settled, stored, write };
  }

  const CURRENCIES = [['EUR', 1], ['USD', 0.5]] as const;
  const MOMENTS = ['betweenPhases', 'whileFetching'] as const;
  const CASES = CURRENCIES.flatMap(([currency, rate]) => MOMENTS.map((moment) => ({ currency, moment, rate })));

  it.each(CASES.flatMap((each) => [each, { ...each, historyThrough: '2026-05-31' }]))('ends on the balance the bank gave: $currency, $moment, legacy history through $historyThrough', async ({ currency, historyThrough, moment, rate }: (typeof CASES)[number] & { historyThrough?: string }) => {
    const { account, balances, edit, run, settled, stored } = await setup(currency, historyThrough);
    await settled();
    await run(980, [OLD, NEW], { [moment]: async () => {
      await edit(-15);
      expect((await stored()).balance).toBe(995);
      // As an edit leaves the account when a row it reaches has no converted amount.
      if (currency === 'USD') await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { appuserCurrencyBalance: null, fxStatus: FxStatus.MISSING });
    } });
    const expected = [[1000, 1000 * rate], [980, 980 * rate], [980, 980 * rate]];
    expect(await balances()).toEqual(expected);
    expect((await stored()).fxStatus).toBe(FxStatus.EXACT);

    // Without a balance from the bank, the next run works out the same one.
    await run(null, [OLD, NEW]);
    expect(await balances()).toEqual(expected);
  });

  it.each(CASES)('counts the edit in the balance worked out when the bank gave none: $currency, $moment', async ({ currency, moment, rate }) => {
    const { balances, edit, run, settled } = await setup(currency);
    await settled();
    await run(null, [OLD, NEW], { [moment]: () => edit(-15) });
    expect(await balances()).toEqual([[995, 995 * rate], [975, 975 * rate], [975, 975 * rate]]);
  });

  it('leaves the balance another run has read from the bank since', async () => {
    const { account, balances, run, settled, stored } = await setup('EUR');
    await settled();
    await run(980, [OLD, NEW], { whileFetching: async () => {
      const readLater = new Date((await stored()).refreshedAt!.getTime() + 1);
      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { appuserCurrencyBalance: 900, balance: 900, refreshedAt: readLater });
    } });
    expect(await balances()).toEqual([[920, 920], [900, 900], [900, 900]]);
  });

  it('keeps an edit of an account the bank did not list in this run', async () => {
    const { edit, row, run, settled, stored } = await setup('EUR');
    await settled();
    await run(500, [OLD], { listed: 'acc-other', whileFetching: () => edit(-12) });
    expect(await stored()).toMatchObject({ appuserCurrencyBalance: 998, balance: 998 });
    expect((await row(OLD.id)).balance).toBe(998);
  });

  it('converts the balance the bank gave at the rate of now', async () => {
    const { currency, em, household, row, run, settled, stored, write } = await setup('USD');
    await settled();
    await run(980, [OLD, NEW], { whileFetching: async () => {
      em.create(ExchangeRate, { date: new Date(), fromCurrency: currency, rate: 0.6, toCurrency: household.currency }, { partial: true });
      await em.flush();
      await write({ appuserCurrencyBalance: 588 });
    } });
    expect(await stored()).toMatchObject({ appuserCurrencyBalance: 588, balance: 980, fxStatus: FxStatus.EXACT });
    expect(await row(NEW.id)).toMatchObject({ appuserCurrencyBalance: 588, balance: 980 });
  });

  it('stores no converted balance when the rate is not known any more', async () => {
    const { currency, run, settled, stored } = await setup('USD');
    await settled();
    await run(980, [OLD, NEW], { whileFetching: () => db.em().nativeDelete(ExchangeRate, { fromCurrency: currency }) });
    expect(await stored()).toMatchObject({ appuserCurrencyBalance: null, balance: 980, fxStatus: FxStatus.MISSING });
  });

  it('takes the place of a balance another run worked out meanwhile', async () => {
    const { balances, run, settled, stored, write } = await setup('EUR');
    await settled();
    await run(980, [OLD, NEW], { whileFetching: () => write({ appuserCurrencyBalance: 970, balance: 970, balanceDerivedAt: new Date() }) });
    expect(await balances()).toEqual([[1000, 1000], [980, 980], [980, 980]]);
    expect((await stored()).balanceDerivedAt).toBeNull();
  });

  it.each([['detached from', undefined], ['detached from', '2026-05-31'], ['moved off', undefined], ['moved off', '2026-05-31']])('leaves the balance of an account %s the connection meanwhile (legacy history through %s)', async (change, historyThrough) => {
    const { balances, em, household, run, settled, write } = await setup('EUR', historyThrough);
    await settled();
    await run(980, [OLD, NEW], { whileFetching: async () => {
      const other = em.create(BankConnection, { appuserKey: household.appuser, bankConnectionKey: 9001, externalId: 'other-session', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
      await em.flush();
      const connections = change === 'moved off' ? { bankConnectionKey: other } : { bankConnectionKey: null, enableBankingConnectionKey: null };
      await write({ appuserCurrencyBalance: 500, balance: 500, ...connections });
    } });
    expect(await balances()).toEqual([[520, 520], [500, 500], [500, 500]]);
  });

  it.each(['detached from', 'moved off'])('ends the rows of an account %s the connection meanwhile on the balance it holds, when the bank gave none', async (change) => {
    const { balances, em, household, run, settled, stored, write } = await setup('EUR');
    await settled();
    await run(null, [OLD, NEW], { whileFetching: async () => {
      const other = em.create(BankConnection, { appuserKey: household.appuser, bankConnectionKey: 9002, externalId: 'other-session', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
      await em.flush();
      const connections = change === 'moved off' ? { bankConnectionKey: other } : { bankConnectionKey: null, enableBankingConnectionKey: null };
      await write({ appuserCurrencyBalance: 500, balance: 500, openingBalance: 1000, ...connections });
    } });
    expect(await balances()).toEqual([[520, 520], [500, 500], [500, 500]]);
    expect((await stored()).balanceDerivedAt).toBeNull();
  });
});
