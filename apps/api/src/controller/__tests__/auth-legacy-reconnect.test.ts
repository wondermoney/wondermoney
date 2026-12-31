import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({
  getUserByEmail: vi.fn(),
  getUserByExternalId: vi.fn(),
  provisionHomeTenant: vi.fn(),
  reconnectLegacyAppuser: vi.fn(),
  recordAnalyticsOutboxEvent: vi.fn(),
  recordSignup: vi.fn(),
  sendReconnectVerificationEmail: vi.fn(),
  sendWelcomeEmailOnce: vi.fn(),
  zParse: vi.fn(),
}));

vi.mock('@app/app', () => ({
  DI: {
    em: {
      getRepository: vi.fn(() => ({
        getUserByEmail: mocked.getUserByEmail,
        getUserByExternalId: mocked.getUserByExternalId,
      })),
    },
  },
}));
vi.mock('@service/auth/auth-callback.service', () => ({
  isAppError: (error: unknown) => Boolean(error && typeof error === 'object' && 'status' in error),
  provisionHomeTenant: mocked.provisionHomeTenant,
}));
vi.mock('@service/auth/auth-callback.utils', () => ({ getAuthUserFullName: vi.fn(() => 'Old User') }));
vi.mock('@service/auth/better-auth', () => ({
  betterAuthUserExists: vi.fn(),
  getPrimaryAuthProvider: vi.fn().mockResolvedValue('google'),
  sendReconnectVerificationEmail: mocked.sendReconnectVerificationEmail,
}));
vi.mock('@service/auth/legacy-account-reconnect.service', () => ({ reconnectLegacyAppuser: mocked.reconnectLegacyAppuser }));
vi.mock('@service/email/welcome-email.service', () => ({ sendWelcomeEmailOnce: mocked.sendWelcomeEmailOnce }));
vi.mock('@service/email/email', () => ({ sendSignupEmail: vi.fn() }));
vi.mock('@service/analytics/analytics-outbox.service', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/analytics/analytics-outbox.service')>(),
  recordAnalyticsOutboxEvent: mocked.recordAnalyticsOutboxEvent,
}));
vi.mock('@service/auth/signup-record.service', () => ({ recordSignup: mocked.recordSignup }));
vi.mock('@validators/parser', () => ({ zParse: mocked.zParse }));

import { AppuserAccountType } from '@entity/Appuser';
import { ERROR_CODE } from '@utils/errors';

import { mockRes } from '../../__tests__/__helpers__/mock-request';
import { authCallback } from '../auth';

/*
 * Someone whose account predates better-auth signs in with a new login carrying the same email.
 */
describe('auth callback for an account from before better-auth', () => {
  const legacyAccount = { accountType: AppuserAccountType.REGULAR, appuserKey: 149, emailAddress: 'old@example.com', externalUserId: 'old-provider-id' };
  const loginId = 'd429ca40-d20c-4c37-bfbd-f1dbaeced27a';

  function signIn(emailVerified: boolean) {
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const req = {
      authUser: { session: { id: 'session-1' }, user: { email: 'old@example.com', emailVerified, id: loginId } },
    } as unknown as Parameters<typeof authCallback>[0];
    return { json, run: () => authCallback(req, mockRes({ json, status })) };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocked.zParse.mockResolvedValue({ body: { locale: 'pt' } });
    mocked.getUserByEmail.mockResolvedValue(legacyAccount);
    mocked.provisionHomeTenant.mockResolvedValue({ tenantKey: 3 });
  });

  // The mobile app asks first (`askBeforeCreating`): the old account is never called new to it.
  it.each([undefined, true])('signs a verified login into the old account instead of creating a new one (asked first: %s)', async (askBeforeCreating) => {
    mocked.zParse.mockResolvedValue({ body: { askBeforeCreating, locale: 'pt' } });
    // Before the reconnect no account has the new login; after it, the old account does.
    mocked.getUserByExternalId.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...legacyAccount, externalUserId: loginId });
    mocked.reconnectLegacyAppuser.mockResolvedValue('reconnected');

    const { json, run } = signIn(true);
    await run();

    expect(json).toHaveBeenCalledWith({ appuserKey: 149, method: 'google', outcome: 'login' });
    expect(mocked.recordAnalyticsOutboxEvent.mock.calls[0]?.[1]).toMatchObject({ distinctId: loginId, eventName: 'login', properties: { method: 'google' } });
    expect(mocked.recordSignup).not.toHaveBeenCalled();
    expect(mocked.sendWelcomeEmailOnce).not.toHaveBeenCalled();
  });

  it('emails an unverified login a link that can take it back to its destination', async () => {
    const next = '/pt/settings?tab=connections';
    mocked.zParse.mockResolvedValue({ body: { locale: 'pt', next } });
    mocked.getUserByExternalId.mockResolvedValue(null);
    mocked.reconnectLegacyAppuser.mockResolvedValue('email-unverified');

    const { run } = signIn(false);

    await expect(run()).rejects.toMatchObject({ code: ERROR_CODE.ACCOUNT_RECONNECT_EMAIL_UNVERIFIED, status: 400 });
    expect(mocked.sendReconnectVerificationEmail).toHaveBeenCalledWith('old@example.com', 'pt', next);
    expect(mocked.recordSignup).not.toHaveBeenCalled();
  });

  it('still refuses when the old account has a working login of its own', async () => {
    mocked.getUserByExternalId.mockResolvedValue(null);
    mocked.reconnectLegacyAppuser.mockResolvedValue('has-login');

    const { run } = signIn(true);

    await expect(run()).rejects.toMatchObject({ status: 400 });
    expect(mocked.sendReconnectVerificationEmail).not.toHaveBeenCalled();
    expect(mocked.recordSignup).not.toHaveBeenCalled();
  });
});
