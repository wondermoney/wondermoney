import axios, { type AxiosResponse, isAxiosError } from 'axios';

import { sanitizeProviderResponse } from '@utils/error-sanitizer';
import { BadGatewayError, BadRequestError, ForbiddenError, GatewayTimeoutError, InternalServerError, NotFoundError, TooManyRequestsError, UnauthorizedError, UnprocessableEntityError } from '@utils/errors';
import logger from '@utils/logger';

import { type EnableBankingErrorInfo, loggableEnableBankingBody, markEnableBankingCallFailure, readEnableBankingError } from './enable-banking-error';
import { signEnableBankingJwt } from './enable-banking-jwt.service';

/**
 * Confirmed against Enable Banking's live API reference
 * (https://enablebanking.com/docs/api/reference/) — `api.tilisy.com` is the
 * same API's deprecated legacy hostname, not used here.
 */
export const ENABLE_BANKING_BASE_URL = 'https://api.enablebanking.com';

/**
 * Calls Enable Banking answers itself: authorization, sessions, the ASPSP list, the application.
 * Short, since a person may be waiting on them.
 */
export const ENABLE_BANKING_REQUEST_TIMEOUT_MS = 15_000;

/**
 * Calls Enable Banking relays to the bank (ASPSP) while we wait: an account's balances and
 * transactions. A slow bank has been seen to take over 15 s on them. Enable Banking times out its own call
 * to the bank and answers 408 with `ASPSP_TIMEOUT` ("Timeout interacting with ASPSP",
 * https://enablebanking.com/docs/api/reference/#errorcode), but does not publish how long it waits,
 * so this is set well above a usual gateway timeout: long enough for Enable Banking's own answer to
 * reach us rather than our abort. Only background jobs make these calls. A slow bank still answers
 * each page inside this, so a sync run is bounded by its own deadline instead
 * (`BANK_SYNC_RUN_BUDGET_MS` in `bank-sync-run.ts`), not by this times the number of accounts.
 */
export const ENABLE_BANKING_ACCOUNT_DATA_TIMEOUT_MS = 90_000;

/**
 * Enable Banking identifies a bank by `{name, country}`, not an opaque id
 * (see `AccountFinancialInstitution`'s `provider`-discriminated key). Response shape is intentionally loose beyond the fields
 * this codebase actually reads today (`maximum_consent_validity` for the
 * real per-bank consent length) — see the API reference for the full shape.
 */
export interface CreateEnableBankingClientParams {
  applicationId: string;
  privateKeyPem: string;
}

export interface EnableBankingClient {
  deleteSession(sessionId: string): Promise<void>;
  exchangeSession(code: string): Promise<EnableBankingExchangeSessionResult>;
  getAccountBalances(accountId: string): Promise<unknown>;
  getAccountTransactions(accountId: string, params: EnableBankingTransactionsParams): Promise<unknown>;
  getApplication(): Promise<EnableBankingApplication>;
  getSession(sessionId: string): Promise<EnableBankingSessionResult>;
  listInstitutions(params: { country?: string }): Promise<EnableBankingInstitution[]>;
  startAuthorization(params: EnableBankingStartAuthorizationParams): Promise<EnableBankingStartAuthorizationResult>;
}

/**
 * `GET /application`: the application the JWT's `kid` names, as Enable Banking sees it.
 * `environment` is `PRODUCTION` or `SANDBOX`, undefined when the answer does not say. Its `active`
 * flag is not read: a Restricted Production application activated by linking its owner's accounts
 * is not known to report it.
 */
export interface EnableBankingApplication {
  countries?: string[];
  environment?: string;
}

export interface EnableBankingExchangeSessionResult {
  access: { validUntil: string };
  accounts: unknown[];
  sessionId: string;
}

export interface EnableBankingInstitution {
  [key: string]: unknown;
  country: string;
  logo?: string;
  maximum_consent_validity?: number;
  name: string;
}

/**
 * `GET /sessions/{session_id}`. `status` is Enable Banking's `SessionStatus`: `AUTHORIZED` while the
 * consent holds, otherwise one of `CANCELLED`, `CLOSED`, `EXPIRED`, `INVALID`,
 * `PENDING_AUTHORIZATION`, `RETURNED_FROM_BANK` or `REVOKED`.
 */
export interface EnableBankingSessionResult {
  status: string;
  validUntil?: string;
}

export interface EnableBankingStartAuthorizationParams {
  aspsp: { country: string; name: string };
  psuType: 'business' | 'personal';
  redirectUrl: string;
  state: string;
  validUntil: string;
}

export interface EnableBankingStartAuthorizationResult {
  authorizationId: string;
  psuIdHash: string;
  url: string;
}

export interface EnableBankingTransactionsParams {
  continuationKey?: string;
  dateFrom?: string;
  dateTo?: string;
}

