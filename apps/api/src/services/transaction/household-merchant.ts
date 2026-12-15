import type { EntityManager } from '@mikro-orm/core';

import { TransactionMerchant } from '@entity/TransactionMerchant';

import { normalizeMerchantName } from './merchant-normalization';

/**
 * The household's own live merchant named `name` (by its normalized name: case, accents and
 * spacing aside), created when it has none. Never a merchant of another household, nor one with no
 * household: those names can be another household's payees.
 *
 * Bank sync and statement imports call it for every row, often inside a transaction, so a second
 * writer that inserts the same name first must not abort it. The insert skips on the household's
 * unique name (`transaction_merchant_tenant_key_normalized_name_active_uq`) and reads the winner's
 * row instead. A raw insert, not a flush, so a refused insert never lingers in the unit of work.
 * Null for a name with nothing left once normalized ({@link resolveHouseholdMerchant}).
 */
export async function findOrCreateHouseholdMerchant(em: EntityManager, tenantKey: number, name: string): Promise<null | TransactionMerchant> {
  return (await resolveHouseholdMerchant(em, tenantKey, name))?.merchant ?? null;
}

/**
 * {@link findOrCreateHouseholdMerchant}, saying whether this call created it. Null for a name with
 * nothing left once normalized (spaces or combining marks only): no merchant, and the row is
 * stored without one.
 */
export async function resolveHouseholdMerchant(em: EntityManager, tenantKey: number, name: string): Promise<null | { created: boolean; merchant: TransactionMerchant }> {
  const displayName = name.trim().replace(/\s+/g, ' ').slice(0, 255);
  const normalizedName = normalizeMerchantName(displayName);
  if (!normalizedName) return null;
  const existing = await findHouseholdMerchant(em, tenantKey, normalizedName);
  if (existing) return { created: false, merchant: existing };
  // On the entity manager's connection, inside its transaction when it is in one.
  const inserted: unknown = await em.getConnection().execute(
    `insert into "transaction_merchant" ("created_at", "updated_at", "name", "normalized_name", "tenant_key")
     values (now(), now(), ?, ?, ?)
     on conflict ("tenant_key", "normalized_name") where "deleted_at" is null and "tenant_key" is not null and "normalized_name" is not null
     do nothing
     returning "transaction_merchant_key"`,
    [displayName, normalizedName, tenantKey],
    'all',
    em.getTransactionContext(),
  );
  const merchant = await findHouseholdMerchant(em, tenantKey, normalizedName);
  if (!merchant) throw new Error('The household merchant was neither found nor created');
  return { created: Array.isArray(inserted) && inserted.length > 0, merchant };
}

function findHouseholdMerchant(em: EntityManager, tenantKey: number, normalizedName: string): Promise<null | TransactionMerchant> {
  return em.findOne(TransactionMerchant, { deletedAt: null, normalizedName, tenantKey: { tenantKey } }, { filters: false, orderBy: { transactionMerchantKey: 'ASC' } });
}
