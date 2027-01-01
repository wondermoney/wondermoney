import { ConnectionException } from '@mikro-orm/core';
import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * What the Enable Banking provider makes of a failure, through the real API client: only a failed
 * call (an error answer, or the network failing on the way) is the provider's failure. Anything else
 * is ours, and comes back as it was thrown, so the sync reports it at once instead of grouping it
 * with the run's outages.
 */
const http = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('axios', async (importOriginal) => {
  const actual = await importOriginal<typeof import('axios')>();
  return { ...actual, default: { ...actual.default, create: vi.fn(() => ({ get: http.get, post: vi.fn() })) } };
});
vi.mock('@service/enable-banking/enable-banking-jwt.service', () => ({ signEnableBankingJwt: vi.fn().mockResolvedValue('signed.jwt') }));

import { isProviderRejection } from '@service/bank-sync-run/provider-failure';
import { createEnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { InternalServerError } from '@utils/errors';

import { mapEnableBankingError } from '../enable-banking.provider';
import { BankProviderError, ConsentExpiredError, InstitutionUnavailableError, ProviderApplicationInactiveError, ProviderCredentialRefusedError, ProviderForbiddenError, ProviderTimeoutError, RequestRejectedError, UnavailableError, UserActionRequiredError } from '../errors';

function answered(status: number, body: unknown = {}): AxiosError {
  const response = { config: { headers: new AxiosHeaders() }, data: body, headers: new AxiosHeaders(), status, statusText: 'error' } as AxiosResponse;
  return new AxiosError(`Request failed with status code ${status}`, String(status), undefined, undefined, response);
}

/** What Axios rejects with when the connection fails before any answer. */
function networkFailure(code: string): AxiosError {
  return new AxiosError(`connect ${code}`, code);
}

/** The provider's view of a transactions call that failed with `failure`. */
async function providerErrorFor(failure: unknown) {
  http.get.mockRejectedValueOnce(failure);
  const client = createEnableBankingClient({ applicationId: 'app-1', privateKeyPem: 'unused' });
  const thrown = await client.getAccountTransactions('account-1', {}).then(() => undefined, (error: unknown) => error);
  return mapEnableBankingError(thrown);
}

describe('an Enable Banking failure, as the provider reports it', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([500, 502, 503, 504])('reports an HTTP %i from Enable Banking as Enable Banking being unavailable', async (status) => {
    const mapped = await providerErrorFor(answered(status));

    expect(mapped).toBeInstanceOf(UnavailableError);
    expect(mapped).toMatchObject({ incidentCode: 'provider_unavailable' });
  });

  it.each(['ECONNRESET', 'ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'ERR_NETWORK'])('reports a network failure (%s) as Enable Banking being unavailable', async (code) => {
    const mapped = await providerErrorFor(networkFailure(code));

    expect(mapped).toBeInstanceOf(UnavailableError);
    expect(mapped).toMatchObject({ incidentCode: 'provider_unavailable' });
  });

  it.each(['ETIMEDOUT', 'ECONNABORTED'])('reports a socket that timed out (%s) as the bank being slow', async (code) => {
    const mapped = await providerErrorFor(networkFailure(code));

    expect(mapped).toBeInstanceOf(ProviderTimeoutError);
    expect(mapped).toMatchObject({ incidentCode: 'timeout' });
  });

  // Enable Banking's ErrorCode list has no code for an application that is no longer active, and
  // the answer seen in production carried none: a 403 with "Application is not active".
  it('reports a 403 saying the application is not active as something the household fixes at Enable Banking', async () => {
    const mapped = await providerErrorFor(answered(403, { code: 403, message: 'Application is not active' }));

    expect(mapped).toBeInstanceOf(ProviderApplicationInactiveError);
    expect(mapped).not.toBeInstanceOf(UnavailableError);
    expect(mapped).toMatchObject({ incidentCode: 'provider_application_inactive', providerError: { message: 'Application is not active', status: 403 } });
  });

  it('reports an application with no linked account (NO_ACCOUNTS_ADDED) the same way', async () => {
    const mapped = await providerErrorFor(answered(403, { code: 403, error: 'NO_ACCOUNTS_ADDED', message: 'No allowed accounts added to the application' }));

    expect(mapped).toBeInstanceOf(ProviderApplicationInactiveError);
  });

  it('reports any other 403 as something the household must act on, never as an outage', async () => {
    const mapped = await providerErrorFor(answered(403, { code: 403, error: 'ACCESS_DENIED', message: 'Access to this resource is denied' }));

    expect(mapped).toBeInstanceOf(ProviderForbiddenError);
    expect(mapped).toMatchObject({ incidentCode: 'authentication', status: 403 });
    expect(mapped).not.toBeInstanceOf(UnavailableError);
    expect(mapped).not.toBeInstanceOf(ProviderApplicationInactiveError);
  });

  // Seen in production: 400 `ASPSP_ERROR` on `/balances` and `/transactions` while the session
  // answered as authorized. The bank failed, not our request.
  it.each([400, 422, 500])('reports ASPSP_ERROR on an HTTP %i as the bank failing, an outage to retry, not a rejected request', async (status) => {
    const mapped = await providerErrorFor(answered(status, { code: status, error: 'ASPSP_ERROR', message: 'Error interacting with ASPSP' }));

    expect(mapped).toBeInstanceOf(InstitutionUnavailableError);
    expect(mapped).toBeInstanceOf(UnavailableError);
    expect(mapped).not.toBeInstanceOf(RequestRejectedError);
    expect(mapped).toMatchObject({ incidentCode: 'institution_unavailable', providerError: { code: 'ASPSP_ERROR', status } });
    // Not a 400 or 401: a bank failing on every account is not taken for a lost consent.
    expect(isProviderRejection(mapped)).toBe(false);
  });

  it.each([[401, 'Wrong signature'], [403, 'Application does not exist']])('reports an HTTP %i "%s" as the key being refused, not a lost consent', async (status, message) => {
    const mapped = await providerErrorFor(answered(status, { code: status, message }));

    expect(mapped).toBeInstanceOf(ProviderCredentialRefusedError);
    expect(mapped).not.toBeInstanceOf(ConsentExpiredError);
    expect(mapped).toMatchObject({ incidentCode: 'authentication' });
    expect(isProviderRejection(mapped)).toBe(false);
  });

  // Only a call made before there is a session reads these codes as the key being refused.
  it.each(['UNAUTHORIZED_ACCESS', 'WRONG_CREDENTIALS_PROVIDED'])('keeps a 401 carrying %s on a linked bank a lost consent', async (code) => {
    const mapped = await providerErrorFor(answered(401, { code: 401, error: code, message: 'Unauthorized access' }));

    expect(mapped).toBeInstanceOf(ConsentExpiredError);
  });

  it('keeps a 401 carrying ASPSP_ERROR a lost consent', async () => {
    const mapped = await providerErrorFor(answered(401, { code: 401, error: 'ASPSP_ERROR', message: 'Error interacting with ASPSP' }));

    expect(mapped).toBeInstanceOf(ConsentExpiredError);
  });

  it('keeps a 408 carrying ASPSP_ERROR the bank being slow', async () => {
    const mapped = await providerErrorFor(answered(408, { code: 408, error: 'ASPSP_ERROR', message: 'Error interacting with ASPSP' }));

    expect(mapped).toBeInstanceOf(ProviderTimeoutError);
    expect(mapped).toMatchObject({ incidentCode: 'timeout' });
  });

  it.each([400, 422])('reports ASPSP_PSU_ACTION_REQUIRED on an HTTP %i as something the person must act on', async (status) => {
    const mapped = await providerErrorFor(answered(status, { code: status, error: 'ASPSP_PSU_ACTION_REQUIRED', message: 'PSU action is required to proceed' }));

    expect(mapped).toBeInstanceOf(UserActionRequiredError);
    expect(mapped).toMatchObject({ incidentCode: 'authentication', providerError: { code: 'ASPSP_PSU_ACTION_REQUIRED', status } });
  });

  it('still reports any other 400 as a rejected request', async () => {
    const mapped = await providerErrorFor(answered(400, { code: 400, error: 'WRONG_REQUEST_PARAMETERS', message: 'Wrong request parameters provided' }));

    expect(mapped).toBeInstanceOf(RequestRejectedError);
    expect(mapped).not.toBeInstanceOf(UnavailableError);
  });

  it('keeps a 403 that says the session ended a lost consent', async () => {
    const mapped = await providerErrorFor(answered(403, { code: 403, error: 'REVOKED_SESSION', message: 'Session is revoked' }));

    expect(mapped).toBeInstanceOf(ConsentExpiredError);
  });

  it('keeps an unexpected answer from Enable Banking a provider failure', async () => {
    const mapped = await providerErrorFor(answered(409));

    expect(mapped).toBeInstanceOf(BankProviderError);
  });

  it('passes on a request Axios would not send as our own error', async () => {
    const mapped = await providerErrorFor(new AxiosError('Invalid URL', 'ERR_INVALID_URL'));

    expect(mapped).not.toBeInstanceOf(BankProviderError);
    expect(mapped).toBeInstanceOf(InternalServerError);
  });

  it('passes on a programming error as it was thrown', () => {
    const bug = new TypeError("Cannot read properties of undefined (reading 'transactions')");

    expect(mapEnableBankingError(bug)).toBe(bug);
  });

  it("passes on the adapter's own pagination guard as it was thrown", () => {
    const guard = new InternalServerError('Enable Banking transaction pagination for account a did not terminate after 500 pages');

    expect(mapEnableBankingError(guard)).toBe(guard);
  });

  it('reports a fetch that failed on the network as Enable Banking being unavailable', () => {
    const failed = new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });

    const mapped = mapEnableBankingError(failed);

    expect(mapped).toBeInstanceOf(UnavailableError);
    expect(mapped).toMatchObject({ incidentCode: 'provider_unavailable' });
  });

  it('passes on a fetch TypeError with no network cause as our own error', () => {
    const misuse = new TypeError('Failed to parse URL from not a url');

    expect(mapEnableBankingError(misuse)).toBe(misuse);
  });

  it.each(['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'])('reports a raw socket timeout (%s) as the bank being slow, not Enable Banking being down', (code) => {
    const timedOut = new TypeError('fetch failed', { cause: Object.assign(new Error('timed out'), { code }) });

    const mapped = mapEnableBankingError(timedOut);

    expect(mapped).toBeInstanceOf(ProviderTimeoutError);
    expect(mapped).toMatchObject({ incidentCode: 'timeout' });
  });

  it("passes on our own database's refused connection, which carries the driver's ECONNREFUSED, as our own error", () => {
    const ours = new ConnectionException(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }));
    expect(ours).toMatchObject({ code: 'ECONNREFUSED' });

    expect(mapEnableBankingError(ours)).toBe(ours);
    expect(mapEnableBankingError(new TypeError('fetch failed', { cause: ours }))).not.toBeInstanceOf(BankProviderError);
  });
});
