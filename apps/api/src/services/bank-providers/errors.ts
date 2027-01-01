import { NotFoundError } from '@utils/errors';

/**
 * Typed provider failures. A provider implementation throws one of these instead of leaking
 * its SDK's error shape, so the sync path and the incident record (issue #27's error codes)
 * never have to know which aggregator failed.
 *
 * The `status` values mirror the HTTP-ish signals the sync path already understood before the
 * interface existed (`provider-failure.ts` reads 429 as a rate limit and 400/401 as a
 * rejection), so Enable Banking's first implementation is behaviour-preserving.
 */
export type BankProviderIncidentCode = 'account_unavailable' | 'authentication' | 'consent_expired' | 'provider_unavailable' | 'rate_limited' | BankReportedErrorCode;

/**
 * What an aggregator can report about a run that otherwise answered: its own error list
 * (SimpleFIN's `errlist`), an account the sync cannot take, or `timeout` for a bank that took too
 * long to answer. Each is a code the clients translate (`@wondermoney/shared/bank-sync`), never the
 * aggregator's own text.
 */
export type BankReportedErrorCode = 'authentication' | 'institution_action_required' | 'institution_unavailable' | 'provider_application_inactive' | 'provider_unavailable' | 'rate_limited' | 'timeout' | 'unsupported_currency';

/**
 * What the aggregator itself said about a failed call: its own error code and message, already
 * redacted by the provider implementation. For logs only; clients get the incident code.
 */
export interface ProviderErrorInfo {
  code?: string;
  message?: string;
  status?: number;
}

export class BankProviderError extends Error {
  /** The incident error code this failure maps to (`analytics/bank-sync-contract.ts`). */
  readonly incidentCode: BankProviderIncidentCode;
  /** The aggregator's own code and message for the call that failed, when it sent one. */
  providerError?: ProviderErrorInfo;
  /** HTTP-ish status the legacy classifiers read. */
  readonly status: number;

  constructor(message: string, incidentCode: BankProviderIncidentCode, status: number) {
    super(message);
    this.name = new.target.name;
    this.incidentCode = incidentCode;
    this.status = status;
    Error.captureStackTrace(this, new.target);
  }
}

/** The local connection detail is gone, so every remaining account in the sync would fail. */
export class BankConnectionNotFoundError extends NotFoundError {}

/** The provider refused the call because a quota was exhausted. */
export class RateLimitedError extends BankProviderError {
  /** The provider's `Retry-After`, in seconds, when it sent one. */
  readonly retryAfterSeconds?: number;

