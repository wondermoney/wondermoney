import { type EntityManager, UniqueConstraintViolationException } from '@mikro-orm/core';
import type { EntityManager as SqlEntityManager } from '@mikro-orm/postgresql';
import * as Sentry from '@sentry/node';

import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution, AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { AccountType } from '@entity/AccountType';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { Currency } from '@entity/Currency';
import { FxStatus } from '@entity/Transaction';
import { recordAccountCreated } from '@service/analytics/service-events.service';
import type { BankReportedErrorCode } from '@service/bank-providers/errors';
import type { BankConnectionRef, BankProvider, BankProviderBalance } from '@service/bank-providers/types';
import { type AccountFailureReporter, type BankSyncRunErrorCode, captureAccountFailure } from '@service/bank-sync-run/bank-sync-run';
import { reportableSyncError } from '@service/bank-sync-run/database-error';
import { isProviderRejection, isRetryableBalanceFailure, type PhaseOutageCode, phaseOutageCodeOf, providerErrorInfoOf, type ProviderRateLimit, providerRateLimitOf, providerReportedCodeOf, sharedOutageCodeOf, skippableBalanceFailureCodeOf } from '@service/bank-sync-run/provider-failure';
import { ACCOUNT_HOLDER_POPULATE, accountHolder, type AccountHolder, memberMaySync, rereadForSync } from '@service/bank-sync/account-holder';
import { connectionHousehold } from '@service/bank-sync/connection-household';
import { convertWithStatus, type FxConversion, rateScope } from '@service/currency/exchange-rate';
import backgroundOperationService from '@service/operations/background-operation.service';
import { withAccountsLocked } from '@service/transaction/transaction-lock';
import { accountNameOrNull, bankAccountName } from '@utils/account-name';
import { sanitizeProviderResponse } from '@utils/error-sanitizer';
import { ConflictError, InternalServerError } from '@utils/errors';
import logger from '@utils/logger';

/**
 * `requisitionId`/`requisitionKey` are legacy names for provider-agnostic "sync target identity"
 * fields: for an Enable Banking connection they carry
 * `EnableBankingConnection.sessionId` (falling back to `.state`) and `.enableBankingConnectionKey`
 * respectively. Not renamed — see `account-initial-sync-enqueue.service.ts` and
 * `jobs/account-initial-sync.worker.ts` for the same judgment call, documented once there.
 */
export interface AccountInitialSyncAccountsResult {
  accountsCreated: number;
  accountsFailed: number;
  accountsFetched: number;
  accountsTotal: number;
  accountsUpdated: number;
  appuserKey: number;
  /**
   * Accounts synced without a new balance: the bank did not give one (an error the sync can go on
   * without, or no usable amount). Each keeps its last balance and freshness, and the transaction
   * phase leaves its running-balance chain alone. The run is partial.
   */
  balanceUnavailableAccountIds?: string[];
  /** Why the first of those balances failed, when the provider said (a refusal or an outage). */
  balanceUnavailableCode?: BankReportedErrorCode;
  /**
   * True when one of those balances failed for a reason that may pass (an outage, a timeout), so
   * the run is worth retrying. A bank that refuses balances or sends none will do so again.
   */
  balanceUnavailableRetryable?: boolean;
  /**
   * Accounts whose balance had been derived from their chain (`Account.balanceDerivedAt`) and that
   * the bank gave a balance for again. The transaction phase logs whether the two agreed.
   */
  derivedBalanceReplacedAccountIds?: string[];
  failedAccountIds: string[];
  /**
   * Accounts the provider listed that this owner already has in another household (one they left):
   * that household keeps them, so they are neither moved nor copied here. They are not failures: a
   * run short only of them is complete, and one with nothing else is `account_in_other_household`.
   */
  heldByAnotherHouseholdAccountIds?: string[];
  institutionIds: string[];
  /** Every account failed, and each with a provider 400 or 401: a likely sign of ended consent. */
  everyAccountRejected?: boolean;
  /** The provider rate-limited a call; the phase stopped there. */
  rateLimited?: ProviderRateLimit;
  /**
   * What the aggregator reported about this run (its own error list); the run is then partial at
   * best. `account_in_other_household` when every account stays with another household.
   */
  reportedErrorCode?: BankSyncRunErrorCode;
  requisitionId: string;
  requisitionKey: number;
  status: 'completed' | 'failed' | 'partial';
}

