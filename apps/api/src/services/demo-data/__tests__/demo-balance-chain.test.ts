import { RequestContext } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { balanceChainBreaks } from '@app/__tests__/__helpers__/balance-chain-breaks';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { updateTransaction } from '@app/controller/account/transactions';
import { DI } from '@app/database/di';
import { demoAccounts } from '@app/database/seeders/demo/demo-fixtures';
import { ReferenceDataSeeder } from '@app/database/seeders/ReferenceDataSeeder';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Tenant } from '@entity/Tenant';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionStatus } from '@entity/TransactionStatus';
import { TransactionType } from '@entity/TransactionType';
import { backfillAccountOpeningBalances } from '@service/account/account-opening-balance.service';
import { DemoDataRefreshService } from '@service/demo-data/demo-data-refresh.service';
import { type DemoAuthUserPort, seedDemoHousehold } from '@service/demo-data/demo-household-seed.service';
import { transactionCreationService } from '@service/transaction/transaction-creation.service';

const AS_OF = new Date('2026-11-12T00:00:00.000Z');
const LATER = new Date('2026-11-20T00:00:00.000Z');
const auth: DemoAuthUserPort = { ensureUser: () => Promise.resolve({ created: false, id: 'demo-auth' }) };

describe('the demo household\'s balances', () => {
  const db = useTestDatabase();

  const accountOf = (em: EntityManager, tenantKey: number, accountId: string) =>
    em.findOneOrFail(Account, { accountId, tenantKey: { tenantKey } });

  // Loading the reference data takes a while, so one test walks the whole story.
  it('follow the app\'s balance chain after a seed and a daily refresh, so an edit moves a balance by exactly its change', async () => {
    await new ReferenceDataSeeder().run(db.em(), {});
    await db.em().flush();
    const { appuserKey, tenantKey } = await seedDemoHousehold({ asOfDate: AS_OF, auth, em: db.em() });
    expect(await balanceChainBreaks(db.em(), tenantKey)).toEqual([]);

    // What a long-lived demo holds beside the fixtures, on the current account: two rows at the same
    // instant, a hidden one, rows that moved no money, and one no rate has converted yet.
    const em = db.em();
    const current = await accountOf(em, tenantKey, demoAccounts.current.accountId);
    const owner = await em.findOneOrFail(Appuser, { appuserKey }, { populate: ['currencyKey'] });
    const [booked, pending] = await Promise.all(['BOOKED', 'PENDING'].map((name) => em.findOneOrFail(TransactionStatus, { name })));
    const payment = await em.findOneOrFail(TransactionType, { name: 'PAYMENT' });
    const usd = await em.findOneOrFail(Currency, { code: 'USD' });
    const add = (key: string, amount: number, extra: Record<string, unknown> = {}) => em.create(Transaction, {
      accountKey: current, appuserCurrencyKey: owner.currencyKey, appuserKey: owner, appuserSettlementAmount: amount, externalTransactionId: key,
      settlementAmount: amount, settlementCurrencyKey: current.currencyKey, tenantKey: current.tenantKey, transactionDate: new Date('2026-11-05T00:00:00.000Z'),
      transactionStatusKey: booked, transactionTypeKey: payment, ...extra,
    }, { partial: true });
    // Entered in the reverse of their ids' order.
    add('Z-FIRST', -10.1);
    await em.flush();
    add('A-SECOND', -20.2);
    add('HIDDEN', -30.3, { hidden: true });
    add('PENDING', -4000, { transactionStatusKey: pending });
    add('DELETED', -5000, { deletedAt: new Date('2026-11-06T00:00:00.000Z') });
    add('NOT-CONVERTED', -6000, { appuserSettlementAmount: null, fxStatus: FxStatus.MISSING, settlementCurrencyKey: usd, settlementExchangeRate: 0 });
    // The opening balance an older refresh left behind, as `migrate.ts` read it off its first row.
    current.openingBalance = -5092.72;
    await em.flush();
    const before = current.balance;

    await new DemoDataRefreshService({ em: db.em() }).refresh({ asOfDate: LATER });

    // The refresh keeps what each account holds, and rebuilds the history under it.
    expect((await accountOf(db.em(), tenantKey, demoAccounts.current.accountId)).balance).toBe(before);
    expect((await accountOf(db.em(), tenantKey, demoAccounts.usd.accountId)).balance).toBe(demoAccounts.usd.balance);
    const unconverted = await db.em().findOneOrFail(Transaction, { externalTransactionId: 'NOT-CONVERTED' });
    expect(unconverted.settlementAmount).toBe(-6000);
    const breaks = await balanceChainBreaks(db.em(), tenantKey);
    // Only the row without a rate adds nothing, though it states an amount.
    expect(breaks.filter((found) => found.row.split(' ')[0] !== String(unconverted.transactionKey))).toEqual([]);
    const pendingRow = await db.em().findOneOrFail(Transaction, { externalTransactionId: 'PENDING' });
    expect(pendingRow.balance ?? null).toBeNull();

    // Every account has an opening balance once the API has started again.
    await backfillAccountOpeningBalances(db.em());

    const balance = async () => (await accountOf(db.em(), tenantKey, demoAccounts.current.accountId)).balance;
    const start = (await balance()) ?? 0;
    const created = await RequestContext.create(DI.em, () => transactionCreationService.createTransaction({
      accountId: current.accountKey, appuserKey, enteredByHand: true, settlementAmount: 42.35, settlementCurrencyId: current.currencyKey.currencyKey,
      transactionDate: new Date('2026-11-01T00:00:00.000Z'), transactionMerchantName: 'Padaria', transactionTypeId: payment.transactionTypeKey,
    }));
    expect(await balance()).toBeCloseTo(start - 42.35, 4);

    await RequestContext.create(DI.em, async () => {
      const user = await DI.em.findOneOrFail(Appuser, { appuserKey }, { populate: ['currencyKey'] });
      const tenant = await DI.em.findOneOrFail(Tenant, { tenantKey });
      const next = vi.fn();
      const req = { body: { updatedAmount: -30.35 }, householdRole: HouseholdRole.OWNER, params: { transactionId: String(created.transactionKey) }, query: {}, tenant, user };
      await updateTransaction(req as unknown as Request, { json: vi.fn() } as unknown as Response, next as NextFunction);
      expect(next).not.toHaveBeenCalled();
    });
    expect(await balance()).toBeCloseTo(start - 30.35, 4);
  }, 300_000);

  it('come out right over a month change from the balances an older version numbered in its own order', async () => {
    await new ReferenceDataSeeder().run(db.em(), {});
    await db.em().flush();
    const { tenantKey } = await seedDemoHousehold({ asOfDate: new Date('2026-11-29T00:00:00.000Z'), auth, em: db.em() });
    const held = async () => (await db.em().find(Account, { tenantKey: { tenantKey } }, { orderBy: { accountKey: 'asc' } })).map((account) => [account.accountId, account.balance, account.appuserCurrencyBalance]);
    const before = await held();

    // Numbered by id before date, and an opening balance read off the oldest row, as they were stored.
    const connection = db.em().getConnection();
    await connection.execute(
      `update "transaction" t set balance = old.balance, appuser_currency_balance = old.appuser_balance
         from (select t.transaction_key,
                      a.balance - sum(t.settlement_amount) over (partition by t.account_key) + sum(t.settlement_amount) over w as balance,
                      a.appuser_currency_balance - sum(t.appuser_settlement_amount) over (partition by t.account_key) + sum(t.appuser_settlement_amount) over w as appuser_balance
                 from "transaction" t join account a on a.account_key = t.account_key where a.tenant_key = ?
               window w as (partition by t.account_key order by t.external_transaction_id, t.transaction_date rows unbounded preceding)) old
        where old.transaction_key = t.transaction_key`,
      [tenantKey],
    );
    await connection.execute('update account set opening_balance = null where tenant_key = ?', [tenantKey]);
    await backfillAccountOpeningBalances(db.em());
    expect(await balanceChainBreaks(db.em(), tenantKey)).not.toEqual([]);

    for (const night of ['2026-11-30', '2026-12-01']) {
      await new DemoDataRefreshService({ em: db.em() }).refresh({ asOfDate: new Date(`${night}T00:00:00.000Z`) });
      expect(await balanceChainBreaks(db.em(), tenantKey)).toEqual([]);
      expect(await held()).toEqual(before);
    }
  }, 300_000);

  it('never take a dollar for a euro while a dollar row waits for its rate', async () => {
    await new ReferenceDataSeeder().run(db.em(), {});
    await db.em().flush();
    const { appuserKey, tenantKey } = await seedDemoHousehold({ asOfDate: AS_OF, auth, em: db.em() });
    const em = db.em();
    const dollars = await accountOf(em, tenantKey, demoAccounts.usd.accountId);
    const euros = dollars.appuserCurrencyBalance;
    expect(euros).toBe(785.2948);
    const owner = await em.findOneOrFail(Appuser, { appuserKey }, { populate: ['currencyKey'] });
    em.create(Transaction, {
      accountKey: dollars, appuserCurrencyKey: owner.currencyKey, appuserKey: owner, appuserSettlementAmount: null, externalTransactionId: 'NO-RATE', fxStatus: FxStatus.MISSING,
      settlementAmount: -10, settlementCurrencyKey: dollars.currencyKey, tenantKey: dollars.tenantKey, transactionDate: new Date('2026-11-05T00:00:00.000Z'),
      transactionStatusKey: await em.findOneOrFail(TransactionStatus, { name: 'BOOKED' }), transactionTypeKey: await em.findOneOrFail(TransactionType, { name: 'PAYMENT' }),
    }, { partial: true });
    await em.flush();
    const refresh = (day: number) => new DemoDataRefreshService({ em: db.em() }).refresh({ asOfDate: new Date(Date.UTC(2026, 10, day)) });
    const purchase = async () => (await db.em().findOneOrFail(Transaction, { externalTransactionId: 'DEMO-BANK-TXN-USD-CARD-00' })).appuserSettlementAmount;

    // The euro balance is unknown while the row is, and says so; the other amounts keep their rate.
    for (const day of [13, 14]) {
      await refresh(day);
      expect(await accountOf(db.em(), tenantKey, demoAccounts.usd.accountId)).toMatchObject({ appuserCurrencyBalance: null, balance: 835.42, fxStatus: FxStatus.MISSING });
      expect(await purchase()).toBe(-42.3);
    }

    // The rate arrives.
    await db.em().nativeUpdate(Transaction, { externalTransactionId: 'NO-RATE' }, { appuserCurrencyExchangeRate: 0.94, appuserSettlementAmount: -9.4, fxStatus: FxStatus.EXACT });
    await refresh(15);
    expect(await accountOf(db.em(), tenantKey, demoAccounts.usd.accountId)).toMatchObject({ appuserCurrencyBalance: euros, balance: 835.42, fxStatus: FxStatus.PROVISIONAL });
    expect(await purchase()).toBe(-42.3);
    expect(await balanceChainBreaks(db.em(), tenantKey)).toEqual([]);

    // With no rate used before, the latest stored one converts.
    await db.em().getConnection().execute('update "transaction" set appuser_currency_exchange_rate = null where account_key = ?', [dollars.accountKey]);
    await db.em().nativeUpdate(Account, { accountKey: dollars.accountKey }, { appuserCurrencyBalance: null, fxStatus: FxStatus.MISSING });
    const rates = db.em();
    const [fromCurrency, toCurrency] = [await rates.findOneOrFail(Currency, { code: 'USD' }), await rates.findOneOrFail(Currency, { code: 'EUR' })];
    await rates.nativeDelete(ExchangeRate, { fromCurrency, toCurrency });
    rates.create(ExchangeRate, { date: new Date('2026-11-14T00:00:00.000Z'), fromCurrency, rate: 0.9, toCurrency }, { partial: true });
    // The sample dollar portfolio needs a rate on each of its older days as well.
    rates.create(ExchangeRate, { date: new Date('2020-01-01T00:00:00.000Z'), fromCurrency, rate: 0.8, toCurrency }, { partial: true });
    await rates.flush();
    await refresh(16);
    expect(await purchase()).toBe(-40.5);
    expect((await accountOf(db.em(), tenantKey, demoAccounts.usd.accountId)).appuserCurrencyBalance).toBe(751.878);
  }, 300_000);
});
