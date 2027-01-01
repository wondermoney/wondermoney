/**
 * Bank Sync Run — shared surface for the two requisition workers
 * (`account.initial-sync.worker.ts`, `account-auto-sync.worker.ts`).
 *
 * Per-flow differences stay in the workers: the `treatmentMode` vs
 * `treatmentEligible` shape of `incidents.finalizeAttempt`, whether bank-recovery
 * is scheduled, the Enable Banking credential precheck, and the per-flow error
 * classes the worker rethrows. This module owns the duplication that has no
 * per-flow reason to differ.
 *
 * Exports:
 *  - {@link safeAccountCount} / {@link safeInstitutionId}: sanitize phase output
 *    for incident persistence.
 *  - {@link classifyBankSyncError}: replaces the previous
 *    `isPermanentBankSyncError` + `safeThrownErrorCode` pair in each worker, with
 *    one parameterized classification.
 *  - {@link runBankSyncPhases}: runs account + transaction phases with an
 *    optional pre-phase hook (the credential check used by auto-sync), and reports
 *    the accounts the run failed on to Sentry once.
 *  - {@link BankSyncRunOutcomeError}: what a worker throws so pg-boss retries a run
 *    whose outcome is already recorded and reported.
 */
import * as Sentry from '@sentry/node';

import type { BankBalance } from '@service/account/account-initial-sync-account.service';
import { BankProviderError, type BankReportedErrorCode } from '@service/bank-providers/errors';
import type { BankConnectionRef, BankProvider } from '@service/bank-providers/types';
import logger from '@utils/logger';

import { isInstitutionFailure, isProviderApplicationRefused, providerErrorInfoOf, providerIncidentCodeOf, type ProviderRateLimit, providerRateLimitOf } from './provider-failure';

export type BankSyncPhaseStatus = 'failed' | 'full_success' | 'partial';

/**
 * The code a run is recorded under when it has one of its own: what the aggregator reported,
 * `balance_unavailable` for a run whose only shortfall is balances the bank did not give (the
 * transactions synced; the balances were derived from them), `account_unavailable` for a run whose
 * only shortfall is accounts the bank no longer gives access to (closed there, or left out of the
 * consent), or `account_in_other_household` for a run whose every account stays with a household its
 * owner left (nothing to sync, now or on a retry).
 */
export type BankSyncRunErrorCode = 'account_in_other_household' | 'account_unavailable' | 'balance_unavailable' | 'consent_expired' | BankReportedErrorCode;

/** The tags and extra that place a failed account: the account, the connection, the phase. */
export interface AccountFailureContext {
  extra?: Record<string, unknown>;
  tags: Record<string, string | undefined>;
}

/**
 * Where a sync phase sends an account it failed on. {@link runBankSyncPhases} groups the provider's
 * failures and reports each kind once per run; a phase run on its own uses {@link captureAccountFailure}.
 */
export type AccountFailureReporter = (error: unknown, context: AccountFailureContext) => void;

/**
 * A phase run on its own reports each account it fails on as it goes. An application or key the
 * provider refuses is the household's to fix, not a fault to investigate: it is logged, never sent.
 * A bank that failed the call is sent as a warning ({@link sentryLevelOf}).
 */
export const captureAccountFailure: AccountFailureReporter = (error, context) => {
  if (isProviderApplicationRefused(error)) {
    logApplicationRefused(error, { ...context.tags, accountsFailedThisWay: 1 });
    return;
  }
  Sentry.captureException(error, { ...context, ...sentryLevelOf(error) });
};

function logApplicationRefused(error: unknown, context: Record<string, unknown>) {
  logger.warn(
    { ...context, providerError: providerErrorInfoOf(error) },
    'Bank sync: the bank data provider refuses the household\'s application or its key; the household must fix it',
  );
}

/**
 * A bank that failed the call (`InstitutionUnavailableError`, Enable Banking's `ASPSP_ERROR`) is the
 * bank's fault, which nothing here can fix, and the household is alerted once it has lasted. It
 * still reaches Sentry, once per run, so a bank failing for many households shows, but as a warning,
 * not an error that pages. Every other failure keeps Sentry's default level.
 */
