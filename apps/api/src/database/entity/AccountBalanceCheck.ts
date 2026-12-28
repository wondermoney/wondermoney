import type { Rel } from '@mikro-orm/core';
import { Entity, Filter, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { TENANT_FILTER, tenantScopedCond } from '../filters/tenant-filter';

import { Account } from './Account';
import { Base } from './BaseEntity';
import { Tenant } from './Tenant';

/**
 * What a bank account's balance and the bank's own transactions said at the last sync that had both,
 * for the next one to compare with (`services/bank-sync/balance-check.service.ts`). One per account.
 */
@Entity({ tableName: 'account_balance_check' })
@Filter({ args: false, cond: tenantScopedCond, default: true, name: TENANT_FILTER })
@Unique({ name: 'account_balance_check_account_key_unique', properties: ['accountKey'] })
export class AccountBalanceCheck extends Base {
  @PrimaryKey()
  accountBalanceCheckKey!: number;

  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Account, fieldName: 'account_key' })
  accountKey!: Rel<Account>;

  /** The first day whose transactions are counted: never before one a sync asked the bank about. */
  @Property({ columnType: 'date' })
  countedFrom!: string;

  /** Whether the bank's balance counted pending payments, which are then counted here too. */
  @Property()
  includesPending!: boolean;

  /** The bank's balance less its transactions from `countedFrom` on, in the account's currency. */
  @Property({ columnType: 'numeric(18, 4)' })
  openingBalance!: number;

  @ManyToOne({ cascade: [], entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;
}
