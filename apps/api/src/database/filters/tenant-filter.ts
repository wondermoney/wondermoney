import { type Dictionary, raw, RequestContext } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import { liveSplitLineSql } from '../../services/expense-group/expense-group-sql';

/**
 * Request-scoped tenant filter.
 *
 * A MikroORM global filter (default-enabled) that scopes "shared household"
 * entities to the current tenant, with a per-account privacy carve-out.
 *
 * STRATEGY: scope-when-present. The filter only restricts once a tenant context
 * has been stamped onto the EM via `setTenantContext` — which
 * `resolveTenantForRequest` does on every authed route. Non-request contexts
 * (workers, webhooks, CLI scripts, seeders) never set it, so the filter is a
 * no-op there and needs no per-site bypass. A fail-loud guard on authed data
 * routes (see `@middleware/tenant-scope`) turns a forgotten context into a crash
 * rather than a silent cross-member leak.
 *
 * `args: false` on each `@Filter` disables MikroORM's "no arguments provided"
 * check, so a query with no tenant context set does not throw — it passes
 * through (the `cond` returns `{}`).
 */
export const TENANT_FILTER = 'tenant';

export interface TenantContext {
  appuserKey: number;
  tenantKey: number;
}

type TenantFilterArgs = Partial<TenantContext>;

/** Stamp the tenant context onto a request-scoped EM so the filter engages. */
export function setTenantContext(em: EntityManager, ctx: TenantContext): void {
  em.setFilterParams(TENANT_FILTER, ctx);
}

/**
 * Run `fn` as `ctx.appuserKey` sees household `ctx.tenantKey`, outside a request (the worker): a
 * fresh fork of `em` with the tenant filter armed, made the request context, so code that reads
 * `DI.em` (the request-scoped services) gets the member's view too, as it would in the API. The
 * fork starts with an empty identity map, so no entity loaded unscoped before is reused.
 *
 * Refuses to run inside an open transaction: there MikroORM resolves the fork to the transaction's
 * own EntityManager, so the tenant context would arm that one, stay armed after `fn` returns, and
 * come with the transaction's identity map rather than an empty one.
 */
export function withTenantContext<T>(em: EntityManager, ctx: TenantContext, fn: (em: EntityManager) => Promise<T>): Promise<T> {
  if (em.isInTransaction()) throw new Error('withTenantContext cannot run inside a transaction');
  return RequestContext.create(em, () => {
    const scoped = RequestContext.getEntityManager() as EntityManager;
    setTenantContext(scoped, ctx);
    return fn(scoped);
  });
}

const hasTenant = (args?: TenantFilterArgs): args is TenantContext => args?.tenantKey != null;

/** tenantKey = current tenant. For NOT-NULL tenant entities with no privacy dimension. */
export const tenantScopedCond = (args?: TenantFilterArgs): Dictionary => (hasTenant(args) ? { tenantKey: args.tenantKey } : {});

/**
 * tenantKey = current tenant AND appuserKey = current member. For records only the member who made
 * them may see, not the rest of the household (a staged transaction import).
 */
export const ownerScopedCond = (args?: TenantFilterArgs): Dictionary => (hasTenant(args) ? { appuserKey: args.appuserKey, tenantKey: args.tenantKey } : {});

/**
 * Budget scope: tenant + personal carve-out. A household budget (`ownerAppuserKey` null) is shared
 * with the whole household; a personal budget is visible to its owner only, never to the other
 * members, the household's owner and admins included.
 */
export const budgetTenantCond = (args?: TenantFilterArgs): Dictionary =>
  hasTenant(args)
    ? { $and: [{ tenantKey: args.tenantKey }, { $or: [{ ownerAppuserKey: null }, { ownerAppuserKey: args.appuserKey }] }] }
    : {};

/** tenantKey = current tenant OR NULL — NULL-tenant rows are global/system and shared across tenants. */
export const tenantOrGlobalCond = (args?: TenantFilterArgs): Dictionary =>
  hasTenant(args) ? { $or: [{ tenantKey: args.tenantKey }, { tenantKey: null }] } : {};

/**
 * Who may see an account, as a condition on the account: it is shared with the household
 * (`isPrivate = false`), or the member owns it, or it is private and shared with them by a live
 * `AccountShare` (a soft-deleted row grants nothing). The same rule as `visibleAccountSql`
 * (`services/account/account-visibility-sql.ts`), which the hand-written SQL paths use.
 */
export const visibleAccountCond = (appuserKey: number): Dictionary => ({
  $or: [{ isPrivate: false }, { accountOwnerAppuserKey: appuserKey }, { shares: { $some: { appuserKey, deletedAt: null } } }],
});