function sentryLevelOf(error: unknown): { level?: 'warning' } {
  return isInstitutionFailure(error) ? { level: 'warning' } : {};
}

/**
 * Thrown by a requisition worker only so pg-boss retries the run: the outcome is already on the
 * run's incident, and {@link runBankSyncPhases} has reported what failed, so the job wrapper leaves
 * it out of Sentry (`expectedRetry` in `jobs/worker.ts`).
 */
export class BankSyncRunOutcomeError extends Error {}

export function isBankSyncRunOutcome(error: unknown): boolean {
  return error instanceof BankSyncRunOutcomeError;
}

/**
 * How long a run may start new accounts for. Both requisition queues expire a job after 3 600 s
 * (`expireInSeconds`), and pg-boss then fails it while the handler carries on unseen. After this
 * budget the phases start no further account and the run finishes partial or failed, recorded as
 * `timeout` when nothing else failed. That leaves ten minutes for the account in progress, the
 * phases' bookkeeping and the run's finalization: enough for a bank that times out
 * (`ENABLE_BANKING_ACCOUNT_DATA_TIMEOUT_MS`, at most two calls an account), but an account already
 * started is not cut short, so a bank that answers many pages slowly can still run past the hour.
 */
export const BANK_SYNC_RUN_BUDGET_MS = 50 * 60 * 1000;

/**
 * Run codes a retry cannot change. An inactive application, a refused sign-in or confirmed expired
 * consent needs the household to act before the affected accounts can sync again. A phase records
 * `authentication` only when the aggregator refuses the sign-in itself (`providerReportedCodeOf`): a
 * key Enable Banking does not accept, or SimpleFIN's `gen.auth`, which is never about one account.
 */
const FINAL_RUN_ERROR_CODES: ReadonlySet<BankSyncRunErrorCode> = new Set<BankSyncRunErrorCode>(['account_in_other_household', 'authentication', 'consent_expired', 'provider_application_inactive']);

/**
 * What a phase learned about why its accounts failed, beyond the status:
 *  - `rateLimited`: the provider answered 429 and the phase stopped calling it;
 *  - `everyAccountRejected`: no account succeeded and every one failed with 400 or 401, the
 *    usual sign that the bank ended the consent early.
 */
export interface BankSyncPhaseSignals {
  everyAccountRejected?: boolean;
  rateLimited?: ProviderRateLimit;
  /**
   * What the aggregator itself reported (SimpleFIN's error list), or `balance_unavailable` on a run
   * short only of balances; the run is recorded under it.
   */
  reportedErrorCode?: BankSyncRunErrorCode;
}

/**
 * Status strings produced by the underlying sync services
 * (`account-initial-sync-account.service.ts`, `…-transaction.service.ts`).
 * The run module normalizes `'completed'` to its own `'full_success'`.
 */
export interface BankSyncPhaseResult extends BankSyncPhaseSignals {
  accountsTotal?: number;
  institutionIds?: string[];
  status: BankSyncPhaseStatus;
}

export type ServicePhaseStatus = 'completed' | 'failed' | 'partial';

interface ServicePhaseResult extends BankSyncPhaseSignals {
  /** Transaction phase: accounts that synced. */
  accountsProcessed?: number;
  accountsTotal?: number;
  /** Account phase: accounts synced without a new balance; the transaction phase extends their chain forward. */
  balanceUnavailableAccountIds?: string[];
  /** Account phase: why the first of those balances failed, when the provider said. */
  balanceUnavailableCode?: BankReportedErrorCode;
  /** Account phase: whether one of those failures may pass on a retry (an outage, a timeout). */
  balanceUnavailableRetryable?: boolean;
  /** Account phase: accounts whose derived balance the bank's own figure has just replaced. */
  derivedBalanceReplacedAccountIds?: string[];
  failedAccountIds?: string[];
  institutionIds?: string[];
  status: ServicePhaseStatus;
  /** Transaction phase: accounts the bank no longer gives access to; neither synced nor failed. */
  unavailableAccountIds?: string[];
}

/**
 * Sanitize an account-phase count for the incident record. pg-boss / Postgres
 * numeric columns reject non-integers; treat anything outside that as
 * "the phase didn't report a count" rather than crashing the finalize.
 */
