import { type RawBuilder, sql } from 'kysely';

import { visibleAccountSql } from '@service/account/account-visibility-sql';

/**
 * SQL: a member's export, or a rule already in the household, may name the merchant aliased `alias`,
 * for `viewerAppuserKey` in household `tenantKey`.
 *
 * The household's own merchant, unless the household knows it only from private accounts the member
 * cannot see. Another household's merchant is never one. Unlike the merchant list
 * (`findMerchantsNotListed` in `merchant-visibility.ts`), it does not look at whether an account was
 * deleted: the learned categories and rules in the export still name the merchants of deleted
 * accounts, and a restore needs them. Raw SQL for queries that bypass the tenant filter, free of the
 * app and the ORM because the export runs in the worker; `deleted_at` on the merchant is the
 * caller's. `alias` is a code literal, never input.
 */
export function usableMerchantSql(alias: string, tenantKey: number, viewerAppuserKey: number): RawBuilder<boolean> {
  const merchantKey = sql.ref(`${alias}.transaction_merchant_key`);
  const merchantTenant = sql.ref(`${alias}.tenant_key`);
  const usedBy = (visibleOnly: boolean) => sql`exists (
    select 1 from "transaction" usable_t left join account usable_a on usable_a.account_key = usable_t.account_key
    where usable_t.tenant_key = ${tenantKey} and usable_t.deleted_at is null and usable_t.transaction_merchant_key = ${merchantKey}
    ${visibleOnly ? sql`and coalesce(${sql.raw(visibleAccountSql('usable_a', viewerAppuserKey))}, true)` : sql``})`;
  return sql<boolean>`(${merchantTenant} = ${tenantKey} and (${usedBy(true)} or not ${usedBy(false)}))`;
}