/**
 * Transaction scope: tenant + privacy carve-out via the linked account. A transaction on a
 * private account is visible only to the members who see that account (its owner and the members
 * it is shared with); account-less transactions are tenant-scoped only.
 */
export const transactionTenantCond = (args?: TenantFilterArgs): Dictionary =>
  hasTenant(args)
    ? { $and: [{ tenantKey: args.tenantKey }, { $or: [{ accountKey: null }, { accountKey: visibleAccountCond(args.appuserKey) }] }] }
    : {};

/** Account scope + per-account privacy carve-out: a private account is visible only to its owner and the members it is shared with. */
export const accountTenantCond = (args?: TenantFilterArgs): Dictionary =>
  hasTenant(args) ? { $and: [{ tenantKey: args.tenantKey }, visibleAccountCond(args.appuserKey)] } : {};

/** Manual asset scope + privacy carve-out: a private asset is visible only to its owner. */
export const manualAssetTenantCond = (args?: TenantFilterArgs): Dictionary =>
  hasTenant(args)
    ? { $and: [{ tenantKey: args.tenantKey }, { $or: [{ isPrivate: false }, { ownerAppuserKey: args.appuserKey }] }] }
    : {};

/** A valuation follows its asset: one on a private asset is visible only to that asset's owner. */
export const manualAssetValuationTenantCond = (args?: TenantFilterArgs): Dictionary =>
  hasTenant(args)
    ? {
        $and: [
          { tenantKey: args.tenantKey },
          { $or: [{ manualAssetKey: { isPrivate: false } }, { manualAssetKey: { ownerAppuserKey: args.appuserKey } }] },
        ],
      }
    : {};

/** A crypto wallet's addresses and tokens follow their wallet (a manual asset), like its valuations. */
export const cryptoWalletPartTenantCond = manualAssetValuationTenantCond;

/**
 * RecurringSeries privacy: a recurring series carries the source account,
 * so a series detected from a private account is seen only by the members who see that account —
 * same shape as Transaction.
 * Prevents the tenant-wide recurring detection from leaking a private account's recurring
 * spend to other household members.
 */
export const recurringSeriesTenantCond = transactionTenantCond;

/**
 * On an account that is not deleted, or on none. Deleting an account leaves its rows live, so that
 * they are there if it comes back (a bank connected again); a reader that must not count them until
 * then adds this condition.
 */
export const onLiveAccountCond = () => ({ $or: [{ accountKey: null }, { accountKey: { deletedAt: null } }] });

/**
 * A deleted account's recurring series are hidden everywhere, whether or not a tenant context is set,
 * and show again with their status if the account comes back. Applied on RecurringSeries only, and to
 * reads only. Hand-written SQL that lists series needs its own predicate.
 */
export const LIVE_ACCOUNT_FILTER = 'liveAccount';

export const liveAccountSeriesCond = (_args?: Dictionary, type: 'delete' | 'read' | 'update' = 'read'): Dictionary =>
  type === 'read' ? onLiveAccountCond() : {};

/**
 * An installment plan follows its card: tenant-scoped, and a plan on a private account is visible
 * only to the members who see that account, like the account's transactions.
 */
export const installmentPlanTenantCond = (args?: TenantFilterArgs): Dictionary =>
  hasTenant(args) ? { $and: [{ tenantKey: args.tenantKey }, { accountKey: visibleAccountCond(args.appuserKey) }] } : {};

/** One installment of a plan follows the plan's card, the same way. */
export const installmentTenantCond = (args?: TenantFilterArgs): Dictionary =>
  hasTenant(args) ? { $and: [{ tenantKey: args.tenantKey }, { installmentPlanKey: { accountKey: visibleAccountCond(args.appuserKey) } }] } : {};

/**
 * User-toggled visibility flag. Unconditional (no tenant/user args, no
 * scope-when-present): a transaction hidden by either household member is hidden
 * for both, everywhere transaction data is aggregated. Applied on Transaction only.
 * Net worth is deliberately NOT filtered by this: account balances still include
 * hidden rows.
 */
export const HIDDEN_FILTER = 'hidden';

export const hiddenTransactionCond = () => ({ hidden: false });

/**
 * Removed split lines (`TransactionSplit`) are soft-deleted, and a share left in a deleted expense
 * group is as good as removed (`liveSplitLineSql`). Hidden everywhere, including when
 * `Transaction.splits` is populated, so no reader can count a removed line next to its replacement.
 */
export const LIVE_SPLIT_FILTER = 'liveSplit';

/** The group is checked on reads only: an update by query has no alias to name the line by. */
export const liveSplitCond = (_args?: Dictionary, type: 'delete' | 'read' | 'update' = 'read'): Dictionary => ({
  deletedAt: null,
  ...(type === 'read' ? { [raw((alias) => liveSplitLineSql(`"${alias}"`))]: true } : {}),
});