/**
 * Low-level Enable Banking API client. Deliberately **not** shaped like the
 * `BankSyncClient` interface the sync services expect — `enable-banking-sync-adapter.ts`
 * is the seam that maps this client's Enable-Banking-native shapes onto the
 * `{account(id): {getDetails, getMetadata, getBalances, getTransactions}}` contract.
 *
 * Each call signs a fresh short-lived JWT (`signEnableBankingJwt`, default
 * 1h TTL) rather than caching one across calls — this client is expected to be
 * constructed per-request (see `enable-banking-credential.service.ts`), so
 * there is no long-lived instance for a cached token to usefully outlive.
 */
export function createEnableBankingClient({ applicationId, privateKeyPem }: CreateEnableBankingClientParams): EnableBankingClient {
  const httpClient = axios.create({
    baseURL: ENABLE_BANKING_BASE_URL,
    timeout: ENABLE_BANKING_REQUEST_TIMEOUT_MS,
  });

  async function authHeaders(): Promise<{ Authorization: string }> {
    const jwt = await signEnableBankingJwt(applicationId, privateKeyPem);
    return { Authorization: `Bearer ${jwt}` };
  }

  return {
    async deleteSession(sessionId) {
      const headers = await authHeaders();
      await request('deleteSession', () => httpClient.delete(`/sessions/${encodeURIComponent(sessionId)}`, { headers }));
    },

    async exchangeSession(code) {
      const headers = await authHeaders();
      const { data } = await request<{
        access: { valid_until: string };
        accounts: unknown[];
        session_id: string;
      }>('exchangeSession', () => httpClient.post('/sessions', { code }, { headers }));

      return {
        access: { validUntil: data.access.valid_until },
        accounts: data.accounts,
        sessionId: data.session_id,
      };
    },

    async getAccountBalances(accountId) {
      const headers = await authHeaders();
      const { data } = await request('getAccountBalances', () =>
        httpClient.get(`/accounts/${encodeURIComponent(accountId)}/balances`, { headers, timeout: ENABLE_BANKING_ACCOUNT_DATA_TIMEOUT_MS }),
      );
      return data;
    },

    async getAccountTransactions(accountId, params) {
      const headers = await authHeaders();
      const { data } = await request('getAccountTransactions', () =>
        httpClient.get(`/accounts/${encodeURIComponent(accountId)}/transactions`, {
          headers,
          params: {
            continuation_key: params.continuationKey,
            date_from: params.dateFrom,
            date_to: params.dateTo,
          },
          timeout: ENABLE_BANKING_ACCOUNT_DATA_TIMEOUT_MS,
        }),
      );
      return data;
    },

    async getApplication() {
      const headers = await authHeaders();
      const { data } = await request<null | { countries?: unknown; environment?: unknown; }>('getApplication', () => httpClient.get('/application', { headers }));
      const environment = data && typeof data === 'object' && typeof data.environment === 'string' ? data.environment : undefined;
      const countries = Array.isArray(data?.countries)
        ? data.countries.filter((country: unknown): country is string => typeof country === 'string' && /^[A-Z]{2}$/.test(country))
        : undefined;
      return { countries, environment };
    },

    async getSession(sessionId) {
      const headers = await authHeaders();
      const { data } = await request<{ access?: { valid_until?: string }; status: string }>('getSession', () =>
        httpClient.get(`/sessions/${encodeURIComponent(sessionId)}`, { headers }),
      );
      return { status: data.status, validUntil: data.access?.valid_until };
    },

    async listInstitutions(params) {
      const headers = await authHeaders();
      const { data } = await request<{ aspsps: EnableBankingInstitution[] }>('listInstitutions', () =>
        httpClient.get('/aspsps', { headers, params: { country: params.country } }),
      );
      return data.aspsps;
    },

    async startAuthorization(params) {
      const headers = await authHeaders();
      const { data } = await request<{ authorization_id: string; psu_id_hash: string; url: string }>('startAuthorization', () =>
        httpClient.post(
          '/auth',
          {
            access: { valid_until: params.validUntil },
            aspsp: { country: params.aspsp.country, name: params.aspsp.name },
            psu_type: params.psuType,
            redirect_url: params.redirectUrl,
            state: params.state,
          },
          { headers },
        ),
      );

      return {
        authorizationId: data.authorization_id,
        psuIdHash: data.psu_id_hash,
        url: data.url,
      };
    },
  };
}

/**
 * Axios codes for a request it would not send (a bad option, an invalid URL, a cancelled call): a
 * bug on our side, never a network failure.
 */
const REQUEST_NOT_SENT_CODES = new Set(['ERR_BAD_OPTION', 'ERR_BAD_OPTION_VALUE', 'ERR_CANCELED', 'ERR_DEPRECATED', 'ERR_INVALID_URL', 'ERR_NOT_SUPPORT']);