interface AccountBalanceResponseLike { balances?: { balanceAmount?: { amount?: string }; balanceType?: string }[] }

/**
 * Which of the provider's balances becomes `account.balance`, in preference order.
 *
 * The Berlin Group balances array is a *set* of balance types, and the array order is not part of
 * the contract. Taking whichever entry happened to come first would let `account.balance` silently
 * flip between a booked balance and one that includes pending authorisations, changing by the
 * pending float between two syncs with no transaction to explain it. Since the running-balance
 * chain is anchored on `account.balance` (see `balance-chain.service.ts`), an
 * anchor that flips type would shift every row on the account, so the choice has to be deterministic.
 *
 * Booked balances first: they are the ones the settled chain can actually reconcile against.
 * Available/expected balances only as a fallback for institutions that publish nothing else.
 */
const BALANCE_TYPE_PREFERENCE = ['closingBooked', 'interimBooked', 'openingBooked', 'expected', 'interimAvailable', 'forwardAvailable', 'nonInvoiced'] as const;

/** A balance the bank gave in this run, and when it was read. */
export type BankBalance = Pick<Account, 'balance' | 'refreshedAt'>;

interface Deps {
  backgroundOperationService?: typeof backgroundOperationService;
  /**
   * Filled with each balance the bank gave, by account key, for the transaction phase to end its
   * chains on. Not in the result, which is stored as the run's progress: amounts stay out of it.
   */
  bankBalances?: Map<number, BankBalance>;
  em?: {
    create<T>(entityClass: new (...args: never[]) => T, data: Partial<T>): T;
    find<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<T[]>;
    findOne<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<null | T>;
    findOneOrFail<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>): Promise<T>;
    persist(entity: unknown): { flush(): Promise<void> };
    refresh?<T extends object>(entity: T, options?: { filters?: false }): Promise<null | T>;
  };
  logger?: Pick<typeof logger, 'error' | 'info' | 'warn'>;
  /**
   * The aggregator to sync through. Tests inject a fake provider; production callers get it
   * from the registry (`bank-providers/registry.ts`).
   */
  provider?: BankProvider;
  /** Where an account the phase failed on goes; a run reports them once (`runBankSyncPhases`). */
  reportAccountFailure?: AccountFailureReporter;
  /** Epoch ms after which no further account is started (`runBankSyncPhases`). */
  deadlineAt?: number;
}

export function bankBalanceOf({ balance, refreshedAt }: BankBalance): BankBalance {
  return { balance, refreshedAt };
}

/**
 * Undefined when the provider sent no usable balance. That is a failed fetch, not a zero balance:
 * reading it as zero would overwrite the real balance and mark the account fresh.
 */
export function selectProviderBalanceAmount(response: AccountBalanceResponseLike): string | undefined {
  return selectProviderBalance(response)?.balanceAmount?.amount;
}

/**
 * Whether each balance type already counts pending payments (`Account.balanceIncludesPending`): a
 * booked balance doesn't, an expected or available one does. Any other type says neither.
 */
const BALANCE_TYPE_INCLUDES_PENDING: Partial<Record<string, boolean>> = { closingBooked: false, expected: true, interimAvailable: true, interimBooked: false, openingBooked: false };

function selectProviderBalance(response: AccountBalanceResponseLike) {
  const usable = (response.balances ?? []).filter((item) => item.balanceAmount?.amount != null);
  for (const balanceType of BALANCE_TYPE_PREFERENCE) {
    const match = usable.find((item) => item.balanceType === balanceType);
    if (match) return match;
  }
  // Unknown or absent balanceType: fall back to the first usable entry, as before.
  return usable[0];
}

const DUPLICATE_ERROR_CODES = new Set(['23505']);

/** The date the provider gave the chosen balance, when it gave a valid one. */
interface SyncTarget {
  appuserRef: number;
  client: BankProvider;
  connection: BankConnectionRef;
  provider: AccountFinancialInstitutionProvider;
  requisitionId: string;
  requisitionKey: number;
}

