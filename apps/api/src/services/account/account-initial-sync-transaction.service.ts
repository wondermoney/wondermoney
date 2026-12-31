import crypto from 'node:crypto';

import { type EntityData, type EntityManager, type FilterQuery, QueryOrder, UniqueConstraintViolationException } from '@mikro-orm/core';
import { generateInternalTransactionId } from '@wondermoney/shared';

import { DI } from '@app/database/di';
import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { BankConnectionStatus } from '@entity/BankConnection';
import { Currency } from '@entity/Currency';
import { FxStatus, SettlementBasis, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionStatus } from '@entity/TransactionStatus';
import { TransactionType } from '@entity/TransactionType';
import type { BankBalance } from '@service/account/account-initial-sync-account.service';
import { pairCertain } from '@service/account/card-date-correction';
import { endUnlinkedBankRows, SYNC_BATCH_ROWS, type SyncedRow, SyncedRowBatch } from '@service/account/synced-row-batch';
import { BankConnectionNotFoundError, type BankReportedErrorCode, ConsentExpiredError } from '@service/bank-providers/errors';
import type {
  BankConnectionRef,
  BankProvider,
  BankProviderTransaction,
  BankProviderTransactions,
  BankStableIdFields,
  BankTransactionIdentity,
} from '@service/bank-providers/types';
import { type AccountFailureReporter, captureAccountFailure } from '@service/bank-sync-run/bank-sync-run';
import { reportableSyncError } from '@service/bank-sync-run/database-error';
import { isAccountUnavailable, isProviderRejection, isProviderTimeout, type PhaseOutageCode, phaseOutageCodeOf, providerErrorInfoOf, type ProviderRateLimit, providerRateLimitOf, providerReportedCodeOf, sharedOutageCodeOf } from '@service/bank-sync-run/provider-failure';
import { ACCOUNT_HOLDER_POPULATE, accountHolder, type AccountHolder, categorizingMember, isOwnedBy, memberMaySync, rereadForSync } from '@service/bank-sync/account-holder';
import { checkBankBalance } from '@service/bank-sync/balance-check.service';
import { connectionHousehold } from '@service/bank-sync/connection-household';
import { CARD_HISTORY_ATTEMPTS, cardHistoryDays, fetchWindowFor, FULL_HISTORY_WINDOW_DAYS, historyWindowFor, SyncDeadlineReachedError, TransactionPageLimitError } from '@service/bank-sync/sync-window';
import { isCardAccount, legacyBookingFirstDate, syncedTransactionDate, syncedTransactionDates } from '@service/bank-sync/synced-transaction-date';
import { convertWithStatus, rateScope } from '@service/currency/exchange-rate';
import { linkPostedInstallments } from '@service/installment/installment-plan.service';
import { checkSyncReviews } from '@service/loan/loan-balance-guard';
import backgroundOperationService from '@service/operations/background-operation.service';
import type { Enqueue } from '@service/queue/enqueue';
import { triggerRecurringDetectionAfterTransactionIngestion } from '@service/recurring/post-transaction-ingestion-detection.service';
import { applyRulesToNewTransactions } from '@service/rules/rule-application.service';
import { bankMerchantNames, type RuleWrittenFields, ruleWrittenFieldsOnAccount } from '@service/rules/rule-written-fields';
import { enqueueTransactionEnrichmentForTenant } from '@service/transaction-enrichment/transaction-enrichment-enqueue.service';
import { balancesDiffer, chainOpeningAt, deriveChainWithoutProviderBalance, derivedBalanceFromChain, endRowsOnAccountBalance, isForeignToAccount, rebuildChainAt, recalculateChainFromAccountBalance } from '@service/transaction/balance-chain.service';
import { bankDatedIn, bankDateOf, hasOwnDate } from '@service/transaction/bank-transaction-date';
import { applyBayesCategorization, type BayesCategorizationBatch, prepareBayesCategorization } from '@service/transaction/bayes-categorization.service';
import { normalizeMerchantName } from '@service/transaction/merchant-normalization';
import { categorizeNewTransactions } from '@service/transaction/new-transaction-categorization';
import { daysSince, DEFAULT_PENDING_GRACE_DAYS, logDryRunExpirations, oldestPendingDate, PENDING_LOOKBACK_DAYS, planPendingExpirations, wasAskedAbout } from '@service/transaction/pending-expiry.service';
import { counterpartyFromText, DEFAULT_DATE_WINDOW_DAYS, namedInText, namesAgree, PROMOTION_SOURCE } from '@service/transaction/pending-posted-match.service';
import { bankMerchantNameOf, bankSettlementAmountOf, type BookedMatchable, getReconciliationMode, isDatedAfter, logDryRunPromotions, type PendingMatchable, pendingMatchableOf, type PlannedPromotion, planPromotions } from '@service/transaction/pending-reconciliation.service';
import { TransactionAuditService } from '@service/transaction/transaction-audit.service';
import { addedEntryOf, lockTransactionRows, withAccountsLocked } from '@service/transaction/transaction-lock';
import { enrichTransactionMetadata, isTransactionMetadataEnrichmentEnabled } from '@service/transaction/transaction-metadata-enrichment.service';
import { reconcileSplitsWithAmount } from '@service/transaction/transaction-split.service';
import { reconcileTransfers } from '@service/transaction/transfer-matching.service';
import { safeErrorReason } from '@utils/database-error';
import { sanitizeProviderResponse } from '@utils/error-sanitizer';
import { InternalServerError } from '@utils/errors';
import { writeIsolated } from '@utils/isolated-write';
import logger from '@utils/logger';
import { convertMoney, roundMoney, toNumber } from '@utils/money';

/** See the identical note in `account-initial-sync-account.service.ts` — `requisitionId`/
 * `requisitionKey` are provider-agnostic sync-target identity fields. */
export interface AccountInitialSyncTransactionsResult { accountsFailed: number; accountsProcessed: number; accountsTotal: number; appuserKey: number; everyAccountRejected?: boolean; failedAccountIds: string[]; /** Accounts whose bank refused the asked period, and the first day of the shorter window fetched instead. */ historyShortened?: { accountId: string; fetchedFrom: string }[]; rateLimited?: ProviderRateLimit; /** What the aggregator reported for an account that failed. */ reportedErrorCode?: 'consent_expired' | BankReportedErrorCode; requisitionId: string; requisitionKey: number; status: 'completed' | 'failed' | 'partial'; transactionsCategorized: number; transactionsCreated: number; transactionsFailed: number; transactionsFetched: number; transactionsSkipped: number; /** Accounts the bank no longer gives access to: neither synced nor failed, and never reported as errors. */ unavailableAccountIds?: string[]; }

/** One provider transaction row, re-exported under the name the sync services and tests use. */
export type BankSyncTransaction = BankProviderTransaction;
export type StableIdFields = BankStableIdFields;
interface Deps {
  backgroundOperationService?: typeof backgroundOperationService;
  /** The balances the account phase read from the bank in this run, by account key. */
  bankBalances?: ReadonlyMap<number, BankBalance>;
  /** Epoch ms after which no further account is started (`runBankSyncPhases`). */
  deadlineAt?: number;
  em?: EntityManager;
  enqueue?: Enqueue;
  logger?: Pick<typeof logger, 'error' | 'info' | 'warn'>;
  /** The aggregator to sync through; tests inject a fake, production gets it from the registry. */
  provider?: BankProvider;
  /** Where an account the phase failed on goes; a run reports them once (`runBankSyncPhases`). */
  reportAccountFailure?: AccountFailureReporter;
}

/**
 * `referenceRekeyed`: a row the bank names by an `entry_reference` no stored row carries, which matched
 * a stored row by its content and gave it that reference (a joint account now fetched through the other
 * holder's consent, whose bank may name the same transactions otherwise).
 */
interface PersistOutcome { created: number; createdKey?: number; failed: number; notStored?: SyncedTransactionNotStoredError; referenceRekeyed?: boolean; reviewed?: number[]; skipped: number; tenantKey?: number }

/** What `correctCardDates` did: the rows it stored and those it could not, how many days back a date may have changed, and the loan repayments marked for review. */
interface CardDateCorrection { corrected: number; days: number; failed: number; reviewed: number[]; seen: CardDateCounts }

/**
 * Why `correctCardDates` corrected as many rows as it did, for its log: the rows the bank sent, those of
 * them bought on another day than they were booked, those recognised among the stored ones, and those
 * recognised under another date.
 */
interface CardDateCounts { boughtAnotherDay: number; matched: number; misdated: number; received: number }

/**
 * A row the bank sent that the sync could not store. Its message names only the reason, the driver
 * error's name, SQLSTATE, constraint and column. The driver error itself is not kept: its message
 * can quote the row (amounts, merchants), and neither Sentry nor the log (which reaches Sentry
 * Logs) may carry it.
 */
export class SyncedTransactionNotStoredError extends Error {
  constructor(reason: string) {
    super(`Synced transaction not stored: ${reason}`);
    this.name = 'SyncedTransactionNotStoredError';
  }
}

function notStored(reason: string): PersistOutcome {
  return { created: 0, failed: 1, notStored: new SyncedTransactionNotStoredError(reason), skipped: 0 };
}

function notStoredBy(error: unknown): PersistOutcome {
  return { created: 0, failed: 1, notStored: new SyncedTransactionNotStoredError(safeErrorReason(error)), skipped: 0 };
}

/** The provider seam — see the identical-purpose `SyncTarget` in
 * `account-initial-sync-account.service.ts` for the full rationale. */
interface SyncTarget { appuserRef: number; client: BankProvider; connection: BankConnectionRef; requisitionId: string; requisitionKey: number; transactionIdentity: BankTransactionIdentity; }

const DUPLICATE_ERROR_CODES = new Set(['23505']);
/** An aggregator's own code for a transaction period the bank refuses (Enable Banking's). */
const PERIOD_REFUSED_CODES = new Set(['WRONG_TRANSACTIONS_PERIOD']);
/** What a row outside the running-balance chain carries (PENDING, EXPIRED). */
const NO_RUNNING_BALANCE = { appuserCurrencyBalance: null, balance: null } as const;

