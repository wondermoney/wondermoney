import { DI } from '@app/app';
import { onLiveAccountCond, transactionTenantCond } from '@app/database/filters/tenant-filter';
import { Transaction } from '@entity/Transaction';

/**
 * The household's merchants a member is not shown: the merchant list leaves them out, and the routes
 * that take one merchant's key answer as for a key that does not exist ({@link isMerchantListed}).
 *
 * They are those with transactions, none of which the member can see on a live account or on no
 * account. So a merchant known only from deleted accounts, from other members' private ones, or from
 * a mix of both. A merchant with no transaction at all is not one of them. With `merchantKey`, only
 * that merchant is looked at. The export has its own rule (`usableMerchantSql`).
 *
 * QueryBuilder applies no filter by itself, so both sides carry the household explicitly. Hidden
 * transactions count: hiding one does not take its merchant out of the list.
 */
export async function findMerchantsNotListed(tenantKey: number, viewerAppuserKey: number, merchantKey?: number): Promise<number[]> {
  const withMerchant = { deletedAt: null, transactionMerchantKey: merchantKey === undefined ? { $ne: null } : { transactionMerchantKey: merchantKey } };
  // Distinct, because Postgres hashes a NOT IN subquery only when it expects it to fit in memory. One
  // row per transaction does not in a large household, and it then scans the subquery for every row.
  const listed = DI.em.createQueryBuilder(Transaction, 'listed')
    .select('transactionMerchantKey').distinct()
    .where({ $and: [transactionTenantCond({ appuserKey: viewerAppuserKey, tenantKey }), onLiveAccountCond(), withMerchant] });
  const rows = await DI.em.createQueryBuilder(Transaction, 'used')
    .select('transactionMerchantKey').distinct()
    .where({ $and: [{ tenantKey: { tenantKey } }, withMerchant, { transactionMerchantKey: { $nin: listed } }] })
    .execute<{ transactionMerchantKey: number }[]>('all');
  return rows.map((row) => row.transactionMerchantKey);
}

/**
 * Whether the merchant list shows merchant `merchantKey` to the member. That the merchant is the
 * household's own and not deleted is the caller's to check.
 */
export async function isMerchantListed(tenantKey: number, viewerAppuserKey: number, merchantKey: number): Promise<boolean> {
  return (await findMerchantsNotListed(tenantKey, viewerAppuserKey, merchantKey)).length === 0;
}