export function safeAccountCount(value: number | undefined): number | undefined {
  return Number.isInteger(value) && (value ?? -1) >= 0 ? value : undefined;
}

/**
 * Sanitize an account-phase institution id list. The bank-sync incident column
 * is a single id (not an array) — accept only when exactly one valid id is
 * present, drop everything else. The regex matches the same character class
 * the persisted id column allows.
 */
export interface BankSyncErrorClassification {
  code: string;
  isPermanent: boolean;
  /** Set for `rate_limited` when the provider sent a `Retry-After`. */
  retryAfterSeconds?: number;
}

export interface BankSyncExtraCodeRule {
  /** Predicate that decides whether this rule applies to the thrown error. */
  match: (error: unknown) => boolean;
  /** The bank-sync error code to record when the rule matches. */
  code: string;
}

export interface ClassifyBankSyncErrorOpts {
  /**
   * Error class names treated as permanent for this run (auto-sync adds
   * `EnableBankingCredentialInvalidError` to the initial-sync set).
   */
  permanentErrorNames: readonly string[];
  /**
   * Optional extra mappings applied first. The auto-sync worker uses one to
   * pin `EnableBankingCredentialInvalidError` to the `authentication` code
   * instead of the generic `invalid_requisition`.
   */
  extraCodes?: readonly BankSyncExtraCodeRule[];
}

export function safeInstitutionId(values: string[] | undefined): string | undefined {
  const unique = [...new Set(values ?? [])];
  return unique.length === 1 && /^[\w.:/-]{1,128}$/.test(unique[0] ?? '') ? unique[0] : undefined;
}

/**
 * Classify a thrown error into the bank-sync error taxonomy that
 * `bank-sync-incident.service.ts` understands. Replaces the previous
 * `isPermanentBankSyncError` + `safeThrownErrorCode` pair — both workers now
 * share this classifier and pass in their per-flow extra rules.
 */
export interface RunBankSyncPhasesInput {
  accountService: {
    syncAccountsForRequisition: (input: {
      connection: BankConnectionRef;
      correlationId: string;
      queueJobId: string;
    }, deps?: { bankBalances?: Map<number, BankBalance>; deadlineAt?: number; provider?: BankProvider; reportAccountFailure?: AccountFailureReporter }) => Promise<ServicePhaseResult>;
  };
  /** The provider-agnostic connection both phases sync. */
  connection: BankConnectionRef;
  correlationId: string;
  /** Epoch ms after which the phases start no further account; {@link BANK_SYNC_RUN_BUDGET_MS} from now by default. */
  deadlineAt?: number;
  enqueue?: import('@service/queue/enqueue').Enqueue;
  fetchWindowDays: number;
  /** Set, the transaction phase catches each account up from its last refresh, up to this many days (`fetchWindowFor`). */
  maxFetchWindowDays?: number;
  /** The aggregator both phases sync through. */
  provider: BankProvider;
  queueJobId: string;
  transactionService: {
    syncTransactionsForRequisition: (input: {
      connection: BankConnectionRef;
      correlationId: string;
      fetchWindowDays: number;
      maxFetchWindowDays?: number;
      queueJobId: string;
      /** Accounts whose derived balance the bank's own figure has just replaced. */
      derivedBalanceReplacedAccountIds?: string[];
      /** Accounts whose balance the account phase did not refresh: refused, missing, or failed. */
      staleBalanceAccountIds?: string[];
    }, deps?: { bankBalances?: ReadonlyMap<number, BankBalance>; deadlineAt?: number; enqueue?: import('@service/queue/enqueue').Enqueue; provider?: BankProvider; reportAccountFailure?: AccountFailureReporter }) => Promise<ServicePhaseResult>;
  };
  /**
   * Optional hook that runs before the account phase. Auto-sync uses this for
   * the Enable Banking credential precheck; initial-sync omits it.
   */
  prePhase?: () => Promise<void>;
}

