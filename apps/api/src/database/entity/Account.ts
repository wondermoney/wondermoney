import { Collection } from '@mikro-orm/core';
import type { Rel } from '@mikro-orm/core';
import { Entity, Enum, Filter, Index, ManyToOne, OneToMany, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { accountTenantCond, TENANT_FILTER } from '../filters/tenant-filter';

import { AccountFinancialInstitution } from './AccountFinancialInstitution';
import { AccountShare } from './AccountShare';
import { AccountType } from './AccountType';
import { Appuser } from './Appuser';
import { BankConnection } from './BankConnection';
import { Base } from './BaseEntity';
import { Currency } from './Currency';
import { EnableBankingConnection } from './EnableBankingConnection';
import { NordigenRequisition } from './NordigenRequisition';
import { Tenant } from './Tenant';
import { FxStatus } from './Transaction';

@Entity()
@Filter({ args: false, cond: accountTenantCond, default: true, name: TENANT_FILTER })
@Index({ properties: ['accountOwnerAppuserKey', 'deletedAt'] }) // Index for user account queries
@Unique({ properties: ['accountId', 'accountOwnerAppuserKey'] })
export class Account extends Base {
  @PrimaryKey()
  accountKey!: number;

  @Property({ length: 255, nullable: true })
  accountNumber?: string;

  @Index()
  @ManyToOne({ cascade: [], entity: () => Appuser, fieldName: 'account_owner_appuser_key' })
  accountOwnerAppuserKey?: Rel<Appuser>;

  @ManyToOne({ cascade: [], entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;

  // The account currency
  @ManyToOne({ cascade: [], entity: () => Currency, fieldName: 'currency_key' })
  currencyKey!: Rel<Currency>;

  // The account balance in the account currency
  @Property({ columnType: 'numeric(18, 4)', nullable: true })
  balance?: number;

  // The account balance in the appuser currency
  @ManyToOne({
    cascade: [],
    entity: () => AccountFinancialInstitution,
    fieldName: 'account_financial_institution_key',
    nullable: true,
  })
  accountFinancialInstitutionKey?: Rel<AccountFinancialInstitution>;

  @Property({ length: 255, nullable: true })
  accountId?: string;

  @Property({ length: 255, nullable: true })
  accountName?: string;

  @ManyToOne({ cascade: [], entity: () => AccountType, fieldName: 'account_type_key', nullable: true })
  accountTypeKey?: Rel<AccountType>;

  /** The balance in the owner's currency. Null when no rate converts it (`fxStatus` `missing`). */
  @Property({ columnType: 'numeric(18, 4)', nullable: true })
  appuserCurrencyBalance?: null | number;

  @Property({ default: false })
  closed = false;

  /** How `appuserCurrencyBalance` was converted; see {@link FxStatus}. */
  @Enum({ items: () => FxStatus, nullable: true })
  fxStatus?: FxStatus | null;

  @Property({ length: 255, nullable: true })
  holderName?: string;

  /**
   * Enable Banking's `identification_hash` for the account, from the last session that linked it: the
   * bank's identity for the account across sessions. A reconnect matches on it first, which is what
   * tells a card the bank sends without an IBAN from another card of the same name. Null for an account
   * linked before it was kept, until its next reconnect, or when the bank sent none.
   */
  @Property({ columnType: 'text', nullable: true })
  identificationHash?: string;

  /**
   * The Enable Banking `uid` this account's id-less transactions were hashed with before the sync keyed
   * them on the account itself (`stableIdentityOf` in `account-initial-sync-transaction.service.ts`).
   * Kept by the first reconnect that replaces `accountId`, so the sync after it still finds the rows
   * stored under that `uid` and re-keys them; null while `accountId` is still that `uid`.
   */
  @Property({ length: 255, nullable: true })
  legacyStableIdAccountId?: string;

  /**
   * What the account held, in the account currency, before its first transaction: the balance
   * typed when a manual account is created, or the provider's balance the first time a synced
   * account is seen, until that account loses its bank link and it is worked out from the rows
   * (`releaseAccountsFromLostAccess`). Net worth history counts the account at this value from
   * `openingBalanceDate` until a transaction carries a running balance. Null when unknown.
   */
  @Property({ columnType: 'numeric(18, 4)', nullable: true })
  openingBalance?: number;

  @Property({ columnType: 'timestamptz', nullable: true })
  openingBalanceDate?: Date;

  /**
   * When a person last set `openingBalance` itself (`PATCH /v1/account/:accountId`). Settling a row
   * the account already counted by then never moves it (`foreign-settlement.service.ts`), and an imported file counts
   * on top of it. Only a file older than the rows the account had by then opens it further back. Null when nobody did, or when it was set before this was
   * recorded. The balance typed when an account is created is not one: a file is counted back from it.
   */
  @Property({ columnType: 'timestamptz', nullable: true })
  openingBalanceStatedAt?: Date;

  /**
   * Per-account privacy within a household. Accounts are shared with the household by default:
   * every member sees and changes them. When `true`, the account and its transactions are visible
   * only to the owner and to the members it is shared with (`shares`), and hidden from everyone
   * else everywhere (lists and aggregates). `services/account/account-access.ts` holds the rule.
   */
  @Property({ default: false })
  isPrivate = false;

  /** Who else may see (and, with `write`, change) the account while it is private. */
  @OneToMany(() => AccountShare, (share) => share.accountKey)
  shares = new Collection<AccountShare>(this);
  /**
   * A joint account: its money is the household's, not one member's. Reporting counts its
   * transactions as Shared, unless a transaction names a member (`Transaction.attributedAppuserKey`),
   * and a member's own net worth leaves it out. Attribution only, never visibility: who sees the
   * account is `isPrivate`'s rule. False by default, so an account belongs to its owner
   * (`services/household/member-attribution.ts`).
   */
  @Property({ default: false })
  isJoint = false;

  // The provider-agnostic connection. New sync paths read this; `enableBankingConnectionKey`
  // and `nordigenRequisitionKey` stay for rows linked before the provider interface existed.
  @Index()
  @ManyToOne({ cascade: [], entity: () => BankConnection, fieldName: 'bank_connection_key', nullable: true })
  bankConnectionKey?: Rel<BankConnection>;

  // Enable Banking connection. `nordigenRequisitionKey` stays alongside it for accounts linked
  // through the legacy provider.
  @ManyToOne({ cascade: [], entity: () => EnableBankingConnection, fieldName: 'enable_banking_connection_key', nullable: true })
  enableBankingConnectionKey?: Rel<EnableBankingConnection>;

  @ManyToOne({ cascade: [], entity: () => NordigenRequisition, fieldName: 'nordigen_requisition_key', nullable: true })
  nordigenRequisitionKey?: Rel<NordigenRequisition>;

  /**
   * When a sync last derived `balance` from the running-balance chain because the bank gave none
   * (`deriveChainWithoutProviderBalance`). Null while the balance is the bank's own figure: the
   * account phase clears it when the bank sends one again. Clients then show the balance as of
   * `refreshedAt`, the last time the bank confirmed it.
   */
  @Property({ columnType: 'timestamptz', nullable: true })
  balanceDerivedAt?: Date;

  /**
   * Whether the bank's figure in `balance` already counts its pending payments: false for a booked
   * balance, true for an expected or available one, null when the bank does not say or no sync has
   * recorded it yet. Written with `balance` by the account phase; a balance derived from the chain
   * keeps it, since the chain was last rebuilt from the bank's figure, and so does an account that
   * loses its bank. Null on a manual, imported or restored account. Read it with
   * `balanceExcludesPending` (`balance-chain.service.ts`).
   */
  @Property({ nullable: true, type: 'boolean' })
  balanceIncludesPending?: boolean | null;

  /**
   * Since when the bank no longer gives access to this account (`AccountUnavailableError`: closed
   * there, or left out of the consent). The transaction phase sets it the first time the bank says
   * so, keeps it while the bank still does, and clears it when the bank sends its transactions again.
   * Clients show it on this account; the connection's last error still says one of its accounts is
   * gone.
   */
  @Property({ columnType: 'timestamptz', nullable: true })
  bankUnavailableSince?: Date;

  /**
   * The transaction history window, in days back from today, that the bank served this account
   * after refusing a longer one (Enable Banking's `WRONG_TRANSACTIONS_PERIOD`). A later sync that
   * asks for more, which is a retry of the first sync (or the first sync after a reconnect that keeps
   * the account), asks for this instead, so the bank does not refuse it again. Null for an account
   * the bank never refused, or never served: it keeps the long window.
   */
  @Property({ nullable: true })
  historyWindowDays?: number;

  /**
   * How many more syncs may ask the bank for this credit card's history, to give the rows stored before
   * the account was a card the date of their purchase (`cardHistoryDays`). Null while none has asked, 0
   * once one was answered or none is left. Means nothing on an account that is not a card, and an
   * account never stops being one.
   */
  @Property({ columnType: 'smallint', nullable: true })
  cardHistoryAttemptsLeft?: null | number;

  /** Last day kept from an existing account when it was migrated to Enable Banking. */
  @Property({ columnType: 'date', nullable: true })
  legacyBankHistoryThrough?: null | string;

  @Property({ columnType: 'timestamptz', nullable: true })
  refreshedAt?: Date;

  /**
   * Last time the account's *transactions* were successfully synced.
   * Distinct from `refreshedAt` (account-level sync): a transaction refresh that creates no
   * new accounts would not advance `refreshedAt`, so staleness is derived from this instead.
   */
  @Property({ columnType: 'timestamptz', nullable: true })
  transactionsRefreshedAt?: Date;
}