  constructor(message = 'Bank provider rate limit reached', retryAfterSeconds?: number) {
    super(message, 'rate_limited', 429);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** A bank authorization failure. The provider sets `confirmed` when it explicitly reports expiry. */
export class ConsentExpiredError extends BankProviderError {
  constructor(message = 'Bank consent has ended', readonly confirmed = false) {
    super(message, 'consent_expired', 401);
  }
}

/** The user must do something (re-enter a credential, re-authorize) before a retry can work. */
export class UserActionRequiredError extends BankProviderError {
  constructor(message = 'The bank provider needs the user to act') {
    super(message, 'authentication', 400);
  }
}

/**
 * The provider refused one request (an HTTP 400) for a reason that is not the consent: a bank
 * whose balances endpoint rejects every call, a parameter it does not accept. It is never an
 * `authentication` failure: a refused balances call leaves the connection fine, and a reconnect
 * does not change it, so the balance is skipped and the transactions call decides. `status` stays
 * 400, so a rejection on every account still makes the worker ask the provider whether the consent
 * ended (`provider-failure.ts`).
 */
export class RequestRejectedError extends BankProviderError {
  constructor(message = 'The bank provider rejected the request', status = 400) {
    super(message, 'institution_unavailable', status);
  }
}

/**
 * The bank no longer gives access to this one account (Enable Banking's
 * `ASPSP_ACCOUNT_NOT_ACCESSIBLE`, "Account not found"): it was closed at the bank, or left out of the
 * consent. Not an outage, and a retry gets the same answer. On a balances call it is skipped like a
 * refused balance. On a transactions call the account counts as gone rather than failed and nothing
 * goes to Sentry: a run where another account synced is recorded as `account_unavailable` and not
 * retried, and one where every account is gone fails, after the worker asks whether the consent
 * ended (`bank-sync-run.ts`). The connection's other accounts sync as usual. `status` is 410, which
 * `toHttpError` turns into a 400 on a request path.
 */
export class AccountUnavailableError extends BankProviderError {
  constructor(message = 'The bank no longer gives access to this account') {
    super(message, 'account_unavailable', 410);
  }
}

/**
 * The provider refused a call as forbidden (an HTTP 403) for a reason other than an inactive
 * application: Enable Banking's `ACCESS_DENIED`, an IP address the application does not allow. Not an
 * outage that waiting fixes, so it is recorded as `authentication`, the household's to act on. On a
 * balances call it is skipped like a refused balance, and the transactions call decides
 * (`skippableBalanceFailureCodeOf`). `status` stays 403, never a 400 or 401 rejection, so it does not
 * count towards every account being rejected, and the worker does not ask whether the consent ended.
 * On a request path it is a 400, as a {@link UserActionRequiredError} is (`toHttpError`).
 */
export class ProviderForbiddenError extends BankProviderError {
  constructor(message = 'The bank data provider refused the request as forbidden') {
    super(message, 'authentication', 403);
  }
}

/**
 * The aggregator refused the key the call was signed with: a key other than the one registered on
 * the application, or an application it does not know. Only the household can fix it, by adding a
 * key the aggregator accepts, and it says nothing about the bank's consent. The sync records it as
 * `authentication`, and logs it instead of sending it to Sentry. `status` is 403: never a 400 or
 * 401 rejection, so the worker does not ask whether the consent ended.
 */
export class ProviderCredentialRefusedError extends BankProviderError {
  constructor(message = 'The bank data provider refused the key') {
    super(message, 'authentication', 403);
  }
}

/**
 * The aggregator refuses every call made with the household's own application, because the
 * application is no longer active there (Enable Banking's 403 "Application is not active", or
 * `NO_ACCOUNTS_ADDED`). Not an outage, and not the bank's consent: waiting or reconnecting the bank
 * changes nothing. The household reactivates the application at the aggregator, or registers a new
 * one and updates its key here. The sync records the run under `provider_application_inactive`,
 * finishes it without a retry, logs it instead of sending it to Sentry, and counts it as a failing
 * sync, so the household is alerted. `status` is 403: never a 400 or 401 rejection, so the worker
 * does not ask whether the consent ended.
 */
export class ProviderApplicationInactiveError extends BankProviderError {
  constructor(message = 'The bank data provider says the application is not active') {
    super(message, 'provider_application_inactive', 403);
  }
}

/** The provider is unreachable or returned a server error; retrying later may work. */
export class UnavailableError extends BankProviderError {
  constructor(message = 'Bank provider is temporarily unavailable', incidentCode: 'institution_unavailable' | 'provider_unavailable' | 'timeout' = 'provider_unavailable', status = 502) {
    super(message, incidentCode, status);
  }
}

/**
 * The bank behind the provider took too long to answer: our own request timed out, or the
 * provider said its call to the bank did. Unavailable like any outage, so it is retried and a
 * balance that timed out is skipped, but recorded as `timeout`, so the sync history says the bank
 * was slow rather than that the provider was down.
 */
export class ProviderTimeoutError extends UnavailableError {
  constructor(message = 'The bank took too long to answer') {
    super(message, 'timeout', 504);
  }
}

/**
 * The bank behind the provider failed the call (Enable Banking's `ASPSP_ERROR`, "Error interacting
 * with ASPSP", sent as a 400 or any other status): the provider reached the bank and the bank
 * answered with an error. Not our request being wrong, and not the consent: the session still
 * answers as authorized. An outage like any other, so it is retried and a balance that fails this
 * way is skipped, but recorded as `institution_unavailable`, so the sync history says the bank
 * failed rather than the provider. `status` is 502, never a 400 or 401 rejection, so a bank failing
 * on every account does not make the worker ask whether the consent ended. A connection whose runs
 * keep failing this way alerts the household after the usual 48 hours (`bank-sync-alert-policy.ts`),
 * and the run reports it to Sentry as a warning, once per run (`bank-sync-run.ts`).
 */
export class InstitutionUnavailableError extends UnavailableError {
  constructor(message = 'The bank failed to answer the bank data provider') {
    super(message, 'institution_unavailable', 502);
  }
}

/**
 * The aggregator answered, but reported a problem with this account or with the bank behind it.
 * The sync phases count the account as failed and keep the code, so the run's history shows what
 * the aggregator said instead of a generic partial-sync code.
 */
export class ProviderReportedError extends BankProviderError {
  readonly reportedCode: BankReportedErrorCode;

  constructor(reportedCode: BankReportedErrorCode, message = 'The bank provider reported a problem with this account') {
    super(message, reportedCode, reportedCode === 'authentication' ? 400 : 502);
    this.reportedCode = reportedCode;
  }
}
