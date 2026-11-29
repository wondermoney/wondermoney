import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({
  findOne: vi.fn(),
  getPrimaryAuthProvider: vi.fn(),
  getUserByEmail: vi.fn(),
  getUserByExternalId: vi.fn(),
  provisionHomeTenant: vi.fn(),
  recordAnalyticsOutboxEvent: vi.fn(),
  recordSignup: vi.fn(),
  sendSignupEmail: vi.fn(),
  sendWelcomeEmail: vi.fn(),
  sendWelcomeEmailOnce: vi.fn(),
  zParse: vi.fn(),
}));

vi.mock('@app/app', () => ({
  DI: {
    em: {
      findOne: mocked.findOne,
      getRepository: vi.fn(() => ({
        getUserByEmail: mocked.getUserByEmail,
        getUserByExternalId: mocked.getUserByExternalId,
      })),
      persist: vi.fn().mockReturnThis(),
      upsert: vi.fn(),
    },
  },
}));
vi.mock('@service/auth/auth-callback.service', () => ({
  isAppError: (error: unknown) => Boolean(error && typeof error === 'object' && 'message' in error),
  provisionHomeTenant: mocked.provisionHomeTenant,
}));
vi.mock('@service/auth/auth-callback.utils', () => ({ getAuthUserFullName: vi.fn(() => 'Demo User') }));
vi.mock('@service/auth/better-auth', () => ({ getPrimaryAuthProvider: mocked.getPrimaryAuthProvider }));
vi.mock('@service/email/welcome-email.service', () => ({ sendWelcomeEmailOnce: mocked.sendWelcomeEmailOnce }));
vi.mock('@service/email/email', () => ({
  sendSignupEmail: mocked.sendSignupEmail,
  sendWelcomeEmail: mocked.sendWelcomeEmail,
}));
vi.mock('@service/analytics/analytics-outbox.service', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/analytics/analytics-outbox.service')>(),
  recordAnalyticsOutboxEvent: mocked.recordAnalyticsOutboxEvent,
}));
vi.mock('@service/auth/signup-record.service', () => ({ recordSignup: mocked.recordSignup }));
vi.mock('@validators/parser', () => ({ zParse: mocked.zParse }));

import { AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { loginEventId } from '@service/analytics/service-events.service';

import { mockRes } from '../../__tests__/__helpers__/mock-request';
import { authCallback } from '../auth';

function makeAuthUser(id: string, email: string, sessionId?: string, headers: Record<string, string> = {}): Parameters<typeof authCallback>[0] {
  return {
    authUser: {
      session: { id: sessionId ?? 'session-default' },
      user: { email, id },
    },
    headers,
  } as unknown as Parameters<typeof authCallback>[0];
}

describe('auth callback', () => {
  const makeRes = () => {
    const json = vi.fn();
    const sendStatus = vi.fn();
    const status = vi.fn();
    status.mockReturnValue({ json });
    return { json, res: mockRes({ json, sendStatus, status }), sendStatus, status };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocked.zParse.mockResolvedValue({
      body: { locale: 'en' },
    });
    mocked.findOne.mockResolvedValue(null);
    mocked.getPrimaryAuthProvider.mockResolvedValue('email');
    mocked.recordAnalyticsOutboxEvent.mockResolvedValue(undefined);
  });

  it('defaults a new signup callback to English when route context is absent', async () => {
    // Given: the email callback carries no locale
    const appuser = {
      appuserKey: 21,
      emailAddress: 'new@example.com',
      externalUserId: '279b6e90-6b64-420b-b039-038d62bd5168',
      firstName: 'Demo',
      language: SupportedLanguages.EN,
      lastName: 'User',
    };
    mocked.getUserByExternalId.mockResolvedValueOnce(null);
    mocked.getUserByEmail.mockResolvedValueOnce(null);
    mocked.recordSignup.mockResolvedValueOnce({
      appuser,
      created: true,
    });
    mocked.provisionHomeTenant.mockResolvedValueOnce({ tenantKey: 5 });

    // When: the callback provisions the new account
    const res = makeRes();
    await authCallback(
      makeAuthUser(appuser.externalUserId, appuser.emailAddress),
      res.res,
    );

    // Then: the existing default is explicitly characterized before extending it
    expect(mocked.recordSignup).toHaveBeenCalledWith(expect.objectContaining({
      email: appuser.emailAddress,
      externalUserId: appuser.externalUserId,
      language: SupportedLanguages.EN,
      method: 'email',
    }));
    expect(res.json).toHaveBeenCalledWith({ appuserKey: 21, method: 'email', outcome: 'signup' });
  });

  it('returns early for demo existing-user logins and tracks login with the auth session identity without provider calls', async () => {
    const existingUser = { accountType: AppuserAccountType.DEMO, appuserKey: 7, emailAddress: 'demo@wonder.money', language: SupportedLanguages.EN };
    mocked.getUserByExternalId.mockResolvedValueOnce(existingUser);

    const res = makeRes();

    await authCallback(makeAuthUser('a1f0c3d2-5b6e-4f70-8a91-b2c3d4e5f601', 'demo@wonder.money', 'session-demo'), res.res);

    expect(mocked.provisionHomeTenant).not.toHaveBeenCalled();
    expect(mocked.recordAnalyticsOutboxEvent).toHaveBeenCalledWith(expect.anything(), {
      distinctId: 'a1f0c3d2-5b6e-4f70-8a91-b2c3d4e5f601',
      eventId: loginEventId('session-demo'),
      eventName: 'login',
      properties: { locale: 'EN', method: 'email', platform: 'web' },
    }, undefined);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ appuserKey: 7, method: 'email', outcome: 'demo' });
    expect(mocked.sendWelcomeEmailOnce).not.toHaveBeenCalled();
  });

  it('returns early for demo email matches after external-id miss without writes or provider calls', async () => {
    const existingUser = { accountType: AppuserAccountType.DEMO, appuserKey: 9, emailAddress: 'demo@wonder.money', language: SupportedLanguages.EN };
    mocked.getUserByExternalId.mockResolvedValueOnce(null);
    mocked.getUserByEmail.mockResolvedValueOnce(existingUser);

    const res = makeRes();

    await authCallback(makeAuthUser('a1f0c3d2-5b6e-4f70-8a91-b2c3d4e5f601', 'demo@wonder.money'), res.res);

    expect(mocked.provisionHomeTenant).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ appuserKey: 9, method: 'email', outcome: 'demo' });
    expect(mocked.sendWelcomeEmailOnce).not.toHaveBeenCalled();
  });

  it('uses the primary auth provider for login analytics and response', async () => {
    const existingUser = { accountType: AppuserAccountType.REGULAR, appuserKey: 12, emailAddress: 'provider@example.com', language: SupportedLanguages.EN };
    mocked.getUserByExternalId.mockResolvedValueOnce(existingUser);
    mocked.getPrimaryAuthProvider.mockResolvedValueOnce('google');

    const res = makeRes();

    await authCallback(
      makeAuthUser('a1f0c3d2-5b6e-4f70-8a91-b2c3d4e5f602', 'provider@example.com', 'session-provider'),
      res.res,
    );

    expect(mocked.getPrimaryAuthProvider).toHaveBeenCalledWith('a1f0c3d2-5b6e-4f70-8a91-b2c3d4e5f602');
    expect(mocked.recordAnalyticsOutboxEvent).toHaveBeenCalledWith(expect.anything(), {
      distinctId: 'a1f0c3d2-5b6e-4f70-8a91-b2c3d4e5f602',
      eventId: loginEventId('session-provider'),
      eventName: 'login',
      properties: expect.objectContaining({ method: 'google' }),
    }, undefined);
    expect(res.json).toHaveBeenCalledWith({ appuserKey: 12, method: 'google', outcome: 'login' });
  });

  it('falls back to email when the primary auth provider is a credential account', async () => {
    const existingUser = { accountType: AppuserAccountType.REGULAR, appuserKey: 13, emailAddress: 'broken@example.com', language: SupportedLanguages.EN };
    mocked.getUserByExternalId.mockResolvedValueOnce(existingUser);
    mocked.getPrimaryAuthProvider.mockResolvedValueOnce('email');

    const res = makeRes();

    await expect(
      authCallback(
        makeAuthUser('a1f0c3d2-5b6e-4f70-8a91-b2c3d4e5f603', 'broken@example.com', 'session-broken'),
        res.res,
      ),
    ).resolves.toBeUndefined();

    expect(mocked.recordAnalyticsOutboxEvent).toHaveBeenCalledWith(expect.anything(), {
      distinctId: 'a1f0c3d2-5b6e-4f70-8a91-b2c3d4e5f603',
      eventId: loginEventId('session-broken'),
      eventName: 'login',
      properties: expect.objectContaining({ method: 'email' }),
    }, undefined);
    expect(res.json).toHaveBeenCalledWith({ appuserKey: 13, method: 'email', outcome: 'login' });
  });

  // The mobile app signs its requests with a bearer token; the web app sends its session cookie.
  it.each([
    ['mobile', { authorization: 'Bearer session-token' }],
    ['web', { cookie: 'better-auth.session_token=session-token' }],
  ] as const)('records a signup made in the %s app as coming from it', async (platform, headers) => {
    const appuser = { accountType: AppuserAccountType.REGULAR, appuserKey: 31, emailAddress: 'new@example.com', externalUserId: 'a1f0c3d2-5b6e-4f70-8a91-b2c3d4e5f610', language: SupportedLanguages.EN };
    mocked.getUserByExternalId.mockResolvedValueOnce(null);
    mocked.getUserByEmail.mockResolvedValueOnce(null);
    mocked.recordSignup.mockResolvedValueOnce({ appuser, created: true });
    mocked.provisionHomeTenant.mockResolvedValueOnce({ tenantKey: 6 });

    await authCallback(makeAuthUser(appuser.externalUserId, appuser.emailAddress, 'session-new', headers), makeRes().res);

    expect(mocked.recordSignup).toHaveBeenCalledWith(expect.objectContaining({ platform }));
  });

  it.each([
    ['mobile', { authorization: 'Bearer session-token' }],
    ['web', { cookie: 'better-auth.session_token=session-token' }],
  ] as const)('records a login from the %s app as coming from it', async (platform, headers) => {
    const existingUser = { accountType: AppuserAccountType.REGULAR, appuserKey: 32, emailAddress: 'back@example.com', language: SupportedLanguages.EN };
    mocked.getUserByExternalId.mockResolvedValueOnce(existingUser);
    mocked.getPrimaryAuthProvider.mockResolvedValueOnce('email');

    await authCallback(makeAuthUser('a1f0c3d2-5b6e-4f70-8a91-b2c3d4e5f611', 'back@example.com', 'session-back', headers), makeRes().res);

    expect(mocked.recordAnalyticsOutboxEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      eventName: 'login',
      properties: expect.objectContaining({ platform }),
    }), undefined);
  });
});
