import { beforeEach, describe, expect, it, vi } from 'vitest';

const changeToError = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const changeToLinked = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const changeToNoAccountsShared = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const findByState = vi.hoisted(() => vi.fn());
const em = vi.hoisted(() => ({ findOne: vi.fn(), findOneOrFail: vi.fn(), getRepository: vi.fn(() => ({ changeToError, changeToLinked, changeToNoAccountsShared, findByState, lockByState: findByState })), transactional: vi.fn() }));
const revokeDeletedEnableBankingSession = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const recordServiceEvent = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const decryptForConnection = vi.hoisted(() => vi.fn());
const createEnableBankingClient = vi.hoisted(() => vi.fn());
const exchangeSession = vi.hoisted(() => vi.fn());
const logger = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }));
const createInitialEnableBankingAccounts = vi.hoisted(() => vi.fn());
const stageLegacyBankMigration = vi.hoisted(() => vi.fn());
const enqueue = vi.hoisted(() => vi.fn());
// Real error class needed so `postLinkError instanceof AccountInitialSyncQueueError` narrows correctly.
const { AccountInitialSyncQueueError } = vi.hoisted(() => {
  class QueueError extends Error {
    constructor(message: string, public readonly queueAccepted: boolean, public readonly incidentId?: string) {
      super(message);
      this.name = 'AccountInitialSyncQueueError';
    }
  }
  return { AccountInitialSyncQueueError: QueueError };
});

vi.mock('@app/app', () => ({ DI: { em } }));
vi.mock('@app/database/di', () => ({ DI: { em } }));
vi.mock('@service/enable-banking/enable-banking-client.service', () => ({ createEnableBankingClient }));
vi.mock('@service/enable-banking/enable-banking-credential.service', () => ({
  enableBankingCredentialService: { decryptForConnection },
}));
vi.mock('@service/enable-banking/enable-banking-initial-accounts.service', () => ({ createInitialEnableBankingAccounts }));
vi.mock('@service/enable-banking/enable-banking-revocation', () => ({ revokeDeletedEnableBankingSession }));
vi.mock('@service/analytics/service-events.service', async (importOriginal) => ({ ...await importOriginal<typeof import('@service/analytics/service-events.service')>(), recordServiceEvent }));
vi.mock('@service/household/household-membership.service', () => ({ lockTenant: vi.fn() }));
vi.mock('@service/enable-banking/legacy-bank-migration.service', () => ({ stageLegacyBankMigration }));
vi.mock('@service/account/account-initial-sync-enqueue.service', () => ({ AccountInitialSyncQueueError, default: { enqueue } }));
vi.mock('@utils/logger', () => ({ default: logger }));
const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock('@sentry/node', async (importOriginal) => ({ ...await importOriginal<typeof import('@sentry/node')>(), captureException: sentry.captureException }));

import { UniqueConstraintViolationException } from '@mikro-orm/core';

