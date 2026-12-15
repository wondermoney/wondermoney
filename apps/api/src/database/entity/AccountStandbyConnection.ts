import type { Rel } from '@mikro-orm/core';
import { Entity, Filter, Index, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { TENANT_FILTER, tenantScopedCond } from '../filters/tenant-filter';

import { Account } from './Account';
import { Appuser } from './Appuser';
import { Base } from './BaseEntity';
import { EnableBankingConnection } from './EnableBankingConnection';
import { Tenant } from './Tenant';

/**
 * Another member's bank connection that can also serve an account: two people who hold one bank
 * account together each linked it, and the second chose to use the household's account
 * (`existing-account-offer.service.ts`). The account still syncs through one connection only, its
 * own (`Account.enableBankingConnectionKey`); when that one stops being live, the sync moves the
 * account onto a live standby connection (`account-standby.service.ts`), and the owner's next
 * Reconnect moves it back.
 *
 * `accountId` is the bank's `uid` for the account in that connection's session, which the sync
 * needs once the account moves there. A row stays while both the account and the connection do;
 * removing the connection (unlink, leaving the household, a retired consent) deletes its rows.
 * Rows are deleted outright.
 */
@Entity({ tableName: 'account_standby_connection' })
@Filter({ args: false, cond: tenantScopedCond, default: true, name: TENANT_FILTER })
@Unique({ name: 'account_standby_connection_connection_account_id_uindex', properties: ['enableBankingConnectionKey', 'accountId'] })
export class AccountStandbyConnection extends Base {
  @Property({ length: 255 })
  accountId!: string;

  @Index({ name: 'account_standby_connection_account_key_idx' })
  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Account, fieldName: 'account_key' })
  accountKey!: Rel<Account>;

  @PrimaryKey()
  accountStandbyConnectionKey!: number;

  /** The member whose connection it is: who chose to use the household's account. */
  @Index({ name: 'account_standby_connection_appuser_key_idx' })
  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Appuser, fieldName: 'appuser_key' })
  appuserKey!: Rel<Appuser>;

  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => EnableBankingConnection, fieldName: 'enable_banking_connection_key' })
  enableBankingConnectionKey!: Rel<EnableBankingConnection>;

  @ManyToOne({ cascade: [], entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;
}
