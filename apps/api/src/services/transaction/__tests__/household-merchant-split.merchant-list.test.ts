import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import type { EntityManager } from '@mikro-orm/postgresql';

import { addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Transaction } from '@entity/Transaction';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import accountRoutes from '@route/account';
import { findOrCreateHouseholdMerchant } from '@service/transaction/household-merchant';
import { splitSharedMerchants } from '@service/transaction/household-merchant-split.service';

/*
 * After the split, a household lists only the merchants its live rows name. One whose only rows
 * naming a shared merchant are deleted gets a deleted copy: its rows still point at a row of their
 * own household, and the name stays out of its lists and searches until it is named again.
 */
describe('the merchant list after splitting shared merchants', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);
  const day = new Date('2026-11-02T00:00:00Z');

  async function sharedMerchant(em: EntityManager, name: string): Promise<TransactionMerchant> {
    const merchant = em.create(TransactionMerchant, { name }, { partial: true });
    await em.flush();
    return merchant;
  }

  const names = (body: { transactionMerchants: { name: string }[] }) => body.transactionMerchants.map((merchant) => merchant.name).sort();

  it('keeps a name only deleted rows used out of the household\'s list, and lists it where rows use it', async () => {
    const em = db.em();
    const shared = await sharedMerchant(em, 'Joana Silva');
    const deletedOnly = await seedHousehold(em);
    const using = await seedHousehold(em);
    const deletedRow = await addTransaction(em, deletedOnly, { amount: -20, date: day, merchant: shared, status: 'BOOKED' });
    deletedRow.deletedAt = new Date();
    await addTransaction(em, using, { amount: -20, date: day, merchant: shared, status: 'BOOKED' });
    await em.flush();

    const report = await splitSharedMerchants(db.em(), { apply: true });

    expect(report.households.map((household) => household.splits[0]?.action)).toEqual(['create_deleted', 'create']);
    const copy = await db.em().findOneOrFail(TransactionMerchant, { tenantKey: deletedOnly.tenant }, { filters: false });
    expect(copy.deletedAt).toBeInstanceOf(Date);
    expect((await db.em().findOneOrFail(Transaction, { transactionKey: deletedRow.transactionKey }, { filters: false })).transactionMerchantKey?.transactionMerchantKey).toBe(copy.transactionMerchantKey);
    expect(names((await http.as(deletedOnly.appuser).get('/v1/account/transaction-merchants')).body)).toEqual([]);
    expect(names((await http.as(deletedOnly.appuser).get('/v1/account/transaction-merchants?search=joana')).body)).toEqual([]);
    expect(names((await http.as(using.appuser).get('/v1/account/transaction-merchants')).body)).toEqual(['Joana Silva']);
  });

  it('gives the household a live merchant of that name when it names it again', async () => {
    const em = db.em();
    const shared = await sharedMerchant(em, 'Joana Silva');
    const household = await seedHousehold(em);
    const deletedRow = await addTransaction(em, household, { amount: -20, date: day, merchant: shared, status: 'BOOKED' });
    deletedRow.deletedAt = new Date();
    await em.flush();
    await splitSharedMerchants(db.em(), { apply: true });
    const copy = await db.em().findOneOrFail(TransactionMerchant, { tenantKey: household.tenant }, { filters: false });

    const again = await findOrCreateHouseholdMerchant(db.em(), household.tenant.tenantKey, 'JOANA SILVA');

    expect(again?.transactionMerchantKey).not.toBe(copy.transactionMerchantKey);
    expect(again?.deletedAt ?? null).toBeNull();
    expect(names((await http.as(household.appuser).get('/v1/account/transaction-merchants')).body)).toEqual(['JOANA SILVA']);
  });
});
