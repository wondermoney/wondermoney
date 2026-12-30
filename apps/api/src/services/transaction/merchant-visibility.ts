import { sql } from 'kysely';

import { DI } from '@app/app';
import { onLiveAccountCond, transactionTenantCond } from '@app/database/filters/tenant-filter';
import { sqlQuery } from '@app/database/sql';
import { Transaction } from '@entity/Transaction';
import { visibleAccountSql } from '@service/account/account-visibility-sql';

export { isMerchantUsable, usableMerchantKeys, usableMerchantSql } from './merchant-visibility-sql';

/**
 * `merchantKey`, when the household knows it only from transactions on another member's private
 * accounts; empty otherwise.
 *
 * Merchants are a household-wide list, but a merchant that appears nowhere except on a private
 * account is part of that account's transactions (the privacy carve-out), so the other member
 * must not see it. A transaction is visible on exactly the terms of the Transaction tenant filter:
 * no account, a shared account, or the viewer's own account. Raw SQL, so it carries the tenant
 * predicate itself. The merchant list has its own rule ({@link findMerchantsNotListed}).
 */
export async function findMerchantsSeenOnlyOnOthersPrivateAccounts(tenantKey: number, viewerAppuserKey: number, merchantKey: number): Promise<number[]> {
  const rows = await sqlQuery(DI.em)
    .selectFrom('transaction as t')
    .leftJoin('account as a', 'a.account_key', 't.account_key')
    .select('t.transaction_merchant_key as merchantKey')
    .where('t.tenant_key', '=', tenantKey)
    .where('t.deleted_at', 'is', null)
    .where('t.transaction_merchant_key', '=', merchantKey)
    .groupBy('t.transaction_merchant_key')
    .having(sql<boolean>`bool_and(coalesce(not ${sql.raw(visibleAccountSql('a', viewerAppuserKey))}, false))`)
    .execute();
  return rows.map((row) => row.merchantKey as number);
}

/**
 * The household's merchants to leave out of the merchant list for a member: those with
 * transactions, none of which the member can see on a live account or on no account. So a merchant
 * known only from deleted accounts, from other members' private ones, or from a mix of both. A
 * merchant with no transaction at all is not one of them.
 *
 * QueryBuilder applies no filter by itself, so both sides carry the household explicitly. Hidden
 * transactions count: hiding one does not take its merchant out of the list.
 */
export async function findMerchantsNotListed(tenantKey: number, viewerAppuserKey: number): Promise<number[]> {
  // Distinct, because Postgres hashes a NOT IN subquery only when it expects it to fit in memory. One
  // row per transaction does not in a large household, and it then scans the subquery for every row.
  const listed = DI.em.createQueryBuilder(Transaction, 'listed')
    .select('transactionMerchantKey').distinct()
    .where({ $and: [transactionTenantCond({ appuserKey: viewerAppuserKey, tenantKey }), onLiveAccountCond(), { deletedAt: null, transactionMerchantKey: { $ne: null } }] });
  const rows = await DI.em.createQueryBuilder(Transaction, 'used')
    .select('transactionMerchantKey').distinct()
    .where({ $and: [{ deletedAt: null, tenantKey: { tenantKey } }, { transactionMerchantKey: { $ne: null } }, { transactionMerchantKey: { $nin: listed } }] })
    .execute<{ transactionMerchantKey: number }[]>('all');
  return rows.map((row) => row.transactionMerchantKey);
}
