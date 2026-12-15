import type { EntityManager, ObjectQuery, Rel } from '@mikro-orm/core';

import { Category } from '@entity/Category';
import type { Tenant } from '@entity/Tenant';

/**
 * The live category with this key that a member of `tenant` may put on a transaction: one of the
 * household's own categories (shared by every member, whoever created it) or a global
 * system category. Soft-deleted categories are never assignable.
 */
export function findAssignableCategory(em: EntityManager, tenant: number | Rel<Tenant>, categoryKey: number): Promise<Category | null> {
  return em.findOne(Category, { ...assignableCategoryWhere(tenant), categoryKey });
}

/**
 * The condition {@link findAssignableCategory} applies, for callers that query through their own
 * entity manager shape (learned categorization). With no household it fails closed to the system
 * categories: an absent tenant key would otherwise become `tenant_key IS NULL` and match the
 * non-system categories that belong to no household, which nobody may use.
 */
export function assignableCategoryWhere(tenant: null | number | Rel<Tenant> | undefined): ObjectQuery<Category> {
  const system = { isSystemCategory: true, tenantKey: null };
  if (tenant == null) return { $or: [system], deletedAt: undefined };
  const tenantKey = typeof tenant === 'number' ? { tenantKey: tenant } : tenant;
  return { $or: [{ isSystemCategory: false, tenantKey }, system], deletedAt: undefined };
}
