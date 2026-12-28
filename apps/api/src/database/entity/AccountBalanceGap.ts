import type { Rel } from '@mikro-orm/core';
import { Entity, Filter, Index, ManyToOne, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';

import { TENANT_FILTER, tenantScopedCond } from '../filters/tenant-filter';

import { Account } from './Account';
import { Base } from './BaseEntity';
import { Tenant } from './Tenant';

/**
 * A bank's balance that moved by an amount its transactions did not explain, from the sync that saw it
 * to the one that explained it (`services/bank-sync/balance-check.service.ts`). Nobody is shown one
 * yet: how long they stay open says when a warning could be trusted (#2055).
 */
@Entity({ tableName: 'account_balance_gap' })
@Filter({ args: false, cond: tenantScopedCond, default: true, name: TENANT_FILTER })
@Index({ name: 'account_balance_gap_account_key_index', properties: ['accountKey'] })
export class AccountBalanceGap extends Base {
  @PrimaryKey()
  accountBalanceGapKey!: number;

  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Account, fieldName: 'account_key' })
  accountKey!: Rel<Account>;

  /** How far the balance moved beyond the transactions, in the account's currency: negative when it fell further. */
  @Property({ columnType: 'numeric(18, 4)' })
  amount!: number;

  /** Null while nothing has explained it. */
  @Property({ columnType: 'timestamptz', nullable: true })
  closedAt?: Date | null;

  @Property({ columnType: 'timestamptz' })
  openedAt!: Date;

  @ManyToOne({ cascade: [], entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;
}