class AccountInitialSyncAccountService {
  async syncAccountsForRequisition(
    input: { connection: BankConnectionRef; correlationId?: string; queueJobId?: string },
    deps: Deps = {},
  ): Promise<AccountInitialSyncAccountsResult> {
    const em: NonNullable<Deps['em']> = deps.em ?? DI.em;
    const log = deps.logger ?? logger;
    const bg = deps.backgroundOperationService ?? backgroundOperationService;
    const reportAccountFailure = deps.reportAccountFailure ?? captureAccountFailure;

    const target = this.resolveSyncTarget(input, deps);
    const { appuserRef, client, connection, provider, requisitionId, requisitionKey } = target;

    // The connection's own household, never the owner's current one (`connectionHousehold`). Every
    // existing account below is looked up and written within it.
    const tenant = await connectionHousehold(em, connection, log);
    const household = { accountOwnerAppuserKey: tenant.appuserKey, tenantKey: tenant.tenantKey };
    const onConnection = { bankConnectionKey: connection.bankConnectionKey, deletedAt: undefined, tenantKey: tenant.tenantKey };
    // Remember the ids before the provider lists them. A reconnect can move even the connection
    // owner's account to a new session and change its id. Never recreate it under the old id.
    const servedAtStart = new Set((await em.find(Account, onConnection)).map((account) => account.accountId));

    const providerAccounts = await client.listAccounts(connection);
    const accountIds = providerAccounts.accounts.map((account) => account.externalId);
    // The connection itself already carries `institutionId` (it's required to create one), so it's
    // known even when every account below fails before its own balances call, and
    // bank_sync_incident.institution_id is set on account-phase failures too.
    const institutionIds = new Set<string>();
    if (providerAccounts.institutionId) institutionIds.add(providerAccounts.institutionId);
    if (accountIds.length === 0) {
      // Reported, not returned silently, so "the provider returned zero accounts for a requisition
      // our own database still shows as linked" is distinguishable from a per-account fetch failure
      // below. The provider's raw status may be the only signal telling us why.
      log.warn(
        { institutionId: providerAccounts.institutionId, providerStatus: providerAccounts.providerStatus, requisitionId },
        'Account initial sync: provider returned zero accounts for a linked requisition',
      );
      Sentry.captureMessage('Account initial sync: provider returned zero accounts for a linked requisition', {
        extra: { institutionId: providerAccounts.institutionId, providerStatus: providerAccounts.providerStatus },
        level: 'warning',
        tags: { requisitionId, stage: 'account-phase' },
      });
      return {
        accountsCreated: 0,
        accountsFailed: 0,
        accountsFetched: 0,
        accountsTotal: 0,
        accountsUpdated: 0,
        appuserKey: getAppuserKey(appuserRef),
        balanceUnavailableAccountIds: [],
        failedAccountIds: [],
        institutionIds: [...institutionIds],
        ...(providerAccounts.reportedErrorCode ? { reportedErrorCode: providerAccounts.reportedErrorCode } : {}),
        requisitionId,
        requisitionKey,
        status: 'failed',
      };
    }

    const fulfilled: { accountId: string; created: boolean; institutionId: string }[] = [];
    const failedAccountIds: string[] = [];
    const heldByAnotherHouseholdAccountIds: string[] = [];
    // Accounts deleted or no longer served by this connection count as neither synced nor failed.
    const skippedAccountIds: string[] = [];
    const takenAccountKeys = new Set<number>();
    const balanceUnavailableAccountIds: string[] = [];
    const derivedBalanceReplacedAccountIds: string[] = [];
    let balanceUnavailableCode: BankReportedErrorCode | undefined;
    let balanceUnavailableRetryable = false;
    let rateLimited: ProviderRateLimit | undefined;
    let rejectedCount = 0;
    let reportedErrorCode = providerAccounts.reportedErrorCode;
    // Accounts that failed with an outage: the bank took too long (a timeout, or the run's deadline
    // reached before they were started), or the bank failed. The phase says `timeout` or
    // `institution_unavailable` only when every account it failed on failed the same way.
    const outageByAccount = new Map<string, PhaseOutageCode>();
    for (const [index, providerAccount] of providerAccounts.accounts.entries()) {
      const accountId = providerAccount.externalId;
      if (deps.deadlineAt !== undefined && Date.now() >= deps.deadlineAt) {
        const rest = accountIds.slice(index);
        failedAccountIds.push(...rest);
        for (const id of rest) outageByAccount.set(id, 'timeout');
        log.warn({ accountsLeft: rest.length, requisitionId }, 'Account initial sync stopped: the run reached its deadline');
        break;
      }
      // The fields as they were before this account's update, put back if it fails (below).
      const accountsBefore: { account: Account; fields: Pick<Account, SyncedAccountField> }[] = [];
      try {
      // First the account that sits on this connection, whoever owns it. Two members' accounts can
      // carry one `accountId` here, listed once each: each is taken once.
      const linked = await em.findOne(Account, { accountId, ...onConnection, ...(takenAccountKeys.size > 0 ? { accountKey: { $nin: [...takenAccountKeys] } } : {}) }, { orderBy: { accountKey: 'asc' }, populate: ACCOUNT_HOLDER_POPULATE });
      if (linked) takenAccountKeys.add(linked.accountKey);
      if (linked ? !await memberMaySync(em, linked, tenant) : servedAtStart.has(accountId)) {
        skippedAccountIds.push(accountId);
        log.info({ accountKey: linked?.accountKey, bankConnectionKey: connection.bankConnectionKey }, 'Account initial sync skipped an account that this connection no longer serves');
        continue;
      }
      const existingDeleted = linked ? null : await em.findOne(Account, { accountId, ...household, deletedAt: { $ne: null } });
      if (existingDeleted && !(await isReconnectedSinceDeletion(em, existingDeleted, connection))) {
        skippedAccountIds.push(accountId);
        log.info({ accountKey: existingDeleted.accountKey, bankConnectionKey: connection.bankConnectionKey }, 'Account initial sync skipped an account its owner deleted');
        continue;
      }
      let existingActive = linked ?? existingDeleted ?? await em.findOne(Account, { accountId, ...household, deletedAt: undefined });
      // The owner holds this provider account in another household, one they left: it stays there
      // with its transactions. A provider account is one row per owner (`accountId` and owner are
      // unique), so it is not copied here either. The account is skipped and reported, before any
      // call to the provider is spent on it.
      if (!existingActive && await em.findOne(Account, { accountId, accountOwnerAppuserKey: tenant.appuserKey, tenantKey: { $ne: tenant.tenantKey.tenantKey } }, { filters: false })) {
        heldByAnotherHouseholdAccountIds.push(accountId);
        log.warn({ accountId, bankConnectionKey: connection.bankConnectionKey, requisitionId }, 'Account initial sync skipped an account its owner holds in another household');
        continue;
      }
      const fetched = await this.fetchBalance(client, connection, accountId, requisitionId, log);
      const { balances } = fetched;
      const institutionId = providerAccount.institutionId ?? providerAccounts.institutionId ?? '';
      institutionIds.add(institutionId);
      const currencyCode = providerAccount.currency;
      if (!currencyCode) throw new InternalServerError(`Currency not found: ${accountId}`);
      const currency = await em.findOne(Currency, { code: currencyCode });
      if (!currency) throw new InternalServerError(`Currency not found: ${currencyCode}`);

      let institution = await em.findOne(AccountFinancialInstitution, { deletedAt: undefined, id: institutionId });
      if (!institution) {
        institution = em.create(AccountFinancialInstitution, { displayName: institutionId, id: institutionId, logoUrl: undefined, name: institutionId, provider });
        try {
          await em.persist(institution).flush();
        } catch (error) {
          if (!isUniqueConstraintError(error)) throw error;
          institution = await em.findOneOrFail(AccountFinancialInstitution, { deletedAt: undefined, id: institutionId });
        }
      }

      // No usable amount is a failed fetch, not a zero balance: the account keeps the one it has.
      const providerBalance = balances ? selectProviderBalance({ balances }) : undefined;
      const balanceAmount = providerBalance?.balanceAmount?.amount;
      const parsedBalance = balanceAmount === undefined ? undefined : Number(balanceAmount);
      const balance = parsedBalance !== undefined && Number.isFinite(parsedBalance) ? parsedBalance : undefined;
      const balanceRefreshed = balance !== undefined;
      if (balances && !balanceRefreshed) log.warn({ accountId, requisitionId }, 'Account initial sync: provider sent no usable balance; keeping the last balance');
      // A provider can issue a fresh external accountId per requisition/session, even for
      // what is really the same real-world bank account — so a second, independently-valid
      // requisition for the same institution (double-click on "Connect", a stale redirect
      // retried, a re-triggered consent flow) is invisible to the accountId-keyed lookup above
      // and would create a second Account row, which would then run a second full transaction
      // sync and duplicate every transaction too. When the provider supplies an IBAN, fall back
      // to matching an existing *active* account by (IBAN, owner, household, institution) before creating a
      // new one, so the later session's sync collapses onto the first account instead of
      // duplicating it. Deliberately scoped to non-deleted accounts only — an account the user
      // explicitly unlinked must not be silently revived by an IBAN match.
      if (!existingActive && providerAccount.iban) {
        existingActive = await em.findOne(Account, {
          ...household,
          accountFinancialInstitutionKey: institution,
          accountNumber: providerAccount.iban,
          deletedAt: undefined,
        });
      }
      // Writes what the bank said on the account. Says whether its figure replaces one the last sync
      // derived from the chain.
      const write = async (db: NonNullable<Deps['em']>, account: Account) => {
        accountsBefore.push({ account, fields: pickSyncedFields(account) });
        const replacesDerivedBalance = balance !== undefined && account.balanceDerivedAt != null;
        account.accountId = accountId;
        // An account already on this connection keeps its owner: it can be another member's.
        if (!linked) account.accountOwnerAppuserKey = tenant.appuserKey;
        // A bank can send an empty name; the account is then named after its institution.
        const syncedName = bankAccountName(providerAccount.name, institution.displayName, institution.name, institutionId);
        if (syncedName && !accountNameOrNull(account.accountName)) account.accountName = syncedName;
        account.accountNumber ||= providerAccount.iban ?? undefined;
        // The first balance the provider reports is what the account held when it was linked. Net
        // worth history counts it from then until a transaction carries a running balance. An account
        // that already had a balance before opening balances existed gets one from the startup
        // backfill instead (`backfillAccountOpeningBalances`), which can derive it from its rows.
        if (balance !== undefined) {
          if (account.openingBalance == null && account.balance == null) {
            account.openingBalance = balance;
            account.openingBalanceDate = balanceReferenceDate(balances ?? []) ?? new Date();
          }
          account.balance = balance;
          account.balanceIncludesPending = BALANCE_TYPE_INCLUDES_PENDING[providerBalance?.balanceType ?? ''] ?? null;
          const converted = await resolveAppuserCurrencyBalance(db, currency, accountHolder(account, tenant), balance);
          account.appuserCurrencyBalance = converted.amount;
          account.fxStatus = converted.fxStatus;
          // `refreshedAt` says when the balance was last read from the bank, so only a new one moves it.
          account.refreshedAt = new Date();
          account.balanceDerivedAt = undefined;
        }
        account.currencyKey = currency;
        account.accountFinancialInstitutionKey = institution;
        account.bankConnectionKey = connection.bankConnectionKey as unknown as Account['bankConnectionKey'];
        account.holderName ||= providerAccount.ownerName;
        // The provider's ISO 20022 cash account type is the one authority on whether this is a card.
        // A provider that says nothing leaves the type as it was, so a user's choice is not cleared.
        if (providerAccount.cashAccountType === 'CARD') {
          const creditCardType = await db.findOne(AccountType, { description: 'CREDIT_CARD' });
          if (creditCardType) account.accountTypeKey = creditCardType;
        }
        if (existingDeleted) existingDeleted.deletedAt = undefined;
        await db.persist(account).flush();
        return { account, replacesDerivedBalance };
      };
      // The bank can take long to answer, and the account may have been moved, deleted or hidden from
      // this member meanwhile. So an account already stored is read again under its lock, and written
      // only if it is still where this sync found it.
      const writeStored = (found: Account) => withAccountsLocked(em as unknown as SqlEntityManager, tenant.tenantKey.tenantKey, [found.accountKey], async (tx) => {
        if (!await rereadForSync(tx, found, tenant)) return null;
        // A uid or IBAN lookup can already have found the account on its new session. A reconnect
        // moves both pointers together. This sync would change just the bank connection.
        if (found.enableBankingConnectionKey && found.bankConnectionKey && found.bankConnectionKey.bankConnectionKey !== connection.bankConnectionKey) return null;
        return write(tx, found);
      });
      const wasExisting = Boolean(existingActive);
      // Created here only when this flush inserted it: on a unique conflict another sync made it.
      let createdHere = false;
      let stored: Awaited<ReturnType<typeof writeStored>>;
      try {
        if (existingActive) stored = await writeStored(existingActive);
        else {
          // A new account belongs to the connection's household; an existing one is already in it.
          stored = await write(em, em.create(Account, { accountId, tenantKey: tenant.tenantKey }));
          createdHere = true;
        }
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error;
        const reloaded = await em.findOne(Account, { accountId, ...household, deletedAt: undefined });
        if (!reloaded) throw error;
        stored = await writeStored(reloaded);
      }
      if (!stored) {
        skippedAccountIds.push(accountId);
        log.info({ accountKey: existingActive?.accountKey, bankConnectionKey: connection.bankConnectionKey }, 'Account initial sync skipped an account that changed hands while the bank answered');
        continue;
      }
      if (balanceRefreshed) deps.bankBalances?.set(stored.account.accountKey, bankBalanceOf(stored.account));
      // Stored: nothing to put back any more, and putting it back would undo the write.
      accountsBefore.length = 0;

      // A new bank-linked account (SimpleFIN's arrive here; Enable Banking's usually already exist).
      if (createdHere && 'upsert' in em) {
        await recordAccountCreated(em as Pick<EntityManager, 'upsert'>, tenant.appuserKey, { method: 'bank_connection' });
      }
      fulfilled.push({ accountId, created: !wasExisting, institutionId });
      if (fetched.skippedCode) {
        balanceUnavailableCode ??= fetched.skippedCode;
        if (fetched.skippedRetryable) balanceUnavailableRetryable = true;
      }
      if (!balanceRefreshed) balanceUnavailableAccountIds.push(accountId);
      if (stored.replacesDerivedBalance) derivedBalanceReplacedAccountIds.push(accountId);
      } catch (error) {
        // The accounts and the phases share one entity manager. An account whose update failed would
        // otherwise carry it into the next account's flush, and the transaction phase's, which would
        // fail the same way or store it as though this account had synced.
        for (const { account: touched, fields } of accountsBefore) {
          Object.assign(touched, fields);
          // What the flush itself touched (`updatedAt`). Best-effort: the values above are already undone.
          if (touched.accountKey) await em.refresh?.(touched, { filters: false }).catch((failure: unknown) => { log.warn({ accountId, error: sanitizeError(failure) }, 'Reading an account again after its update failed did not work'); });
        }
        failedAccountIds.push(accountId);
        if (isProviderRejection(error)) rejectedCount += 1;
        const outage = phaseOutageCodeOf(error);
        if (outage) outageByAccount.set(accountId, outage);
        reportedErrorCode ??= providerReportedCodeOf(error);
        rateLimited = providerRateLimitOf(error);
        if (rateLimited) {
          // Every further call spends quota the provider has just refused. The accounts not yet
          // visited count as failed, so nothing marks them fresh.
          failedAccountIds.push(...accountIds.slice(index + 1));
          log.warn({ accountId, rateLimited, requisitionId }, 'Account initial sync stopped: provider rate limit');
          break;
        }
        log.warn({ accountId, error: sanitizeError(error), requisitionId }, 'Account initial sync account fetch failed');
        const providerResponse = sanitizeProviderResponse(error);
        const providerError = providerErrorInfoOf(error);
        // A database error is reported by its reason only: its message can quote the row.
        reportAccountFailure(reportableSyncError(error), {
          ...(providerResponse || providerError ? { extra: { ...(providerError ? { providerError } : {}), ...(providerResponse ? { providerResponse } : {}) } } : {}),
          tags: { accountId, requisitionId, stage: 'account-phase' },
        });
      }
    }
    const accountsFetched = fulfilled.length;
    // Accounts that stay with another household, or were skipped, are no part of this connection's run.
    const accountsListed = accountIds.length - skippedAccountIds.length;
    const accountsToSync = accountsListed - heldByAnotherHouseholdAccountIds.length;
    const everyAccountHeldElsewhere = accountsListed > 0 && accountsToSync === 0;
    const outageCode = sharedOutageCodeOf(failedAccountIds, outageByAccount);
    const result: AccountInitialSyncAccountsResult = {
      accountsCreated: fulfilled.filter((r) => r.created).length,
      accountsFailed: failedAccountIds.length,
      accountsFetched,
      accountsTotal: accountsListed,
      accountsUpdated: fulfilled.filter((r) => !r.created).length,
      appuserKey: getAppuserKey(appuserRef),
      balanceUnavailableAccountIds,
      ...(balanceUnavailableCode ? { balanceUnavailableCode } : {}),
      ...(balanceUnavailableAccountIds.length > 0 ? { balanceUnavailableRetryable } : {}),
      ...(derivedBalanceReplacedAccountIds.length > 0 ? { derivedBalanceReplacedAccountIds } : {}),
      failedAccountIds,
      ...(heldByAnotherHouseholdAccountIds.length > 0 ? { heldByAnotherHouseholdAccountIds } : {}),
      institutionIds: [...institutionIds],
      requisitionId,
      requisitionKey,
      // An aggregator's own error report, or a balance the bank did not give, keeps an otherwise
      // complete run partial, so it is recorded.
      status: accountIds.length === 0 || (accountsFetched === 0 && accountsListed > 0) ? 'failed' : failedAccountIds.length === 0 && balanceUnavailableAccountIds.length === 0 && !reportedErrorCode ? 'completed' : 'partial',
      ...(accountsFetched === 0 && accountsToSync > 0 && rejectedCount === accountsToSync ? { everyAccountRejected: true } : {}),
      ...(rateLimited ? { rateLimited } : {}),
      ...(everyAccountHeldElsewhere
        ? { reportedErrorCode: 'account_in_other_household' as const }
        : reportedErrorCode
          ? { reportedErrorCode }
          : outageCode ? { reportedErrorCode: outageCode } : {}),
    };

    if (input.correlationId && input.queueJobId) {
      await bg.heartbeatJob(input.correlationId, input.queueJobId, { progress: { ...result }, stage: 'account.initial-sync:syncing-accounts' });
    }

    log.info({ requisitionKey, status: result.status }, 'Account initial sync account domain completed');
    return result;
  }