export function classifyBankSyncError(error: unknown, opts: ClassifyBankSyncErrorOpts): BankSyncErrorClassification {
  for (const rule of opts.extraCodes ?? []) {
    if (rule.match(error)) return { code: rule.code, isPermanent: true };
  }
  // A provider implementation's typed failure already names the incident code. Consent,
  // authentication and an application the provider refuses need the user; a rate limit and an
  // outage are retried later.
  const incidentCode = providerIncidentCodeOf(error);
  if (incidentCode) {
    const permanent = incidentCode === 'consent_expired' || incidentCode === 'authentication' || incidentCode === 'provider_application_inactive';
    return { code: incidentCode, isPermanent: permanent, ...(incidentCode === 'rate_limited' ? providerRateLimitOf(error) : {}) };
  }
  // Before the status checks below: a rate limit is temporary, so never permanent, but retrying
  // it straight away spends quota the provider has just refused. Callers decide when to try again.
  const rateLimit = providerRateLimitOf(error);
  if (rateLimit) return { code: 'rate_limited', isPermanent: false, ...rateLimit };
  const name = error instanceof Error ? error.name : '';
  const status = (error as { status?: unknown }).status;
  const isPermanent = opts.permanentErrorNames.includes(name)
    || status === 400
    || status === 404;
  if (isPermanent) return { code: 'invalid_requisition', isPermanent: true };
  const code = (error as { code?: unknown }).code;
  if (code === 'ETIMEDOUT') return { code: 'timeout', isPermanent: false };
  if (code === 'ECONNREFUSED') return { code: 'provider_unavailable', isPermanent: false };
  return { code: 'internal', isPermanent: false };
}

const toPhaseResult = (input: ServicePhaseResult): BankSyncPhaseResult => ({
  ...input,
  status: input.status === 'completed' ? 'full_success' : input.status,
});

export interface RunBankSyncPhasesResult extends BankSyncPhaseSignals {
  /**
   * False on a failed run a retry cannot change (`account_in_other_household`, or a run whose every
   * account the bank no longer gives access to), so the workers finish it instead of retrying.
   * Omitted otherwise.
   */
  failureRetryable?: false;
  /**
   * False on a partial run whose only shortfall is balances the bank refused or did not send, or
   * accounts it no longer gives access to. Retrying would spend another of the bank's daily calls to
   * be refused again, so the workers finish such a run instead. Omitted otherwise.
   */
  partialRetryable?: false;
  status: BankSyncPhaseStatus;
  /** Account-phase result (always present). */
  account: BankSyncPhaseResult;
  /** Transaction-phase result, or undefined if the account phase failed first. */
  transaction: BankSyncPhaseResult | undefined;
  /** Which phase failed first, if any. */
  failedAt: 'account' | 'transaction' | undefined;
}

/**
 * Run the account and transaction phases for a bank-sync run.
 *
 * Behaviour:
 *  - optional `prePhase` (credential precheck)
 *  - account phase
 *  - transaction phase only if account succeeded; an account synced without a new balance
 *    (the bank refused or timed out on it, or the account phase failed on it) still gets its
 *    transactions, and is named to the transaction phase, which derives its balance from the chain
 *  - either phase `failed` returns immediately
 *  - a rate-limited account phase returns immediately too, even when some accounts succeeded,
 *    so the transaction phase does not call a provider that has just refused us
 *  - the failing phase's signals (`rateLimited`, `everyAccountRejected`) are passed up
 *  - `partial` collapses: any partial anywhere returns `partial`; one whose only shortfall is
 *    balances the bank refused or did not send is recorded as `balance_unavailable`, and marked
 *    `partialRetryable: false` unless one of those failures may pass on a retry
 *  - an account the bank no longer gives access to is neither synced nor failed: a run where another
 *    account synced and that is short only of such accounts (and perhaps of balances) is recorded as
 *    `account_unavailable` and not retried (unless a balance failure may pass). Any other failure
 *    alongside keeps its own code and retry. A run where no account synced fails as before; when
 *    every account is gone it is not retried, and the worker asks whether the consent ended
 *  - both full success returns `full_success`
 *
 * The phases hand each account they fail on to this run. A failure the provider reported in its
 * own terms (`BankProviderError`: an outage, a timeout, a refusal) is grouped by kind, and each
 * kind is reported once when the run ends, with how many accounts it hit: a bank that is down for
 * every account of a connection is one event per run, not one per account. An application the
 * provider says is not active is the household's to fix, so its kind is a warning in the log, not a
 * Sentry event; the run is recorded as `provider_application_inactive` and not retried. A bank that
 * failed the call (`ASPSP_ERROR`) is reported as a warning, retried like any outage. Anything
 * else is our own failure and is reported at once, as it happens, so a timeout never hides it. A phase that
 * throws still has what it collected reported; the worker handles what it threw.
 */
