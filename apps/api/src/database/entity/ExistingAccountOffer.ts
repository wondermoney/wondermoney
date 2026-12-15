import type { Rel } from '@mikro-orm/core';
import { Entity, Filter, Index, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { ownerScopedCond, TENANT_FILTER } from '../filters/tenant-filter';

import { Account } from './Account';
import { Appuser } from './Appuser';
import { Base } from './BaseEntity';
import { EnableBankingConnection } from './EnableBankingConnection';
import { Tenant } from './Tenant';

/**
 * The bank account a session shared, as `POST /sessions` described it: what the link needs to add it
 * later as an account of its own. Only these fields are kept.
 */
export interface HeldSessionAccount {
  account_id?: { iban?: string };
  cash_account_type?: string;
  currency?: string;
  identification_hash?: string;
  name?: string;
  uid: string;
}

/**
 * A bank account a member's link found already in the household: the same IBAN, bank and currency
 * as another member's account (two people linking their joint account). The link adds no account for
 * it and waits for the member to choose: use the existing account (they get access to it, and their
 * connection serves it too, `AccountStandbyConnection`), or add a separate copy on purpose.
 *
 * Written by the consent callback (`createInitialEnableBankingAccounts`) and decided by the member
 * who made the link (`existing-account-offer.service.ts`); deleted outright once decided, and with
 * the connection or the account. Owner-scoped: only that member sees it. It names the existing
 * account and its owner, nothing else of it.
 */
@Entity({ tableName: 'existing_account_offer' })
@Filter({ args: false, cond: ownerScopedCond, default: true, name: TENANT_FILTER })
@Unique({ name: 'existing_account_offer_connection_account_id_uindex', properties: ['enableBankingConnectionKey', 'accountId'] })
export class ExistingAccountOffer extends Base {
  /** The bank's `uid` for the session account, unique within the connection. */
  @Property({ length: 255 })
  accountId!: string;

  /** The household's account with the same IBAN, bank and currency. */
  @Index({ name: 'existing_account_offer_account_key_idx' })
  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Account, fieldName: 'account_key' })
  accountKey!: Rel<Account>;

  /** The member who made the link, the only one who sees and decides the offer. */
  @Index({ name: 'existing_account_offer_appuser_key_idx' })
  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => Appuser, fieldName: 'appuser_key' })
  appuserKey!: Rel<Appuser>;

  @ManyToOne({ cascade: [], deleteRule: 'cascade', entity: () => EnableBankingConnection, fieldName: 'enable_banking_connection_key' })
  enableBankingConnectionKey!: Rel<EnableBankingConnection>;

  @PrimaryKey()
  existingAccountOfferKey!: number;

  @Property({ columnType: 'jsonb', type: 'json' })
  sessionAccount!: HeldSessionAccount;

  @ManyToOne({ cascade: [], entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;
}