  /**
   * One account's balances. A failure the sync can go on without (`skippableBalanceFailureCodeOf`:
   * the bank is down, slow or failing, or refuses the balances call) is logged with the provider's own
   * code and returns no balances, so the account keeps its last balance and its transactions still
   * sync. Anything else (a rate limit, a lost consent) is thrown and fails the account as before.
   */
  private async fetchBalance(
    client: BankProvider,
    connection: BankConnectionRef,
    accountId: string,
    requisitionId: string,
    log: Pick<typeof logger, 'warn'>,
  ): Promise<{ balances?: BankProviderBalance[]; skippedCode?: BankReportedErrorCode; skippedRetryable?: boolean }> {
    try {
      return { balances: await client.getBalances(connection, accountId) };
    } catch (error) {
      const skippedCode = skippableBalanceFailureCodeOf(error);
      if (!skippedCode) throw error;
      log.warn({ accountId, error: sanitizeError(error), requisitionId, skippedCode }, 'Account initial sync balance fetch failed; keeping the last balance');
      return { skippedCode, skippedRetryable: isRetryableBalanceFailure(error) };
    }
  }

  /**
   * The provider seam. Everything below this point in `syncAccountsForRequisition` reads only
   * the normalized `SyncTarget` fields, never a provider name or entity.
   */
  private resolveSyncTarget(input: { connection: BankConnectionRef }, deps: Deps): SyncTarget {
    if (!deps.provider) throw new InternalServerError('Bank sync provider is not configured');
    if (input.connection.status !== BankConnectionStatus.LINKED) throw new ConflictError('Bank connection is not linked');
    return {
      appuserRef: input.connection.appuserId,
      client: deps.provider,
      connection: input.connection,
      provider: deps.provider.institutionProvider,
      requisitionId: input.connection.externalId,
      requisitionKey: input.connection.bankConnectionKey,
    };
  }
}