export async function runBankSyncPhases(input: RunBankSyncPhasesInput): Promise<RunBankSyncPhasesResult> {
  const failures = collectAccountFailures();
  let status: 'threw' | BankSyncPhaseStatus = 'threw';
  try {
    const result = await runPhases(input, failures.record, input.deadlineAt ?? Date.now() + BANK_SYNC_RUN_BUDGET_MS);
    status = result.status;
    return result;
  } finally {
    failures.report({ correlationId: input.correlationId, status });
  }
}

function collectAccountFailures() {
  const kinds = new Map<string, { accountIds: Set<string>; context: AccountFailureContext; error: BankProviderError }>();
  return {
    record: ((error, context) => {
      if (!(error instanceof BankProviderError)) {
        captureAccountFailure(error, context);
        return;
      }
      const kind = `${error.name}:${error.incidentCode}`;
      const seen = kinds.get(kind) ?? { accountIds: new Set<string>(), context, error };
      seen.accountIds.add(context.tags['accountId'] ?? '');
      kinds.set(kind, seen);
    }) satisfies AccountFailureReporter,
    report(run: { correlationId: string; status: 'threw' | BankSyncPhaseStatus }) {
      for (const { accountIds, context, error } of kinds.values()) {
        if (isProviderApplicationRefused(error)) {
          logApplicationRefused(error, { ...context.tags, accountsFailedThisWay: accountIds.size, correlationId: run.correlationId, runStatus: run.status });
          continue;
        }
        Sentry.captureException(error, {
          extra: { ...context.extra, accountsFailedThisWay: accountIds.size, runStatus: run.status },
          ...sentryLevelOf(error),
          tags: { ...context.tags, correlationId: run.correlationId },
        });
      }
      kinds.clear();
    },
  };
}

function isFinalRunCode(code: BankSyncRunErrorCode | undefined): boolean {
  return code !== undefined && FINAL_RUN_ERROR_CODES.has(code);
}