import { HouseholdRole } from '@entity/AppuserTenant';
import { EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { markEnableBankingCallFailure } from '@service/enable-banking/enable-banking-error';
import { ENABLE_BANKING_CALLBACK_REDIRECT_URL, FRONTEND_URL } from '@utils/constants';
import { UnauthorizedError } from '@utils/errors';

import { mockReq, mockRes } from '../../__tests__/__helpers__/mock-request';
import { enableBankingCallback } from '../enable-banking-callback';

const createReq = (query: Record<string, string | undefined>) => mockReq({ query });
const createRes = () => {
  const redirect = vi.fn();
  return { redirect, res: Object.assign(mockRes(), { redirect }) };
};
const credentialEntity = { enableBankingCredentialKey: 7 };

describe('enableBankingCallback', () => {
  beforeEach(() => {
    changeToError.mockReset().mockResolvedValue(undefined);
    changeToLinked.mockReset().mockResolvedValue(undefined);
    findByState.mockReset();
    changeToNoAccountsShared.mockReset().mockResolvedValue(undefined);
    revokeDeletedEnableBankingSession.mockReset().mockResolvedValue(true);
    recordServiceEvent.mockReset().mockResolvedValue(undefined);
    em.getRepository.mockReset().mockReturnValue({ changeToError, changeToLinked, changeToNoAccountsShared, findByState, lockByState: findByState });
    em.findOneOrFail.mockReset().mockResolvedValue({ bankConnectionKey: 42 });
    em.transactional.mockImplementation((work: (manager: typeof em) => unknown) => work(em));
    // The person who started the link is still a member who may change the household.
    em.findOne.mockReset().mockResolvedValue({ role: HouseholdRole.MEMBER });
    decryptForConnection.mockReset().mockReturnValue({ applicationId: 'app-1', privateKeyPem: 'pem' });
    createEnableBankingClient.mockReset().mockReturnValue({ exchangeSession });
    exchangeSession.mockReset();
    createInitialEnableBankingAccounts.mockReset().mockResolvedValue({ accounts: [{ accountId: 'acc-1' }], accountsCreated: 1, accountsSkipped: 0, skippedReasons: [] });
    stageLegacyBankMigration.mockReset().mockResolvedValue(false);
    enqueue.mockReset().mockResolvedValue({ incidentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
    logger.warn.mockReset();
  });

  it('redirects to the safe error destination without crashing when state matches no connection (unknown/expired/consumed)', async () => {
    findByState.mockResolvedValue(null);
    const { redirect, res } = createRes();

    await enableBankingCallback(createReq({ code: 'code-123', state: 'unknown-state' }), res);

    expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
    expect(changeToError).not.toHaveBeenCalled();
    expect(changeToLinked).not.toHaveBeenCalled();
    expect(exchangeSession).not.toHaveBeenCalled();
  });

  it('redirects to the safe error destination when state is missing entirely', async () => {
    const { redirect, res } = createRes();

    await enableBankingCallback(createReq({ code: 'code-123' }), res);

    expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
    expect(findByState).not.toHaveBeenCalled();
  });

  it('redirects to the error destination when Enable Banking reports an error', async () => {
    const connection = { bankConnectionKey: { bankConnectionKey: 42 }, enableBankingConnectionKey: 42, enableBankingCredentialKey: credentialEntity, maxConsentValiditySeconds: 7_776_000, tenantKey: { tenantKey: 1 } };
    findByState.mockResolvedValue(connection);
    const { redirect, res } = createRes();

    await enableBankingCallback(createReq({ error: 'access_denied', state: 'state-1' }), res);

    expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
    expect(exchangeSession).not.toHaveBeenCalled();
  });

  it('exchanges the session, marks the connection linked with the real returned accessValidUntil, and redirects to success', async () => {
    const connection = { bankConnectionKey: { bankConnectionKey: 42 }, enableBankingConnectionKey: 42, enableBankingCredentialKey: credentialEntity, maxConsentValiditySeconds: 7_776_000, tenantKey: { tenantKey: 1 } };
    findByState.mockResolvedValue(connection);
    exchangeSession.mockResolvedValueOnce({
      access: { validUntil: '2027-06-01T00:00:00.000Z' },
      accounts: [{ id: 'acc-1' }],
      sessionId: 'session-abc',
    });
    const { redirect, res } = createRes();

    await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

    expect(decryptForConnection).toHaveBeenCalledWith(connection);
    expect(exchangeSession).toHaveBeenCalledWith('code-123');
    expect(changeToLinked).toHaveBeenCalledWith(connection, 'session-abc', new Date('2027-06-01T00:00:00.000Z'), 7_776_000);
    expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'success' }));
  });

  it('does not clobber a LINKED connection to ERROR when the callback URL is reloaded with a spent code', async () => {
    const connection = {
      bankConnectionKey: { bankConnectionKey: 42 },
      enableBankingConnectionKey: 42,
      enableBankingCredentialKey: credentialEntity,
      maxConsentValiditySeconds: 7_776_000,
      status: EnableBankingConnectionStatus.LINKED,
    };
    findByState.mockResolvedValue(connection);
    const { redirect, res } = createRes();

    await enableBankingCallback(createReq({ code: 'spent-code', state: 'state-1' }), res);

    expect(exchangeSession).not.toHaveBeenCalled();
    expect(changeToError).not.toHaveBeenCalled();
    expect(changeToLinked).not.toHaveBeenCalled();
    expect(createInitialEnableBankingAccounts).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'success' }));
  });

  it('sends a returning user to review before creating accounts or starting a sync, including after reload', async () => {
    const connection = {
      bankConnectionKey: { bankConnectionKey: 42 },
      enableBankingConnectionKey: 51,
      status: EnableBankingConnectionStatus.CREATED,
      tenantKey: { tenantKey: 1 },
    };
    findByState.mockResolvedValue(connection);
    exchangeSession.mockResolvedValue({ access: { validUntil: '2027-06-01T00:00:00.000Z' }, accounts: [{ uid: 'acc-1' }], sessionId: 'approved' });
    stageLegacyBankMigration.mockResolvedValue(true);
    const { redirect, res } = createRes();
    const req = createReq({ code: 'code-123', state: 'state-1' });

    await enableBankingCallback(req, res);
    findByState.mockResolvedValue({ ...connection, sessionId: 'approved', status: EnableBankingConnectionStatus.AUTHORIZED });
    await enableBankingCallback(req, res);

    const review = new URL('/settings?tab=connections&legacyBankMigration=51', FRONTEND_URL);
    expect(redirect.mock.calls).toEqual([[review.toString()], [review.toString()]]);
    expect(exchangeSession).toHaveBeenCalledTimes(1);
    expect(changeToLinked).not.toHaveBeenCalled();
    expect(createInitialEnableBankingAccounts).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('rejects a callback for an already-ERROR connection without calling exchangeSession', async () => {
    const connection = {
      bankConnectionKey: { bankConnectionKey: 42 },
      enableBankingConnectionKey: 42,
      enableBankingCredentialKey: credentialEntity,
      maxConsentValiditySeconds: 7_776_000,
      status: EnableBankingConnectionStatus.ERROR,
    };
    findByState.mockResolvedValue(connection);
    const { redirect, res } = createRes();

    await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

    expect(exchangeSession).not.toHaveBeenCalled();
    expect(changeToError).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
  });

  // After a successful link, the callback persists Account rows from the session's
  // accounts[] and enqueues the initial sync — this is the trigger that makes the
  // sync-adapter/wiring reachable end-to-end.
  describe('initial-sync trigger after linking', () => {
    const connection = { bankConnectionKey: { bankConnectionKey: 42 }, enableBankingConnectionKey: 42, enableBankingCredentialKey: credentialEntity, maxConsentValiditySeconds: 7_776_000, tenantKey: { tenantKey: 1 } };

    it('persists accounts from session.accounts and enqueues the initial sync job', async () => {
      const requestEnqueue = { send: vi.fn(), sendAfter: vi.fn() };
      findByState.mockResolvedValue(connection);
      exchangeSession.mockResolvedValueOnce({
        access: { validUntil: '2027-06-01T00:00:00.000Z' },
        accounts: [{ currency: 'EUR', uid: 'acc-1' }],
        sessionId: 'session-abc',
      });
      const { redirect, res } = createRes();

      await enableBankingCallback(Object.assign(createReq({ code: 'code-123', state: 'state-1' }), { enqueue: requestEnqueue }), res);

      expect(createInitialEnableBankingAccounts).toHaveBeenCalledWith(em, connection, [{ currency: 'EUR', uid: 'acc-1' }]);
      expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ bankConnectionKey: 42 }), { enqueue: requestEnqueue });
      expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'success' }));
    });

    it('skips enqueueing when the bank shared accounts but none could be created, and still redirects to success', async () => {
      findByState.mockResolvedValue(connection);
      exchangeSession.mockResolvedValueOnce({ access: { validUntil: '2027-06-01T00:00:00.000Z' }, accounts: [{ uid: 'acc-1' }], sessionId: 'session-abc' });
      createInitialEnableBankingAccounts.mockResolvedValueOnce({ accounts: [], accountsCreated: 0, accountsSkipped: 1, skippedReasons: ['unsupported currency'] });
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      expect(enqueue).not.toHaveBeenCalled();
      expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'success' }));
    });

    // A restricted Enable Banking application strips every account not linked to it in the
    // Control Panel, so a second bank that was never linked there comes back with none.
    it('removes the connection, ends the session and redirects to no_accounts when the bank shared no accounts', async () => {
      findByState.mockResolvedValue({ ...connection, appuserKey: { appuserKey: 5 }, returnTo: null });
      exchangeSession.mockResolvedValueOnce({ access: { validUntil: '2027-06-01T00:00:00.000Z' }, accounts: [], sessionId: 'session-abc' });
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      expect(changeToLinked).not.toHaveBeenCalled();
      expect(changeToNoAccountsShared).toHaveBeenCalledWith(expect.objectContaining({ enableBankingConnectionKey: 42 }), 'session-abc', new Date('2027-06-01T00:00:00.000Z'));
      expect(revokeDeletedEnableBankingSession).toHaveBeenCalled();
      expect(createInitialEnableBankingAccounts).not.toHaveBeenCalled();
      expect(enqueue).not.toHaveBeenCalled();
      expect(recordServiceEvent).toHaveBeenCalledWith(em, { appuserKey: 5 }, 'bank_connection_failed', expect.objectContaining({ reason: 'no_accounts_shared' }), expect.anything());
      expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'no_accounts' }));
    });

    it('sends a mobile-started link with no shared accounts back to the app with no_accounts', async () => {
      findByState.mockResolvedValue({ ...connection, returnTo: 'mobile' });
      exchangeSession.mockResolvedValueOnce({ access: { validUntil: '2027-06-01T00:00:00.000Z' }, accounts: [], sessionId: 'session-abc' });
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      expect(redirect).toHaveBeenCalledWith(expect.stringMatching(/^wondermoney:\/\/more\/banking\?enableBankingConnection=no_accounts$/));
    });

    it('still redirects to success and logs a warning when account creation throws — the bank link itself already succeeded', async () => {
      findByState.mockResolvedValue(connection);
      exchangeSession.mockResolvedValueOnce({ access: { validUntil: '2027-06-01T00:00:00.000Z' }, accounts: [{ uid: 'acc-1' }], sessionId: 'session-abc' });
      createInitialEnableBankingAccounts.mockRejectedValueOnce(new Error('db unavailable'));
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      expect(enqueue).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ bankConnectionKey: 42, errorMessage: 'db unavailable' }), expect.stringMatching(/account creation or initial-sync enqueue failed/));
      expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'success' }));
      expect(changeToError).not.toHaveBeenCalled();
    });

    it('still redirects to success and logs the queueAccepted flag when enqueue throws AccountInitialSyncQueueError', async () => {
      findByState.mockResolvedValue(connection);
      exchangeSession.mockResolvedValueOnce({ access: { validUntil: '2027-06-01T00:00:00.000Z' }, accounts: [{ uid: 'acc-1' }], sessionId: 'session-abc' });
      enqueue.mockRejectedValueOnce(new AccountInitialSyncQueueError('queue down', false, 'incident-1'));
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ queueAccepted: false }), expect.stringMatching(/account creation or initial-sync enqueue failed/));
      expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'success' }));
    });
  });

  it('marks the connection as error and redirects to error when session exchange itself fails', async () => {
    const connection = { bankConnectionKey: { bankConnectionKey: 42 }, enableBankingConnectionKey: 42, enableBankingCredentialKey: credentialEntity, maxConsentValiditySeconds: 7_776_000, tenantKey: { tenantKey: 1 } };
    findByState.mockResolvedValue(connection);
    exchangeSession.mockRejectedValueOnce(new Error('Enable Banking credential is invalid or expired'));
    const { redirect, res } = createRes();

    await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

    expect(changeToError).toHaveBeenCalledWith(connection);
    expect(changeToLinked).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
  });

  describe('what reaches Sentry when the link fails', () => {
    const connection = { bankConnectionKey: { bankConnectionKey: 42 }, enableBankingConnectionKey: 42, enableBankingCredentialKey: credentialEntity, maxConsentValiditySeconds: 7_776_000, tenantKey: { tenantKey: 1 } };
    beforeEach(() => {
      sentry.captureException.mockReset();
      findByState.mockResolvedValue(connection);
    });

    it('reports nothing when Enable Banking refused the exchange: that is the provider, not us', async () => {
      exchangeSession.mockRejectedValueOnce(markEnableBankingCallFailure(new UnauthorizedError('Enable Banking credential is invalid or expired')));
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
      expect(sentry.captureException).not.toHaveBeenCalled();
    });

    it('reports nothing for a link refused on purpose, such as one no longer pending', async () => {
      findByState.mockResolvedValue({ ...connection, status: EnableBankingConnectionStatus.ERROR });
      const { res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      expect(sentry.captureException).not.toHaveBeenCalled();
    });

    it('reports a bug of ours as it was thrown, and still sends the browser to the error page', async () => {
      const bug = new TypeError("Cannot read properties of undefined (reading 'valid_until')");
      exchangeSession.mockRejectedValueOnce(bug);
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
      expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(bug, expect.objectContaining({ tags: { stage: 'enable-banking-callback' } }));
    });

    it('reports a database error by its name, SQLSTATE and constraint, never the row it quoted', async () => {
      exchangeSession.mockResolvedValueOnce({ access: { validUntil: '2027-03-01T00:00:00Z' }, accounts: [{ uid: 'acc-1' }], sessionId: 'session-1' });
      changeToLinked.mockRejectedValueOnce(new UniqueConstraintViolationException(Object.assign(
        new Error('update "enable_banking_connection" set "session_id" = \'session-1\', "aspsp_name" = \'Holiday Bank\' - duplicate key value violates unique constraint "ebc_session_unique"'),
        { code: '23505', constraint: 'ebc_session_unique', detail: 'Key (session_id)=(session-1) already exists.', severity: 'ERROR' },
      )));
      const { res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      const [sent] = sentry.captureException.mock.calls[0] as [Error];
      for (const part of ['UniqueConstraintViolationException', '23505', 'ebc_session_unique']) expect(sent.message).toContain(part);
      expect(JSON.stringify({ cause: sent.cause, fields: Object.entries(sent), message: sent.message, stack: sent.stack })).not.toMatch(/Holiday Bank|session-1/);
    });
  });

  it('marks the connection as error and redirects to error when neither code nor error is present', async () => {
    const connection = { bankConnectionKey: { bankConnectionKey: 42 }, enableBankingConnectionKey: 42, enableBankingCredentialKey: credentialEntity, maxConsentValiditySeconds: 7_776_000, tenantKey: { tenantKey: 1 } };
    findByState.mockResolvedValue(connection);
    const { redirect, res } = createRes();

    await enableBankingCallback(createReq({ state: 'state-1' }), res);

    expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
  });

  // Security-critical: the redirect destination must be a hardcoded/env-configured
  // WonderMoney URL, never derived from any part of the incoming request — otherwise
  // this callback is an open redirect. Every query value below is attacker-controlled
  // and must have zero influence on the final redirect target beyond success/error.
  describe('redirect destination is never influenced by request input (open-redirect safety)', () => {
    it('ignores an attempted open-redirect payload in state (falls through to the safe unknown-state error redirect)', async () => {
      findByState.mockResolvedValue(null);
      const { redirect, res } = createRes();

      await enableBankingCallback(
        createReq({ code: 'code-123', state: 'https://evil.example/phish' }),
        res,
      );

      expect(findByState).toHaveBeenCalledWith('https://evil.example/phish');
      expect(redirect).toHaveBeenCalledExactlyOnceWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
      const redirectTarget = String(redirect.mock.calls[0]![0]);
      expect(redirectTarget.startsWith('https://evil.example')).toBe(false);
    });

    it('ignores an attempted open-redirect payload in the error param on a matched connection', async () => {
      const connection = { bankConnectionKey: { bankConnectionKey: 42 }, enableBankingConnectionKey: 42, enableBankingCredentialKey: credentialEntity, maxConsentValiditySeconds: 7_776_000, tenantKey: { tenantKey: 1 } };
      findByState.mockResolvedValue(connection);
      const { redirect, res } = createRes();

      await enableBankingCallback(
        createReq({ error: 'https://evil.example/phish', state: 'state-1' }),
        res,
      );

      const redirectTarget = String(redirect.mock.calls[0]![0]);
      expect(redirectTarget).toBe(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
      expect(redirectTarget.startsWith('https://evil.example')).toBe(false);
    });

    it('ignores an attempted open-redirect payload in code on the success path — target is still the fixed success URL', async () => {
      const connection = { bankConnectionKey: { bankConnectionKey: 42 }, enableBankingConnectionKey: 42, enableBankingCredentialKey: credentialEntity, maxConsentValiditySeconds: 7_776_000, tenantKey: { tenantKey: 1 } };
      findByState.mockResolvedValue(connection);
      exchangeSession.mockResolvedValueOnce({
        access: { validUntil: '2027-06-01T00:00:00.000Z' },
        accounts: [{ uid: 'acc-1' }],
        sessionId: 'session-abc',
      });
      const { redirect, res } = createRes();

      await enableBankingCallback(
        createReq({ code: 'https://evil.example/phish', state: 'state-1' }),
        res,
      );

      expect(exchangeSession).toHaveBeenCalledWith('https://evil.example/phish');
      const redirectTarget = String(redirect.mock.calls[0]![0]);
      expect(redirectTarget).toBe(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'success' }));
      expect(redirectTarget.startsWith('https://evil.example')).toBe(false);
    });

    it('the redirect target is always built from the fixed FRONTEND_URL-derived constant, regardless of any query input', () => {
      const successUrl = ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'success' });
      const errorUrl = ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' });

      expect(successUrl).toMatch(/^https?:\/\//);
      expect(errorUrl).toMatch(/^https?:\/\//);
      expect(new URL(successUrl).pathname).toBe('/settings');
      expect(new URL(errorUrl).pathname).toBe('/settings');
    });
  });

  describe('where the browser is sent back to', () => {
    const MOBILE_SUCCESS = 'wondermoney://more/banking?enableBankingConnection=success';
    const MOBILE_ERROR = 'wondermoney://more/banking?enableBankingConnection=error';
    const linkedSession = { access: { validUntil: '2027-06-01T00:00:00.000Z' }, accounts: [{ id: 'acc-1' }], sessionId: 'session-abc' };
    const connectionFrom = (returnTo: null | string | undefined) => ({
      bankConnectionKey: { bankConnectionKey: 42 }, enableBankingConnectionKey: 42,
      enableBankingCredentialKey: credentialEntity,
      maxConsentValiditySeconds: 7_776_000,
      returnTo,
      tenantKey: { tenantKey: 1 },
    });

    it('sends a connection started from the mobile app back into the app with the outcome', async () => {
      findByState.mockResolvedValue(connectionFrom('mobile'));
      exchangeSession.mockResolvedValueOnce(linkedSession);
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      expect(redirect).toHaveBeenCalledWith(MOBILE_SUCCESS);
    });

    it('sends a failed mobile connection back into the app with the error outcome', async () => {
      findByState.mockResolvedValue(connectionFrom('mobile'));
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ error: 'access_denied', state: 'state-1' }), res);

      expect(redirect).toHaveBeenCalledWith(MOBILE_ERROR);
    });

    it('sends a mobile connection back into the app when the session exchange fails', async () => {
      findByState.mockResolvedValue(connectionFrom('mobile'));
      exchangeSession.mockRejectedValueOnce(new Error('provider down'));
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      expect(redirect).toHaveBeenCalledWith(MOBILE_ERROR);
    });

    it.each([null, undefined])('sends a connection with no stored client (%s) to web Settings', async (returnTo) => {
      findByState.mockResolvedValue(connectionFrom(returnTo));
      exchangeSession.mockResolvedValueOnce(linkedSession);
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', state: 'state-1' }), res);

      expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'success' }));
    });

    it('cannot be switched to the app by a forged query param on a web connection', async () => {
      findByState.mockResolvedValue(connectionFrom(null));
      exchangeSession.mockResolvedValueOnce(linkedSession);
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', returnTo: 'mobile', state: 'state-1' }), res);

      const target = redirect.mock.calls[0]?.[0] as string;
      expect(target).toBe(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'success' }));
      expect(target.startsWith('wondermoney:')).toBe(false);
    });

    it('cannot be switched to the app by a forged query param when the state is unknown', async () => {
      findByState.mockResolvedValue(null);
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', returnTo: 'mobile', state: 'unknown' }), res);

      expect(redirect).toHaveBeenCalledWith(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
    });

    it('cannot be switched to web by a forged query param on a mobile connection', async () => {
      findByState.mockResolvedValue(connectionFrom('mobile'));
      exchangeSession.mockResolvedValueOnce(linkedSession);
      const { redirect, res } = createRes();

      await enableBankingCallback(createReq({ code: 'code-123', returnTo: 'web', state: 'state-1' }), res);

      expect(redirect).toHaveBeenCalledWith(MOBILE_SUCCESS);
    });
  });
});