function balanceReferenceDate(balances: { referenceDate?: string }[]): Date | undefined {
  const value = balances.find((item) => item.referenceDate)?.referenceDate;
  const date = value ? new Date(value) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
}

/** The fields the account phase writes on an account. */
const SYNCED_ACCOUNT_FIELDS = [
  'accountFinancialInstitutionKey', 'accountId', 'accountName', 'accountNumber', 'accountOwnerAppuserKey', 'accountTypeKey', 'appuserCurrencyBalance', 'balance', 'balanceDerivedAt',
  'balanceIncludesPending', 'bankConnectionKey', 'currencyKey', 'deletedAt', 'fxStatus', 'holderName', 'openingBalance', 'openingBalanceDate', 'refreshedAt',
] as const satisfies readonly (keyof Account)[];
type SyncedAccountField = (typeof SYNCED_ACCOUNT_FIELDS)[number];

function getAppuserKey(appuserKey?: unknown): number {
  if (typeof appuserKey === 'number') return appuserKey;
  if (appuserKey && typeof appuserKey === 'object' && typeof (appuserKey as { appuserKey?: unknown }).appuserKey === 'number') return (appuserKey as { appuserKey: number }).appuserKey;
  return 0;
}

/**
 * Whether the person connected the bank again after deleting the account, which brings it back with
 * its history. A sync over a connection they already had, or the one the account was deleted on,
 * never does: the bank lists the account on every sync, deleted here or not.
 *
 * Both times are whole milliseconds, so a connection made right after the deletion can carry the
 * same one. It counts as a reconnect: the account comes back, where it can be deleted again,
 * instead of staying missing from a bank the person just connected.
 */
