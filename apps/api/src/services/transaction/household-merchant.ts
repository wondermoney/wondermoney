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
 */
export async function findOrCreateHouseholdMerchant(em: EntityManager, tenantKey: number, name: string): Promise<TransactionMerchant> {
  const displayName = name.trim().replace(/\s+/g, ' ').slice(0, 255);
  const normalizedName = normalizeMerchantName(displayName);
  if (!normalizedName) throw new Error('A merchant needs a name');
  const existing = await findHouseholdMerchant(em, tenantKey, normalizedName);
  if (existing) return existing;
  // On the entity manager's connection, inside its transaction when it is in one.
  await em.getConnection().execute(
    `insert into "transaction_merchant" ("created_at", "updated_at", "name", "normalized_name", "tenant_key")
     values (now(), now(), ?, ?, ?)
     on conflict ("tenant_key", "normalized_name") where "deleted_at" is null and "tenant_key" is not null and "normalized_name" is not null
     do nothing`,
    [displayName, normalizedName, tenantKey],
    'run',
    em.getTransactionContext(),
  );
  const created = await findHouseholdMerchant(em, tenantKey, normalizedName);
  if (!created) throw new Error('The household merchant was neither found nor created');
  return created;
}

function findHouseholdMerchant(em: EntityManager, tenantKey: number, normalizedName: string): Promise<null | TransactionMerchant> {
  return em.findOne(TransactionMerchant, { deletedAt: null, normalizedName, tenantKey: { tenantKey } }, { filters: false, orderBy: { transactionMerchantKey: 'ASC' } });
}
