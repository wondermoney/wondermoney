import { describe, expect, it } from 'vitest';

import { addMerchant, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Transaction } from '@entity/Transaction';
import { TransactionMerchant } from '@entity/TransactionMerchant';

import { setTenantContext } from '../filters/tenant-filter';

/*
 * Merchants through the tenant filter: a member reads their own household's merchants only. Not
 * another household's, and not the merchants with no household that `split-shared-merchants`
 * retired, which stay as soft-deleted rows and which an older row may still name.
 */
describe('tenant filter on merchants', () => {
  const db = useTestDatabase();

  async function households() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const neighbour = await seedHousehold(em);
    const own = await addMerchant(em, owner, 'Talho');
    const theirs = await addMerchant(em, neighbour, 'Talho');
    const retired = em.create(TransactionMerchant, { deletedAt: new Date(), name: 'Talho', normalizedName: 'talho' }, { partial: true });
    await em.flush();
    const onRetired = await addTransaction(em, owner, { amount: -9, date: new Date(), merchant: retired, status: 'BOOKED' });
    return { neighbour, onRetired, own, owner, retired, theirs };
  }

  it("lists only the household's own merchants, deleted ones included, never another household's or one with no household", async () => {
    const { own, owner } = await households();
    const em = db.em();
    setTenantContext(em, { appuserKey: owner.appuser.appuserKey, tenantKey: owner.tenant.tenantKey });

    const listed = await em.find(TransactionMerchant, {}, { orderBy: { transactionMerchantKey: 'ASC' } });

    expect(listed.map((merchant) => merchant.transactionMerchantKey)).toEqual([own.transactionMerchantKey]);
  });

  it("finds neither another household's merchant nor a retired one with no household by key", async () => {
    const { owner, retired, theirs } = await households();
    const em = db.em();
    setTenantContext(em, { appuserKey: owner.appuser.appuserKey, tenantKey: owner.tenant.tenantKey });

    await expect(em.findOne(TransactionMerchant, { transactionMerchantKey: theirs.transactionMerchantKey })).resolves.toBeNull();
    await expect(em.findOne(TransactionMerchant, { transactionMerchantKey: retired.transactionMerchantKey })).resolves.toBeNull();
  });

  it('does not load a retired merchant with no household through a transaction that still names it', async () => {
    const { onRetired, owner } = await households();
    const em = db.em();
    setTenantContext(em, { appuserKey: owner.appuser.appuserKey, tenantKey: owner.tenant.tenantKey });

    const transaction = await em.findOneOrFail(Transaction, { transactionKey: onRetired.transactionKey }, { populate: ['transactionMerchantKey'] });

    expect(transaction.transactionMerchantKey ?? null).toBeNull();
  });
});
