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
});