class AccountInitialSyncTransactionService {
  async syncTransactionsForRequisition(
    input: {
      connection: BankConnectionRef; correlationId?: string; /** Accounts whose derived balance the account phase has just replaced with the bank's. */ derivedBalanceReplacedAccountIds?: string[];
      /** Days back to ask the bank for: every account's window, or with `maxFetchWindowDays` the least a catch-up asks for (`fetchWindowFor`). */
      fetchWindowDays?: number;
      /** Set, each account catches up from its last transactions refresh, asking for at most this many days (`fetchWindowFor`). */
      maxFetchWindowDays?: number;
      queueJobId?: string; /** Accounts the account phase did not refresh a balance for (refused, missing, or the account failed). */ staleBalanceAccountIds?: string[];
    },
    deps: Deps = {},
  ): Promise<AccountInitialSyncTransactionsResult> {
    const em = deps.em ?? DI.em;
    const log = deps.logger ?? logger;
    const bg = deps.backgroundOperationService ?? backgroundOperationService;
    const report = deps.reportAccountFailure ?? captureAccountFailure;
    const metadataEnrichmentEnabled = isTransactionMetadataEnrichmentEnabled();

    const target = this.resolveSyncTarget(input, deps);
    const { appuserRef, client, connection, requisitionId, requisitionKey, transactionIdentity } = target;
    const enableBanking = transactionIdentity.column === 'enableBankingTransactionId';

    // The connection's own household, as in the account phase (`connectionHousehold`).
    const tenant = await connectionHousehold(em, connection, log);

    // `bankConnectionKey` is the provider-agnostic pointer; the legacy Enable Banking column is
    // the fallback for a row the start-up backfill has not reached yet. It is followed to the
    // connection it stands for: the two tables number theirs apart, so its own number says nothing.
    // Only the household's own accounts: their transactions are the ones this sync may touch.
    // Stalest first: a run that reaches its deadline leaves the freshest accounts for the next one,
    // so the same accounts are never starved run after run.
    const linkedAccounts = await em.find(Account, {
      $or: [
        { bankConnectionKey: connection.bankConnectionKey },
        { bankConnectionKey: null, enableBankingConnectionKey: { bankConnectionKey: connection.bankConnectionKey } },
      ],
      deletedAt: undefined,
      tenantKey: tenant.tenantKey,
    } as FilterQuery<Account>, { orderBy: { transactionsRefreshedAt: QueryOrder.ASC_NULLS_FIRST }, populate: ['accountTypeKey', ...ACCOUNT_HOLDER_POPULATE] });
    // An account of another member's syncs here only while this connection's member still sees it.
    const accounts: Account[] = [];
    for (const account of linkedAccounts) if (await memberMaySync(em, account, tenant)) accounts.push(account);
    if (accounts.length === 0) return this.emptyResult(requisitionId, requisitionKey, appuserRef);

    const txnStatusBooked = await this.findTransactionStatus(em, ['BOOKED']);
    const txnStatusPending = await this.findTransactionStatus(em, ['PENDING']);
    const txnStatusExpired = await this.findTransactionStatus(em, ['EXPIRED']);
    const reconciliationMode = getReconciliationMode();
    const transactionTypes = await this.loadTransactionTypes(em);
    const currencies = new Map<string, Currency | null>();
    const settledStatusByName = { BOOKED: txnStatusBooked, PENDING: txnStatusPending };

    // Whose rows each account's are, and whose categories they get (`account-holder.ts`); and the rows
    // created, by the person whose categories they get.
    const holderOf = (account: Account) => accountHolder(account, tenant);
    const categorizedFor = new Map<number, Appuser>();
    for (const account of accounts) categorizedFor.set(account.accountKey, await categorizingMember(em, holderOf(account), tenant));
    const createdFor = new Map<number, number[]>([...categorizedFor.values()].map((person) => [person.appuserKey, []]));
    // Train each of these people's local model once for this sync; every row the sync creates for them
    // reuses it. Best-effort: a training failure leaves no batch and the sync untouched.
    const bayesBatches = new Map<number, BayesCategorizationBatch>();
    for (const viewerAppuserKey of createdFor.keys()) {
      const batch = await prepareBayesCategorization(em, { tenantKey: tenant.tenantKey.tenantKey, viewerAppuserKey }).catch((error: unknown) => {
        log.warn({ error: sanitizeError(error) }, 'Bayes categorization training failed');
        return null;
      });
      if (batch) bayesBatches.set(viewerAppuserKey, batch);
    }

    let transactionsCreated = 0; let transactionsCategorized = 0; let transactionsFetched = 0; let transactionsFailed = 0; let transactionsSkipped = 0;
    const failedAccountIds: string[] = []; const processedAccountIds = new Set<string>(); const affectedTenantKeys = new Set<number>();
    // See `account-initial-sync-account.service.ts`: a rate limit stops the loop, and a 400/401 on
    // every account is reported so the worker can check whether the consent ended.
    let rateLimited: ProviderRateLimit | undefined; let rejectedCount = 0;
    let reportedErrorCode: AccountInitialSyncTransactionsResult['reportedErrorCode'];
    let expiredConsentCount = 0;
    let missingConnection: BankConnectionNotFoundError | undefined;
    const historyShortened: { accountId: string; fetchedFrom: string }[] = [];
    // What the run learned of an account itself, written once at the end with its freshness. Set on the
    // account meanwhile, it would be written by whichever row is stored next, and fail it if refused.
    const historyWindowDaysByAccount = new Map<number, number>();
    const goneSinceByAccount = new Map<number, Date>();
    // The account phase could not refresh these balances, so `account.balance` is the last one the
    // bank gave. Rebuilding a chain backwards from it would shift every older row by whatever this
    // batch added; the balance is derived from the stored chain instead (`deriveStaleBalance`).
    const staleBalanceAccountIds = new Set(input.staleBalanceAccountIds ?? []);
    const derivedBalanceReplacedAccountIds = new Set(input.derivedBalanceReplacedAccountIds ?? []);
    // Accounts that failed with an outage: the bank took too long (a timeout, or the run's deadline
    // reached before they were started), or the bank failed. The run says `timeout` or
    // `institution_unavailable` only when every account it failed on failed the same way.
    const outageByAccount = new Map<string, PhaseOutageCode>();
    // Accounts the bank no longer gives access to (closed there, or left out of the consent): gone,
    // not failing, so they are never reported to Sentry.
    const unavailableAccountIds: string[] = [];
    // Accounts whose transactions the bank sent: available at the bank, whether or not every row stored.
    const answeredAccountIds = new Set<string>();
    const fetchWindow = { maxDays: input.maxFetchWindowDays, minDays: input.fetchWindowDays ?? FULL_HISTORY_WINDOW_DAYS };
    // The widest window the bank answered, which transfer matching then covers. Never narrower than
    // the least any account asks for, so a fixed window (an initial sync) is matched as before.
    let widestFetchedWindowDays = fetchWindow.minDays;
    // Accounts whose catch-up the bank could not answer, synced over the short window instead: their
    // refresh stays put, so the next run asks for the catch-up again.
    const catchUpOwedAccountIds = new Set<string>();
    // Loan repayments this sync marked for review. Kept across the accounts: a later account's rows can make room for one of an earlier account.
    const reviewed: number[] = [];
    // Another member's accounts that this connection stopped serving while the phase ran: no part of it.
    const leftAccounts = new Set<Account>();
    const leave = (account: Account) => {
      leftAccounts.add(account);
      log.info({ accountKey: account.accountKey, bankConnectionKey: connection.bankConnectionKey }, 'Account initial sync skipped another member\'s account that this connection no longer serves');
    };
    for (const [index, account] of accounts.entries()) {
      if (deps.deadlineAt !== undefined && Date.now() >= deps.deadlineAt) {
        const rest = accounts.slice(index).map((later) => later.accountId ?? String(later.accountKey));
        failedAccountIds.push(...rest);
        for (const id of rest) outageByAccount.set(id, 'timeout');
        log.warn({ accountsLeft: rest.length, requisitionId }, 'Account initial sync stopped: the run reached its deadline');
        break;
      }
      let accountCreated = 0; let accountFailed = 0; let accountSkipped = 0; let accountNotStored: SyncedTransactionNotStoredError | undefined;
      try {
        // The phase can last long: another member's account may have been hidden from this one, moved or
        // deleted since it began.
        if (!isOwnedBy(account, tenant) && !await rereadForSync(em, account, tenant)) {
          leave(account);
          continue;
        }
        // A credit card's rows are dated by the purchase, not the booking (`synced-transaction-date.ts`).
        const card = isCardAccount(account);
        const holder = holderOf(account);
        const categorizer = categorizedFor.get(account.accountKey) ?? holder.appuserKey;
        const createdKeys = createdFor.get(categorizer.appuserKey) ?? [];
        const fetched = await this.fetchTransactionWindow({ account, client, connection, deadlineAt: deps.deadlineAt, log, minDays: fetchWindow.minDays, pendingDays: await this.pendingWindowDays(em, account, enableBanking), report, requisitionId, windowDays: fetchWindowFor(account, fetchWindow) });
        const transactions = fetched.response;
        answeredAccountIds.add(account.accountId ?? String(account.accountKey));
        widestFetchedWindowDays = Math.max(widestFetchedWindowDays, fetched.windowDays);
        if (!fetched.whole) catchUpOwedAccountIds.add(account.accountId ?? String(account.accountKey));
        if (transactions.fetchedFrom) {
          // The bank refused the asked period and served a shorter one; recorded on the run's result.
          // A fixed window (an initial sync, run just after the user authenticated) records it on the
          // account too, so the next sync that asks for more asks for this instead. A catch-up does
          // not: a bank may refuse it a period a fresh authentication would serve, and the record
          // would shorten the next reconnect's history for good.
          historyShortened.push({ accountId: account.accountId ?? String(account.accountKey), fetchedFrom: transactions.fetchedFrom });
          const servedDays = windowDaysFrom(transactions.fetchedFrom);
          if (servedDays !== undefined && input.maxFetchWindowDays === undefined) historyWindowDaysByAccount.set(account.accountKey, servedDays);
          log.info({ accountId: account.accountId, fetchedFrom: transactions.fetchedFrom, requisitionId }, 'Account initial sync fetched a shorter transaction history');
        }
        // Before this fetch's rows are looked up: a row whose date is corrected is then found under its new id.
        let datesCorrected = false;
        if (cardHistoryDays(account, card) > 0) {
          const correction = await this.correctCardDates(em, { account, client, connection, currencies, deadlineAt: deps.deadlineAt, enableBanking, fetched, holder, log, metadataEnrichmentEnabled, statuses: settledStatusByName, transactionTypes });
          reviewed.push(...correction.reviewed);
          datesCorrected = correction.days > 0;
          // A corrected row may now be the other half of a transfer, or no longer be one.
          widestFetchedWindowDays = Math.max(widestFetchedWindowDays, correction.days);
        }
        // The first day this fetch says anything about: an older pending is not missing from it.
        const coveredFrom = windowStartOf(transactions.coveredFrom ?? transactions.fetchedFrom, fetched.windowDays);
        const identity = stableIdentityOf(account, enableBanking);
        const accountStableId = identity.id;
        const historyThrough = enableBanking ? account.legacyBankHistoryThrough : null;
        const afterExistingHistory = (row: BankSyncTransaction) => {
          if (!historyThrough) return true;
          const dates = syncedTransactionDates(row, { card });
          return dates.length > 0 && dates.every((date) => date.toISOString().slice(0, 10) > historyThrough);
        };
        const prefix = transactionIdentity.prefix;
        // An `entry_reference` this fetch gives two different transactions identifies neither: those
        // rows are keyed on their content instead. Logged by count only: the reference names a row.
        const unshared = enableBanking ? withoutReusedEntryReferences(accountStableId, { booked: transactions.booked ?? [], pending: transactions.pending ?? [], voided: transactions.voided ?? [] }, card) : { booked: transactions.booked ?? [], pending: transactions.pending ?? [], reused: 0, voided: transactions.voided ?? [] };
        if (unshared.reused > 0) log.warn({ accountId: account.accountId, entryReferencesReused: unshared.reused, requisitionId }, 'Enable Banking sent one entry_reference for different transactions; keying them on their content');
        // Nor does one that says there is none, or that another transaction is already stored under.
        const listed = enableBanking ? await withoutReferencesOfOtherRows(em, account, unshared, { card, metadataEnrichmentEnabled }) : { ...unshared, reusedAcrossSyncs: 0 };
        if (listed.reusedAcrossSyncs > 0) log.warn({ accountId: account.accountId, entryReferencesReused: listed.reusedAcrossSyncs, requisitionId }, 'Enable Banking gave a stored transaction\'s entry_reference to another one; keying it on its content');
        // Identical id-less rows are told apart by their position among their twins, counted per
        // list: a pending row and its booked version must not shift each other's identity.
        const booked = withStableIdOccurrences(accountStableId, listed.booked, { card, prefix }).filter(afterExistingHistory);
        const pending = withStableIdOccurrences(accountStableId, listed.pending, { card, prefix }).filter(afterExistingHistory);
        const voided = withStableIdOccurrences(accountStableId, listed.voided, { card, prefix }).filter(afterExistingHistory);
        accountSkipped += listed.booked.length + listed.pending.length - booked.length - pending.length;
        const listedPending = pendingNotListedAsBooked(accountStableId, pending, booked, transactionIdentity.prefix, { card });
        // What the household's rules wrote on this account's rows, for rows stored before the bank's
        // name was kept on them (transitional, `rule-written-fields.ts`): read once, when a row needs it.
        let ruleWrittenOnAccount: Promise<Map<number, RuleWrittenFields>> | undefined;
        const ruleWritten = (own: EntityManager = em) => (ruleWrittenOnAccount ??= ruleWrittenFieldsOnAccount(own, holder.tenantKey.tenantKey, account.accountKey));
        const fetchContext = enableBanking ? await newFetchContext(em, account, identity, { booked, pending: listedPending, voided }, { card, metadataEnrichmentEnabled, tenantKey: holder.tenantKey.tenantKey, unsettled: [txnStatusPending, txnStatusExpired].filter((status): status is TransactionStatus => status !== null), windowStart: coveredFrom }) : undefined;
        // A rejected or cancelled row is never ingested, and a stored copy (e.g. a legacy row stored
        // as booked) is retracted. Before promotions, so a voided pending can
        // never be promoted by an unrelated booked row of the same amount.
        if (txnStatusExpired) await this.applyVoids(em, account, voided, txnStatusExpired, enableBanking);
        // Pending→posted reconciliation. `apply` promotes/expires in place (live);
        // `dry_run` only logs intended changes. Off = kill switch. Always before the persist loop so a
        // promoted pending is then found by provider-id dedup and updated (never duplicated).
        if (reconciliationMode !== 'off' && txnStatusPending) {
          const seenPendingIdentities = new Set<string>();
          // An id-less Enable Banking pending is stored under its stable hash, so that hash is one
          // of its identities too; without it a pending still in the feed would expire after the grace window.
          // A pending stored under the other hash (`otherSchemeStableId`), or under the hash of the
          // account's previous identity (`previousStableIds`), is still in the feed too.
          for (const row of pending) { const tx = row as Partial<BankSyncTransaction>; for (const id of [tx.transactionId, tx.internalTransactionId, tx.entryReference, ...(enableBanking ? [buildStableId(accountStableId, row, transactionIdentity.prefix, { card }), otherSchemeStableId(accountStableId, row, transactionIdentity.prefix, { card }), ...previousStableIds(identity, row, card)] : [])]) if (id) seenPendingIdentities.add(id); }
          if (reconciliationMode === 'apply') {
            const promotedKeys = await this.applyPromotions(em, account, holder, booked, { booked: txnStatusBooked, expired: txnStatusExpired, pending: txnStatusPending }, seenPendingIdentities, ruleWritten, coveredFrom, enableBanking, fetchContext);
            if (txnStatusExpired) await this.applyExpirations(em, account, txnStatusPending, txnStatusExpired, seenPendingIdentities, promotedKeys, coveredFrom, historyThrough);
          } else {
            const bookedMatchables = booked
              .map((row) => bookedMatchableOf(row, card))
              .filter((matchable) => Number.isFinite(matchable.settlementAmount) && !Number.isNaN(matchable.transactionDate.getTime()));
            await logDryRunPromotions(em, { account, bookedRows: bookedMatchables, isListed: (pending) => isStillPending(pending, seenPendingIdentities), pendingStatus: txnStatusPending, ruleWritten, tenant: holder });
            await logDryRunExpirations(em, { account, coveredFrom, pendingStatus: txnStatusPending, seenIdentities: seenPendingIdentities });
          }
        }
        const rows: { pending: boolean; row: BankSyncTransaction }[] = [...listedPending.map((row) => ({ pending: true, row })), ...booked.map((row) => ({ pending: false, row }))];
        transactionsFetched += listed.pending.length + listed.booked.length;
        const accountTransactionsStart = createdKeys.length;
        let referencesRekeyed = 0;
        const count = (mapped: PersistOutcome) => {
          if (mapped.referenceRekeyed) referencesRekeyed += 1;
          reviewed.push(...(mapped.reviewed ?? []));
          accountCreated += mapped.created; accountSkipped += mapped.skipped; accountFailed += mapped.failed; accountNotStored ??= mapped.notStored; if (mapped.createdKey !== undefined) createdKeys.push(mapped.createdKey); if (mapped.created > 0 && mapped.tenantKey) affectedTenantKeys.add(mapped.tenantKey);
        };
        for (let start = 0; start < rows.length; start += SYNC_BATCH_ROWS) {
          const items = rows.slice(start, start + SYNC_BATCH_ROWS).map((item) => ({ ...item, ids: lookupIdsOf(identity, item.row, enableBanking, card) }));
          // On an entity manager of its own: one that held every row so far would go through them all at each write.
          const batchEm = em.fork({ keepTransactionContext: true });
          const batch = await SyncedRowBatch.open<PersistOutcome>(batchEm, {
            account,
            conversions: { codes: [...new Set(items.flatMap(({ row }) => row.transactionAmount?.currency ?? row.currency ?? []))], dates: items.map(({ row }) => syncedTransactionDate(row, { card })).filter((date) => !Number.isNaN(date.getTime())), to: holder.currencyKey.code },
            externalIds: enableBanking ? [] : items.flatMap(({ row }) => nonEmpty(row.transactionId) ?? []),
            idColumn: transactionIdentity.column,
            ids: [...new Set(items.flatMap(({ ids }) => ids))],
            tenantKey: holder.tenantKey.tenantKey,
          });
          if (fetchContext) fetchContext.isWaiting = (id) => batch.holds([id]);
          const store = () => batch.store(count, (stored) => this.rescaleSplit(batchEm, holder.tenantKey.tenantKey, stored));
          try {
            for (const { ids, pending: isPending, row } of items) {
              if (batch.holds(ids)) await store();
              const outcome = await this.persistTransaction(batchEm, account, holder, row, isPending, settledStatusByName, transactionTypes, currencies, batch, metadataEnrichmentEnabled, ruleWritten, enableBanking, fetchContext);
              fetchContext?.processedRows.add(row);
              if (outcome) count(outcome);
            }
          } catch (error) {
            // A row that fails the account: the rows before it are stored, and the account fails with its error.
            await store().catch(() => undefined);
            throw error;
          }
          await store();
        }
        // How often a stored row took a new reference by its content: expected after a joint account
        // moved to the other holder's consent, or a reconnect. Counts only: a reference names a row.
        if (referencesRekeyed > 0) log.info({ accountKey: account.accountKey, referencesRekeyed, requisitionId }, 'Enable Banking named stored transactions by new entry_references; matched them by content and re-keyed them');
        transactionsCategorized += await this.categorizeNewTransactions(em, categorizer, holder.tenantKey.tenantKey, createdKeys.slice(accountTransactionsStart));
        await this.auditMissingOccurrences(em.fork({ keepTransactionContext: true }), account, holder, booked, enableBanking, card);
        // The running balance is a chain over the whole account, not a per-batch suffix.
        // Persisting the batch above leaves the newly created rows without a balance and the rows it
        // updated with a stale one, so the chain is rebuilt here — every settled row on the account,
        // in `(transactionDate, transactionKey)` order, anchored on the provider's `account.balance`.
        //
        // Runs even when the batch is empty, and that is the point of putting it here: the account
        // phase has just written a fresh provider balance, so an idle account whose chain ends on the
        // *previous* balance is exactly the case where `account.balance` and the top of the
        // transactions list would silently disagree. Inside the try so a failure marks the account failed
        // rather than leaving a half-written chain.
        if (historyThrough) {
          if (!staleBalanceAccountIds.has(account.accountId ?? '') && account.balance != null) {
            // A gap near the migration must never shift the already recorded running balances.
            const firstNewDay = startOfNextUtcDay(historyThrough);
            await this.rebuildChain(em, holder, account, async (tx, stored) => {
              if (isOnConnection(stored, account, connection)) await restoreBankBalance(tx, stored, account, holder, deps.bankBalances?.get(account.accountKey));
              await endRowsOnAccountBalance(tx, stored, { $gte: firstNewDay });
            });
          }
        } else if (staleBalanceAccountIds.has(account.accountId ?? '')) {
          // No new balance to anchor on: derive it from the chain already stored.
          const derived = await this.deriveStaleBalance(em, account, holder, connection);
          if (derived) log.info({ accountId: account.accountId, derived: derived.derived, rewritten: derived.changed }, 'Rebuilt account running-balance chain without a new balance');
        } else {
          if (derivedBalanceReplacedAccountIds.has(account.accountId ?? '')) await this.logDerivedBalanceDrift(em, account, connection, log);
          const rewritten = await this.rebuildChain(em, holder, account, async (tx, stored) => {
            if (!isOnConnection(stored, account, connection)) {
              // Taken off the connection meanwhile. A rebuild would open a manual account on its opening
              // balance, away from the balance it holds, so its rows end on that one instead.
              await endRowsOnAccountBalance(tx, stored, { $ne: null });
              return 0;
            }
            await restoreBankBalance(tx, stored, account, holder, deps.bankBalances?.get(account.accountKey));
            return (await recalculateChainFromAccountBalance(tx, stored)).changed;
          });
          if (rewritten > 0) log.info({ accountId: account.accountId, rewritten }, 'Rebuilt account running-balance chain');
        }
        // Only a balance the bank gave now, and all it had to send with it, say whether the two agree.
        if (fetched.whole && accountFailed === 0 && !staleBalanceAccountIds.has(account.accountId ?? '')) {
          // Rows dated before the cut-over from GoCardless are never stored, though the balance counts them.
          const leftOut = historyThrough != null && booked.length + pending.length < listed.booked.length + listed.pending.length;
          await this.checkBalance(em, holder, account, connection, log, { card, fetchedFrom: coveredFrom, restart: datesCorrected || leftOut });
        }
        if (rows.length === 0) { processedAccountIds.add(account.accountId ?? String(account.accountKey)); continue; }
        if (input.correlationId && input.queueJobId) await bg.heartbeatJob(input.correlationId, input.queueJobId, { progress: { accountsProcessed: processedAccountIds.size, accountsTotal: accounts.length, failedAccountIds, ...(historyShortened.length > 0 ? { historyShortened } : {}), transactionsCategorized, transactionsCreated, transactionsFailed, transactionsFetched, transactionsSkipped }, stage: 'account.initial-sync:syncing-transactions' });
      } catch (error) {
        if (error instanceof BankConnectionNotFoundError) {
          missingConnection = error;
          break;
        }
        if (isAccountUnavailable(error)) {
          unavailableAccountIds.push(account.accountId ?? String(account.accountKey));
          // Named on the account itself, from the first sync the bank said so; stored below.
          goneSinceByAccount.set(account.accountKey, account.bankUnavailableSince ?? new Date());
          log.warn({ accountId: account.accountId, providerError: providerErrorInfoOf(error), requisitionId }, 'Account initial sync: the bank no longer gives access to this account');
          continue;
        }
        if (error instanceof SyncDeadlineReachedError) {
          // As an account the deadline left unstarted: failed for time, and the loop stops at the next one.
          failedAccountIds.push(account.accountId ?? String(account.accountKey));
          outageByAccount.set(account.accountId ?? String(account.accountKey), 'timeout');
          log.warn({ accountId: account.accountId, requisitionId }, 'Account initial sync stopped inside an account: the run reached its deadline');
          continue;
        }
        failedAccountIds.push(account.accountId ?? String(account.accountKey)); transactionsFailed += 1;
        if (isProviderRejection(error)) rejectedCount += 1;
        if (error instanceof ConsentExpiredError && error.confirmed) expiredConsentCount += 1;
        const outage = phaseOutageCodeOf(error);
        if (outage) outageByAccount.set(account.accountId ?? String(account.accountKey), outage);
        reportedErrorCode ??= providerReportedCodeOf(error);
        rateLimited = providerRateLimitOf(error);
        if (rateLimited) {
          // The accounts not yet fetched count as failed, so their freshness marker stays put.
          failedAccountIds.push(...accounts.slice(index + 1).map((rest) => rest.accountId ?? String(rest.accountKey)));
          log.warn({ accountId: account.accountId, rateLimited }, 'Account initial sync stopped: provider rate limit');
          break;
        }
        log.warn({ accountId: account.accountId, error: sanitizeError(error) }, 'Account initial sync transaction fetch failed');
        // This only ever logged, so the 48-incident data_validation cluster had no Sentry
        // event to investigate from — matching account-initial-sync-account.service.ts's per-account
        // catch, which does report. A database error (a flush in this account's step) is reported by
        // its reason only: its message can quote the row.
        const providerResponse = sanitizeProviderResponse(error);
        const providerError = providerErrorInfoOf(error);
        report(reportableSyncError(error), {
          ...(providerResponse || providerError ? { extra: { ...(providerError ? { providerError } : {}), ...(providerResponse ? { providerResponse } : {}) } } : {}),
          tags: { accountId: account.accountId, requisitionId, stage: 'transaction-phase' },
        });
        continue;
      }
      transactionsCreated += accountCreated; transactionsSkipped += accountSkipped; transactionsFailed += accountFailed;
      // A fetch that only updated rows already stored (created and skipped both 0) is as fresh
      // as one that created rows; freshness says the bank answered, not that it had something new.
      if (accountFailed > 0) {
        failedAccountIds.push(account.accountId ?? String(account.accountKey));
        // A row the bank sent that could not be stored is our failure, not the bank's: it is logged
        // and reported like any other account failure, so it is never only a failed run.
        // Only the reason (error name, SQLSTATE, constraint, column): a driver message can quote the
        // row's values, and warnings reach Sentry Logs.
        log.warn({ accountId: account.accountId, reason: accountNotStored?.message, rowsFailed: accountFailed }, 'Account initial sync could not store synced transactions');
        report(accountNotStored ?? new SyncedTransactionNotStoredError('unknown reason'), { extra: { rowsFailed: accountFailed }, tags: { accountId: account.accountId, requisitionId, stage: 'transaction-persist' } });
      } else {
        processedAccountIds.add(account.accountId ?? String(account.accountKey));
      }
    }

    const servedAccounts = accounts.filter((account) => !leftAccounts.has(account));
    // Every row this sync could store is stored: what its later rows made room for counts again. While an
    // account failed, gave no access or still owes older days, a mark that stands is not final: the next
    // sync may store what makes room for it.
    const complete = failedAccountIds.length === 0 && unavailableAccountIds.length === 0 && catchUpOwedAccountIds.size === 0 && !missingConnection;
    await this.checkReviews(em, tenant.tenantKey.tenantKey, { accountKeys: servedAccounts.map((account) => account.accountKey), complete, marked: reviewed });

    // A credit is stored as income (DEPOSIT). Pair the ones that are the other half of a
    // transfer between two of the household's accounts, over the widest window this sync fetched. On its own
    // forked EM in one transaction: a failure (a concurrent sync pairing the same rows hits the unique
    // counterpart constraint) rolls back whole and leaves nothing dirty for the sync's later flushes.
    // Best-effort: matching never fails the sync; the next sync matches again.
    if (processedAccountIds.size > 0) {
      try {
        const matched = await em.fork().transactional((tx) => reconcileTransfers(tx, { actorType: TransactionAuditActorType.SYNC, apply: true, from: new Date(dateOffset(new Date(), widestFetchedWindowDays)), source: 'transfer-matching', tenantKey: tenant.tenantKey.tenantKey }));
        if (matched.rowsChanged > 0) log.info({ ...matched, tenantKey: tenant.tenantKey.tenantKey }, 'Matched own-account transfers');
      } catch (error) {
        log.warn({ error: sanitizeError(error) }, 'Transfer matching failed');
      }
      // Link posted rows that pay an installment of a card's plan ("PARC 03/12"), so the plan reads
      // them as paid instead of projecting them again. A pending charge is not linked; once the bank
      // posts it, the promotion above flips the row in place and this pass, over every unlinked
      // charge, links it. Best-effort, like transfer matching.
      try {
        const linked = await em.fork().transactional((tx) => linkPostedInstallments(tx, { tenantKey: tenant.tenantKey.tenantKey }));
        if (linked > 0) log.info({ linked, tenantKey: tenant.tenantKey.tenantKey }, 'Linked posted installments');
      } catch (error) {
        log.warn({ error: sanitizeError(error) }, 'Installment linking failed');
      }
    }

    // Mark successfully-synced accounts fresh so the accounts DTO can derive staleness.
    // An account is in `processedAccountIds` when its fetch succeeded and none of its rows failed to
    // persist, whether the fetch created rows, updated stored ones or held none. A failed fetch
    // never gets here. An account whose transactions the bank sent is available there again, even when
    // one of its rows could not be stored. Accounts the bank no longer gives access to are stored
    // with the date it first said so. Best-effort — a marker write must never fail the sync it describes.
    // An account synced over the short window after its catch-up failed is not fresh: the days
    // between its refresh and that window are still owed, and the refresh is where the next one starts.
    const refreshedAccounts = servedAccounts.filter((account) => processedAccountIds.has(account.accountId ?? String(account.accountKey)) && !catchUpOwedAccountIds.has(account.accountId ?? String(account.accountKey)));
    const answeredAccounts = servedAccounts.filter((account) => answeredAccountIds.has(account.accountId ?? String(account.accountKey)));
    const goneAccounts = servedAccounts.filter((account) => unavailableAccountIds.includes(account.accountId ?? String(account.accountKey)));
    if (answeredAccounts.length > 0 || goneAccounts.length > 0) {
      const refreshedAt = new Date();
      const refreshed = new Set(refreshedAccounts);
      const markers = [
        ...answeredAccounts.map((account) => {
          const historyWindowDays = historyWindowDaysByAccount.get(account.accountKey);
          return { account, changes: { bankUnavailableSince: undefined, ...(refreshed.has(account) ? { transactionsRefreshedAt: refreshedAt } : {}), ...(historyWindowDays === undefined ? {} : { historyWindowDays }) } };
        }),
        ...goneAccounts.map((account) => ({ account, changes: { bankUnavailableSince: goneSinceByAccount.get(account.accountKey) } })),
      ];
      // Each on its own, so one that is refused leaves the others marked.
      for (const { account, changes } of markers) {
        try {
          await writeIsolated<Account>(em, account, changes, (write) => withAccountsLocked(em, tenant.tenantKey.tenantKey, [account.accountKey], async (tx) => {
            // What this connection's bank said is not true of the connection the account is on by now.
            const ownAndAnswered = isOwnedBy(account, tenant) && !goneSinceByAccount.has(account.accountKey);
            if (ownAndAnswered || await rereadForSync(tx, account, tenant)) await write(tx);
          }));
        } catch (error) {
          log.warn({ accountId: account.accountId, error: sanitizeError(error) }, 'Failed to store account sync markers');
        }
      }
    }

    // The local, token-free pass runs after the deterministic categorizer and before any AI
    // enqueue, so a row it labels never reaches a model. Best-effort; it never fails the sync.
    for (const [viewerAppuserKey, bayesBatch] of bayesBatches) {
      const createdKeys = createdFor.get(viewerAppuserKey) ?? [];
      try {
        let assigned = 0;
        for (let start = 0; start < createdKeys.length; start += SYNC_BATCH_ROWS) {
          const own = em.fork();
          const created = await own.find(Transaction, { transactionKey: { $in: createdKeys.slice(start, start + SYNC_BATCH_ROWS) } }, { filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' }, populate: ['transactionTypeKey'] });
          assigned += await applyBayesCategorization(own, bayesBatch, created);
        }
        if (assigned > 0) log.info({ assigned, tenantKey: tenant.tenantKey.tenantKey }, 'Bayes categorized transactions');
      } catch (error) {
        log.warn({ error: sanitizeError(error) }, 'Bayes categorization failed');
      }
    }
    for (const tenantKey of affectedTenantKeys) await triggerRecurringDetectionAfterTransactionIngestion(tenantKey, 'account-initial-sync');
    // Best-effort, fail-open shadow enrichment enqueue. Dormant by default; never blocks sync.
    for (const tenantKey of affectedTenantKeys) await enqueueTransactionEnrichmentForTenant(tenantKey, 'account-initial-sync', { enqueue: deps.enqueue });
    // Keep the work for accounts already synced before handing the 404 to the worker.
    if (missingConnection) throw missingConnection;
    // Nothing synced fails the phase, gone accounts included: a connection whose every account is gone
    // syncs nothing and must not read as fine. A gone account beside one that synced only keeps the
    // phase from being complete.
    const status = processedAccountIds.size === 0 && servedAccounts.length > 0 ? 'failed' : failedAccountIds.length > 0 || unavailableAccountIds.length > 0 ? 'partial' : 'completed';
    if (expiredConsentCount > 0 && expiredConsentCount === failedAccountIds.length) reportedErrorCode = 'consent_expired';
    reportedErrorCode ??= sharedOutageCodeOf(failedAccountIds, outageByAccount);
    // A gone account counts as a refusal here: when no account answers, the bank may have ended the
    // consent, and the worker asks Enable Banking whether it did.
    const signals = { ...(processedAccountIds.size === 0 && rejectedCount + unavailableAccountIds.length === servedAccounts.length ? { everyAccountRejected: true } : {}), ...(rateLimited ? { rateLimited } : {}), ...(reportedErrorCode ? { reportedErrorCode } : {}) };
    return { accountsFailed: failedAccountIds.length, accountsProcessed: processedAccountIds.size, accountsTotal: servedAccounts.length, appuserKey: getAppuserKey(appuserRef), ...signals, failedAccountIds, ...(historyShortened.length > 0 ? { historyShortened } : {}), requisitionId, requisitionKey, status, transactionsCategorized, transactionsCreated, transactionsFailed, transactionsFetched, transactionsSkipped, ...(unavailableAccountIds.length > 0 ? { unavailableAccountIds } : {}) };
  }

  /** See `account-initial-sync-account.service.ts`'s identical-purpose `resolveSyncTarget`. */
  private buildGeneratedInternalTransactionId(row: BankSyncTransaction, card: boolean) { const transaction = row as Partial<BankSyncTransaction>; const amount = Number(transaction.transactionAmount?.amount ?? transaction.amount); const date = syncedTransactionDate(transaction, { card }); if (!Number.isFinite(amount) || Number.isNaN(date.getTime())) return undefined; try { return generateInternalTransactionId(date, amount); } catch { return undefined; } }

  /**
   * The rows this sync created on one account, in order: the household's rules first (once for the
   * batch), then learned categorization, which leaves a row a rule categorized as it is. Only
   * created rows: a re-fetched row is never run through the rules again, so nothing the user changed
   * since is undone. Both steps are best-effort and never fail the sync. Returns how many rows got a
   * category.
   */
  private async categorizeNewTransactions(em: EntityManager, categorizer: Appuser, tenantKey: number, createdKeys: number[]): Promise<number> {
    if (createdKeys.length === 0) return 0;
    const applied = await applyRulesToNewTransactions(em.fork({ keepTransactionContext: true }), tenantKey, createdKeys, 'account-initial-sync');
    const categorized = applied.filter((evaluation) => evaluation.changes.category).length;
    // Categorization is on by default; the categorizer itself is the single enable/disable gate.
    return categorized + await categorizeNewTransactions(em, categorizer, tenantKey, createdKeys);
  }
  /**
   * The account's balance, derived from its chain when the bank gave none this sync
   * (`deriveChainWithoutProviderBalance`). The derived balance is written to the account and
   * converted to the owner's currency the way the account phase converts a provider balance, and the
   * chain is rebuilt backwards from both, as after any sync, all in one transaction. `refreshedAt`
   * stays: it says when the bank last gave a balance. An account taken off the connection meanwhile
   * keeps the balance it holds, and its rows end on that.
   */
  private async deriveStaleBalance(em: EntityManager, account: Account, holder: AccountHolder, connection: BankConnectionRef) {
    return this.rebuildChain(em, holder, account, async (tx, stored) => {
      if (!isOnConnection(stored, account, connection)) {
        await endRowsOnAccountBalance(tx, stored, { $ne: null });
        return null;
      }
      const derived = await deriveChainWithoutProviderBalance(tx, stored);
      if (!derived?.derived) return derived;
      await setConvertedBalance(tx, stored, account, holder, derived.tail.balance);
      // Until the bank sends a balance again, clients show this one as of `refreshedAt`.
      stored.balanceDerivedAt = new Date();
      await recalculateChainFromAccountBalance(tx, stored);
      return derived;
    });
  }
  private emptyResult(requisitionId: string, requisitionKey: number, appuserRef: number): AccountInitialSyncTransactionsResult { return { accountsFailed: 0, accountsProcessed: 0, accountsTotal: 0, appuserKey: getAppuserKey(appuserRef), failedAccountIds: [], requisitionId, requisitionKey, status: 'failed', transactionsCategorized: 0, transactionsCreated: 0, transactionsFailed: 0, transactionsFetched: 0, transactionsSkipped: 0 }; }
  /**
   * Run `rebuild` over the account's balance chain, in one transaction that holds the account. On a
   * fork, with the account as stored: a rebuild writes to rows this sync has loaded, and one the
   * database refuses would leave them changed on the shared entity manager, for every later flush of
   * the sync to try again. The fork is dropped with them. The rows and balances the shared entity
   * manager holds keep the balance they had: nothing after the rebuild reads it.
   */
  private rebuildChain<T>(em: EntityManager, holder: AccountHolder, account: Account, rebuild: (tx: EntityManager, stored: Account) => Promise<T>): Promise<T> {
    return withAccountsLocked(em.fork({ keepTransactionContext: true }), holder.tenantKey.tenantKey, [account.accountKey], async (tx) => {
      const stored = await tx.findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      return rebuild(tx, stored);
    });
  }
  /**
   * The account's transactions over the last `windowDays`. A catch-up (a window wider than `minDays`)
   * the bank is too slow to answer, that runs past the pages a provider may read, or whose period the
   * bank refuses even after the provider's own shorter retry, is asked again for `minDays` in the same
   * run, so the recent rows still arrive; `whole: false` then keeps the account's refresh where it was,
   * and the next run asks for the catch-up again. Only that second request's failure fails the
   * account. Nothing is asked again once the run's deadline has passed.
   *
   * The window also reaches back to the account's oldest live pending (`pendingDays`), so a hold the
   * bank still lists is seen. Those extra days are no part of the catch-up: when the bank cannot answer
   * them, the catch-up's own window is asked for next, which makes one request more at most.
   */
  private async fetchTransactionWindow(input: { account: Account; client: BankProvider; connection: BankConnectionRef; deadlineAt?: number; log: Pick<typeof logger, 'warn'>; minDays: number; pendingDays: number; report: AccountFailureReporter; requisitionId: string; windowDays: number }): Promise<{ response: BankProviderTransactions; whole: boolean; windowDays: number }> {
    const { account, client, connection, deadlineAt } = input;
    const ask = (days: number) => client.getTransactions(connection, account.accountId ?? '', { country: '', dateFrom: dateOffset(new Date(), days), dateTo: isoDate(new Date()), ...(deadlineAt === undefined ? {} : { deadlineAt }) });
    const shorter = [input.windowDays, input.minDays];
    let windowDays = Math.max(input.windowDays, input.pendingDays);
    for (;;) {
      try {
        return { response: await ask(windowDays), whole: windowDays >= input.windowDays, windowDays };
      } catch (error) {
        const tooLong = isProviderTimeout(error) || error instanceof TransactionPageLimitError || PERIOD_REFUSED_CODES.has(providerErrorInfoOf(error)?.code ?? '');
        const askedDays = windowDays;
        const retryDays = shorter.find((days) => days < askedDays);
        if (!tooLong || retryDays === undefined || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw error;
        // The page cap is our own guard: reported even when a shorter window then syncs.
        if (error instanceof TransactionPageLimitError) input.report(error, { tags: { accountId: account.accountId, requisitionId: input.requisitionId, stage: 'transaction-phase' } });
        input.log.warn({ accountId: account.accountId, askedDays, error: sanitizeError(error), requisitionId: input.requisitionId, retryDays }, 'Account sync could not fetch its transaction window; fetching fewer days');
        windowDays = retryDays;
      }
    }
  }
  private async findTransactionStatus(em: EntityManager, names: string[]) { for (const name of names) { const status = await em.findOne(TransactionStatus, { name }); if (status) return status; } return null; }
  private async loadTransactionTypes(em: EntityManager) { const names = ['TRANSFER_IN', 'TRANSFER_OUT', 'PAYMENT', 'CARD_PAYMENT', 'DEPOSIT', 'TOPUP', 'FEE']; const out = new Map<string, TransactionType>(); for (const name of names) { const type = await em.findOne(TransactionType, { name }); if (type) out.set(name, type); } return out; }
  /** Days back that reach the account's oldest live pending, and a day more, within the history the bank serves it; 0 without one. */
  private async pendingWindowDays(em: EntityManager, account: Account, enableBanking: boolean): Promise<number> {
    const historyThrough = enableBanking ? account.legacyBankHistoryThrough : null;
    const now = new Date();
    const oldest = await oldestPendingDate(em, [account.accountKey], now, historyThrough ? startOfNextUtcDay(historyThrough) : undefined);
    return oldest ? historyWindowFor(account, daysSince(oldest, now) + 1) : 0;
  }
  /**
   * The bank has sent a balance again for an account whose balance the last syncs derived from its
   * chain. Logs whether what the chain would derive now differs from the bank's figure, so the known
   * edges of the derivation (a wrong stored row balance, a cancelled oldest row, a late row the
   * bank had already counted) can be seen in practice. The ids and the yes or no only: never an
   * amount. Best-effort: a failed read never fails the account.
   */
  private async logDerivedBalanceDrift(em: EntityManager, account: Account, connection: BankConnectionRef, log: Pick<typeof logger, 'info' | 'warn'>) {
    if (account.balance == null) return;
    try {
      const derived = await derivedBalanceFromChain(em, account);
      if (derived === null) return;
      log.info({ accountKey: account.accountKey, bankConnectionKey: connection.bankConnectionKey, differed: balancesDiffer(derived, account.balance) }, 'Bank balance replaced a derived balance');
    } catch (error) {
      log.warn({ accountKey: account.accountKey, error: sanitizeError(error) }, 'Could not compare a derived balance with the bank\'s');
    }
  }
  /** Compares the bank's balance with its transactions (`balance-check.service.ts`). Best-effort: it never fails the account. */
  private async checkBalance(em: EntityManager, holder: AccountHolder, account: Account, connection: BankConnectionRef, log: Pick<typeof logger, 'info' | 'warn'>, compare: { card: boolean; fetchedFrom: Date; restart: boolean }): Promise<void> {
    try {
      const moved = await this.rebuildChain(em, holder, account, async (tx, stored) => (isOnConnection(stored, account, connection) ? checkBankBalance(tx, stored, compare) : null));
      if (moved) log.info({ accountKey: account.accountKey }, 'The bank\'s balance moved by more than its transactions explain');
    } catch (error) {
      log.warn({ accountKey: account.accountKey, error: sanitizeError(error) }, 'Could not compare the bank\'s balance with its transactions');
    }
  }
  private resolveSyncTarget(
    input: { connection: BankConnectionRef },
    deps: Deps,
  ): SyncTarget {
    if (!deps.provider) throw new InternalServerError('Bank sync provider is not configured');
    if (input.connection.status !== BankConnectionStatus.LINKED) throw new InternalServerError('Bank connection is not linked');
    return {
      appuserRef: input.connection.appuserId,
      client: deps.provider,
      connection: input.connection,
      requisitionId: input.connection.externalId,
      requisitionKey: input.connection.bankConnectionKey,
      transactionIdentity: deps.provider.transactionIdentity,
    };
  }
  // This does not write `balance` / `appuserCurrencyBalance`. Those are owned by the
  // whole-account chain rebuild that runs once per account after the persist loop — a batch cannot
  // know a row's position in the account's total order.
  // Leaving them out of `common` also means an in-place update never clobbers a good stored balance
  // with `undefined` if the rebuild later fails.
  private async persistTransaction(em: EntityManager, account: Account, holder: AccountHolder, row: BankSyncTransaction, pending: boolean, statuses: Record<'BOOKED' | 'PENDING', null | TransactionStatus>, types: Map<string, TransactionType>, currencies: Map<string, Currency | null>, batch: SyncedRowBatch<PersistOutcome>, metadataEnrichmentEnabled: boolean, ruleWritten: (own?: EntityManager) => Promise<Map<number, RuleWrittenFields>>, enableBanking = false, fetchContext?: FetchContext, /** Its stored copy, when the caller has found it, and the id that keeps: neither is then looked up. */ known?: { copy: Transaction; id: string }): Promise<null | PersistOutcome> {
    const tx = row as Partial<BankSyncTransaction>; const settlementCurrencyCode = tx.transactionAmount?.currency ?? tx.currency; if (!settlementCurrencyCode) return notStored('the row has no currency');
    const currency = await currencyOf(em, currencies, settlementCurrencyCode); if (!currency) return notStored(`unknown currency ${settlementCurrencyCode.slice(0, 8)}`);
    const status = pending ? statuses.PENDING : statuses.BOOKED; if (!status) return notStored(`no ${pending ? 'PENDING' : 'BOOKED'} transaction status`);
    const type = this.resolveType(row, types); if (!type) return notStored('no transaction type for the row');
    const settlementAmountRaw = tx.transactionAmount?.amount ?? tx.amount; const amount = Number(settlementAmountRaw); if (!Number.isFinite(amount)) return notStored('the amount is not a number');
    const card = isCardAccount(account);
    const date = syncedTransactionDate(tx, { card }); if (Number.isNaN(date.getTime())) return notStored('the row has no valid date');
    const externalTransactionId = nonEmpty(tx.transactionId);
    // Enable Banking rows get their own `enableBankingTransactionId` column — the legacy
    // `nordigenInternalTransactionId` column and its dedup branch are untouched for these rows.
    // The id is the `entry_reference` when there is one; see `enableBankingTransactionIdFor`.
    const identity = stableIdentityOf(account, enableBanking);
    const accountId = identity.id;
    const stableId = buildStableId(accountId, row, enableBanking ? 'enable_banking' : 'nordigen', { card });
    const nordigenInternalTransactionId = enableBanking ? undefined : (tx.internalTransactionId ?? tx.transactionId ?? tx.entryReference ?? stableId);
    const enableBankingEntryReference = enableBanking ? nonEmpty(tx.entryReference) : undefined;
    const enableBankingTransactionId = enableBanking ? known?.id ?? enableBankingTransactionIdFor(accountId, row, { card }) : undefined;
    const generatedInternalTransactionId = this.buildGeneratedInternalTransactionId(row, card);
    const internalTransactionId = generatedInternalTransactionId ?? nordigenInternalTransactionId ?? enableBankingTransactionId;
    // Shared dedup — the same deterministic identity check everywhere.
    // Use the provenance variant so we can emit a DEDUP_SKIPPED audit row indicating
    // *which* identity branch matched (external / nordigen / internal). The `internal` branch
    // matching on a row with a *different* bank id is the false-positive-skip case that
    // needs telemetry.
    //
    // Hidden rows: the lookup includes rows the user hid. A hidden row is still the stored copy
    // of this transaction: it is refreshed like any other (status, date, ids, metadata; a user's
    // edited amount kept) and stays hidden, because `common` carries no `hidden`, `reviewed` or
    // category. Through the hidden filter the sync could not see it: a same-id insert would hit the
    // unique constraint and the row would never be refreshed, and a legacy-keyed one would be stored
    // a second time, visible.
    //
    // An Enable Banking row is never matched on `externalTransactionId`. That column holds the
    // `transaction_id`, which the provider says may change between fetches, so it can name another
    // transaction on the next one. Legacy rows stored under it are found by
    // `findEnableBankingTransaction`, which checks that the stored row is the same transaction.
    //
    // An id-less row stored under its other hash (`otherSchemeStableId`) is found by that and re-keyed
    // in place by the write below, as a legacy `transaction_id` row is. That lookup sees deleted rows
    // too (`withDeleted`): a deleted row is kept deleted below, never stored again.
    //
    // An Enable Banking row that no id finds is looked up by its content last (`findByContent`): a row
    // stored under a `transaction_id` the bank has changed since, or under a hash of content the bank
    // has moved (a pending re-dated on every fetch). See `FetchContext` for what that lookup may take.
    const otherHashId = otherSchemeStableId(accountId, row, 'nordigen', { card });
    // A pending listed next to the booked version that promoted its stored copy this sync is that
    // stored copy, which is now the booked row: it is not stored again.
    const promotedKey = pending && fetchContext ? [...contentIdsOf(identity, row, card), legacyEnableBankingTransactionIdFor(accountId, row, { card })].map((id) => fetchContext.promotedFrom.get(id)).find((key) => key !== undefined) : undefined;
    if (promotedKey !== undefined && fetchContext && absorbPromoted(fetchContext, promotedKey)) return { created: 0, failed: 0, skipped: 1 };
    // So is a pending an earlier sync promoted, which the bank still lists beside its booked version
    // (`FetchContext.promotedEarlier`).
    const earlierKey = pending && fetchContext ? contentIdsOf(identity, row, card).map((id) => fetchContext.promotedEarlier.get(id)).find((key) => key !== undefined) : undefined;
    if (earlierKey !== undefined && fetchContext && absorbPromoted(fetchContext, earlierKey)) return { created: 0, failed: 0, skipped: 1 };
    let existingMatch: null | { existing: Transaction; matchedOn: string } = known ? { existing: known.copy, matchedOn: known.copy.enableBankingTransactionId === enableBankingTransactionId ? 'enableBankingTransactionId' : CONTENT_MATCH } : enableBanking
      ? await findEnableBankingTransaction(identity, row, currency, card, (id) => Promise.resolve(batch.find(id)), (id) => Promise.resolve(batch.find(id, { withDeleted: true })), fetchContext && fallbacksFor(em, fetchContext, { account, byTransactionId: true, card, currency, pending, row, status, tenantKey: holder.tenantKey.tenantKey }))
      : batch.findMatch({ accountKey: account, externalTransactionId, internalTransactionId: generatedInternalTransactionId, nordigenInternalTransactionId });
    const rehashed = !enableBanking && !existingMatch && otherHashId ? batch.find(otherHashId, { withDeleted: true }) : null;
    if (rehashed) existingMatch = { existing: rehashed, matchedOn: OTHER_HASH_MATCH };
    if (pending && existingMatch && fetchContext?.promoted.has(existingMatch.existing.transactionKey)) {
      // The pending this sync promoted: the first such row the bank still lists is it, and is not
      // stored again; another one is a transaction of its own.
      if (absorbPromoted(fetchContext, existingMatch.existing.transactionKey)) return { created: 0, failed: 0, skipped: 1 };
      existingMatch = null;
    }
    const existing = existingMatch?.existing ?? null;
    if (existing?.deletedAt && (existingMatch?.matchedOn === OTHER_HASH_MATCH || existingMatch?.matchedOn === PREVIOUS_IDENTITY_MATCH || existingMatch?.matchedOn === CONTENT_MATCH || existingMatch?.matchedOn === TRANSACTION_ID_MATCH)) {
      // The user deleted it. A deleted row found under its own id stays deleted because the unique id
      // it holds refuses the insert; this one takes the id this sync gives it, still deleted, so that
      // holds on every later sync too.
      try {
        await writeIsolated(em, existing, enableBanking ? { enableBankingEntryReference, enableBankingTransactionId } : { nordigenInternalTransactionId });
        batch.note(existing);
        if (fetchContext) noteStored(fetchContext, existing);
      } catch (error) {
        return isDuplicate(error) ? { created: 0, failed: 0, skipped: 1 } : notStoredBy(error);
      }
      fetchContext?.claimed.add(existing.transactionKey);
      return { created: 0, failed: 0, skipped: 1 };
    }
    const appuserCurrency = holder.currencyKey;
    const appuserCurrencyCode = appuserCurrency.code;
    const sameCurrency = appuserCurrencyCode === currency.code;
    // The one resolver picks the rate; with none, no converted amount is stored (never the raw one).
    const resolvedRate = await batch.rateOn(currency, appuserCurrency, date);
    const toAppuserCurrency = (value: number): null | number => (resolvedRate ? (sameCurrency ? value : convertMoney(value, resolvedRate.rate)) : null);
    const fxStatus = resolvedRate ? resolvedRate.status : FxStatus.MISSING;
    const settlementExchangeRate = tx.currencyExchange?.exchangeRate != null ? Number(tx.currencyExchange.exchangeRate) : undefined;
    const instructedAmount = tx.currencyExchange?.instructedAmount;
    const originalCurrencyCode = instructedAmount?.currency ?? tx.currencyExchange?.sourceCurrency ?? (settlementExchangeRate && tx.currencyExchange?.sourceCurrency && tx.currencyExchange.sourceCurrency !== currency.code ? tx.currencyExchange.sourceCurrency : undefined);
    const originalCurrencyKey = originalCurrencyCode ? await currencyOf(em, currencies, originalCurrencyCode) : currency;
    const originalAmount = instructedAmount?.amount != null
      ? Number(instructedAmount.amount)
      : settlementExchangeRate && tx.currencyExchange?.sourceCurrency && tx.currencyExchange.sourceCurrency !== currency.code
        ? Number(settlementAmountRaw) * settlementExchangeRate
        : Number(settlementAmountRaw);
    const appuserSettlementAmount = toAppuserCurrency(amount);
    const appuserCurrencyKey = holder.currencyKey;
    // A stored row stays in its household: one of another household is never written, and an
    // update never changes the household of the row it updates. Skipped, not failed: a failure
    // would keep the account failed on every sync. A row with no household gets this one, its
    // account's (the phase syncs only the household's own accounts).
    //
    // The other writes of this phase (`applyVoids`, `applyPromotions`, `applyExpirations`) reach
    // only rows on the connection's accounts in this household, found by `accountKey`. Rows the
    // earlier behaviour moved between households are not cleaned up here.
    if (existing?.tenantKey && primaryKeyOf(existing.tenantKey) !== holder.tenantKey.tenantKey) {
      logger.warn({ accountKey: account.accountKey, transactionKey: existing.transactionKey }, 'Account initial sync left alone a stored transaction of another household');
      return { created: 0, failed: 0, skipped: 1 };
    }
    // A merchant or description a person set outlives re-syncs, as it outlives rules
    // (`toTransactionFacts`), and so does one a household rule set: rules run on a row only when
    // it is created or in a rule run, so the bank's value would undo them for good. The bank's
    // own name and text still refresh (`bankMerchantName`, `descriptionDirty`), and the bank's
    // merchant is not looked up, nor created, for a row that keeps another.
    const bankMerchantName = merchantNameOf(tx) ?? null;
    const merchantName = merchantNameOf(tx);
    const metadata = transactionMetadataOf(row, metadataEnrichmentEnabled);
    const common: EntityData<Transaction> = { accountKey: account, appuserCurrencyExchangeRate: sameCurrency ? undefined : resolvedRate?.rate, appuserCurrencyKey, appuserSettlementAmount, bankMerchantName, fxStatus, ...metadata, enableBankingEntryReference, enableBankingTransactionId, externalTransactionId, internalTransactionId, nordigenInternalTransactionId, originalAmount: Number.isFinite(originalAmount) ? originalAmount : amount, originalCurrencyKey: originalCurrencyKey ?? currency, settlementAmount: amount, settlementBasis: isForeignToAccount({ accountKey: account, settlementCurrencyKey: currency }) ? null : SettlementBasis.STATED, settlementCurrencyKey: currency, settlementExchangeRate, tenantKey: holder.tenantKey, transactionDate: date, transactionMerchantKey: undefined, transactionStatusKey: status, transactionTypeKey: type };
    if (existing && existingMatch) {
      // A pending row has no running balance. A legacy row stored as booked, and still pending at
      // the provider, would otherwise keep the stale balance it was given, and net-worth history
      // reads the latest non-null balance whatever the status.
      if (pending) Object.assign(common, NO_RUNNING_BALANCE);
      // Emit a DEDUP_SKIPPED audit row so we can measure the false-positive-skip
      // rate (matchedOn=internalTransactionId with a *different* bank id on the existing row).
      // Best-effort: the audit service never throws. Written with the batch's others.
      batch.audit({
        accountKey: account.accountKey,
        actorType: TransactionAuditActorType.SYNC,
        appuserKey: getAppuserKey(holder.appuserKey),
        changes: {
          ...(existingMatch.matchedOn === LEGACY_MATCH || existingMatch.matchedOn === CONTENT_MATCH || existingMatch.matchedOn === TRANSACTION_ID_MATCH || existingMatch.matchedOn === PREVIOUS_IDENTITY_MATCH || (enableBanking && existingMatch.matchedOn === OTHER_HASH_MATCH) ? { incomingEnableBankingTransactionId: { from: existing.enableBankingTransactionId ?? null, to: enableBankingTransactionId } } : {}),
          ...(!enableBanking && existingMatch.matchedOn === OTHER_HASH_MATCH ? { rekeyedNordigenInternalTransactionId: { from: existing.nordigenInternalTransactionId ?? null, to: nordigenInternalTransactionId } } : {}),
          incomingExternalTransactionId: { from: null, to: externalTransactionId },
          incomingInternalTransactionId: { from: null, to: generatedInternalTransactionId },
          incomingNordigenInternalTransactionId: { from: null, to: nordigenInternalTransactionId },
          matchedOn: { from: null, to: existingMatch.matchedOn },
        },
        eventType: TransactionAuditEventType.DEDUP_SKIPPED,
        source: 'account-initial-sync',
        tenantKey: holder.tenantKey.tenantKey,
        transactionKey: existing.transactionKey,
      });
      const previousId = existing.enableBankingTransactionId;
      const previousNordigenId = existing.nordigenInternalTransactionId;
      const rekeyed = enableBanking ? previousId !== enableBankingTransactionId : previousNordigenId !== nordigenInternalTransactionId || (existing.externalTransactionId ?? undefined) !== externalTransactionId;
      let deleted = false;
      const synced: SyncedRow<PersistOutcome> = {
        decide: async (own, stored) => {
          // Gone, or taken over under another id or household meanwhile: not this row any more.
          if (!stored || (enableBanking ? stored.enableBankingTransactionId !== previousId : stored.nordigenInternalTransactionId !== previousNordigenId)) return null;
          if (stored.tenantKey && primaryKeyOf(stored.tenantKey) !== holder.tenantKey.tenantKey) return null;
          deleted = stored.deletedAt != null;
          // Deleted since it was looked up: it stays so, under the id this sync gives it, as above.
          if (deleted) return { changes: enableBanking ? { enableBankingEntryReference, enableBankingTransactionId } : { nordigenInternalTransactionId } };
          const changes = { ...common };
          if (stored.tenantKey) delete changes.tenantKey;
          // A user's amount edit outlives re-syncs. The bank's amount still refreshes `originalAmount`,
          // but the columns the balance chain and aggregates read keep the edit (converted at this sync's rate).
          const edited = stored.editedSettlementAmount;
          if (edited != null) {
            const editedAmount = toNumber(edited);
            changes.settlementAmount = editedAmount;
            // The bank's current amount stays the bound for the user's next edit.
            changes.uneditedSettlementAmount = amount;
            changes.appuserSettlementAmount = toAppuserCurrency(editedAmount);
          }
          // So does a date a person chose: the bank's is kept beside it, and the amount in the owner's
          // currency stays at the rate of the person's day.
          if (hasOwnDate(stored) && stored.transactionDate) {
            delete changes.transactionDate;
            changes.bankTransactionDate = date;
            const converted = await convertWithStatus(own, toNumber(edited ?? amount), currency, appuserCurrency, stored.transactionDate, rateScope(holder.tenantKey.tenantKey));
            changes.appuserSettlementAmount = converted.amount;
            changes.appuserCurrencyExchangeRate = converted.rate ?? undefined;
            changes.fxStatus = converted.fxStatus;
          }
          // The type is written when a row is created, and afterwards only by transfer matching
          // (which pairs and un-pairs rows, and re-types a legacy TRANSFER_IN credit). Re-fetching a row
          // must not undo a pair, or a type a user set.
          delete changes.transactionTypeKey;
          delete changes.transactionMerchantKey;
          if (descriptionSetBySomeoneElse(stored)) delete changes.description;
          const keepsMerchant = await merchantSetBySomeoneElse(own, stored, bankMerchantName, () => ruleWritten(own));
          // A bank that names no merchant any more takes the one it gave away.
          if (!keepsMerchant && merchantName === undefined) changes.transactionMerchantKey = undefined;
          return { changes, guarded: movesRepayment(stored, changes), ...(keepsMerchant || merchantName === undefined ? {} : { merchantName }) };
        },
        existing,
        ids: [enableBankingTransactionId, nordigenInternalTransactionId, externalTransactionId],
        refused: (error) => {
          fetchContext?.claimed.delete(existing.transactionKey);
          return isDuplicate(error) ? { created: 0, failed: 0, skipped: 1 } : notStoredBy(error);
        },
        stored: (transaction, reviewed) => {
          if (transaction && fetchContext) noteStored(fetchContext, transaction);
          if (!transaction || deleted) return { created: 0, failed: 0, skipped: 1 };
          const referenceRekeyed = existingMatch.matchedOn === CONTENT_MATCH && Boolean(nonEmpty(tx.entryReference)) && previousId !== enableBankingTransactionId;
          return { created: 0, failed: 0, ...(referenceRekeyed ? { referenceRekeyed } : {}), reviewed, skipped: 0, tenantKey: existing.tenantKey?.tenantKey };
        },
      };
      fetchContext?.claimed.add(existing.transactionKey);
      // A row that takes another id is stored now, on its own.
      if (rekeyed) return batch.storeAlone(synced);
      batch.wait(synced);
      return null;
    }
    const newRow: SyncedRow<PersistOutcome> = {
      decide: () => Promise.resolve({ changes: { ...common, appuserKey: holder.appuserKey }, ...(merchantName === undefined ? {} : { merchantName }) }),
      ids: [enableBankingTransactionId, nordigenInternalTransactionId, externalTransactionId],
      refused: (error) => (isDuplicate(error) ? { created: 0, failed: 0, skipped: 1 } : notStoredBy(error)),
      stored: (transaction) => {
        if (!transaction) return { created: 0, failed: 0, skipped: 1 };
        fetchContext?.claimed.add(transaction.transactionKey);
        return { created: 1, createdKey: transaction.transactionKey, failed: 0, skipped: 0, tenantKey: transaction.tenantKey?.tenantKey };
      },
    };
    // A deleted row holds the id: the unique id refuses this one, which must not cost the batch its write.
    const ownId = enableBanking ? enableBankingTransactionId : nordigenInternalTransactionId;
    if (ownId && batch.find(ownId, { withDeleted: true })) return batch.storeAlone(newRow);
    batch.wait(newRow);
    return null;
  }
  /**
   * Gives a credit card's stored rows the date of their purchase, over the history the bank serves
   * (`cardHistoryDays`). Rows stored before the account was a card carry the day the bank booked them,
   * and a scheduled sync asks for a few days only, so the older ones would keep it.
   *
   * Beside the account's own sync, which has its rows by now and never depends on this: whatever goes
   * wrong is logged, and a bank that cannot answer the longer period is asked by a few syncs at most
   * (`Account.cardHistoryAttemptsLeft`, counted before asking). It only updates: a row it does not
   * recognise for certain (`pairCertain`), pending rows, and those before an account moved from
   * GoCardless keep what they have. Only Enable Banking is asked for the longer period here. SimpleFIN
   * widens its one request itself, and its rows, found by their id, are corrected by the sync.
   *
   * Returns the loan repayments marked for review, and how many days back a date may have changed.
   */
  private async correctCardDates(em: EntityManager, input: { account: Account; client: BankProvider; connection: BankConnectionRef; currencies: Map<string, Currency | null>; deadlineAt?: number; enableBanking: boolean; fetched: { response: BankProviderTransactions; whole: boolean; windowDays: number }; holder: AccountHolder; log: Pick<typeof logger, 'info' | 'warn'>; metadataEnrichmentEnabled: boolean; statuses: Record<'BOOKED' | 'PENDING', null | TransactionStatus>; transactionTypes: Map<string, TransactionType> }): Promise<{ days: number; reviewed: number[] }> {
    const { account, client, connection, deadlineAt, enableBanking, fetched, holder, log } = input;
    const days = cardHistoryDays(account, true);
    const today = new Date();
    const covered = (fetched.response.coveredFrom ?? fetched.response.fetchedFrom ?? dateOffset(today, fetched.windowDays)) <= dateOffset(today, days);
    // A bank slow today is not asked for more, nor is any once the run is out of time. Neither counts.
    if (enableBanking && !covered && (!fetched.whole || (deadlineAt !== undefined && Date.now() >= deadlineAt))) return { days: 0, reviewed: [] };
    const correction: CardDateCorrection = { corrected: 0, days: 0, failed: 0, reviewed: [], seen: { boughtAnotherDay: 0, matched: 0, misdated: 0, received: 0 } };
    const leave = (attempts: number) => writeIsolated<Account>(em, account, { cardHistoryAttemptsLeft: attempts }, (write) => withAccountsLocked(em, holder.tenantKey.tenantKey, [account.accountKey], write));
    try {
      await leave((account.cardHistoryAttemptsLeft ?? CARD_HISTORY_ATTEMPTS) - 1);
      if (!enableBanking) {
        if (covered) { correction.days = days; await leave(0); }
        return correction;
      }
      const response = covered ? fetched.response : await client.getTransactions(connection, account.accountId ?? '', { country: '', dateFrom: dateOffset(today, days), dateTo: isoDate(today), ...(deadlineAt === undefined ? {} : { deadlineAt }) });
      correction.seen.received = response.booked?.length ?? 0;
      await this.redateCardRows(em, response.booked ?? [], input, correction);
      if (correction.failed === 0) await leave(0);
      log.info({ accountKey: account.accountKey, corrected: correction.corrected, failed: correction.failed, ...correction.seen }, 'Corrected the dates of a credit card\'s stored transactions');
    } catch (error) {
      log.warn({ accountKey: account.accountKey, error: sanitizeError(error), ...correction.seen }, 'Could not correct the dates of a credit card\'s stored transactions');
      // It would refuse the same period every time.
      if (error instanceof TransactionPageLimitError || PERIOD_REFUSED_CODES.has(providerErrorInfoOf(error)?.code ?? '')) await leave(0).catch(() => undefined);
    }
    return correction;
  }
  /**
   * Stores the `booked` rows whose stored copy is certain and dated another day, as the sync stores any
   * row it knows, and adds what it did to `correction`. The balances of the days they moved between
   * follow the new order at once: a sync the bank sends no balance derives it from them
   * (`deriveStaleBalance`).
   */
  private async redateCardRows(em: EntityManager, booked: BankSyncTransaction[], input: Pick<Parameters<AccountInitialSyncTransactionService['correctCardDates']>[1], 'account' | 'currencies' | 'holder' | 'metadataEnrichmentEnabled' | 'statuses' | 'transactionTypes'>, correction: CardDateCorrection): Promise<void> {
    const { account, currencies, holder, metadataEnrichmentEnabled, statuses, transactionTypes } = input;
    const tenantKey = holder.tenantKey.tenantKey;
    const scheme = { card: true } as const;
    const identity = stableIdentityOf(account, true);
    const kept = account.legacyBankHistoryThrough;
    const purchaseDate = (row: BankSyncTransaction) => syncedTransactionDate(row, scheme);
    const rows = withStableIdOccurrences(identity.id, withoutReusedEntryReferences(identity.id, { booked, pending: [], voided: [] }, true).booked, { ...scheme, prefix: 'enable_banking' })
      // Bought before the move and booked after it: not corrected, below, but its copy is taken.
      .filter((row) => !Number.isNaN(purchaseDate(row).getTime()) && (!kept || syncedTransactionDates(row, scheme).some((date) => isoDate(date) > kept)));
    if (rows.length === 0 || !statuses.BOOKED) return;
    const syncedOn = account.transactionsRefreshedAt ? utcDay(account.transactionsRefreshedAt) : 0;
    const sent = rows.map((row) => {
      const days = syncedTransactionDates(row, scheme).map((date) => utcDay(date));
      const bookedOn = legacyBookingFirstDate(row);
      const slack = LEGACY_MATCH_WINDOW_DAYS * MS_PER_DAY;
      const bookedBefore = !Number.isNaN(bookedOn.getTime()) && utcDay(bookedOn) < syncedOn;
      return { ...(Number.isNaN(bookedOn.getTime()) ? {} : { bookedOn: utcDay(bookedOn) }), id: enableBankingTransactionIdFor(identity.id, row, scheme), maybeNew: !bookedBefore && utcDay(purchaseDate(row)) > syncedOn - CARD_BOOKING_DAYS * MS_PER_DAY, purchasedOn: utcDay(purchaseDate(row)), redatedIds: nonEmpty(row.entryReference) ? [] : unnumberedIdsOf(identity, row), row, window: { from: Math.min(...days) - slack, to: Math.max(...days) + slack } };
    });
    correction.seen.boughtAnotherDay = sent.filter((row) => row.bookedOn !== undefined && row.bookedOn !== row.purchasedOn).length;
    // Hidden and deleted rows too: a deleted one takes its new id, so the sync still knows it is deleted.
    const own = em.fork({ keepTransactionContext: true });
    const stored = await own.find(Transaction, { accountKey: account, enableBankingTransactionId: { $ne: null }, tenantKey, transactionStatusKey: statuses.BOOKED, ...bankDatedIn({ $gte: new Date(Math.min(...sent.map(({ window }) => window.from))) }) } as FilterQuery<Transaction>, { filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' }, populate: ['settlementCurrencyKey', 'transactionMerchantKey'] });
    const dated = stored.flatMap((row) => {
      const [bankDate, id] = [bankDateOf(row), row.enableBankingTransactionId];
      return id && bankDate && (!kept || isoDate(new Date(bankDate)) > kept) ? [{ day: utcDay(new Date(bankDate)), id, number: parseOccurrenceId(id, 'enable_banking')?.index ?? 0, stored: row, unnumberedId: unnumbered(id) }] : [];
    });
    // A sync gives a deleted row its new id but not its new date. It was booked with the rows it shares its
    // id with, on the latest of their days: a corrected one has moved back to its purchase. Its number is
    // the bank's order only until a second re-booking: the sync that sees one numbers it after the live rows.
    const lastDay = new Map<string, number>();
    for (const { day, unnumberedId } of dated) lastDay.set(unnumberedId, Math.max(day, lastDay.get(unnumberedId) ?? day));
    const copies = dated.map((copy) => (copy.stored.deletedAt ? { ...copy, day: lastDay.get(copy.unnumberedId) ?? copy.day } : copy));
    const names = new Map(rows.map((row) => [row, namesOfRow(row, metadataEnrichmentEnabled)]));
    const pairs = pairCertain(sent, copies, (row, copy) => copy.settlementCurrencyKey?.code === (row.transactionAmount?.currency ?? row.currency)
      && amountMatchesStored(copy, Number(row.transactionAmount?.amount ?? row.amount))
      && namesAgree([bankMerchantNameOf(copy), copy.descriptionDirty], names.get(row) ?? []),
    // The bank's own reference already names another transaction.
    (copy) => copy.enableBankingEntryReference == null);
    const misdated = [...pairs].filter(([row, copy]) => utcDay(new Date(bankDateOf(copy) ?? 0)) !== utcDay(purchaseDate(row)) && (!kept || isoDate(purchaseDate(row)) > kept));
    correction.seen.matched = pairs.size;
    correction.seen.misdated = misdated.length;
    if (misdated.length === 0) return;
    const from = new Date(Math.min(...misdated.flatMap(([row, copy]) => [utcDay(purchaseDate(row)), utcDay(new Date(bankDateOf(copy) ?? 0))])));
    correction.days = daysSince(from, new Date());
    const opening = await this.rebuildChain(em, holder, account, (tx, own) => chainOpeningAt(tx, own, from));
    const count = (outcome: PersistOutcome) => {
      if (outcome.failed > 0) correction.failed += 1; else if (outcome.skipped === 0) correction.corrected += 1;
      correction.reviewed.push(...(outcome.reviewed ?? []));
    };
    const ruleWritten = (reader: EntityManager = em) => ruleWrittenFieldsOnAccount(reader, tenantKey, account.accountKey);
    const held = new Set(copies.map(({ id }) => id));
    const twinIds = new Map([...Map.groupBy(rows.filter((row) => !nonEmpty(row.entryReference)), (row) => stableContentHash(identity.id, row, true))].map(([hash, twins]) => [hash, twins.flatMap((twin) => unnumberedIdsOf(identity, twin))]));
    try {
      for (let start = 0; start < misdated.length; start += SYNC_BATCH_ROWS) {
        const items = misdated.slice(start, start + SYNC_BATCH_ROWS);
        const batchEm = em.fork({ keepTransactionContext: true });
        const batch = await SyncedRowBatch.open<PersistOutcome>(batchEm, {
          account,
          conversions: { codes: [...new Set(items.flatMap(([row]) => row.transactionAmount?.currency ?? row.currency ?? []))], dates: items.map(([row]) => purchaseDate(row)), to: holder.currencyKey.code },
          externalIds: [],
          idColumn: 'enableBankingTransactionId',
          ids: [...new Set(items.flatMap(([row]) => lookupIdsOf(identity, row, true, true)))],
          tenantKey,
        });
        for (const [row, copy] of items) {
          const outcome = await this.persistTransaction(batchEm, account, holder, row, false, statuses, transactionTypes, currencies, batch, metadataEnrichmentEnabled, ruleWritten, true, undefined, { copy, id: redatedIdOf(identity, row, copy, { held, twins: twinIds.get(stableContentHash(identity.id, row, true)) ?? [] }) });
          if (outcome) count(outcome);
        }
        await batch.store(count, (transaction) => this.rescaleSplit(batchEm, tenantKey, transaction));
      }
    } finally {
      // Also over the batches stored before one that failed.
      if (opening) await this.rebuildChain(em, holder, account, (tx, own) => rebuildChainAt(tx, own, from, opening));
    }
  }
  /**
   * A split follows the bank's new amount: rescaled and back to the review inbox, or removed
   * when it can no longer be kept. An unchanged amount leaves it alone. Best-effort: the row is
   * stored either way, and every total shares the transaction's amount out by the lines'
   * proportions, so lines left unscaled still count the transaction exactly once.
   */
  private async rescaleSplit(em: EntityManager, tenantKey: number, existing: Transaction): Promise<void> {
    try {
      // On a fork, dropped with the lines it changed when the database refuses them. Locked before the
      // lines are read, so a split a person saves meanwhile is seen, or waits.
      await em.fork({ keepTransactionContext: true }).transactional(async (tx) => {
        await lockTransactionRows(tx, tenantKey, [existing.transactionKey]);
        const stored = await tx.findOneOrFail(Transaction, { transactionKey: existing.transactionKey }, { filters: false });
        await reconcileSplitsWithAmount(tx, stored, { actorType: TransactionAuditActorType.SYNC, source: 'transaction-splits-rescale' });
      });
    } catch (error) {
      logger.warn({ error: sanitizeError(error), transactionKey: existing.transactionKey }, 'Rescaling a split transaction after sync failed');
    }
  }
  /** Best-effort, like the other passes after the rows are stored: a repayment it could not check stays marked for the next sync. */
  private async checkReviews(em: EntityManager, tenantKey: number, sync: Parameters<typeof checkSyncReviews>[2]): Promise<void> {
    const report = (error: unknown, transactionKey?: number) => { logger.warn({ error: sanitizeError(error), transactionKey }, 'Checking a loan repayment in review after sync failed'); };
    try {
      await checkSyncReviews(em.fork(), tenantKey, sync, report);
    } catch (error) {
      report(error);
    }
  }

  /**
   * A stored repeat of an id-less row (`<hash>:<n>`) that this fetch no longer reports: the fetch
   * holds fewer identical booked rows than the sync stored. The row is kept (a bank listing one of two
   * identical purchases is no proof the other did not happen) and a `DEDUP_SKIPPED` audit row flags it
   * for review. Booked rows only: a pending repeat that leaves the feed expires on its own. Only content
   * this fetch still reports is checked, so a row outside the fetch window is never flagged. Best-effort.
   */
  private async auditMissingOccurrences(em: EntityManager, account: Account, holder: AccountHolder, booked: BankSyncTransaction[], enableBanking: boolean, card: boolean): Promise<void> {
    const accountId = stableIdentityOf(account, enableBanking).id;
    const prefix = enableBanking ? 'enable_banking' : 'nordigen';
    const fetched = new Map<string, number>();
    for (const row of booked) { if (hasProviderId(row, prefix)) continue; const hash = stableContentHash(accountId, row, card); fetched.set(hash, (fetched.get(hash) ?? 0) + 1); }
    if (fetched.size === 0) return;
    try {
      const column = enableBanking ? 'enableBankingTransactionId' : 'nordigenInternalTransactionId';
      const stored = await em.find(Transaction, { accountKey: account, [column]: { $like: `${prefix}:%:%` }, deletedAt: undefined }, { filters: { [HIDDEN_FILTER]: false }, populate: ['transactionStatusKey'] });
      for (const row of stored) {
        const occurrence = parseOccurrenceId(row[column], prefix);
        const count = occurrence ? fetched.get(occurrence.hash) : undefined;
        if (!occurrence || count === undefined || occurrence.index < count || row.transactionStatusKey?.name !== 'BOOKED') continue;
        await TransactionAuditService.log(em, { accountKey: account.accountKey, actorType: TransactionAuditActorType.SYNC, appuserKey: getAppuserKey(row.appuserKey ?? holder.appuserKey), changes: { occurrence: { from: null, to: occurrence.index }, occurrencesFetched: { from: null, to: count }, reason: { from: null, to: 'occurrence_missing_from_fetch' } }, eventType: TransactionAuditEventType.DEDUP_SKIPPED, source: 'account-initial-sync:occurrence-missing', tenantKey: row.tenantKey?.tenantKey ?? holder.tenantKey.tenantKey, transactionKey: row.transactionKey });
      }
    } catch (error) { logger.warn({ error: sanitizeError(error) }, 'Auditing missing id-less repeats failed'); }
  }

  /**
   * Retract stored copies of rows the provider now reports as rejected or cancelled. A legacy row
   * may have been ingested as booked (every Enable Banking status but `PEND` once was), so it may
   * sit in the running balance and the totals. It is found by the id the sync stored it under (hidden and
   * soft-deleted rows included, as both are chain members), moved to EXPIRED with no running balance,
   * and audited. EXPIRED, not deleted: it never settled, and the row and its user edits stay
   * inspectable. The chain rebuild after the persist loop drops it from the balances. Best-effort.
   */
  private async applyVoids(em: EntityManager, account: Account, voided: BankSyncTransaction[], expiredStatus: TransactionStatus, enableBanking: boolean): Promise<void> {
    if (!enableBanking || voided.length === 0) return;
    const identity = stableIdentityOf(account, enableBanking);
    for (const row of voided) {
      try {
        const currencyCode = row.transactionAmount?.currency ?? row.currency;
        const currency = currencyCode ? await em.findOne(Currency, { code: currencyCode }) : null;
        if (!currency) continue;
        const find = (cancelled: BankSyncTransaction) => findEnableBankingTransaction(identity, cancelled, currency, isCardAccount(account), (id) => em.findOne(Transaction, { accountKey: account, enableBankingTransactionId: id }, { filters: { [HIDDEN_FILTER]: false }, populate: ['transactionStatusKey'] }));
        // A row whose reference the bank reused is stored under its content (`withoutReusedEntryReferences`).
        const match = await find(row) ?? (nonEmpty(row.entryReference) ? await find({ ...row, entryReference: undefined }) : null);
        const stored = match?.existing;
        if (!stored) continue;
        const from = stored.transactionStatusKey?.name;
        if (from === expiredStatus.name) continue;
        const balanceBefore = stored.balance ?? null;
        const written = await writeHeld(em, account, stored, { ...NO_RUNNING_BALANCE, transactionStatusKey: expiredStatus } as unknown as Partial<Transaction>);
        if (!written) continue;
        await TransactionAuditService.log(em, { accountKey: account.accountKey, actorType: TransactionAuditActorType.SYNC, appuserKey: getAppuserKey(stored.appuserKey), changes: { balance: { from: balanceBefore, to: null }, reason: { from: null, to: `provider_status:${row.providerStatus ?? 'unknown'}` }, transactionStatusKey: { from: from ?? null, to: expiredStatus.name } }, eventType: TransactionAuditEventType.SYSTEM_EDIT, source: 'enable-banking-voided', tenantKey: stored.tenantKey?.tenantKey ?? 0, transactionKey: written.transactionKey });
      } catch (error) { logger.warn({ error: sanitizeError(error) }, 'Retracting a voided transaction failed'); }
    }
  }

  /**
   * Promote matched pending rows in place. For each booked row that uniquely matches a stored
   * pending (exact amount/currency/counterparty, ±5d, then a looser amount/merchant pass when no
   * exact match exists), set that pending's provider id to the booked row's, so the subsequent
   * persist loop finds it and updates it in place (status→BOOKED, balance, date, amount) —
   * preserving the user's category/notes and never creating a duplicate. Returns the keys of the
   * pendings it promoted or expired (so expiry skips them).
   *
   * The booked row may already be stored (the provider id is unique per account). Then the
   * pending is not promoted: re-keying it would collide, or, for a row the sync would find through
   * its legacy id, leave two booked copies. A pending that has left the pending feed is the ghost of
   * that booked row and is expired; one still in the feed is a separate transaction and is left alone.
   * New booked rows take their pendings first. A stored one makes a ghost only of the single pending
   * it can be, not dated after it, and none when an earlier sync booked it, or another row that pending
   * can be, from a pending: of two identical holds, the second waits for its own booking.
   * Each booked row is looked up and each promotion writes on its own, and a failed write is undone in memory, so one failure never
   * stops the other promotions or leaves a change in the unit of work for every later flush to retry.
   *
   * A pending the bank sent without a creditor is stored under its remittance text, and its booked
   * version may name the creditor: such a pending is marked (`counterpartyFromText`) so the planner
   * compares the creditor with that text. A promoted pending is recorded on the fetch context, so the
   * persist loop does not store it again while the bank still lists it beside its booked version.
   * A pending a household rule or a person renamed is compared by the name the bank gave it (`bankMerchantNames`).
   */
  private async applyPromotions(em: EntityManager, account: Account, holder: AccountHolder, booked: BankSyncTransaction[], statuses: { booked: null | TransactionStatus; expired: null | TransactionStatus; pending: TransactionStatus }, seenPendingIdentities: Set<string>, ruleWritten: () => Promise<Map<number, RuleWrittenFields>>, coveredFrom: Date, enableBanking = false, fetchContext?: FetchContext): Promise<Set<number>> {
    const handled = new Set<number>();
    const accountId = stableIdentityOf(account, enableBanking).id;
    const card = isCardAccount(account);
    let plan: (PlannedPromotion & { ghost: boolean })[]; let pendingByKey: Map<number, Transaction>;
    let bookedKeys: Map<number, number>;
    try {
      // Hidden pendings too: otherwise the booked row is stored again as a visible duplicate.
      const historyThrough = enableBanking ? account.legacyBankHistoryThrough : null;
      const storedPendings = await em.find(Transaction, { accountKey: account, deletedAt: undefined, transactionStatusKey: statuses.pending, ...(historyThrough ? bankDatedIn({ $gte: startOfNextUtcDay(historyThrough) }) : {}) }, { filters: { [HIDDEN_FILTER]: false }, populate: ['settlementCurrencyKey', 'transactionMerchantKey'] });
      if (storedPendings.length === 0) return handled;
      pendingByKey = new Map(storedPendings.map((pending) => [pending.transactionKey, pending]));
      // On a card, a pending an earlier sync stored may carry the booking-first date instead of the purchase.
      const bookedMatchables = booked.map((row) => bookedMatchableOf(row, card));
      const bankNameOf = await bankMerchantNames(em, holder.tenantKey.tenantKey, storedPendings, ruleWritten);
      const pendingMatchables = storedPendings.map((pending) => pendingMatchableOf(pending, bankNameOf(pending), (row) => isStillPending(row, seenPendingIdentities)));
      plan = [];
      let free = pendingMatchables;
      const planFor = (indexes: number[], pendings: PendingMatchable[], isGhost?: (promotion: PlannedPromotion) => boolean) => {
        const found = planPromotions(indexes.flatMap((index) => bookedMatchables[index] ?? []), pendings, { singleOnly: isGhost !== undefined })
          .flatMap((promotion) => {
            const bookedIndex = indexes[promotion.bookedIndex];
            return bookedIndex === undefined ? [] : [{ ...promotion, bookedIndex, ghost: isGhost !== undefined }];
          })
          .filter((promotion) => isGhost?.(promotion) ?? true);
        plan.push(...found);
        const taken = new Set(found.map((promotion) => promotion.pendingKey));
        free = free.filter((pending) => !taken.has(pending.transactionKey));
      };
      // The booked rows some pending could be, by the row they are already stored as (looked up once
      // each: a second booked row alike another is one of its own).
      const fresh: number[] = []; const booksOwn: number[] = []; const storedApart = new Map<number, number>(); const known = new Set<number>();
      for (const [index, matchable] of bookedMatchables.entries()) {
        const row = booked[index];
        if (!row || !pendingMatchables.some((pending) => planPromotions([matchable], [pending]).length > 0)) continue;
        let existing: null | Transaction;
        try {
          existing = await this.findStoredBookedRow(em, account, row, enableBanking, fetchContext && statuses.booked ? { context: fetchContext, status: statuses.booked, tenantKey: holder.tenantKey.tenantKey } : undefined);
        } catch (error) { logger.warn({ error: sanitizeError(error) }, 'Pending promotion failed'); continue; }
        if (!existing || known.has(existing.transactionKey)) { fresh.push(index); continue; }
        known.add(existing.transactionKey);
        const own = pendingMatchables.find((pending) => pending.transactionKey === existing.transactionKey);
        // Stored under this row's own id: it books that pending, and no other booked row takes it.
        if (own) { booksOwn.push(index); planFor([index], [own]); free = free.filter((pending) => pending !== own); } else storedApart.set(index, existing.transactionKey);
      }
      bookedKeys = storedApart;
      // A new booked row takes its pending before one stored by an earlier sync can make a ghost of it.
      const mayBeOneOf = (pending: PendingMatchable, indexes: number[]) => indexes.some((index) => planPromotions(bookedMatchables.slice(index, index + 1), [pending]).length > 0);
      // A hidden one is checked against every booked row stored too: the bank may no longer list its twin.
      const besideHidden = await this.bookedRowsBeside(em, account, free.filter((pending) => pending.hidden), statuses.booked, (rows) => bankMerchantNames(em, holder.tenantKey.tenantKey, rows, ruleWritten));
      planFor(fresh, free.map((pending) => ({ ...pending, contested: mayBeOneOf(pending, [...storedApart.keys(), ...(pending.hidden ? booksOwn : [])]) || (pending.hidden && besideHidden.some((row) => planPromotions([row], [pending]).length > 0)) })));
      const missing = new Map(free.filter((pending) => !pending.listed && wasAskedAbout(pending.transactionDate, { coveredFrom, now: new Date() })).map((pending) => [pending.transactionKey, pending]));
      if (statuses.expired && missing.size > 0 && storedApart.size > 0) {
        // One an earlier sync booked from its own pending says nothing about another pending, except
        // that a pending it could be had a twin: which of them the others booked is not known.
        const promoted = await promotedAmong(em, account, holder.tenantKey.tenantKey, [...storedApart.values()]);
        // Against every stored pending, those booking now too: with two it could be, it makes a ghost of neither.
        const ofTwins = [...storedApart].flatMap(([index, key]) => (promoted.has(key) ? [index] : []));
        planFor([...storedApart].flatMap(([index, key]) => (promoted.has(key) ? [] : [index])), pendingMatchables, ({ bookedIndex, pendingKey }) => {
          const [pending, row] = [missing.get(pendingKey), bookedMatchables[bookedIndex]];
          return pending !== undefined && row !== undefined && !isDatedAfter(pending, row) && !mayBeOneOf(pending, ofTwins);
        });
      }
    } catch (error) { logger.warn({ error: sanitizeError(error) }, 'Pending promotion failed'); return handled; }
    for (const { amountDifference, bookedIndex, ghost, matchPass, pendingKey } of plan) {
      const pending = pendingByKey.get(pendingKey); const row = booked[bookedIndex];
      if (!pending || !row) continue;
      const tx = row as Partial<BankSyncTransaction>;
      try {
        if (ghost) {
          if (!statuses.expired) continue;
          // Two transfers, each with an entry added on another account, stay two while a sync asks about the
          // pending, for a person to remove one link. Past that it expires like any the bank dropped
          // (`wasAskedAbout`), so none lingers, and its entry stays as it is.
          const bookedKey = bookedKeys.get(bookedIndex);
          const recent = daysSince(bankDateOf(pending) ?? new Date(0), new Date()) <= PENDING_LOOKBACK_DAYS;
          if (recent && bookedKey !== undefined && await addedEntryOf(em, holder.tenantKey.tenantKey, pendingKey) && await addedEntryOf(em, holder.tenantKey.tenantKey, bookedKey)) {
            handled.add(pendingKey);
            continue;
          }
          const written = await writeHeld(em, account, pending, { transactionStatusKey: statuses.expired });
          if (!written) continue;
          handled.add(written.transactionKey);
          await TransactionAuditService.log(em, { accountKey: account.accountKey, actorType: TransactionAuditActorType.SYNC, appuserKey: getAppuserKey(pending.appuserKey), changes: { reason: { from: null, to: 'booked_row_already_stored' }, transactionStatusKey: { from: 'PENDING', to: 'EXPIRED' } }, eventType: TransactionAuditEventType.PENDING_EXPIRED, source: 'pending-reconciliation', tenantKey: pending.tenantKey?.tenantKey ?? 0, transactionKey: written.transactionKey });
          continue;
        }
        // Promote into the provider-matching column only — see `persistTransaction`'s
        // identical column split.
        const pendingId = pending.enableBankingTransactionId;
        const bookedId = enableBankingTransactionIdFor(accountId, row, { card });
        const written = await writeHeld(em, account, pending, enableBanking
          ? { enableBankingEntryReference: nonEmpty(tx.entryReference), enableBankingTransactionId: bookedId }
          : { nordigenInternalTransactionId: tx.internalTransactionId ?? tx.transactionId ?? tx.entryReference ?? buildStableId(accountId, row, 'nordigen', { card }) });
        if (!written) continue;
        const key = written.transactionKey;
        handled.add(key);
        fetchContext?.promoted.add(key);
        if (pendingId) fetchContext?.promotedFrom.set(pendingId, key);
        const bookedAmount = Number(tx.transactionAmount?.amount ?? tx.amount);
        const changes: Record<string, { from: unknown; to: unknown }> = {
          amountDifference: { from: null, to: amountDifference },
          matchPass: { from: null, to: matchPass },
          transactionStatusKey: { from: 'PENDING', to: 'BOOKED' },
        };
        // The id the pending was stored under, so a later sync knows it again while the bank still
        // lists it beside its booked version (`earlierPromotionsOf`).
        if (enableBanking && pendingId && pendingId !== bookedId) changes['incomingEnableBankingTransactionId'] = { from: pendingId, to: bookedId };
        if (matchPass === 'loose' && Number.isFinite(bookedAmount)) changes['settlementAmount'] = { from: bankSettlementAmountOf(pending), to: bookedAmount };
        await TransactionAuditService.log(em, { accountKey: account.accountKey, actorType: TransactionAuditActorType.SYNC, appuserKey: getAppuserKey(holder.appuserKey), changes, eventType: TransactionAuditEventType.PENDING_PROMOTED, source: PROMOTION_SOURCE, tenantKey: pending.tenantKey?.tenantKey ?? 0, transactionKey: key });
      } catch (error) { logger.warn({ error: sanitizeError(error), transactionKey: pendingKey }, 'Pending promotion failed'); }
    }
    return handled;
  }

  /** The booked rows stored within the match window of `pendings`, hidden ones included, as the planner compares them. */
  private async bookedRowsBeside(em: EntityManager, account: Account, pendings: PendingMatchable[], bookedStatus: null | TransactionStatus, bankNames: (rows: Transaction[]) => Promise<(row: Transaction) => string | undefined>): Promise<PendingMatchable[]> {
    if (!bookedStatus || pendings.length === 0) return [];
    const days = pendings.map((pending) => pending.transactionDate.getTime()); const window = DEFAULT_DATE_WINDOW_DAYS * 86_400_000;
    const rows = await em.find(Transaction, { accountKey: account, deletedAt: undefined, transactionStatusKey: bookedStatus, ...bankDatedIn({ $gte: new Date(Math.min(...days) - window), $lte: new Date(Math.max(...days) + window) }) }, { filters: { [HIDDEN_FILTER]: false }, populate: ['settlementCurrencyKey', 'transactionMerchantKey'] });
    const bankNameOf = await bankNames(rows);
    return rows.map((row) => pendingMatchableOf(row, bankNameOf(row)));
  }

  /**
   * The stored row a booked feed row is, if the sync already holds it — looked up the way the
   * persist loop would find it, hidden rows included, since the unique provider id covers them too.
   */
  private async findStoredBookedRow(em: EntityManager, account: Account, row: BankSyncTransaction, enableBanking: boolean, byContent?: { context: FetchContext; status: TransactionStatus; tenantKey: number }): Promise<null | Transaction> {
    const tx = row as Partial<BankSyncTransaction>;
    const identity = stableIdentityOf(account, enableBanking);
    const accountId = identity.id;
    const options = { filters: { [HIDDEN_FILTER]: false } };
    const card = isCardAccount(account);
    if (!enableBanking) {
      const id = tx.internalTransactionId ?? tx.transactionId ?? tx.entryReference ?? buildStableId(accountId, row, 'nordigen', { card });
      const otherHashId = otherSchemeStableId(accountId, row, 'nordigen', { card });
      return (await em.findOne(Transaction, { accountKey: account, nordigenInternalTransactionId: id }, options)) ?? (otherHashId ? em.findOne(Transaction, { accountKey: account, nordigenInternalTransactionId: otherHashId }, options) : null);
    }
    const lookup = (id: string) => em.findOne(Transaction, { accountKey: account, enableBankingTransactionId: id }, options);
    const currencyCode = tx.transactionAmount?.currency ?? tx.currency;
    const currency = currencyCode ? await em.findOne(Currency, { code: currencyCode }) : null;
    if (!currency) return lookup(enableBankingTransactionIdFor(accountId, row, { card }));
    const fallbacks = byContent && fallbacksFor(em, byContent.context, { account, byTransactionId: false, card, currency, pending: false, row, status: byContent.status, tenantKey: byContent.tenantKey });
    return (await findEnableBankingTransaction(identity, row, currency, card, lookup, lookup, fallbacks))?.existing ?? null;
  }

  /**
   * Expire ghost pendings — stored PENDING rows that dropped out of the feed
   * and are past the grace window move to EXPIRED (hidden, auditable). One dated before `coveredFrom`,
   * the first day the bank was asked about, is left alone (`planPendingExpirations`). Skips rows just promoted this
   * sync. Pending rows carry no running balance, so this is a status change only. Best-effort.
   */
  private async applyExpirations(em: EntityManager, account: Account, pendingStatus: TransactionStatus, expiredStatus: TransactionStatus, seenIdentities: Set<string>, promotedKeys: Set<number>, coveredFrom: Date, historyThrough?: null | string): Promise<void> {
    try {
      // Hidden pendings too: a ghost the user hid is still a ghost.
      const storedPendings = await em.find(Transaction, { accountKey: account, deletedAt: undefined, transactionStatusKey: pendingStatus, ...(historyThrough ? bankDatedIn({ $gte: startOfNextUtcDay(historyThrough) }) : {}) }, { filters: { [HIDDEN_FILTER]: false } });
      if (storedPendings.length === 0) return;
      const expirable = storedPendings
        .filter((pending) => !promotedKeys.has(pending.transactionKey))
        // `planPendingExpirations` ignores null/undefined entries, so each row contributes only the
        // identity columns its provider fills.
        .map((pending) => ({ identities: [pending.nordigenInternalTransactionId, pending.externalTransactionId, pending.enableBankingTransactionId], transactionDate: bankDateOf(pending) ?? new Date(0), transactionKey: pending.transactionKey }));
      const keys = planPendingExpirations(expirable, seenIdentities, { coveredFrom, graceDays: DEFAULT_PENDING_GRACE_DAYS, now: new Date() });
      const pendingByKey = new Map(storedPendings.map((pending) => [pending.transactionKey, pending]));
      for (const key of keys) {
        const pending = pendingByKey.get(key);
        if (!pending) continue;
        const written = await writeHeld(em, account, pending, { transactionStatusKey: expiredStatus });
        if (!written) continue;
        await TransactionAuditService.log(em, { accountKey: account.accountKey, actorType: TransactionAuditActorType.SYNC, appuserKey: pending.appuserKey?.appuserKey ?? 0, changes: { transactionStatusKey: { from: 'PENDING', to: 'EXPIRED' } }, eventType: TransactionAuditEventType.PENDING_EXPIRED, source: 'pending-expiry', tenantKey: pending.tenantKey?.tenantKey ?? 0, transactionKey: written.transactionKey });
      }
    } catch (error) { logger.warn({ error: sanitizeError(error) }, 'Pending expiry failed'); }
  }

  /**
   * Income unless matched. A credit is a DEPOSIT (income); transfer matching re-types it
   * TRANSFER_IN only when it pairs with the same amount leaving another account of the household.
   * A credit typed TRANSFER_IN would be left out of reports, so synced income would not count.
   * The type is no input to a row's identity (`buildStableId`, the generated internal id).
   */
  private resolveType(row: BankSyncTransaction, types: Map<string, TransactionType>) { const credit = (row.creditDebitIndicator ?? '').toLowerCase() === 'credit'; return credit ? types.get('DEPOSIT') ?? null : types.get('PAYMENT') ?? types.get('CARD_PAYMENT') ?? null; }
}

/**
 * Whether the account, as stored, is still on the connection being synced. One with only the older
 * pointer is while that points where it did when this phase found the account by it.
 */
function isOnConnection(stored: Account, found: Account, connection: BankConnectionRef): boolean {
  if (stored.bankConnectionKey) return stored.bankConnectionKey.bankConnectionKey === connection.bankConnectionKey;
  const older = stored.enableBankingConnectionKey?.enableBankingConnectionKey;
  return older !== undefined && older === found.enableBankingConnectionKey?.enableBankingConnectionKey;
}

/**
 * Put back the balance the bank gave in this run, for the chain to end on: a person can edit a row
 * after it was read, which moves the account's balance by the change, while the bank's figure already
 * counts the rows this run stored. Converted at the rate of now, which can be newer than the one the
 * account phase had. Nothing is put back when the bank gave none (`given` is undefined), or when
 * another run has read a later one. The caller holds the account.
 */
async function restoreBankBalance(tx: EntityManager, stored: Account, account: Account, holder: AccountHolder, given: BankBalance | undefined): Promise<void> {
  if (given?.balance == null) return;
  if (stored.refreshedAt && given.refreshedAt && stored.refreshedAt > given.refreshedAt) return;
  await setConvertedBalance(tx, stored, account, holder, given.balance);
  stored.balanceDerivedAt = undefined;
}

/** Set the account's balance, and its value in the owner's currency as the account phase converts it. */
async function setConvertedBalance(tx: EntityManager, stored: Account, account: Account, holder: AccountHolder, balance: number): Promise<void> {
  const ownerCurrency = holder.currencyKey as Currency | undefined;
  const converted = ownerCurrency
    ? await convertWithStatus(tx, balance, account.currencyKey, ownerCurrency, new Date(), rateScope(holder.tenantKey))
    : { amount: null, fxStatus: FxStatus.MISSING };
  stored.balance = balance;
  stored.appuserCurrencyBalance = converted.amount;
  stored.fxStatus = converted.fxStatus;
}

function startOfNextUtcDay(isoDate: string): Date {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

/**
 * The account identity an id-less row's content hash is computed with (`id`), and the one rows stored
 * earlier may be hashed with (`previous`), when they differ.
 *
 * Enable Banking gives an account a new `uid` with every session, so a hash of the `uid` would change
 * with every reconnect, and the year of history the sync after it fetches would be stored a second
 * time. Its id-less rows are hashed with the account's own key instead, which a reconnect keeps
 * (`createInitialEnableBankingAccounts`). Rows stored before that were hashed with the `uid` the account
 * had then: the one its first reconnect since replaced (`legacyStableIdAccountId`), or else its
 * `accountId`. The sync looks a row up under that hash too (`previousStableIds`) and re-keys what it
 * finds. Other providers' rows are hashed with `accountId`, as before.
 */
export interface StableIdentity { id: string; previous?: string }

export function stableIdentityOf(account: Pick<Account, 'accountId' | 'accountKey' | 'legacyStableIdAccountId'>, enableBanking: boolean): StableIdentity {
  if (!enableBanking) return { id: account.accountId ?? String(account.accountKey) };
  const id = String(account.accountKey);
  const previous = account.legacyStableIdAccountId ?? account.accountId;
  return previous && previous !== id ? { id, previous } : { id };
}

/**
 * The Enable Banking ids an id-less row may be stored under from its account's previous identity
 * (`stableIdentityOf`): both its hashes (`buildStableId`, `otherSchemeStableId`), numbered as the
 * current ones are. None for a row with an `entry_reference`, or an account without a previous identity.
 */
export function previousStableIds(identity: StableIdentity, row: BankSyncTransaction, card: boolean): string[] {
  if (!identity.previous || hasProviderId(row, 'enable_banking')) return [];
  const ids = [buildStableId(identity.previous, row, 'enable_banking', { card }), otherSchemeStableId(identity.previous, row, 'enable_banking', { card })];
  return ids.filter((id): id is string => id !== undefined);
}

/**
 * The identity a synced row is stored under: the provider's id when it sent one, otherwise a hash
 * of its content (`stableContentHash`). Enable Banking rows hash `stableIdFields` (the unsigned provider
 * amount and the legacy indicator mapping), so signing the amount does not re-key stored rows. The
 * provider status is never an input, so re-classifying a row never changes its identity.
 *
 * Two id-less rows with identical content (two coffees, same shop, same day) hash alike, so the nth
 * repeat in one fetch (`stableIdOccurrence`, set by `withStableIdOccurrences`) is `<hash>:<n>`. The
 * first keeps the bare hash: every id-less row stored before repeats were numbered is keyed by it and
 * keeps its identity. Exported for the status repair, which must find stored rows exactly as the sync does.
 */
export function buildStableId(accountId: string, row: BankSyncTransaction, prefix: StableIdPrefix = 'nordigen', { card = false }: StableIdScheme = {}) { const transaction = row as Partial<BankSyncTransaction>; const preferred = keyOf(transaction, prefix); if (preferred) return `${prefix}:${preferred}`; return withOccurrence(prefix, stableContentHash(accountId, transaction, card), transaction.stableIdOccurrence); }

/**
 * The id an id-less row would carry under the other hash (`stableContentHash`): on a card account the
 * booking-dated hash every row was stored under before card rows were hashed by the purchase day; on
 * any other account the purchase-day hash, which a row carries if the account was a card when it was
 * stored. The sync looks a row up by it when its own id finds nothing, and re-keys what it finds.
 * Undefined for a row with a provider id, or one whose two hashes are the same (a card row with no
 * purchase day).
 */
export function otherSchemeStableId(accountId: string, row: BankSyncTransaction, prefix: StableIdPrefix, { card = false }: StableIdScheme = {}): string | undefined {
  const transaction = row as Partial<BankSyncTransaction>;
  if (hasProviderId(transaction, prefix)) return undefined;
  const hash = otherStableContentHash(accountId, transaction, card);
  return hash ? withOccurrence(prefix, hash, transaction.otherSchemeStableIdOccurrence) : undefined;
}

/**
 * Copies of one fetched list's rows (booked, pending or voided), each id-less row numbered among the
 * rows of identical content before it, under both hashes (`stableIdOccurrence` and
 * `otherSchemeStableIdOccurrence`). Identical rows are interchangeable, so which one gets which
 * number does not matter, and a later fetch of the same rows maps them onto the same ids. Rows with a
 * provider id (`keyOf`: for Enable Banking only an `entry_reference`) are returned as they are.
 */
export function withStableIdOccurrences<T extends BankSyncTransaction>(accountId: string, rows: T[], { card = false, prefix = 'enable_banking' }: StableIdScheme & { prefix?: StableIdPrefix } = {}): T[] {
  // One count per hash, whichever role it plays: a card row without a purchase day is numbered under the
  // booking-dated hash it shares with the other card rows' other hash, so the booking-dated numbers are
  // exactly the ones that hash was always given, and no two rows claim one id.
  const seen = new Map<string, number>();
  const count = (hash: string) => { const occurrence = seen.get(hash) ?? 0; seen.set(hash, occurrence + 1); return occurrence; };
  return rows.map((row) => {
    if (hasProviderId(row, prefix)) return row;
    const occurrence = count(stableContentHash(accountId, row, card));
    const other = otherStableContentHash(accountId, row, card);
    return other === undefined ? { ...row, stableIdOccurrence: occurrence } : { ...row, otherSchemeStableIdOccurrence: count(other), stableIdOccurrence: occurrence };
  });
}

/**
 * The pending rows of a fetch the sync stores, in order. On a card an id-less pending row and its
 * booked version hash alike (the purchase day, not the booking, is hashed), so a pending row whose id
 * a booked row of the same fetch carries is that booked row: the booked one stands. So is an Enable
 * Banking pending that carries a booked row's `transaction_id`, on any account. Exported for the
 * status repair, which must read a fetch as the sync does.
 */
export function pendingNotListedAsBooked<T extends BankSyncTransaction>(accountId: string, pending: T[], booked: BankSyncTransaction[], prefix: StableIdPrefix, { card = false }: StableIdScheme = {}): T[] {
  // Enable Banking: a pending that carries the `transaction_id` of a booked row of the same fetch is
  // that booked row's pending, which the bank still lists (`findByTransactionId` books it in place).
  const bookedTransactionIds = prefix === 'enable_banking' ? new Set(booked.flatMap((row) => nonEmpty(row.transactionId) ?? [])) : new Set<string>();
  const listed = bookedTransactionIds.size === 0 ? pending : pending.filter((row) => !bookedTransactionIds.has(nonEmpty(row.transactionId) ?? ''));
  if (!card) return listed;
  const bookedIds = new Set(booked.filter((row) => !hasProviderId(row, prefix)).map((row) => buildStableId(accountId, row, prefix, { card })));
  return listed.filter((row) => hasProviderId(row, prefix) || !bookedIds.has(buildStableId(accountId, row, prefix, { card })));
}

/** Whether an id-less row is hashed as a card row (`stableContentHash`): `card` is `isCardAccount`. */
export interface StableIdScheme { card?: boolean }
/** Which provider's ids: `enable_banking` (`enableBankingTransactionId`) or `nordigen` (`nordigenInternalTransactionId`, SimpleFIN). */
type StableIdPrefix = 'enable_banking' | 'nordigen';

/** Whether `buildStableId` keys the row on a provider id (`keyOf`) rather than a hash; a row without one is "id-less". */
function hasProviderId(row: Partial<BankSyncTransaction>, prefix: StableIdPrefix) { return Boolean(keyOf(row, prefix)); }
/**
 * The provider id a row is keyed on instead of its content hash. For Enable Banking only the
 * `entry_reference`: its `transaction_id` "may change if the list of transactions is retrieved
 * again", so a row keyed on it would be stored again under the next one. Any id the provider sent
 * otherwise. A blank id is no id.
 */
function keyOf(row: Partial<BankSyncTransaction>, prefix: StableIdPrefix) { return prefix === 'enable_banking' ? nonEmpty(row.entryReference) : providerIdOf(row); }
function providerIdOf(row: Partial<BankSyncTransaction>) { return nonEmpty(row.transactionId) ?? nonEmpty(row.internalTransactionId) ?? nonEmpty(row.entryReference); }
function withOccurrence(prefix: string, hash: string, occurrence = 0) { return occurrence > 0 ? `${prefix}:${hash}:${occurrence}` : `${prefix}:${hash}`; }

/**
 * The hash of the fields that identify an id-less row: its amount, currency, direction, counterparty
 * and description, and its dates.
 *
 * - **Any account but a credit card:** the booking and value dates (`bookingDatedHash`), unchanged
 *   since the first bank sync, so every stored row keeps its identity.
 * - **A credit-card account** (`isCardAccount`): the day of the purchase, `transaction_date`, in place
 *   of both (`purchaseDatedHash`). Some banks book a card's rows on the day they are read, so the
 *   booking date moves on every sync and a booking-dated hash stored the same purchase again each
 *   time. A card row without a purchase day keeps the booking-dated hash: it has nothing steadier.
 *
 * The two hashes never collide (their inputs have different keys). A row stored under the one is found
 * through `otherSchemeStableId` when its account's type changes, or by the first sync of a card after
 * card rows moved to the purchase day.
 */
function stableContentHash(accountId: string, row: Partial<BankSyncTransaction>, card: boolean): string {
  const purchasedOn = card ? purchaseDayOf(row) : undefined;
  return purchasedOn ? purchaseDatedHash(accountId, row, purchasedOn) : bookingDatedHash(accountId, row);
}
/** The hash `stableContentHash` does not use for this row on this account, when the row has two. */
function bookingDatedHash(accountId: string, row: Partial<BankSyncTransaction>): string { return crypto.createHash('sha256').update(JSON.stringify({ accountId, amount: row.stableIdFields?.amount ?? row.transactionAmount?.amount ?? row.amount ?? null, bookingDate: row.bookingDate ?? null, creditorName: row.creditorName ?? null, creditorReference: row.creditorReference ?? null, currency: row.transactionAmount?.currency ?? row.currency ?? null, debit: (row.stableIdFields ? row.stableIdFields.creditDebitIndicator : row.creditDebitIndicator) ?? null, debtorName: row.debtorName ?? null, remittance: row.remittanceInformationUnstructured ?? null, remittanceStructured: row.remittanceInformationStructured ?? null, valueDate: row.valueDate ?? null })).digest('hex'); }
function otherStableContentHash(accountId: string, row: Partial<BankSyncTransaction>, card: boolean): string | undefined {
  const purchasedOn = purchaseDayOf(row);
  if (!purchasedOn) return undefined;
  return card ? bookingDatedHash(accountId, row) : purchaseDatedHash(accountId, row, purchasedOn);
}
function purchaseDatedHash(accountId: string, row: Partial<BankSyncTransaction>, purchasedOn: string): string { return crypto.createHash('sha256').update(JSON.stringify({ accountId, amount: row.stableIdFields?.amount ?? row.transactionAmount?.amount ?? row.amount ?? null, creditorName: row.creditorName ?? null, creditorReference: row.creditorReference ?? null, currency: row.transactionAmount?.currency ?? row.currency ?? null, debit: (row.stableIdFields ? row.stableIdFields.creditDebitIndicator : row.creditDebitIndicator) ?? null, debtorName: row.debtorName ?? null, operationDate: purchasedOn, remittance: row.remittanceInformationUnstructured ?? null, remittanceStructured: row.remittanceInformationStructured ?? null })).digest('hex'); }
function purchaseDayOf(row: Partial<BankSyncTransaction>): string | undefined { const day = row.transactionDate?.trim(); return day && !Number.isNaN(new Date(day).getTime()) ? day : undefined; }

/** A numbered repeat's id, `<prefix>:<hash>:<n>`, split into its hash and number. */
function parseOccurrenceId(id: null | string | undefined, prefix: string): undefined | { hash: string; index: number } {
  const match = id?.startsWith(`${prefix}:`) ? /^([0-9a-f]{64}):(\d+)$/.exec(id.slice(prefix.length + 1)) : null;
  return match?.[1] && match[2] ? { hash: match[1], index: Number(match[2]) } : undefined;
}

/**
 * The `enableBankingTransactionId` the sync stores for a row: its `entry_reference`, otherwise the
 * hash of its content (`buildStableId`), never its `transaction_id`.
 *
 * Enable Banking documents `transaction_id` as "Identification used for fetching transaction
 * details. This value can not be used to uniquely identify transactions and may change if the list
 * of transactions is retrieved again", and `entry_reference` as "Unique transaction identifier
 * provided by ASPSP. This identifier is both unique and immutable for accounts with the same
 * identification hashes and can be used for matching transactions across multiple PSU authentication
 * sessions" (https://enablebanking.com/docs/api/reference/#transaction). It is not globally unique,
 * which the `(account_key, enable_banking_transaction_id)` unique constraint already allows for.
 */
export function enableBankingTransactionIdFor(accountId: string, row: BankSyncTransaction, scheme: StableIdScheme = {}): string { return nonEmpty(row.entryReference) ?? buildStableId(accountId, row, 'enable_banking', scheme); }

/** Every id made of the content of a card's row, under either hash and either identity of its account, without its number. */
function unnumberedIdsOf(identity: StableIdentity, row: BankSyncTransaction): string[] {
  return [identity.id, ...(identity.previous ? [identity.previous] : [])].flatMap((accountId) => [stableContentHash(accountId, row, true), bookingDatedHash(accountId, row)]).map((hash) => withOccurrence('enable_banking', hash));
}
/** An id made of a row's content without the number that tells it from identical ones; any other id as it is. */
function unnumbered(id: string): string {
  const numbered = parseOccurrenceId(id, 'enable_banking');
  return numbered ? withOccurrence('enable_banking', numbered.hash) : id;
}

/**
 * The id a card's stored row goes on under once it is dated by the purchase `row` describes, which the
 * next sync must find it by. That sync lists a few days only and numbers identical purchases among those
 * (`withStableIdOccurrences`), so a number given over the longer period the correction reads may be one
 * it never gets to: a purchase stored as `<hash>:1` is stored again by a sync that lists it alone.
 *
 * So the row keeps an id made of its content: the sync finds it by either hash, and re-keys it when it
 * does. One made of a twin's (`twins`: the ids, without their number, of every listed purchase of that day
 * like it) counts too, since which of them a stored row is cannot be told: under a new number, a later twin
 * would be taken for it and never stored. The bank's own reference replaces any other id, and a row under
 * none of these (an old `transaction_id`, a booking day the bank has moved) takes the first number no
 * stored row holds. `held` has the ids stored now, and is updated.
 */
function redatedIdOf(identity: StableIdentity, row: BankSyncTransaction, stored: Transaction, { held, twins }: { held: Set<string>; twins: string[] }): string {
  const reference = nonEmpty(row.entryReference);
  if (reference) return reference;
  const current = stored.enableBankingTransactionId ?? '';
  if (twins.includes(unnumbered(current))) return current;
  const own = stableContentHash(identity.id, row, true);
  let occurrence = 0;
  while (held.has(withOccurrence('enable_banking', own, occurrence))) occurrence += 1;
  const id = withOccurrence('enable_banking', own, occurrence);
  held.delete(current);
  held.add(id);
  return id;
}

/** The id an earlier version stored a row under: `transaction_id`, then `entry_reference`, then the stable hash. Blank ids count as absent. */
export function legacyEnableBankingTransactionIdFor(accountId: string, row: BankSyncTransaction, scheme: StableIdScheme = {}): string { return nonEmpty(row.transactionId) ?? nonEmpty(row.entryReference) ?? buildStableId(accountId, row, 'enable_banking', scheme); }

const LEGACY_MATCH = 'legacyEnableBankingTransactionId';
/** A stored row no id found, found by its content (`findByContent`). */
const CONTENT_MATCH = 'content';
/** A stored pending found by the `transaction_id` its booked version kept (`findByTransactionId`). */
const TRANSACTION_ID_MATCH = 'pendingTransactionId';
/** A stored id-less row found under its other hash (`otherSchemeStableId`). */
const OTHER_HASH_MATCH = 'otherSchemeStableId';
/** A stored id-less row found under the hash of its account's previous identity (`previousStableIds`). */
const PREVIOUS_IDENTITY_MATCH = 'previousStableId';
/** How far a row's date may move between fetches (a pending row booked later): the pending↔booked window. */
const LEGACY_MATCH_WINDOW_DAYS = 5;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * The stored Enable Banking row `row` describes, looked up in this order:
 *
 * 1. by `enableBankingTransactionIdFor`, then, for a row without an `entry_reference`, by its other
 *    hash (`otherSchemeStableId`), then by both hashes of the account's previous identity
 *    (`previousStableIds`): the rows stored before id-less rows were hashed with the account's key;
 * 2. a legacy row under its `transaction_id`, accepted only if it is the same transaction (currency,
 *    amount, a date within the pending↔booked window) and, with `fallbacks`, free to take and inside
 *    the fetched window: the provider may have handed that `transaction_id` to another transaction
 *    since, and a row outside the window is never re-keyed, so it would be found again every sync.
 *    With `fallbacks`, a legacy row of the row's status dated another day gives way to a closer row
 *    by content (`findByContent`), when there is one: a positional id may name a lookalike;
 * 3. with `fallbacks`, by its content (`findByContent`): a row whose `transaction_id` the bank changed;
 * 4. with `fallbacks`, a pending stored under the same `transaction_id` (`findByTransactionId`): its
 *    booked version, which the bank lists under the id it kept, with the amount it settled at.
 *
 * The caller writes the new id onto what it finds, which re-keys it in place: every row still in the
 * fetch window migrates on its next sync, and nothing is created twice.
 */
async function findEnableBankingTransaction(identity: StableIdentity, row: BankSyncTransaction, currency: Currency, card: boolean, lookup: (id: string) => Promise<null | Transaction>, lookupOtherHash = lookup, fallbacks?: Fallbacks): Promise<null | { existing: Transaction; matchedOn: 'enableBankingTransactionId' | typeof CONTENT_MATCH | typeof LEGACY_MATCH | typeof OTHER_HASH_MATCH | typeof PREVIOUS_IDENTITY_MATCH | typeof TRANSACTION_ID_MATCH }> {
  const accountId = identity.id;
  const id = enableBankingTransactionIdFor(accountId, row, { card });
  const current = await lookup(id);
  if (current) return { existing: current, matchedOn: 'enableBankingTransactionId' };
  // The other hash covers the same content (amount, currency, counterparty, description), so a row
  // under it is this transaction: unlike a `transaction_id`, it can never name another one.
  const otherHashId = otherSchemeStableId(accountId, row, 'enable_banking', { card });
  const rehashed = otherHashId ? await lookupOtherHash(otherHashId) : null;
  if (rehashed) return { existing: rehashed, matchedOn: OTHER_HASH_MATCH };
  // So does the hash of the same content under the account's previous identity.
  // Within a sync, the stored rows under those ids were read for the whole fetch at once (`FetchContext`).
  for (const previousId of previousStableIds(identity, row, card)) {
    const previous = fallbacks ? fallbacks.byPreviousId(previousId) : await lookupOtherHash(previousId);
    if (previous) return { existing: previous, matchedOn: PREVIOUS_IDENTITY_MATCH };
  }
  const legacyId = legacyEnableBankingTransactionIdFor(accountId, row, { card });
  const legacy = legacyId === id ? null : await lookup(legacyId);
  if (legacy && (fallbacks?.mayTake(legacy) ?? true) && isSameEnableBankingTransaction(legacy, row, currency, card)) {
    // A positional `transaction_id` (`p-0`, `p-1`) names another row once the list shifts, and a row of
    // the same status dated another day may be its lookalike (the same coffee a day apart): a row on
    // the incoming row's own date wins, and a legacy row spoken for by another incoming row of its
    // date is left for that row instead of being taken.
    if (fallbacks?.sameStatus(legacy) && !isDatedAs(legacy, row, card)) {
      const closer = await fallbacks.byContent();
      if (closer && closer.transactionKey !== legacy.transactionKey) return { existing: closer, matchedOn: CONTENT_MATCH };
      if (!closer && await fallbacks.isReservedForSameDay(legacy)) {
        const byTransactionId = await fallbacks.byTransactionId();
        return byTransactionId ? { existing: byTransactionId, matchedOn: TRANSACTION_ID_MATCH } : null;
      }
    }
    return { existing: legacy, matchedOn: LEGACY_MATCH };
  }
  const byContent = await fallbacks?.byContent();
  if (byContent) return { existing: byContent, matchedOn: CONTENT_MATCH };
  const byTransactionId = await fallbacks?.byTransactionId();
  return byTransactionId ? { existing: byTransactionId, matchedOn: TRANSACTION_ID_MATCH } : null;
}

/**
 * Whether a stored row is the transaction a provider row describes: same settlement currency, a date
 * within the pending↔booked window, and the same amount. On a card account the stored date may be
 * the booking date an earlier sync chose or the operation date chosen now; either is accepted.
 * Amounts are compared without sign (legacy rows hold unsigned debits) and against both the bank's
 * figures the row keeps
 * (`originalAmount` is never user-edited; `settlementAmount` is, so either may be the one that matches).
 */
function isSameEnableBankingTransaction(stored: Transaction, row: BankSyncTransaction, currency: Currency, card: boolean): boolean {
  if (stored.settlementCurrencyKey?.currencyKey !== currency.currencyKey) return false;
  const bankDate = bankDateOf(stored);
  if (!bankDate) return false;
  const storedAt = new Date(bankDate).getTime();
  if (!syncedTransactionDates(row, { card }).some((date) => Math.abs(storedAt - date.getTime()) <= LEGACY_MATCH_WINDOW_DAYS * MS_PER_DAY)) return false;
  const amount = Number(row.transactionAmount?.amount ?? row.amount);
  const rate = row.currencyExchange?.exchangeRate != null ? Number(row.currencyExchange.exchangeRate) : undefined;
  const incoming = [amount, Number(row.currencyExchange?.instructedAmount?.amount), rate ? amount * rate : Number.NaN].filter(Number.isFinite).map((value) => Math.abs(roundMoney(value, 2)));
  const kept = [stored.originalAmount, stored.settlementAmount].filter((value) => value != null).map((value) => Math.abs(roundMoney(toNumber(value), 2)));
  return kept.some((value) => incoming.includes(value));
}

/** Whether the bank dated a stored row on a day the row may be dated by (`syncedTransactionDates`). */
function isDatedAs(stored: Transaction, row: BankSyncTransaction, card: boolean): boolean {
  const bankDate = bankDateOf(stored);
  if (!bankDate) return false;
  const day = isoDate(new Date(bankDate));
  return syncedTransactionDates(row, { card }).some((date) => !Number.isNaN(date.getTime()) && isoDate(date) === day);
}

/**
 * What one account's fetch tells the lookups that run when no id finds a stored row (the legacy
 * `transaction_id` and `findByContent`), so a row is never matched to a stored row that belongs to
 * another transaction:
 *
 * - `fetchedIds`: every id this fetch's rows are stored under, the ones of the account's previous
 *   identity included (`previousStableIds`), and the other hash of those it will find by it
 *   (`otherHashesInUse`). A stored row under one of them is that row's, so no other row takes it, however
 *   alike they are (two coffees on two days).
 * - `claimed`: rows this sync already updated or created. A row is never matched twice.
 * - `promoted` and `promotedFrom`: pendings this sync promoted (by key, and by the id each held
 *   before), so the pending row the bank still lists beside its booked version is not stored again.
 *   Each promoted row stands for one listed pending only (`absorbed`): a second is a transaction of its own.
 * - `promotedEarlier`: the same for pendings an earlier sync promoted (`earlierPromotionsOf`), by the
 *   id each held before, to the row it became.
 * - `isWaiting`: whether a row of this fetch, stored with its batch, waits under that id (`SyncedRowBatch.holds`).
 * - `windowStart`: the first day fetched. A stored row dated before it is one the bank no longer
 *   lists, so a new transaction like it is not it.
 * - `storedUnderPrevious`: the stored rows (hidden and deleted ones included) under an id of the
 *   account's previous identity that one of this fetch's rows carries (`previousStableIds`), read in one
 *   query, so a new row costs no extra lookup once every stored row is re-keyed. The key of each by
 *   that id, and the row as stored now by its key (`noteStored`).
 * - `storedRows`: whether the account held any synced row when the sync began. Without one there is
 *   nothing to find by content (every row this sync stores is claimed), so those queries are skipped.
 * - `unsettled`: the statuses a booked row's pending may be stored with (PENDING, or EXPIRED once it
 *   outlived its grace).
 */
interface FetchContext { absorbed: Set<number>; booked: BankSyncTransaction[]; claimed: Set<number>; fetchedIds: Set<string>; identity: StableIdentity; isWaiting: (id: string) => boolean; namesOf: (row: BankSyncTransaction) => (string | undefined)[]; pending: BankSyncTransaction[]; processedRows: Set<BankSyncTransaction>; promoted: Set<number>; promotedEarlier: Map<string, number>; promotedFrom: Map<string, number>; storedRows: boolean; storedUnderPrevious: { keys: Map<string, number>; rows: Map<number, Transaction> }; unsettled: TransactionStatus[]; windowStart: Date }

/** How long a bank may take to book a card purchase: a sync within these days of it may not have seen it booked. */
const CARD_BOOKING_DAYS = 7;

/** How many ids one `$in` lookup carries. */
const ID_LOOKUP_CHUNK = 1000;

async function newFetchContext(em: EntityManager, account: Account, identity: StableIdentity, lists: { booked: BankSyncTransaction[]; pending: BankSyncTransaction[]; voided: BankSyncTransaction[] }, input: { card: boolean; metadataEnrichmentEnabled: boolean; tenantKey: number; unsettled: TransactionStatus[]; windowStart: Date }): Promise<FetchContext> {
  const rows = [...lists.booked, ...lists.pending, ...lists.voided];
  const anyStored = await em.findOne(Transaction, { accountKey: account, enableBankingTransactionId: { $ne: null } }, { filters: { [HIDDEN_FILTER]: false } });
  const previousIds = anyStored ? [...new Set(rows.flatMap((row) => previousStableIds(identity, row, input.card)))] : [];
  const storedUnderPrevious: FetchContext['storedUnderPrevious'] = { keys: new Map(), rows: new Map() };
  for (let start = 0; start < previousIds.length; start += ID_LOOKUP_CHUNK) {
    const found = await em.find(Transaction, { accountKey: account, enableBankingTransactionId: { $in: previousIds.slice(start, start + ID_LOOKUP_CHUNK) } }, { filters: { [HIDDEN_FILTER]: false } });
    for (const stored of found) {
      if (stored.enableBankingTransactionId) storedUnderPrevious.keys.set(stored.enableBankingTransactionId, stored.transactionKey);
      storedUnderPrevious.rows.set(stored.transactionKey, stored);
    }
  }
  return {
    absorbed: new Set(),
    booked: lists.booked,
    claimed: new Set(),
    fetchedIds: new Set([...rows.flatMap((row) => [enableBankingTransactionIdFor(identity.id, row, { card: input.card }), ...previousStableIds(identity, row, input.card)]), ...(anyStored ? await otherHashesInUse(em, account, identity, rows, input.card) : [])]),
    identity,
    isWaiting: () => false,
    namesOf: (row) => namesOfRow(row, input.metadataEnrichmentEnabled),
    pending: lists.pending,
    processedRows: new Set(),
    promoted: new Set(),
    // Best-effort: without it a still-listed pending is stored again, as before, and later expires.
    promotedEarlier: anyStored ? await earlierPromotionsOf(em, { account, identity, tenantKey: input.tenantKey, unsettled: input.unsettled }, lists, input.card).catch((error: unknown) => {
      logger.warn({ error: sanitizeError(error) }, 'Reading earlier pending promotions failed');
      return new Map<string, number>();
    }) : new Map(),
    promotedFrom: new Map(),
    storedRows: anyStored !== null,
    storedUnderPrevious,
    unsettled: input.unsettled,
    windowStart: input.windowStart,
  };
}

/**
 * The other hashes (`otherSchemeStableId`) that rows of this fetch will be found by: those of the rows
 * whose own id no stored row carries. A deleted row counts as stored, since its id is taken all the same.
 * The other hashes are left for any row to take by its content: a row that is found by its own id leaves
 * the one stored under its other hash without a transaction.
 */
async function otherHashesInUse(em: EntityManager, account: Account, identity: StableIdentity, rows: BankSyncTransaction[], card: boolean): Promise<string[]> {
  const ids = rows.flatMap((row) => {
    const other = otherSchemeStableId(identity.id, row, 'enable_banking', { card });
    return other === undefined ? [] : [{ other, own: enableBankingTransactionIdFor(identity.id, row, { card }) }];
  });
  const stored = new Set<string>();
  const wanted = [...new Set(ids.map(({ own }) => own))];
  for (let start = 0; start < wanted.length; start += ID_LOOKUP_CHUNK) {
    const found = await em.find(Transaction, { accountKey: account, enableBankingTransactionId: { $in: wanted.slice(start, start + ID_LOOKUP_CHUNK) } }, { disableIdentityMap: true, fields: ['enableBankingTransactionId'], filters: { [HIDDEN_FILTER]: false } });
    for (const row of found) if (row.enableBankingTransactionId) stored.add(row.enableBankingTransactionId);
  }
  return ids.flatMap(({ other, own }) => (stored.has(own) ? [] : [other]));
}

/**
 * The ids an id-less row's content is stored under, or an Enable Banking row's `entry_reference`: its
 * own (`enableBankingTransactionIdFor`), its other hash (`otherSchemeStableId`) and its account's
 * previous identity's (`previousStableIds`). Never its `transaction_id`, which may name another
 * transaction on the next fetch.
 */
function contentIdsOf(identity: StableIdentity, row: BankSyncTransaction, card: boolean): string[] {
  const ids = [enableBankingTransactionIdFor(identity.id, row, { card }), otherSchemeStableId(identity.id, row, 'enable_banking', { card }), ...previousStableIds(identity, row, card)];
  return ids.filter((id): id is string => id !== undefined);
}

/**
 * The pendings of this fetch an earlier sync promoted, by the id each was stored under before (its
 * `PENDING_PROMOTED` audit entry records it as `incomingEnableBankingTransactionId.from`), to the row it
 * became: a pending listed beside its promoted row's booked version is the bank still listing that
 * pending, which the sync does not store again. Read from the rows stored under this fetch's booked ids
 * (in this household), then their promotions, so only a promoted row whose booked version the fetch
 * lists counts, and only a promotion within the pending grace (`DEFAULT_PENDING_GRACE_DAYS`): a bank
 * stops listing a booked row's pending within days. A former id another stored row holds again is that
 * row's, and is left out.
 *
 * Limits: a pending whose content the bank has changed since (re-dated) hashes otherwise and is not
 * found; promotions made before the former id was recorded are not found; and a second, identical
 * purchase on the same day, pending while the first one's booked version is listed, hashes as the
 * first one's pending did and waits until it books.
 */
async function earlierPromotionsOf(em: EntityManager, scope: { account: Account; identity: StableIdentity; tenantKey: number; unsettled: TransactionStatus[] }, lists: { booked: BankSyncTransaction[]; pending: BankSyncTransaction[] }, card: boolean): Promise<Map<string, number>> {
  const earlier = new Map<string, number>();
  const pendingIds = new Set(lists.pending.flatMap((row) => contentIdsOf(scope.identity, row, card)));
  const bookedIds = [...new Set(lists.booked.flatMap((row) => contentIdsOf(scope.identity, row, card)))];
  if (pendingIds.size === 0 || bookedIds.length === 0) return earlier;
  const bookedRows: Transaction[] = [];
  for (let start = 0; start < bookedIds.length; start += ID_LOOKUP_CHUNK) {
    // Hidden and deleted rows too: a promoted row the user deleted is still the transaction its pending was.
    const stored = await em.find(Transaction, { accountKey: scope.account, enableBankingTransactionId: { $in: bookedIds.slice(start, start + ID_LOOKUP_CHUNK) }, tenantKey: scope.tenantKey } as FilterQuery<Transaction>, { filters: { [HIDDEN_FILTER]: false } });
    bookedRows.push(...stored);
  }
  const since = new Date(Date.now() - DEFAULT_PENDING_GRACE_DAYS * MS_PER_DAY);
  for (let start = 0; start < bookedRows.length; start += ID_LOOKUP_CHUNK) {
    const entries = await em.find(TransactionAuditLog, {
      accountKey: scope.account,
      createdAt: { $gte: since },
      eventType: TransactionAuditEventType.PENDING_PROMOTED,
      source: PROMOTION_SOURCE,
      tenantKey: { tenantKey: scope.tenantKey },
      transactionKey: { $in: bookedRows.slice(start, start + ID_LOOKUP_CHUNK) },
    }, { fields: ['changes', 'transactionKey'] });
    for (const entry of entries) {
      const from = entry.changes?.['incomingEnableBankingTransactionId']?.from;
      const key = primaryKeyOf(entry.transactionKey, 'transactionKey');
      if (typeof from === 'string' && pendingIds.has(from) && key !== undefined) earlier.set(from, key);
    }
  }
  if (earlier.size === 0) return earlier;
  const heldAgain = await em.find(Transaction, { accountKey: scope.account, enableBankingTransactionId: { $in: [...earlier.keys()] } }, { filters: { [HIDDEN_FILTER]: false } });
  for (const row of heldAgain) if (row.enableBankingTransactionId) earlier.delete(row.enableBankingTransactionId);
  // So is one whose twin a stored pending holds under a later number (`<id>:<n>`): an identical
  // purchase listed beside the leftover pending, which this fetch lists alone, so it reads as `<id>`.
  if (earlier.size === 0 || scope.unsettled.length === 0) return earlier;
  const twins = await em.find(Transaction, { $or: [...earlier.keys()].map((id) => ({ enableBankingTransactionId: { $like: `${escapeLike(id)}:%` } })), accountKey: scope.account, transactionStatusKey: { $in: scope.unsettled } }, { filters: { [HIDDEN_FILTER]: false } });
  for (const twin of twins) {
    const numbered = /^(.*):\d+$/.exec(twin.enableBankingTransactionId ?? '');
    if (numbered?.[1]) earlier.delete(numbered[1]);
  }
  return earlier;
}

/**
 * Every id the sync may find a row's stored copy under: its own, its other hash and, for Enable Banking,
 * the ones of its account's previous identity and of an earlier version. For another provider also its
 * `transaction_id`, which a stored row may carry beside its own id.
 */
function lookupIdsOf(identity: StableIdentity, row: BankSyncTransaction, enableBanking: boolean, card: boolean): string[] {
  if (enableBanking) return [...contentIdsOf(identity, row, card), legacyEnableBankingTransactionIdFor(identity.id, row, { card })];
  const own = row.internalTransactionId ?? row.transactionId ?? row.entryReference ?? buildStableId(identity.id, row, 'nordigen', { card });
  return [own, otherSchemeStableId(identity.id, row, 'nordigen', { card }), nonEmpty(row.transactionId)].filter((id): id is string => id !== undefined);
}

/**
 * Write what the bank says about `row`, read earlier in this sync, to the row that holds its id now.
 * Mostly that is `row` itself; a person may have matched it meanwhile with an entry of theirs, which
 * then took the id (`transaction-match.service.ts`), and writing to the row they left would put the id
 * back on it. The account is locked while it looks, as the match locks it. Returns the row written, or
 * null when none holds the id any more.
 */
async function writeHeld(em: EntityManager, account: Account, row: Transaction, changes: Partial<Transaction>): Promise<null | Transaction> {
  const tenantKey = primaryKeyOf(row.tenantKey) ?? primaryKeyOf(account.tenantKey);
  if (tenantKey === undefined) throw new Error('A synced transaction has no household');
  let written: null | Transaction = row;
  await writeIsolated(em, row, changes, (write) => withAccountsLocked(em, tenantKey, [account.accountKey], async (tx) => {
    const column = row.enableBankingTransactionId == null ? 'nordigenInternalTransactionId' : 'enableBankingTransactionId';
    const id = row[column];
    const holder = id == null ? null : await tx.findOne(Transaction, { accountKey: { accountKey: account.accountKey }, [column]: id }, { disableIdentityMap: true, fields: ['transactionKey'], filters: false });
    if (id == null || holder?.transactionKey === row.transactionKey) await write(tx);
    else {
      written = holder && await tx.findOneOrFail(Transaction, { transactionKey: holder.transactionKey }, { filters: false });
      if (written) await tx.persist(Object.assign(written, changes)).flush();
    }
    // A void can remove a booked row outside the batch. Read the chain fresh in this transaction.
    if (written && 'balance' in changes) await endUnlinkedBankRows(tx.fork({ keepTransactionContext: true }), tenantKey, account.accountKey);
  }));
  return written;
}

/** The currency of this code, read once in a sync. */
async function currencyOf(em: EntityManager, currencies: Map<string, Currency | null>, code: string): Promise<Currency | null> {
  let currency = currencies.get(code);
  if (currency === undefined) currencies.set(code, currency = await em.findOne(Currency, { code }));
  return currency;
}

/** Which of these stored rows a sync booked from a pending (`applyPromotions`). */
async function promotedAmong(em: EntityManager, account: Account, tenantKey: number, transactionKeys: number[]): Promise<Set<number>> {
  const entries = await em.find(TransactionAuditLog, { accountKey: account, eventType: TransactionAuditEventType.PENDING_PROMOTED, source: PROMOTION_SOURCE, tenantKey: { tenantKey }, transactionKey: { transactionKey: { $in: transactionKeys } } }, { fields: ['transactionKey'] });
  return new Set(entries.flatMap((entry) => primaryKeyOf(entry.transactionKey, 'transactionKey') ?? []));
}

/** `value` matched literally inside a SQL `LIKE` pattern. */
function escapeLike(value: string): string { return value.replace(/[\\%_]/g, (char) => `\\${char}`); }

/** A row a batch wrote, on an entity manager of its own: it replaces the object the context read before. */
function noteStored(context: FetchContext, stored: Transaction): void {
  const { rows } = context.storedUnderPrevious;
  if (rows.has(stored.transactionKey)) rows.set(stored.transactionKey, stored);
}

/** Whether a listed pending may stand for the promoted row `key`: the first one does, any later one is a transaction of its own. */
function absorbPromoted(context: FetchContext, key: number): boolean {
  if (context.absorbed.has(key)) return false;
  context.absorbed.add(key);
  return true;
}

/** The first day of the fetched window: the shorter one the bank served, or `windowDays` back from today. */
function windowStartOf(fetchedFrom: string | undefined, windowDays: number): Date {
  return new Date(`${fetchedFrom ?? dateOffset(new Date(), windowDays)}T00:00:00Z`);
}

/**
 * The fetch's lists with every `entry_reference` that names two different transactions removed, and
 * how many such references there were. Enable Banking documents the reference as unique per account,
 * but a bank that reuses one would have the sync store only one of the rows (and flip between them
 * from sync to sync); without it each row is keyed on its content. Rows are compared within one list:
 * a pending and its booked version may share a reference and differ (the booking date), and are one
 * transaction. A reference is removed from every list once one list shows it reused, so no row is
 * still keyed on it.
 */
function withoutReusedEntryReferences<T extends BankSyncTransaction>(accountId: string, lists: { booked: T[]; pending: T[]; voided: T[] }, card: boolean): { booked: T[]; pending: T[]; reused: number; voided: T[] } {
  const reused = new Set<string>();
  for (const list of [lists.booked, lists.pending, lists.voided]) {
    const contentOf = new Map<string, string>();
    for (const row of list) {
      const reference = nonEmpty(row.entryReference);
      if (!reference) continue;
      const content = stableContentHash(accountId, row, card);
      const seen = contentOf.get(reference);
      if (seen === undefined) contentOf.set(reference, content);
      else if (seen !== content) reused.add(reference);
    }
  }
  if (reused.size === 0) return { ...lists, reused: 0 };
  const strip = (list: T[]) => list.map((row) => (reused.has(nonEmpty(row.entryReference) ?? '') ? { ...row, entryReference: undefined } : row));
  return { booked: strip(lists.booked), pending: strip(lists.pending), reused: reused.size, voided: strip(lists.voided) };
}

/**
 * `entry_reference` values that say there is none (`NOTPROVIDED`, the ISO 20022 filler, and the like),
 * compared in upper case without spaces or punctuation.
 */
const PLACEHOLDER_REFERENCES = new Set(['', 'NA', 'NONE', 'NONREF', 'NOREF', 'NOREFERENCE', 'NOTAVAILABLE', 'NOTPROVIDED', 'NULL', 'UNKNOWN']);
function isPlaceholderReference(reference: string): boolean { return PLACEHOLDER_REFERENCES.has(reference.toUpperCase().replace(/[^A-Z0-9]/g, '')); }

/**
 * The fetch's lists with every `entry_reference` removed that would find another transaction's stored
 * row, so its row is keyed on its content (`findByContent` finds it again), and how many were. A
 * bank that numbers its statements from 1 every month gives a new transaction the reference of an
 * older one, and keyed on it the new one would overwrite, or its cancellation retract, the old.
 *
 * - The stored booked row keyed on the reference is another transaction when it agrees with the
 *   incoming row in neither amount, nor day, nor counterparty. Agreeing in any, it is the same one,
 *   corrected, and is updated in place.
 * - A placeholder (`isPlaceholderReference`) names nothing. It is kept only for the row an earlier
 *   version stored under it, known by agreeing in all three, so that row is not stored again.
 *
 * A pending and a booked row of one fetch that lose the same reference are one transaction, as they
 * are when they keep it: the booked one stands.
 */
async function withoutReferencesOfOtherRows<T extends BankSyncTransaction>(em: EntityManager, account: Account, lists: { booked: T[]; pending: T[]; voided: T[] }, input: { card: boolean; metadataEnrichmentEnabled: boolean }): Promise<{ booked: T[]; pending: T[]; reusedAcrossSyncs: number; voided: T[] }> {
  const references = [...new Set([...lists.booked, ...lists.pending, ...lists.voided].flatMap((row) => nonEmpty(row.entryReference) ?? []))];
  const storedUnder = new Map<string, Transaction>();
  for (let start = 0; start < references.length; start += ID_LOOKUP_CHUNK) {
    // Hidden and deleted rows too: a deleted transaction is still the one its reference named.
    const found = await em.find(Transaction, { accountKey: account, enableBankingTransactionId: { $in: references.slice(start, start + ID_LOOKUP_CHUNK) } }, { filters: { [HIDDEN_FILTER]: false }, populate: ['transactionMerchantKey', 'transactionStatusKey'] });
    for (const stored of found) if (stored.enableBankingTransactionId) storedUnder.set(stored.enableBankingTransactionId, stored);
  }
  const reused = new Set<string>();
  const check = (list: T[]) => {
    const recognised = new Set<string>();
    return list.map((row) => {
      const reference = nonEmpty(row.entryReference);
      if (!reference) return row;
      const stored = storedUnder.get(reference);
      if (isPlaceholderReference(reference)) {
        if (!stored || recognised.has(reference) || agreementOf(stored, row, input) < 3) return { ...row, entryReference: undefined };
        recognised.add(reference);
        return row;
      }
      if (stored?.transactionStatusKey?.name !== 'BOOKED' || agreementOf(stored, row, input) > 0) return row;
      reused.add(reference);
      return { ...row, entryReference: undefined };
    });
  };
  const booked = check(lists.booked);
  const bookedElsewhere = new Set(lists.booked.flatMap((row, index) => (booked[index] === row ? [] : nonEmpty(row.entryReference) ?? [])).filter((reference) => reused.has(reference)));
  const checkedPending = check(lists.pending);
  const pending = checkedPending.filter((row, index) => row === lists.pending[index] || !bookedElsewhere.has(nonEmpty(lists.pending[index]?.entryReference) ?? ''));
  return { booked, pending, reusedAcrossSyncs: reused.size, voided: check(lists.voided) };
}

/**
 * In how many of amount, day and counterparty a stored row and an incoming one agree. A counterparty
 * differs only when both name one: a row without a name is no proof of another party.
 */
function agreementOf(stored: Transaction, row: BankSyncTransaction, { card, metadataEnrichmentEnabled }: { card: boolean; metadataEnrichmentEnabled: boolean }): number {
  const storedNames = [bankMerchantNameOf(stored), stored.descriptionDirty];
  const names = namesOfRow({ ...row, entryReference: undefined }, metadataEnrichmentEnabled);
  const unnamed = (list: (null | string | undefined)[]) => list.every((name) => !name?.trim());
  const sameParty = unnamed(storedNames) || unnamed(names) || namesAgree(storedNames, names) || namedInText(partyOf(row), storedNames) || namedInText(bankMerchantNameOf(stored), names);
  return Number(amountMatchesStored(stored, Number(row.transactionAmount?.amount ?? row.amount), true)) + Number(isDatedAs(stored, row, card)) + Number(sameParty);
}

/** The lookups `findEnableBankingTransaction` runs when no id of the row finds a stored one. */
/** `byTransactionId`: whether the lookup may end with `findByTransactionId` (not for the promotion's already-stored check). */
interface ContentLookup { account: Account; byTransactionId: boolean; card: boolean; currency: Currency; pending: boolean; row: BankSyncTransaction; status: null | TransactionStatus; tenantKey: number }

interface Fallbacks { byContent: () => Promise<null | Transaction>; byPreviousId: (id: string) => null | Transaction; byTransactionId: () => Promise<null | Transaction>; isReservedForSameDay: (stored: Transaction) => Promise<boolean>; mayTake: (stored: Transaction) => boolean; sameStatus: (stored: Transaction) => boolean }

function fallbacksFor(em: EntityManager, context: FetchContext, lookup: ContentLookup): Fallbacks {
  return {
    byContent: () => findByContent(em, context, lookup),
    // Still under that id: a row this sync re-keyed since (a promoted pending) no longer is.
    byPreviousId: (id) => {
      const key = context.storedUnderPrevious.keys.get(id);
      const stored = key === undefined ? undefined : context.storedUnderPrevious.rows.get(key);
      return stored?.enableBankingTransactionId === id ? stored : null;
    },
    byTransactionId: () => (lookup.byTransactionId ? findByTransactionId(em, context, lookup) : Promise.resolve(null)),
    isReservedForSameDay: (stored) => isReservedForSameDay(em, context, stored, lookup),
    mayTake: (stored) => isFree(context, stored, lookup.pending) && !before(stored, context.windowStart),
    sameStatus: (stored) => lookup.status !== null && primaryKeyOf(stored.transactionStatusKey, 'transactionStatusKey') === lookup.status.transactionStatusKey,
  };
}

/** Whether the bank dated a stored row before `day`, or it has no date at all. */
function before(stored: Transaction, day: Date): boolean {
  const bankDate = bankDateOf(stored);
  return !bankDate || new Date(bankDate).getTime() < day.getTime();
}

/**
 * Whether a lookup that matched no id may take `stored`: not a row this sync already matched, and
 * not one stored under an id another row of this fetch carries. A pending may take the pending this
 * sync promoted (which now carries its booked version's id): it is that row, and is then skipped.
 */
function isFree(context: FetchContext, stored: Transaction, pending: boolean): boolean {
  if (context.claimed.has(stored.transactionKey)) return false;
  return !context.fetchedIds.has(stored.enableBankingTransactionId ?? '') || (pending && context.promoted.has(stored.transactionKey) && !context.absorbed.has(stored.transactionKey));
}

/**
 * The stored row that is this transaction by its content, when no id found one. A synced row of the
 * household on this account, hidden and deleted rows included (as the other-hash lookup), with:
 *
 * - the same status (a pending becomes booked only through `applyPromotions`), settlement currency and
 *   signed amount (the bank's, or a user's edit of it);
 * - the same counterparty or description (`namesAgree`);
 * - a date within the pending↔booked window of the row's, and not before the fetched window;
 * - free to take (`isFree`).
 *
 * Of several, the closest in date, then the oldest: such rows are copies of one transaction that
 * earlier syncs stored under each `transaction_id` the bank gave it.
 */
async function findByContent(em: EntityManager, context: FetchContext, lookup: ContentLookup): Promise<null | Transaction> {
  const { account, card, currency, pending, row, status, tenantKey } = lookup;
  const amount = Number(row.transactionAmount?.amount ?? row.amount);
  const window = lookupWindow(context, row, card);
  if (!status || !context.storedRows || !Number.isFinite(amount) || !window) return null;
  const candidates = await em.find(Transaction, {
    accountKey: account,
    enableBankingTransactionId: { $ne: null },
    settlementCurrencyKey: currency,
    tenantKey,
    transactionStatusKey: status,
    ...bankDatedIn({ $gte: window.from, $lte: window.to }),
  } as FilterQuery<Transaction>, { filters: { [HIDDEN_FILTER]: false }, populate: ['transactionMerchantKey'] });
  const names = context.namesOf(row);
  const matching = candidates.filter((stored) => isFree(context, stored, pending)
    && amountMatchesStored(stored, amount)
    && namesAgree([bankMerchantNameOf(stored), stored.descriptionDirty], names));
  const sameDay = matching.filter((stored) => isDatedAs(stored, row, card));
  if (sameDay.length > 0) return closestOf(sameDay, window.dates);
  const available: Transaction[] = [];
  for (const stored of matching) {
    if (!(await isReservedForSameDay(em, context, stored, lookup, matching))) available.push(stored);
  }
  return closestOf(available, window.dates);
}

/** Whether `stored`'s bank or edited amount matches `amount` (rounded to 2dp). */
function amountMatchesStored(stored: Transaction, amount: number, allowUnsigned = false): boolean {
  const target = roundMoney(amount, 2);
  const absTarget = Math.abs(target);
  return [stored.originalAmount, stored.settlementAmount, stored.uneditedSettlementAmount].some((value) => {
    if (value == null) return false;
    const rounded = roundMoney(toNumber(value), 2);
    return rounded === target || (allowUnsigned && Math.abs(rounded) === absTarget);
  });
}

/**
 * Whether `stored` (dated on another day than `lookup.row`) is spoken for by unprocessed incoming
 * rows of the same status in this fetch that ARE dated on `stored`'s day. Leaving it for those
 * rows stops a new lookalike listed first (e.g. yesterday's coffee under `p-0`, Monday's under
 * `p-1`) from taking Monday's stored row, while a single re-dated row still falls back to closest
 * content match.
 */
async function isReservedForSameDay(
  em: EntityManager,
  context: FetchContext,
  stored: Transaction,
  lookup: ContentLookup,
  sameDayPool?: Transaction[],
): Promise<boolean> {
  const bankDate = bankDateOf(stored);
  if (!bankDate || !lookup.status) return false;
  const list = lookup.pending ? context.pending : context.booked;
  const rowAmount = Number(lookup.row.transactionAmount?.amount ?? lookup.row.amount);
  const allowUnsigned = Number.isFinite(rowAmount) && !amountMatchesStored(stored, rowAmount);
  if (stored.bankMerchantName == null && stored.transactionMerchantKey && !stored.transactionMerchantKey.name) {
    await em.populate(stored, ['transactionMerchantKey']);
  }
  const storedNames = [bankMerchantNameOf(stored), stored.descriptionDirty];
  const matchingIncoming = list.filter((incoming) => {
    if (incoming === lookup.row || context.processedRows.has(incoming)) return false;
    if (!isDatedAs(stored, incoming, lookup.card)) return false;
    if ((incoming.transactionAmount?.currency ?? incoming.currency) !== lookup.currency.code) return false;
    const incomingAmount = Number(incoming.transactionAmount?.amount ?? incoming.amount);
    if (!Number.isFinite(incomingAmount) || !amountMatchesStored(stored, incomingAmount, allowUnsigned)) return false;
    return namesAgree(storedNames, context.namesOf(incoming));
  });
  if (matchingIncoming.length === 0) return false;

  const contentIdsByRow = matchingIncoming.map((incoming) => ({
    ids: contentIdsOf(context.identity, incoming, lookup.card),
    incoming,
  }));
  const allIds = [...new Set(contentIdsByRow.flatMap(({ ids }) => ids))];
  const existingIds = new Set<string>();
  for (let start = 0; start < allIds.length; start += ID_LOOKUP_CHUNK) {
    const found = await em.find(
      Transaction,
      { accountKey: lookup.account, enableBankingTransactionId: { $in: allIds.slice(start, start + ID_LOOKUP_CHUNK) } },
      { fields: ['enableBankingTransactionId'], filters: { [HIDDEN_FILTER]: false } },
    );
    for (const foundRow of found) if (foundRow.enableBankingTransactionId) existingIds.add(foundRow.enableBankingTransactionId);
  }
  const needingMatch = contentIdsByRow.filter(({ ids }) => !ids.some((id) => existingIds.has(id) || context.isWaiting(id))).map(({ incoming }) => incoming);
  if (needingMatch.length === 0) return false;

  if (stored.enableBankingTransactionId && needingMatch.some((incoming) => legacyEnableBankingTransactionIdFor(context.identity.id, incoming, { card: lookup.card }) === stored.enableBankingTransactionId)) {
    return true;
  }

  const storedDay = isoDate(new Date(bankDate));
  let availableOnDay: number;
  if (sameDayPool) {
    availableOnDay = sameDayPool.filter((candidate) => isoDate(new Date(bankDateOf(candidate) ?? 0)) === storedDay).length;
  } else {
    const dayStart = new Date(`${storedDay}T00:00:00.000Z`);
    const dayEnd = new Date(`${storedDay}T23:59:59.999Z`);
    const dayRows = await em.find(Transaction, {
      accountKey: lookup.account,
      enableBankingTransactionId: { $ne: null },
      settlementCurrencyKey: lookup.currency,
      tenantKey: lookup.tenantKey,
      transactionStatusKey: lookup.status,
      ...bankDatedIn({ $gte: dayStart, $lte: dayEnd }),
    } as FilterQuery<Transaction>, { filters: { [HIDDEN_FILTER]: false }, populate: ['transactionMerchantKey'] });
    availableOnDay = dayRows.filter((candidate) => isFree(context, candidate, lookup.pending)
      && Number.isFinite(rowAmount)
      && amountMatchesStored(candidate, rowAmount, allowUnsigned)
      && namesAgree([bankMerchantNameOf(candidate), candidate.descriptionDirty], storedNames)).length;
  }
  return availableOnDay <= needingMatch.length;
}

/**
 * The pending (or expired pending) a row's `transaction_id` names, for a bank that keeps that id from
 * pending to booked: the booked row's content hash differs from its pending's (the dates are hashed)
 * and it may settle at another amount (a fuel pre-authorisation), so neither the id nor the content
 * finds it. Stored under that `transaction_id` (`externalTransactionId`, or the key an earlier version
 * gave it), hidden and deleted rows included, with the same direction of money, the same merchant or
 * description (`namesAgree`), a date within the pending↔booked window and not before the fetched
 * window, and free to take. The amount is not compared: the id, the date and the merchant are what
 * the bank kept. The names are, because a bank whose `transaction_id` moves may hand a cancelled
 * pending's id to another transaction. A pending the bank sent without a creditor is stored under its
 * remittance text (`counterpartyFromText`), and its booked version may name the creditor and word the
 * text otherwise: such a pending agrees with a row that settles at most at the pending's amount and
 * whose other party (`partyOf`) is named in that text (`namedInText`), as the promotion planner
 * compares them.
 */
async function findByTransactionId(em: EntityManager, context: FetchContext, lookup: ContentLookup): Promise<null | Transaction> {
  const { account, card, currency, pending, row, tenantKey } = lookup;
  const transactionId = nonEmpty(row.transactionId);
  const amount = Number(row.transactionAmount?.amount ?? row.amount);
  const window = lookupWindow(context, row, card);
  if (!transactionId || !context.storedRows || context.unsettled.length === 0 || !Number.isFinite(amount) || !window) return null;
  const candidates = await em.find(Transaction, {
    $or: [{ externalTransactionId: transactionId }, { enableBankingTransactionId: transactionId }],
    accountKey: account,
    settlementCurrencyKey: currency,
    tenantKey,
    transactionStatusKey: { $in: context.unsettled },
    ...bankDatedIn({ $gte: window.from, $lte: window.to }),
  } as FilterQuery<Transaction>, { filters: { [HIDDEN_FILTER]: false }, populate: ['transactionMerchantKey'] });
  const names = context.namesOf(row);
  const party = partyOf(row);
  const target = Math.abs(roundMoney(amount, 2));
  const agrees = (stored: Transaction) => {
    const storedNames = [bankMerchantNameOf(stored), stored.descriptionDirty];
    if (namesAgree(storedNames, names)) return true;
    // A pending named by its text settles at most at its authorised amount (a fuel pre-authorisation).
    const authorised = stored.uneditedSettlementAmount ?? stored.settlementAmount;
    return authorised != null && target <= Math.abs(roundMoney(toNumber(authorised), 2))
      && counterpartyFromText(bankMerchantNameOf(stored), stored.descriptionDirty) && namedInText(party, storedNames);
  };
  return closestOf(candidates.filter((stored) => isFree(context, stored, pending)
    && Math.sign(toNumber(stored.originalAmount ?? stored.settlementAmount ?? 0)) === Math.sign(amount)
    && agrees(stored)), window.dates);
}

/** The days a stored row of `row` may be dated: the pending↔booked window around its dates, not before the fetched window. */
function lookupWindow(context: FetchContext, row: BankSyncTransaction, card: boolean): undefined | { dates: number[]; from: Date; to: Date } {
  const dates = syncedTransactionDates(row, { card }).map((date) => date.getTime()).filter(Number.isFinite);
  if (dates.length === 0) return undefined;
  const window = LEGACY_MATCH_WINDOW_DAYS * MS_PER_DAY;
  const from = Math.max(context.windowStart.getTime(), Math.min(...dates) - window);
  const to = Math.max(...dates) + window;
  return from > to ? undefined : { dates, from: new Date(from), to: new Date(to) };
}

/** Of `candidates`, the closest in date to any of `dates`, then the oldest. */
function closestOf(candidates: Transaction[], dates: number[]): null | Transaction {
  const distance = (stored: Transaction) => Math.min(...dates.map((date) => Math.abs(new Date(bankDateOf(stored) ?? 0).getTime() - date)));
  return [...candidates].sort((a, b) => distance(a) - distance(b) || a.transactionKey - b.transactionKey)[0] ?? null;
}

/** The other party of a row: the creditor of a debit, the debtor of a credit, else whichever the row names. */
function partyOf(row: BankSyncTransaction): string | undefined {
  const direction = row.creditDebitIndicator?.toLowerCase();
  if (direction === 'debit') return row.creditorName;
  if (direction === 'credit') return row.debtorName;
  return row.creditorName ?? row.debtorName;
}

/** The merchant name a synced row is stored under (`resolveMerchant`). */
function merchantNameOf(row: Partial<BankSyncTransaction>): string | undefined { return sanitizeMerchantName(row.creditorName ?? row.debtorName ?? row.remittanceInformationStructured ?? row.remittanceInformationUnstructured ?? row.entryReference); }

/** The names a synced row is stored under: its merchant and its description. */
function namesOfRow(row: BankSyncTransaction, metadataEnrichmentEnabled: boolean): (string | undefined)[] { return [merchantNameOf(row), transactionMetadataOf(row, metadataEnrichmentEnabled).descriptionDirty]; }

/**
 * A booked row as the pending↔booked planner compares it: its counterparty is the bank's creditor or
 * debtor, a party's name, never text. A pending stored under its remittance text is matched against
 * it by `counterpartyFromText` on the pending's side.
 */
function bookedMatchableOf(row: BankSyncTransaction, card: boolean): BookedMatchable {
  const tx = row as Partial<BankSyncTransaction>;
  return { counterparty: tx.creditorName ?? tx.debtorName ?? undefined, currencyCode: tx.transactionAmount?.currency ?? tx.currency ?? '', settlementAmount: Number(tx.transactionAmount?.amount ?? tx.amount), transactionDate: syncedTransactionDate(tx, { card }), ...(card ? { fallbackTransactionDate: legacyBookingFirstDate(tx) } : {}) };
}

/** The description columns of a synced row. */
function transactionMetadataOf(row: BankSyncTransaction, enabled: boolean) { const transaction = row as Partial<BankSyncTransaction>; const dirty = sanitizeDirty(transaction.remittanceInformationUnstructured ?? transaction.remittanceInformationStructured); if (!enabled) return { descriptionDirty: dirty }; const enrichment = enrichTransactionMetadata({ creditDebitIndicator: transaction.creditDebitIndicator, creditorName: transaction.creditorName, debtorName: transaction.debtorName, descriptionDirty: dirty, remittanceInformationStructured: transaction.remittanceInformationStructured, remittanceInformationUnstructured: transaction.remittanceInformationUnstructured }); return { description: enrichment.descriptionDirty, descriptionDirty: enrichment.descriptionDirty }; }

/** The window, in days back from today (as `dateOffset` counts them), that began on `fetchedFrom`. */
function dateOffset(date: Date, days: number) { const copy = new Date(date); copy.setDate(copy.getDate() - days); return isoDate(copy); }

function getAppuserKey(appuserKey?: unknown): number { if (typeof appuserKey === 'number') return appuserKey; if (appuserKey && typeof appuserKey === 'object' && typeof (appuserKey as { appuserKey?: unknown }).appuserKey === 'number') return (appuserKey as { appuserKey: number }).appuserKey; return 0; }
function isDuplicate(error: unknown) { if (error instanceof UniqueConstraintViolationException) return true; if (error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string' && DUPLICATE_ERROR_CODES.has((error as { code: string }).code)) return true; if (error instanceof Error && /unique|duplicate/i.test(error.message)) return true; return false; }

/**
 * Whether a stored row's merchant was set by someone other than the bank: a person (`merchantEditedByUser`),
 * or a rule, a merchant merge or rename, which leave it other than the merchant the bank's name of the
 * row resolves to (`findOrCreateHouseholdMerchant`, by normalized name).
 *
 * TRANSITIONAL: a row no sync has refreshed since the bank's name was kept (`bankMerchantName` null)
 * cannot be told apart that way, so for it the rules' audit entries say whether a rule wrote the merchant
 * (`rule-written-fields.ts`), read only when the bank now names the row otherwise than its merchant.
 * This sync stores the bank's name on it, so every later sync decides by the name. Remove the fallback
 * with that module once synced rows carry the name.
 */
async function merchantSetBySomeoneElse(em: EntityManager, existing: Transaction, incomingBankName: null | string, ruleWritten: () => Promise<Map<number, RuleWrittenFields>>): Promise<boolean> {
  if (existing.merchantEditedByUser) return true;
  const merchantKey = primaryKeyOf(existing.transactionMerchantKey, 'transactionMerchantKey');
  // A merchant deleted or merged away since is still the one the row holds.
  const merchant = merchantKey === undefined ? null : (existing.transactionMerchantKey?.name === undefined ? await em.findOne(TransactionMerchant, { transactionMerchantKey: merchantKey }, { filters: false }) : existing.transactionMerchantKey);
  const stored = merchant ? normalizeMerchantName(merchant.name) || null : null;
  const banks = (name: null | string) => (name == null ? null : normalizeMerchantName(name) || null);
  if (existing.bankMerchantName != null) return banks(existing.bankMerchantName) !== stored;
  if (banks(incomingBankName) === stored) return false;
  return (await ruleWritten()).get(existing.transactionKey)?.merchant ?? false;
}

/**
 * Whether a stored row's description was set by someone other than the bank: a person
 * (`descriptionEditedByUser`), or a rule, which leave it other than the bank's text (`descriptionDirty`),
 * the one the sync writes on both.
 */
function descriptionSetBySomeoneElse(existing: Transaction): boolean {
  if (existing.descriptionEditedByUser) return true;
  return existing.description != null && existing.description !== (existing.descriptionDirty ?? null);
}
/** A reference's primary key: a number as is, or a loaded or unloaded entity's `name` key (a `Tenant`'s `tenantKey` by default). */
function primaryKeyOf(value: unknown, name: 'tenantKey' | 'transactionKey' | 'transactionMerchantKey' | 'transactionStatusKey' = 'tenantKey'): number | undefined { if (typeof value === 'number') return value; const key = (value as null | Record<string, unknown>)?.[name]; return typeof key === 'number' ? key : undefined; }
function windowDaysFrom(fetchedFrom: string): number | undefined {
  const days = Math.round((Date.parse(isoDate(new Date())) - Date.parse(fetchedFrom)) / 86_400_000);
  return Number.isInteger(days) && days > 0 ? days : undefined;
}
/** Whether a stored pending is still in this fetch's pending feed, under any identity it is stored with. */
function isoDate(date: Date) { return date.toISOString().slice(0, 10); }
function isStillPending(pending: Transaction, seenIdentities: Set<string>): boolean { return [pending.nordigenInternalTransactionId, pending.externalTransactionId, pending.enableBankingTransactionId].some((id) => id != null && seenIdentities.has(id)); }
function utcDay(date: Date): number { return Date.parse(`${isoDate(date)}T00:00:00Z`); }
/** Whether the bank's `next` differs from the stored row in what decides if, and when, a loan repayment linked to it counts. */
function movesRepayment(stored: Transaction, next: EntityData<Transaction>): boolean {
  const facts = (row: EntityData<Transaction> | Transaction) => [
    row.settlementAmount, row.uneditedSettlementAmount, row.originalAmount, (row.settlementCurrencyKey as Currency | undefined)?.currencyKey,
    (row.originalCurrencyKey as Currency | undefined)?.currencyKey, primaryKeyOf(row.transactionStatusKey, 'transactionStatusKey'), (row.transactionDate as Date | undefined)?.getTime(),
  ];
  const before = facts(stored);
  // The bank's amount is written beside an edited one only (`uneditedSettlementAmount`), and its date beside
  // a person's (`bankTransactionDate`): what is left out stays.
  return facts({ transactionDate: stored.transactionDate, uneditedSettlementAmount: stored.uneditedSettlementAmount, ...next }).some((value, index) => (value ?? null) !== (before[index] ?? null));
}
function nonEmpty(value?: null | string) { return value?.trim() ? value : undefined; }
function sanitizeDirty(value?: string): string | undefined { if (!value) return undefined; return value.normalize('NFKC').split('').map((char) => { const code = char.charCodeAt(0); return code <= 31 || code === 127 ? ' ' : char; }).join('').replace(/\s+/g, ' ').trim().slice(0, 255) || undefined; }
/** An error as it may be logged; a database error by its reason only (`reportableSyncError`), since its message can quote the row. */
function sanitizeError(thrown: unknown) { const error = reportableSyncError(thrown); if (!error || typeof error !== 'object') return { message: String(error) }; const safe = error as { code?: unknown; message?: unknown; name?: unknown; status?: unknown }; return { code: typeof safe.code === 'string' ? safe.code : undefined, message: typeof safe.message === 'string' ? safe.message : undefined, name: typeof safe.name === 'string' ? safe.name : undefined, providerError: providerErrorInfoOf(error), providerResponse: sanitizeProviderResponse(error), status: typeof safe.status === 'number' || typeof safe.status === 'string' ? safe.status : undefined }; }
function sanitizeMerchantName(value?: string) { return value ? value.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 255) || undefined : undefined; }

export default new AccountInitialSyncTransactionService();
