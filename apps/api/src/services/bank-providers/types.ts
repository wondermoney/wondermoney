import type { EntityManager } from '@mikro-orm/postgresql';

import type { AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { BankConnectionStatus } from '@entity/BankConnection';

import type { BankReportedErrorCode } from './errors';

export { BankConnectionStatus };

/**
 * The seam every bank aggregator implements.
 *
 * The sync services (`account-initial-sync-{account,transaction}.service.ts`) were written
 * against a Berlin-Group-ish shape and carry the balance preference, dedup and pending
 * reconciliation logic. They read only this interface, never a provider's own client or
 * entity, so a new aggregator is one implementation of {@link BankProvider} plus a registry
 * entry — not a new branch in the sync path.
 *
 * Enable Banking is the first implementation
 * (`enable-banking.provider.ts`); the fake provider in the tests proves the seam.
 */

/** Stable provider id, e.g. `enable_banking`. Matches `AccountFinancialInstitution.provider`. */
export type BankProviderId = string;

/**
 * A connection as the sync path sees it: our own `BankConnection` row, reduced to the fields
 * that are not provider-specific. The provider implementation loads its own detail row from
 * `bankConnectionKey` when it needs provider-specific data.
 */
export interface BankAccountsResult {
  accounts: BankProviderAccount[];
  /** The connection's institution id, known even when every account fails. */
  institutionId?: string;
  /** The provider's raw connection status, surfaced in the zero-accounts log. */
  providerStatus?: string;
  /**
   * A problem the aggregator reported for the whole connection while still answering (SimpleFIN's
   * error list), or an account it left out. The run is at best partial, recorded under this code.
   */
  reportedErrorCode?: BankReportedErrorCode;
}

export interface BankCompleteConnectionInput {
  /** The provider's callback correlation value. */
  state: string;
  /** The authorization code the provider redirected back with. */
  code: string;
}

export interface BankCompleteConnectionResult {
  /** Accounts the provider linked, already persisted as `Account` rows. */
  accountsCreated: number;
  bankConnectionKey: number;
  /** Consent is ready for the account owner to review before any history is synced. */
  migrationReviewKey?: number;
  /**
   * The consent went through but the provider shared no accounts (an Enable Banking restricted
   * application strips accounts not linked to it). Nothing was linked and the connection is removed.
   */
  noAccountsShared?: boolean;
  /**
   * Accounts the link held back because the household already holds them as another member's: each
   * waits for the person to use the existing account or add their own (`ExistingAccountOffer`).
   */
  offersHeld?: number;
  /**
   * Cards a Reconnect held back because it could not tell whether they are accounts the renewed
   * connection holds: each waits for the person to answer (`ReconnectCardQuestion`).
   */
  questionsHeld?: number;
  /** Set when the consent linked but persisting accounts failed; the link itself succeeded. */
  postLinkError?: unknown;
  /** Where the callback should send the browser afterwards. */
  returnTo?: null | string;
}

export interface BankConnectionRef {
  /** `BankConnection.bankConnectionKey`. */
  bankConnectionKey: number;
  /** Provider-issued session / consent id, used for incident analytics. */
  externalId: string;
  /** The owning `Appuser.appuserKey`. */
  appuserId: number;
  /** Provider id, e.g. `enable_banking`. */
  provider: BankProviderId;
  status: BankConnectionStatus;
  /** The owning `Tenant.tenantKey`, when the connection was made inside a household. */
  tenantId?: number;
}

/** The institution behind a stored connection, for instance-wide reporting. */
export interface BankConnectionInstitution {
  country?: string;
  /** The same id the sync records on its attempts (`BankAccountsResult.institutionId`). */
  id: string;
  name: string;
}

export interface BankInstitution {
  /** Opaque id the client hands back to `startConnection`. */
  country?: string;
  id: string;
  logo?: string;
  name: string;
}

export interface BankProviderAccount {
  /** Provider account id used by `getBalances` / `getTransactions`. */
  currency?: string;
  externalId: string;
  iban?: string;
  /** The provider's institution id for this account, when it has one. */
  institutionId?: string;
  name?: string;
  ownerName?: string;
  /**
   * The provider's ISO 20022 cash account type, when it reports one. `CARD` marks a credit card;
   * the sync types the account `CREDIT_CARD` from it.
   */
  cashAccountType?: string;
}

export interface BankProviderBalance {
  balanceAmount?: { amount?: string };
  balanceType?: string;
  /** When the bank says the balance took this value (ISO 8601), if it says. */
  referenceDate?: string;
}

export type BankSessionStatus = 'active' | 'ended' | 'unknown';

export interface BankStartConnectionInput {
  appuserId: number;
  /** The id `listInstitutions` returned. */
  institutionId: string;
  /**
   * The connection the person pressed Reconnect on, or null for a new connection. Undefined when the
   * client did not say (mobile builds released before it could).
   */
  reconnectConnectionId?: null | number;
  redirectUrl: string;
  returnTo?: null | string;
  tenantId: number;
}

export interface BankStartConnectionResult {
  /** Where the browser goes to authorize the consent. */
  redirectUrl: string;
}

/** One transaction row, in the shape the sync services already read. */
export interface BankProviderTransaction {
  /** Legacy unsigned amount some providers send instead of `transactionAmount`. */
  amount?: string;
  bookingDate?: string;
  creditDebitIndicator?: string;
  creditorName?: string;
  creditorReference?: string;
  currency?: string;
  currencyExchange?: { exchangeRate?: number | string; instructedAmount?: { amount?: string; currency?: string }; sourceCurrency?: string };
  debtorName?: string;
  entryReference?: string;
  internalTransactionId?: string;
  /** The provider's raw status, kept for audit and reporting. Not part of any id. */
  providerStatus?: string;
  remittanceInformationStructured?: string;
  remittanceInformationUnstructured?: string;
  /** The amount and indicator an id-less row's stable hash is computed from. */
  stableIdFields?: BankStableIdFields;
  /** Set by `withStableIdOccurrences`: the nth (0-based) id-less row with this content in its fetch. */
  stableIdOccurrence?: number;
  /** Set by `withStableIdOccurrences` on a row with two hashes: its number under the other one (`otherSchemeStableId`). */
  otherSchemeStableIdOccurrence?: number;
  transactionAmount?: { amount?: string; currency?: string };
  transactionDate?: string;
  transactionId?: string;
  valueDate?: string;
}

export interface BankProviderTransactions {
  booked?: BankProviderTransaction[];
  /**
   * The first whole day the rows cover, for a provider that chooses its own window instead of the
   * one asked (SimpleFIN). A stored pending dated before it is not missing from the answer.
   */
  coveredFrom?: string;
  /**
   * The first day the rows cover, when the provider served a shorter window than was asked
   * (a bank that refuses a long history on the first sync). Omitted when it served the whole window.
   */
  fetchedFrom?: string;
  pending?: BankProviderTransaction[];
  /** Rejected or cancelled rows: never ingested, only used to retract a stored copy. */
  voided?: BankProviderTransaction[];
}

export interface BankStableIdFields { amount?: string; creditDebitIndicator?: string }

export interface BankTransactionsInput {
  country?: string;
  dateFrom?: string;
  dateTo?: string;
  /**
   * The sync run's deadline, epoch ms. A provider that pages stops between pages once it has
   * passed and throws `SyncDeadlineReachedError` (`bank-sync/sync-window.ts`); one that answers in
   * a single call may ignore it.
   */
  deadlineAt?: number;
}

/**
 * How this provider's transaction identities are stored. The sync services read only these
 * two facts, never the provider id: which `Transaction` column holds the provider id, and the
 * prefix used in the stable-id hash for id-less rows. Enable Banking keeps its own column so
 * rows ingested before the interface existed keep their identity.
 */
export interface BankProvider {
  /** `AccountFinancialInstitution.provider` value its accounts belong to. */
  readonly institutionProvider: AccountFinancialInstitutionProvider;

  /** `listInstitutions` / `startConnection` / `completeConnection` are the consent flow. */
  completeConnection(input: BankCompleteConnectionInput): Promise<BankCompleteConnectionResult>;

  /**
   * False for a provider whose access has no end date (SimpleFIN): its connections leave
   * `accessValidUntil` null and the scheduler still syncs them. Omitted means the consent expires.
   */
  readonly consentExpires?: boolean;

  /**
   * The institution behind each of these `BankConnection` keys, read from the provider's own
   * stored detail without calling the provider. Used by the admin sync-health view; a key left
   * out of the result has no known institution. Deleted connections are described too, so their
   * past attempts still count for their bank.
   */
  describeInstitutions?(em: EntityManager, bankConnectionKeys: number[]): Promise<Map<number, BankConnectionInstitution>>;

  /**
   * A balance that cannot be read now throws `UnavailableError` (an outage, a timeout) or
   * `RequestRejectedError` (the bank refuses the call); the sync then keeps the account's last
   * balance and still syncs its transactions. Throw `ConsentExpiredError` or
   * `UserActionRequiredError` only when the user has to act.
   */
  getBalances(connection: BankConnectionRef, accountId: string): Promise<BankProviderBalance[]>;

  /** The connection's current consent state, used after every account was rejected. */
  getSessionStatus(connection: BankConnectionRef): Promise<BankSessionStatus>;

  getTransactions(connection: BankConnectionRef, accountId: string, input?: BankTransactionsInput): Promise<BankProviderTransactions>;

  readonly id: BankProviderId;

  listAccounts(connection: BankConnectionRef): Promise<BankAccountsResult>;

  /** `tenantId` is the household the caller links in, when the provider's credential depends on it. */
  listInstitutions(input: { appuserId: number; country?: string; tenantId?: number }): Promise<BankInstitution[]>;

  /**
   * Optional pre-flight check before a sync reaches the bank (the Enable Banking BYOK
   * credential check). Throwing `UserActionRequiredError` makes the run permanent.
   */
  preflight?(connection: BankConnectionRef): Promise<void>;

  startConnection(input: BankStartConnectionInput): Promise<BankStartConnectionResult>;

  readonly transactionIdentity: BankTransactionIdentity;
}

export interface BankTransactionIdentity {
  column: 'enableBankingTransactionId' | 'nordigenInternalTransactionId';
  prefix: 'enable_banking' | 'nordigen';
}