async function runPhases(input: RunBankSyncPhasesInput, reportAccountFailure: AccountFailureReporter, deadlineAt: number): Promise<RunBankSyncPhasesResult> {
  await input.prePhase?.();
  const bankBalances = new Map<number, BankBalance>();
  const rawAccount = await input.accountService.syncAccountsForRequisition({
    connection: input.connection,
    correlationId: input.correlationId,
    queueJobId: input.queueJobId,
  }, { bankBalances, deadlineAt, provider: input.provider, reportAccountFailure });
  const account = toPhaseResult(rawAccount);
  if (account.status === 'failed' || account.rateLimited) {
    const final = account.status === 'failed' && isFinalRunCode(account.reportedErrorCode);
    return { account, ...signalsOf(account), failedAt: 'account', ...(final ? { failureRetryable: false as const } : {}), status: account.status === 'failed' ? 'failed' : 'partial', transaction: undefined };
  }
  // Every account the bank lists was skipped (deleted, or another member's that this connection no
  // longer serves): nothing to sync, and nothing failed.
  if (account.status === 'full_success' && account.accountsTotal === 0) return { account, failedAt: undefined, status: 'full_success', transaction: undefined };
  // An account the account phase failed on has a stale balance too, so it gets the same treatment.
  const staleBalanceAccountIds = [...new Set([...rawAccount.balanceUnavailableAccountIds ?? [], ...rawAccount.failedAccountIds ?? []])];
  const derivedBalanceReplacedAccountIds = rawAccount.derivedBalanceReplacedAccountIds ?? [];
  const rawTransaction = await input.transactionService.syncTransactionsForRequisition({
    ...(derivedBalanceReplacedAccountIds.length > 0 ? { derivedBalanceReplacedAccountIds } : {}),
    ...(staleBalanceAccountIds.length > 0 ? { staleBalanceAccountIds } : {}),
    connection: input.connection,
    correlationId: input.correlationId,
    fetchWindowDays: input.fetchWindowDays,
    ...(input.maxFetchWindowDays === undefined ? {} : { maxFetchWindowDays: input.maxFetchWindowDays }),
    queueJobId: input.queueJobId,
  }, { bankBalances, deadlineAt, enqueue: input.enqueue, provider: input.provider, reportAccountFailure });
  const transaction = toPhaseResult(rawTransaction);
  // Transaction expiry cannot explain failures from the earlier account phase.
  if (account.status === 'partial' && transaction.reportedErrorCode === 'consent_expired') {
    delete transaction.reportedErrorCode;
  }
  if (transaction.status === 'failed') {
    // No account synced. When every one is gone at the bank, a retry gets the same answer: the run
    // is finished, under the phase's own failure code, and still counts as a failing sync. It is
    // marked every-account-rejected, so the worker first asks whether the consent ended.
    // Not retried only when gone accounts are the whole story: an account the account phase failed
    // to store (a new one) never reaches the transaction phase, and still needs the retry.
    const everyAccountGone = (rawAccount.failedAccountIds?.length ?? 0) === 0 && (rawTransaction.failedAccountIds?.length ?? 0) === 0 && (rawTransaction.unavailableAccountIds?.length ?? 0) > 0;
    const final = everyAccountGone || isFinalRunCode(transaction.reportedErrorCode);
    return { account, ...signalsOf(transaction), failedAt: 'transaction', ...(final ? { failureRetryable: false as const } : {}), status: 'failed', transaction };
  }
  if (transaction.rateLimited) {
    return { account, failedAt: 'transaction', rateLimited: transaction.rateLimited, status: 'partial', transaction };
  }
  if (account.status === 'partial' || transaction.status === 'partial') {
    // Short only of accounts the bank no longer has (and perhaps of balances), while another account
    // synced: a retry would get the same answer. Any failed account, or anything the aggregator
    // reported, is a failure of its own and keeps its code and its retry.
    const onlyAccountsGone = (rawTransaction.unavailableAccountIds?.length ?? 0) > 0
      && (rawTransaction.accountsProcessed ?? 0) > 0
      && (rawAccount.failedAccountIds?.length ?? 0) === 0
      && (rawTransaction.failedAccountIds?.length ?? 0) === 0
      && !account.reportedErrorCode
      && !transaction.reportedErrorCode;
    if (onlyAccountsGone) {
      const balanceMayPass = (rawAccount.balanceUnavailableAccountIds?.length ?? 0) > 0 && rawAccount.balanceUnavailableRetryable === true;
      return { account, failedAt: undefined, ...(balanceMayPass ? {} : { partialRetryable: false as const }), reportedErrorCode: 'account_unavailable', status: 'partial', transaction };
    }
    const onlyBalancesMissing = transaction.status === 'full_success'
      && !account.reportedErrorCode
      && (rawAccount.failedAccountIds?.length ?? 0) === 0
      && (rawAccount.balanceUnavailableAccountIds?.length ?? 0) > 0;
    // Short only of balances, the transactions are in: the run says so, rather than the code of
    // why the bank gave no balance, which reads as though nothing synced.
    const reportedErrorCode: BankSyncRunErrorCode | undefined = onlyBalancesMissing
      ? 'balance_unavailable'
      : account.reportedErrorCode ?? transaction.reportedErrorCode ?? rawAccount.balanceUnavailableCode;
    // A code a retry cannot change (an application the provider refuses) is not retried either.
    const partialRetryable = onlyBalancesMissing ? rawAccount.balanceUnavailableRetryable === true : !isFinalRunCode(reportedErrorCode);
    return { account, failedAt: undefined, ...(partialRetryable ? {} : { partialRetryable: false as const }), ...(reportedErrorCode ? { reportedErrorCode } : {}), status: 'partial', transaction };
  }
  return { account, failedAt: undefined, status: 'full_success', transaction };
}

function signalsOf(phase: BankSyncPhaseResult): BankSyncPhaseSignals {
  return {
    ...(phase.everyAccountRejected ? { everyAccountRejected: true } : {}),
    ...(phase.rateLimited ? { rateLimited: phase.rateLimited } : {}),
    ...(phase.reportedErrorCode ? { reportedErrorCode: phase.reportedErrorCode } : {}),
  };
}