async function isReconnectedSinceDeletion(em: NonNullable<Deps['em']>, account: Account, connection: BankConnectionRef): Promise<boolean> {
  if (account.bankConnectionKey?.bankConnectionKey === connection.bankConnectionKey) return false;
  const stored = await em.findOne(BankConnection, { bankConnectionKey: connection.bankConnectionKey }, { filters: false });
  return Boolean(stored?.createdAt && account.deletedAt && stored.createdAt.getTime() >= account.deletedAt.getTime());
}

function isUniqueConstraintError(error: unknown) {
  if (error instanceof UniqueConstraintViolationException) return true;
  if (error instanceof Error && /unique|duplicate/i.test(error.message)) return true;
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && DUPLICATE_ERROR_CODES.has(code)) return true;
  }
  return false;
}

function pickSyncedFields(account: Account): Pick<Account, SyncedAccountField> {
  return Object.fromEntries(SYNCED_ACCOUNT_FIELDS.map((field) => [field, account[field]])) as Pick<Account, SyncedAccountField>;
}

/** The balance in the owner's currency at today's rate; with no rate, none (`missing`), never the raw one. */
async function resolveAppuserCurrencyBalance(em: NonNullable<Deps['em']>, accountCurrency: Currency, holder: AccountHolder, balance: number): Promise<FxConversion> {
  const appuserCurrency = holder.currencyKey as Currency | undefined;
  if (!appuserCurrency) return { amount: null, fxStatus: FxStatus.MISSING, rate: null };
  return convertWithStatus(em as unknown as EntityManager, balance, accountCurrency, appuserCurrency, new Date(), rateScope(holder.tenantKey));
}

