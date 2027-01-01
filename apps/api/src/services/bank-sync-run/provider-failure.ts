import { AccountUnavailableError, BankProviderError, type BankReportedErrorCode, InstitutionUnavailableError, ProviderApplicationInactiveError, ProviderCredentialRefusedError, type ProviderErrorInfo, ProviderForbiddenError, ProviderReportedError, ProviderTimeoutError, RateLimitedError, RequestRejectedError, UnavailableError } from '@service/bank-providers/errors';

/**
 * Provider failure signals the sync phases read from a per-account error before they swallow it.
 *
 * The account and transaction phases catch every per-account error so one bad account does not
 * fail its siblings. Two kinds of error need more than that:
 *  - a rate limit (HTTP 429): every further call spends quota the bank has already refused, so the
 *    phase stops at the first one and reports it;
 *  - a rejection (HTTP 400 or 401) on every account: the usual sign that the bank ended the
 *    consent early. The worker then asks the provider for the session's status.
 *
 * Providers throw the typed errors from `bank-providers/errors.ts`; the `status` checks remain
 * for any legacy/raw error that still reaches here.
 */
export interface ProviderRateLimit {
  /** The provider's `Retry-After`, in seconds, when it sent one. */
  retryAfterSeconds?: number;
}

const REJECTION_STATUSES = new Set([400, 401]);

/** The rate limit an error carries, or undefined when the error is not a rate limit. */
export function providerRateLimitOf(error: unknown): ProviderRateLimit | undefined {
  if (error instanceof RateLimitedError) {
    return error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: Math.ceil(error.retryAfterSeconds) };
  }
  if (statusOf(error) !== 429) return undefined;
  const retryAfter = (error as { retryAfter?: unknown }).retryAfter;
  return typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter >= 0
    ? { retryAfterSeconds: Math.ceil(retryAfter) }
    : {};
}

/** True when the provider rejected the request as invalid or unauthorized (HTTP 400 or 401). */
export function isProviderRejection(error: unknown): boolean {
  if (error instanceof BankProviderError && (error.status === 400 || error.status === 401)) return true;
  const status = statusOf(error);
  return status !== undefined && REJECTION_STATUSES.has(status);
}

/** The incident error code a typed provider failure maps to, when it is one. */
export function providerIncidentCodeOf(error: unknown): BankProviderError['incidentCode'] | undefined {
  return error instanceof BankProviderError ? error.incidentCode : undefined;
}

function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * The code an aggregator reported for an account it answered for (`ProviderReportedError`), or
 * `provider_application_inactive` for an application it refuses and `authentication` for a key it
 * refuses, so a partial or failed run is recorded under what the aggregator said rather than a generic code.
 */
export function providerReportedCodeOf(error: unknown): BankReportedErrorCode | undefined {
  if (error instanceof ProviderReportedError) return error.reportedCode;
  if (error instanceof ProviderApplicationInactiveError) return 'provider_application_inactive';
  if (error instanceof ProviderCredentialRefusedError) return 'authentication';
  return undefined;
}

/**
 * True when the provider refuses the household's own application (`ProviderApplicationInactiveError`)
 * or its key (`ProviderCredentialRefusedError`). Only the household can fix that, at the provider, so the run logs it and sends Sentry nothing.
 */
export function isProviderApplicationRefused(error: unknown): boolean {
  return error instanceof ProviderApplicationInactiveError || error instanceof ProviderCredentialRefusedError;
}

/**
 * True when the bank no longer gives access to the account (`AccountUnavailableError`): it was
 * closed at the bank or left out of the consent. The transaction phase counts such an account as
 * gone, not failed, and never reports it to Sentry; the connection's other accounts sync as usual.
 */
export function isAccountUnavailable(error: unknown): boolean {
  return error instanceof AccountUnavailableError;
}

/**
 * True when the bank took too long to answer (`ProviderTimeoutError`). A phase records its run as
 * `timeout` only when every account it failed on failed this way; one slow account among others
 * that failed for another reason keeps the phase's own code.
 */
export function isProviderTimeout(error: unknown): boolean {
  return error instanceof ProviderTimeoutError;
}

/**
 * True when the bank behind the provider failed the call (`InstitutionUnavailableError`, Enable
 * Banking's `ASPSP_ERROR`). Retried like any outage, and alerting the household once it has lasted
 * (`bank-sync-alert-policy.ts`); nothing we can fix, so the run reports it to Sentry as a warning.
 */
export function isInstitutionFailure(error: unknown): boolean {
  return error instanceof InstitutionUnavailableError;
}

/** The kinds of outage a phase records its run under when every account it failed on failed that way. */
export type PhaseOutageCode = 'institution_unavailable' | 'timeout';

/** The outage an account failed with, for {@link sharedOutageCodeOf}: the bank timed out, or failed. */
export function phaseOutageCodeOf(error: unknown): PhaseOutageCode | undefined {
  if (isProviderTimeout(error)) return 'timeout';
  if (isInstitutionFailure(error)) return 'institution_unavailable';
  return undefined;
}

/**
 * The code a phase records when every account it failed on failed with the same outage (a timeout,
 * or the bank failing): the sync history then says what happened. Any other failure among them, or
 * a mix of the two, keeps the phase's own generic code.
 */
export function sharedOutageCodeOf(failedAccountIds: readonly string[], outageByAccount: ReadonlyMap<string, PhaseOutageCode>): PhaseOutageCode | undefined {
  const code = failedAccountIds[0] === undefined ? undefined : outageByAccount.get(failedAccountIds[0]);
  return code && failedAccountIds.every((id) => outageByAccount.get(id) === code) ? code : undefined;
}

/**
 * The code a failed balance fetch is recorded under when the sync can go on without it, or
 * undefined when the account has to fail as before.
 *
 * A balance the bank cannot give right now (an outage or timeout, `UnavailableError`; the bank
 * failing, `InstitutionUnavailableError`, is recorded as `institution_unavailable`) or refuses to
 * give (`RequestRejectedError`, e.g. a bank that answers 400 to every balances call) leaves the
 * account's last balance in place; its transactions still sync and the run is partial. So does a
 * balances call that says the account is gone (`AccountUnavailableError`), or that is refused as
 * forbidden (`ProviderForbiddenError`, a 403 other than an inactive application): the transaction phase
 * asks for the account itself and decides from its own answer. A rate limit, a lost consent, a
 * credential the user must fix and an aggregator's own report keep their meaning, so they still
 * fail the account.
 */
export function skippableBalanceFailureCodeOf(error: unknown): BankReportedErrorCode | undefined {
  if (error instanceof RequestRejectedError || error instanceof AccountUnavailableError || error instanceof ProviderForbiddenError || error instanceof InstitutionUnavailableError) return 'institution_unavailable';
  if (error instanceof UnavailableError) return 'provider_unavailable';
  return undefined;
}

/**
 * Whether a skipped balance may come back on a retry: the provider down or the bank slow
 * (`UnavailableError`) may pass. A refusal is given again, and so is a balances call the bank fails
 * (`InstitutionUnavailableError`, `ASPSP_ERROR`): a bank that answers it to every balances call
 * would spend another of its daily calls on each retry, so a run short only of those balances is
 * finished, not retried.
 */
export function isRetryableBalanceFailure(error: unknown): boolean {
  return error instanceof UnavailableError && !(error instanceof InstitutionUnavailableError);
}

/** The aggregator's own code and message for a failed call, for logs. */
export function providerErrorInfoOf(error: unknown): ProviderErrorInfo | undefined {
  return error instanceof BankProviderError ? error.providerError : undefined;
}
