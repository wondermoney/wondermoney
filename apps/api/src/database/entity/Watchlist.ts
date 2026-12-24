import type { Rel } from '@mikro-orm/core';
import { Entity, Filter, Index, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { TENANT_FILTER, tenantScopedCond } from '../filters/tenant-filter';

import { Appuser } from './Appuser';
import { Base } from './BaseEntity';
import { Tenant } from './Tenant';

// A person's Financial Markets watchlist in one household: one row per (appuser, tenant,
// symbol). Someone who joins another household starts another list there, and finds the old
// one as it was when they go back. Hard deleted on removal so re-adding a symbol is trivial
// and the unique constraint stays simple (no soft-deleted rows to collide with).
@Entity()
@Filter({ args: false, cond: tenantScopedCond, default: true, name: TENANT_FILTER })
@Index({ properties: ['tenantKey', 'appuserKey'] })
@Unique({ properties: ['appuserKey', 'tenantKey', 'symbol'] })
export class Watchlist extends Base {
  @ManyToOne({ cascade: [], entity: () => Appuser, fieldName: 'appuser_key' })
  appuserKey!: Rel<Appuser>;

  @Property({ length: 20 })
  symbol!: string;

  @ManyToOne({ cascade: [], entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;

  @PrimaryKey()
  watchlistKey!: number;
}