/** An error as it may be logged; a database error by its reason only (`reportableSyncError`), since its message can quote the row. */
function sanitizeError(thrown: unknown) {
  const error = reportableSyncError(thrown);
  if (!error || typeof error !== 'object') return { message: String(error) };
  const safe = error as { code?: unknown; message?: unknown; name?: unknown; status?: unknown };
  return {
    code: typeof safe.code === 'string' ? safe.code : undefined,
    message: typeof safe.message === 'string' ? safe.message : undefined,
    name: typeof safe.name === 'string' ? safe.name : undefined,
    providerError: providerErrorInfoOf(error),
    providerResponse: sanitizeProviderResponse(error),
    status: typeof safe.status === 'number' || typeof safe.status === 'string' ? safe.status : undefined,
  };
}

/**
 * An Axios rejection stringifies to "Request failed with status code 409" and nothing more — the
 * provider's own explanation lives on `error.response.data`, so both sinks here attach it: a bare
 * status code is not a diagnosis.
 *
 * The provider answers with a small JSON object, none of whose keys are expected to be
 * sensitive — but this is a bank integration and the body is not under our control, so it
 * goes through `redactSensitiveData` (which blanks `iban`, `account*`, `email`, `token`, … at any
 * depth) and is length-capped before it can reach Sentry. Returns `undefined` when there is no
 * response at all, so a plain `Error` adds no empty scaffolding to the event.
 */

export default new AccountInitialSyncAccountService();
