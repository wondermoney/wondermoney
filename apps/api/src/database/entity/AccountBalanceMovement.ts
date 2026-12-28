import type { Rel } from '@mikro-orm/core';
import { Entity, Filter, Index, ManyToOne, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';

import { TENANT_FILTER, tenantScopedCond } from '../filters/tenant-filter';

import { Account } from './Account';
import { Base } from './BaseEntity';
import { Tenant } from './Tenant';

/**
 * How far a bank's balance moved beyond its own transactions between two syncs, noted at the later
 * one (`services/bank-sync/balance-check.service.ts`). A payment the bank counts before it sends it
 * leaves one movement, and the opposite one when it arrives. Nobody is shown one yet: what they add up
 * to over time says when a warning could be trusted (#2055).
 */
@Entity({ tableName: 'account_balance_movement' })
@Filter({ args: false, cond: tenantScopedCond, default: true, name: TENANT_FILTER })
@Index({ name: 'account_balance_movement_account_key_index', properties: ['accountKey'] })
export class AccountBalanceMovement extends Base {
  @PrimaryKey()
  accountBalanceMovementKey!: number;

  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Account, fieldName: 'account_key' })
  accountKey!: Rel<Account>;

  /** In the account's currency: negative when the balance fell further than the transactions say. 0 when `restarted`. */
  @Property({ columnType: 'numeric(18, 4)' })
  amount!: number;

  /** Whether a transaction counted was in another currency: its amount is converted at our rate, not the bank's. */
  @Property()
  foreignRows!: boolean;

  /** Whether the bank's balance counted pending payments. */
  @Property()
  includesPending!: boolean;

  /** The sync could not be compared with the one before: movements on either side of it do not add up. */
  @Property()
  restarted!: boolean;

  @ManyToOne({ cascade: [], entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;
}
