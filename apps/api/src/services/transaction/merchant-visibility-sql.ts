import { type Kysely, type RawBuilder, sql } from 'kysely';

import type { SqlDatabase } from '@app/database/sql';
import { visibleAccountSql } from '@service/account/account-visibility-sql';

/*
 * Which merchants a member may use, as SQL. Kept free of the app and the ORM so the export, which
 * runs in the worker, can use it; `merchant-visibility.ts` re-exports it.
 */

/**
 * SQL: the merchant aliased `alias` is one `viewerAppuserKey` may use in household `tenantKey`.
 *
 * - The household's own merchant, unless the household knows it only from another member's
 *   private accounts (the carve-out of `findMerchantsSeenOnlyOnOthersPrivateAccounts` in `merchant-visibility.ts`).
 * - A merchant with no household (bank sync and imports create those, and every household's
 *   rows may point at one) only when a transaction of this household that the viewer can see
 *   uses it. Its name may be another household's payee, often a person's name, so knowing its
 *   key is not enough.
 *
 * Anything else, another household's merchant included, is not usable. Raw SQL for queries that
 * bypass the tenant filter; `deleted_at` on the merchant is the caller's. `alias` is a code
 * literal, never input.
 */
export function usableMerchantSql(alias: string, tenantKey: number, viewerAppuserKey: number): RawBuilder<boolean> {
  const merchantKey = sql.ref(`${alias}.transaction_merchant_key`);
  const merchantTenant = sql.ref(`${alias}.tenant_key`);
  const usedBy = (visibleOnly: boolean) => sql`exists (
    select 1 from "transaction" usable_t left join account usable_a on usable_a.account_key = usable_t.account_key
    where usable_t.tenant_key = ${tenantKey} and usable_t.deleted_at is null and usable_t.transaction_merchant_key = ${merchantKey}
    ${visibleOnly ? sql`and coalesce(${sql.raw(visibleAccountSql('usable_a', viewerAppuserKey))}, true)` : sql``})`;
  return sql<boolean>`((${merchantTenant} = ${tenantKey} and (${usedBy(true)} or not ${usedBy(false)})) or (${merchantTenant} is null and ${usedBy(true)}))`;
}

/** Whether the live merchant `merchantKey` is usable by the viewer ({@link usableMerchantSql}). */
export async function isMerchantUsable(db: Kysely<SqlDatabase>, tenantKey: number, viewerAppuserKey: number, merchantKey: number): Promise<boolean> {
  const { rows } = await sql<{ usable: boolean }>`
    select 1 as usable from transaction_merchant m
    where m.transaction_merchant_key = ${merchantKey} and m.deleted_at is null and ${usableMerchantSql('m', tenantKey, viewerAppuserKey)}`.execute(db);
  return rows.length > 0;
}

/** Which of the live merchants `merchantKeys` the viewer may use ({@link usableMerchantSql}). */
export async function usableMerchantKeys(db: Kysely<SqlDatabase>, tenantKey: number, viewerAppuserKey: number, merchantKeys: readonly number[]): Promise<Set<number>> {
  if (merchantKeys.length === 0) return new Set();
  const { rows } = await sql<{ transaction_merchant_key: number }>`
    select m.transaction_merchant_key from transaction_merchant m
    where m.transaction_merchant_key = any(${[...new Set(merchantKeys)]}) and m.deleted_at is null
      and (m.tenant_key = ${tenantKey} or m.tenant_key is null) and ${usableMerchantSql('m', tenantKey, viewerAppuserKey)}`.execute(db);
  return new Set(rows.map((row) => row.transaction_merchant_key));
}
