import type { EntityManager } from '@mikro-orm/core';

import { TransactionMerchant } from '@entity/TransactionMerchant';

import { normalizeMerchantName } from './merchant-normalization';

/**
 * The household's own live merchant named `name` (by its normalized name: case, accents and
 * spacing aside), created when it has none. Never a merchant of another household, nor one with no
 * household: those names can be another household's payees.
 *
 * Bank sync, statement imports, transactions entered by hand and rules call it, often inside a
 * transaction, so a second writer that inserts the same name first must not abort it. The insert
 * skips on the household's unique name (`transaction_merchant_tenant_key_normalized_name_active_uq`)
 * and reads the winner's row instead. A raw insert, not a flush, so a refused insert never lingers
 * in the unit of work. Null for a name with nothing left once normalized (spaces or combining marks
 * only): no merchant, and the row is stored without one.
 */
export async function findOrCreateHouseholdMerchant(em: EntityManager, tenantKey: number, name: string): Promise<null | TransactionMerchant> {
  const { displayName, normalizedName } = merchantNamesOf(name);
  if (!normalizedName) return null;
  const existing = await findHouseholdMerchant(em, tenantKey, normalizedName);
  if (existing) return existing;
  // On the entity manager's connection, inside its transaction when it is in one.
  await insertMerchant(em, tenantKey, displayName, normalizedName);
  const merchant = await findHouseholdMerchant(em, tenantKey, normalizedName);
  if (!merchant) throw new Error('The household merchant was neither found nor created');
  return merchant;
}

/** A merchant's name as it is stored, and as it is compared: empty when nothing is left of it once normalized. */
export function merchantNamesOf(name: string): { displayName: string; normalizedName: string } {
  const displayName = name.trim().replace(/\s+/g, ' ').slice(0, 255);
  return { displayName, normalizedName: normalizeMerchantName(displayName) };
}

/** The household's live merchants of these names, by normalized name (as `findOrCreateHouseholdMerchant` finds each), in one query. */
export async function findHouseholdMerchants(em: EntityManager, tenantKey: number, names: readonly string[]): Promise<Map<string, TransactionMerchant>> {
  const normalizedNames = [...new Set(names.map((name) => merchantNamesOf(name).normalizedName).filter(Boolean))];
  if (normalizedNames.length === 0) return new Map();
  const merchants = await em.find(TransactionMerchant, { deletedAt: null, normalizedName: { $in: normalizedNames }, tenantKey: { tenantKey } }, { filters: false, orderBy: { transactionMerchantKey: 'DESC' } });
  // The oldest of a name last, so it is the one kept.
  return new Map(merchants.flatMap((merchant) => (merchant.normalizedName ? [[merchant.normalizedName, merchant] as const] : [])));
}

/** `findOrCreateHouseholdMerchant` for several names the household has no merchant of, created in the order given. Not inside a database transaction: it would hold each new name. */
export async function createHouseholdMerchants(em: EntityManager, tenantKey: number, names: readonly string[]): Promise<Map<string, TransactionMerchant>> {
  const missing = new Map<string, string>();
  for (const { displayName, normalizedName } of names.map(merchantNamesOf)) if (normalizedName && !missing.has(normalizedName)) missing.set(normalizedName, displayName);
  if (missing.size === 0) return new Map();
  // One name per statement: a writer that adds several at once waits for one name while holding another.
  for (const [normalizedName, displayName] of missing) await insertMerchant(em, tenantKey, displayName, normalizedName);
  return findHouseholdMerchants(em, tenantKey, [...missing.values()]);
}

function findHouseholdMerchant(em: EntityManager, tenantKey: number, normalizedName: string): Promise<null | TransactionMerchant> {
  return em.findOne(TransactionMerchant, { deletedAt: null, normalizedName, tenantKey: { tenantKey } }, { filters: false, orderBy: { transactionMerchantKey: 'ASC' } });
}

function insertMerchant(em: EntityManager, tenantKey: number, displayName: string, normalizedName: string): Promise<unknown> {
  return em.getConnection().execute(
    `insert into "transaction_merchant" ("created_at", "updated_at", "name", "normalized_name", "tenant_key")
     values (now(), now(), ?, ?, ?)
     on conflict ("tenant_key", "normalized_name") where "deleted_at" is null and "tenant_key" is not null and "normalized_name" is not null
     do nothing`,
    [displayName, normalizedName, tenantKey],
    'all',
    em.getTransactionContext(),
  );
}
