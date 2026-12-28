import type { Rel } from '@mikro-orm/core';
import { Entity, Filter, Index, ManyToOne, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';

import { TENANT_FILTER, tenantScopedCond } from '../filters/tenant-filter';

import { Account } from './Account';
import { Base } from './BaseEntity';
import { Tenant } from './Tenant';

/**
 * What a sync saw of a bank account: the bank's balance, and how far it had moved beyond the bank's own
 * transactions since the check before (`services/bank-sync/balance-check.service.ts`). A payment the bank
 * counts before it sends it shows as one movement, and as the opposite one when it arrives. Nobody is
 * shown any of it yet: what the movements add up to over time says when a warning could be trusted
 * (#2055). One row per check, also when nothing moved: a difference is only still there if a later
 * check says so.
 */
@Entity({ tableName: 'account_balance_check' })
@Filter({ args: false, cond: tenantScopedCond, default: true, name: TENANT_FILTER })
@Index({ name: 'account_balance_check_account_key_index', properties: ['accountKey', 'accountBalanceCheckKey'] })
export class AccountBalanceCheck extends Base {
  @PrimaryKey()
  accountBalanceCheckKey!: number;

  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Account, fieldName: 'account_key' })
  accountKey!: Rel<Account>;

  /** The bank's balance, in the account's currency, as every amount here. */
  @Property({ columnType: 'numeric(18, 4)' })
  balance!: number;

  /** The first day whose transactions are counted. */
  @Property({ columnType: 'date' })
  countedFrom!: string;

  /** Whether a transaction counted was in another currency: its amount is converted at our rate, not the bank's. */
  @Property()
  foreignRows!: boolean;

  /** Whether the bank's balance counted pending payments, which are then counted here too. */
  @Property()
  includesPending!: boolean;

  /** The balance less the bank's transactions from `countedFrom` on. */
  @Property({ columnType: 'numeric(18, 4)' })
  openingBalance!: number;

  @ManyToOne({ cascade: [], entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;

  /**
   * How far the balance moved beyond the transactions since the check before: negative when it fell
   * further than they say, 0 when they explain it. Null when there is no check to compare with, so
   * movements on either side of it do not add up.
   */
  @Property({ columnType: 'numeric(18, 4)', nullable: true })
  unexplained?: null | number;
}