/**
 * Runs one Enable Banking HTTP call, mapping a non-2xx response (or a
 * transport-level failure) to this app's typed errors instead of letting a raw
 * `AxiosError` escape — mirrors `eodhd.service.ts`'s `handleEodhdError`.
 *
 * The thrown error carries `enableBankingError` (see {@link EnableBankingErrorInfo}), so a caller
 * can branch on Enable Banking's own code and log it; the typed error's message stays ours. An
 * error answer, or a network failure on the way, is marked as a failed call
 * (`markEnableBankingCallFailure`), so the provider reports it as Enable Banking's failure; anything
 * else is not.
 */
function mapRequestError(operation: string, error: unknown): Error {
  if (!isAxiosError(error)) {
    return new InternalServerError(`Unexpected error calling Enable Banking (${operation})`);
  }

  if (!error.response) {
    // A request Axios refused to send is ours to fix, not Enable Banking's: it is not marked as a
    // failed call, so the provider passes it on as our own error.
    if (error.code && REQUEST_NOT_SENT_CODES.has(error.code)) {
      return new InternalServerError(`Enable Banking request could not be sent (${operation})`);
    }
    // Axios names its own timeout `ECONNABORTED` (`ETIMEDOUT` with `clarifyTimeoutError`); Node
    // names a socket that timed out `ETIMEDOUT`.
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      return markEnableBankingCallFailure(new GatewayTimeoutError('Enable Banking request timed out'));
    }
    // Anything else without a response failed on the way: a reset connection, a failed DNS lookup,
    // a refused or broken TLS connection.
    return markEnableBankingCallFailure(new BadGatewayError('Enable Banking is temporarily unavailable'));
  }

  return markEnableBankingCallFailure(mapResponseError(error.response));
}

/**
 * Enable Banking `ErrorCode`s that relay the bank's own answer (the bank failed, or it needs the
 * person to act), mapped by the provider (`enable-banking.provider.ts`) whatever the status.
 */
const BANK_ANSWER_CODES = new Set(['ASPSP_ERROR', 'ASPSP_PSU_ACTION_REQUIRED']);

/** An error answer from Enable Banking, as one of this app's typed errors. */
function mapResponseError(response: AxiosResponse): Error {
  const { status } = response;
  // Enable Banking's own call to the bank timed out: a 408, or its `ASPSP_TIMEOUT` code under any status.
  if (status === 408 || readEnableBankingError(status, response.data).code === 'ASPSP_TIMEOUT') {
    return new GatewayTimeoutError('Enable Banking timed out waiting for the bank');
  }
  if (status === 400) return new BadRequestError('Enable Banking rejected the request');
  if (status === 401) return new UnauthorizedError('Enable Banking credential is invalid or expired');
  if (status === 403) return new ForbiddenError('Enable Banking rejected the request as forbidden');
  if (status === 404) return new NotFoundError('Enable Banking resource not found');
  if (status === 429) {
    return new TooManyRequestsError('Enable Banking rate limit reached', parseRetryAfter(response.headers['retry-after']));
  }
  if (status >= 500) return new BadGatewayError('Enable Banking is temporarily unavailable');
  const { code } = readEnableBankingError(status, response.data);
  // A refused transaction period is retried with a shorter window (`enable-banking-sync-adapter.ts`),
  // so it is not an unexpected response, and not logged as an error.
  if (code === 'WRONG_TRANSACTIONS_PERIOD') {
    return new UnprocessableEntityError('Enable Banking refused the transaction period');
  }
  // What the bank answered, relayed under a 422: the provider maps it by its code, so it is not
  // an unexpected response either.
  if (status === 422 && code && BANK_ANSWER_CODES.has(code)) {
    return new UnprocessableEntityError('Enable Banking could not complete the request at the bank');
  }
  return new InternalServerError(`Unexpected Enable Banking response (${status})`);
}

async function request<T = unknown>(operation: string, call: () => Promise<{ data: T }>): Promise<{ data: T }> {
  try {
    return await call();
  } catch (error) {
    const response = isAxiosError(error) ? error.response : undefined;
    const providerResponse = response ? sanitizeProviderResponse({ response: { data: loggableEnableBankingBody(response.data), status: response.status } }) : undefined;
    const enableBankingError = response ? readEnableBankingError(response.status, response.data) : undefined;
    logger.warn({ enableBankingError, enableBankingOperation: operation, providerResponse }, `Enable Banking API request failed: ${operation}`);
    throw withEnableBankingError(mapRequestError(operation, error), enableBankingError);
  }
}

function withEnableBankingError(error: Error, info: EnableBankingErrorInfo | undefined): Error {
  return info ? Object.assign(error, { enableBankingError: info }) : error;
}

/** `Retry-After` is either delay-seconds or an HTTP-date (RFC 9110, section 10.2.3). */
function parseRetryAfter(header: unknown): number | undefined {
  if (typeof header !== 'string' || header.trim() === '') return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds : undefined;
  const at = Date.parse(header);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, Math.ceil((at - Date.now()) / 1000));
}
