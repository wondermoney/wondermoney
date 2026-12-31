import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mockReq } from '@app/__tests__/__helpers__/mock-request';

const mocked = vi.hoisted(() => ({
  consumeInvite: vi.fn(),
  findOne: vi.fn(),
  flush: vi.fn(),
  getPrimaryAuthProvider: vi.fn(),
  getRepository: vi.fn(),
  getUserByEmail: vi.fn(),
  getUserByExternalId: vi.fn(),
  isAppError: vi.fn(),
  loggerError: vi.fn(),
  persist: vi.fn(),
  provisionHomeTenant: vi.fn(),
  recordAnalyticsOutboxEvent: vi.fn(),
  recordSignup: vi.fn(),
  sendSignupEmail: vi.fn(),
  sendWelcomeEmail: vi.fn(),
  sendWelcomeEmailOnce: vi.fn(),
  validateInviteForEmail: vi.fn(),
  zParse: vi.fn(),
}));

vi.mock('@app/app', () => ({
  DI: { em: { findOne: mocked.findOne, flush: mocked.flush, getRepository: mocked.getRepository, persist: mocked.persist } },
}));
vi.mock('@service/auth/auth-callback.service', () => ({
  isAppError: mocked.isAppError,
  provisionHomeTenant: mocked.provisionHomeTenant,
}));
vi.mock('@service/auth/auth-callback.utils', () => ({ getAuthUserFullName: vi.fn(() => 'New User') }));
vi.mock('@service/auth/better-auth', () => ({ getPrimaryAuthProvider: mocked.getPrimaryAuthProvider }));
vi.mock('@service/email/email', () => ({
  sendSignupEmail: mocked.sendSignupEmail,
  sendWelcomeEmail: mocked.sendWelcomeEmail,
}));
vi.mock('@service/email/welcome-email.service', () => ({ sendWelcomeEmailOnce: mocked.sendWelcomeEmailOnce }));
vi.mock('@service/household/household-invite.service', () => ({
  consumeInvite: mocked.consumeInvite,
  validateInviteForEmail: mocked.validateInviteForEmail,
}));
vi.mock('@service/analytics/analytics-outbox.service', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/analytics/analytics-outbox.service')>(),
  recordAnalyticsOutboxEvent: mocked.recordAnalyticsOutboxEvent,
}));
vi.mock('@service/auth/signup-record.service', () => ({ recordSignup: mocked.recordSignup }));
vi.mock('@utils/logger', () => ({
  default: { error: mocked.loggerError, info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@validators/parser', () => ({ zParse: mocked.zParse }));

import { AppuserAccountType } from '@entity/Appuser';
import { BadRequestError, ConflictError, ERROR_CODE } from '@utils/errors';

import { authCallback } from '../auth';

const externalUserId = '1f8fab82-1cc1-427b-9f51-5b9fe416bd88';
function makeAppuser() {
  return {
    accountType: AppuserAccountType.REGULAR,
    appuserKey: 42,
    emailAddress: 'new@example.com',
    externalUserId,
    firstName: 'New',
    language: 'en',
    lastName: 'User',
  };
}
let appuser = makeAppuser();
const snapshot = { signupSnapshotKey: 7 };

function makeResponse(): Parameters<typeof authCallback>[1] {
  const response = { json: vi.fn(), status: vi.fn() };
  response.status.mockReturnValue(response);
  return response as unknown as Parameters<typeof authCallback>[1];
}

describe('auth callback signup', () => {
  // Env stubs end with their test, even one that fails.
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    appuser = makeAppuser();
    mocked.getRepository.mockReturnValue({
      getUserByEmail: mocked.getUserByEmail,
      getUserByExternalId: mocked.getUserByExternalId,
    });
    mocked.zParse.mockResolvedValue({ body: {} });
    mocked.getUserByExternalId.mockResolvedValue(null);
    mocked.getUserByEmail.mockResolvedValue(null);
    mocked.findOne.mockResolvedValue(null);
    mocked.getPrimaryAuthProvider.mockResolvedValue('email');
    mocked.isAppError.mockReturnValue(false);
    mocked.recordSignup.mockResolvedValue({ appuser, created: true, snapshot });
    mocked.provisionHomeTenant.mockResolvedValue({ tenantKey: 99 });
    mocked.recordAnalyticsOutboxEvent.mockResolvedValue(undefined);
  });

  it('provisions a new signup with its own household and nothing else', async () => {
    const response = makeResponse();

    await authCallback(
      Object.assign(mockReq(), { authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId } } }),
      response,
    );

    expect(mocked.recordSignup).toHaveBeenCalledWith(expect.objectContaining({ email: appuser.emailAddress, externalUserId }));
    expect(mocked.provisionHomeTenant).toHaveBeenCalledWith(expect.anything(), appuser);
    expect(response.json).toHaveBeenCalledWith({ appuserKey: 42, method: 'email', outcome: 'signup' });
  });

  it('hands the consented landing source and referrer class to the signup record', async () => {
    mocked.zParse.mockResolvedValue({ body: { landingSource: 'toolMortgage', locale: 'pt', referrerClass: 'ai_assistant' } });

    await authCallback(
      Object.assign(mockReq(), { authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId } } }),
      makeResponse(),
    );

    expect(mocked.recordSignup).toHaveBeenCalledWith(expect.objectContaining({ landingSource: 'toolMortgage', referrerClass: 'ai_assistant' }));
  });

  describe('an app that asks before the account is created', () => {
    const ask = async () => {
      const response = makeResponse();
      await authCallback(
        Object.assign(mockReq(), { authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId } } }),
        response,
      );
      return response;
    };

    it('is told the account would be new, and nothing is created', async () => {
      mocked.zParse.mockResolvedValue({ body: { askBeforeCreating: true, inviteToken: 'invite-token', locale: 'en' } });
      mocked.validateInviteForEmail.mockResolvedValue({ householdInviteKey: 17, tenantKey: { tenantKey: 99 } });

      const response = await ask();

      expect(response.json).toHaveBeenCalledExactlyOnceWith({ method: 'email', outcome: 'new' });
      expect(mocked.recordSignup).not.toHaveBeenCalled();
      expect(mocked.consumeInvite).not.toHaveBeenCalled();
      expect(mocked.provisionHomeTenant).not.toHaveBeenCalled();
      expect(mocked.sendWelcomeEmailOnce).not.toHaveBeenCalled();
    });

    it.each([
      ['login', AppuserAccountType.REGULAR],
      ['demo', AppuserAccountType.DEMO],
    ])('signs in an account that exists, as any other callback does (%s)', async (outcome, accountType) => {
      mocked.zParse.mockResolvedValue({ body: { askBeforeCreating: true, locale: 'en' } });
      mocked.getUserByExternalId.mockResolvedValue({ ...appuser, accountType });

      const response = await ask();

      expect(response.json).toHaveBeenCalledExactlyOnceWith({ appuserKey: 42, method: 'email', outcome });
    });
  });

  it('queues one link per visitor id the new account brought, and nothing for a signup without one', async () => {
    const landingAlias = { alias: '019d5d0b-d629-73b4-a00a-901f7c2392e9', distinctId: externalUserId };
    const signupAlias = { alias: '019d5d0c-1a2b-7c3d-8e4f-5a6b7c8d9e0f', distinctId: externalUserId };
    const request = (send: ReturnType<typeof vi.fn>) => ({
      authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId } },
      enqueue: { send, sendAfter: vi.fn() },
    }) as unknown as Parameters<typeof authCallback>[0];
    mocked.zParse.mockResolvedValue({ body: { landingVisitorId: landingAlias.alias, locale: 'en', signupVisitorId: signupAlias.alias } });
    mocked.recordSignup.mockResolvedValue({ appuser, created: true, visitorAliases: [landingAlias, signupAlias] });
    const linked = vi.fn().mockResolvedValue('job');

    await authCallback(request(linked), makeResponse());

    expect(mocked.recordSignup).toHaveBeenCalledWith(expect.objectContaining({ landingVisitorId: landingAlias.alias, signupVisitorId: signupAlias.alias }));
    await vi.waitFor(() => { expect(linked).toHaveBeenCalledTimes(2); });
    expect(linked).toHaveBeenNthCalledWith(1, 'analytics.visitor-alias', landingAlias, expect.anything());
    expect(linked).toHaveBeenNthCalledWith(2, 'analytics.visitor-alias', signupAlias, expect.anything());

    mocked.recordSignup.mockResolvedValue({ appuser, created: true, visitorAliases: [] });
    const unlinked = vi.fn().mockResolvedValue('job');
    await authCallback(request(unlinked), makeResponse());
    expect(unlinked).not.toHaveBeenCalled();
  });

  describe('the welcome email', () => {
    const signUp = (response = makeResponse()) => authCallback(
      Object.assign(mockReq(), { authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId } } }),
      response,
    );

    it('goes to a new account', async () => {
      await signUp();

      expect(mocked.sendWelcomeEmailOnce).toHaveBeenCalledExactlyOnceWith(expect.anything(), appuser);
    });

    it('goes to a member who signed up through a household invite, once they have joined', async () => {
      const invite = { householdInviteKey: 17, tenantKey: { tenantKey: 99 } };
      mocked.zParse.mockResolvedValueOnce({ body: { inviteToken: 'invite-token', locale: 'en' } });
      mocked.validateInviteForEmail.mockResolvedValueOnce(invite);
      let joined = false;
      mocked.consumeInvite.mockImplementationOnce(() => {
        joined = true;
        return Promise.resolve(invite.tenantKey);
      });
      mocked.sendWelcomeEmailOnce.mockImplementationOnce(() => {
        expect(joined).toBe(true);
        return Promise.resolve('sent');
      });

      await signUp();

      expect(mocked.sendWelcomeEmailOnce).toHaveBeenCalledExactlyOnceWith(expect.anything(), appuser);
    });

    it('is not sent when an existing account signs in', async () => {
      mocked.getUserByExternalId.mockResolvedValueOnce(appuser);

      await signUp();

      expect(mocked.sendWelcomeEmailOnce).not.toHaveBeenCalled();
    });

    it('is not sent again by a callback that replays a sign-up', async () => {
      mocked.recordSignup.mockResolvedValue({ appuser, created: false });

      await signUp();

      expect(mocked.sendWelcomeEmailOnce).not.toHaveBeenCalled();
    });

    it('cannot fail the sign-up when the email provider fails', async () => {
      mocked.sendWelcomeEmailOnce.mockRejectedValueOnce(new Error('provider down'));
      mocked.sendSignupEmail.mockRejectedValueOnce(new Error('provider down'));
      const response = makeResponse();

      await signUp(response);

      expect(response.json).toHaveBeenCalledWith({ appuserKey: 42, method: 'email', outcome: 'signup' });
      await vi.waitFor(() => {
        expect(mocked.loggerError).toHaveBeenCalledWith(expect.objectContaining({ task: 'sendWelcomeEmail' }), expect.any(String));
      });
    });
  });

  describe('with admin groups set on the identity provider', () => {
    beforeEach(() => {
      vi.stubEnv('OIDC_ISSUER', 'https://id.example.com');
      vi.stubEnv('OIDC_CLIENT_ID', 'wondermoney');
      vi.stubEnv('OIDC_CLIENT_SECRET', 'secret');
      vi.stubEnv('OIDC_ADMIN_GROUPS', 'finance-admins');
    });

    it.each([[true, true], [false, false], [null, false], [undefined, false]])(
      'creates the app user as an admin only when the groups granted it (oidcAdmin=%s)',
      async (oidcAdmin, admin) => {
        await authCallback(
          Object.assign(mockReq(), { authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId, oidcAdmin } } }),
          makeResponse(),
        );

        expect(mocked.recordSignup).toHaveBeenCalledWith(expect.objectContaining({ admin }));
      },
    );
  });

  it.each([true, false, null, undefined])(
    'leaves admin to the first-account rule when no admin groups are set (oidcAdmin=%s)',
    async (oidcAdmin) => {
      vi.stubEnv('OIDC_ADMIN_GROUPS', '');
      await authCallback(
        Object.assign(mockReq(), { authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId, oidcAdmin } } }),
        makeResponse(),
      );

      expect(mocked.recordSignup).toHaveBeenCalledWith(expect.objectContaining({ admin: null }));
    },
  );

  it('reports provisioning failures separately after canonical signup commits', async () => {
    const provisioningError = new Error('tenant unavailable');
    provisioningError.name = externalUserId;
    mocked.provisionHomeTenant.mockRejectedValueOnce(provisioningError);

    const action = authCallback(
      Object.assign(mockReq(), { authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId } } }),
      makeResponse(),
    );

    await expect(action).rejects.toThrow('Post-signup provisioning failed');
    expect(mocked.recordSignup).toHaveBeenCalledOnce();
    expect(mocked.loggerError).toHaveBeenCalledWith(
      { appuserKey: 42, errorType: 'Error', stage: 'tenant' },
      'Auth callback provisioning failed after canonical signup',
    );
    const provisioningLog = mocked.loggerError.mock.calls.find(([, message]) =>
      message === 'Auth callback provisioning failed after canonical signup');
    expect(provisioningLog).not.toEqual(expect.arrayContaining([expect.objectContaining({ error: expect.anything() })]));
    expect(JSON.stringify(provisioningLog)).not.toContain(externalUserId);
    expect(JSON.stringify(provisioningLog)).not.toContain(provisioningError.message);
  });

  it('reports replay provisioning failures against the committed canonical signup', async () => {
    const provisioningError = new Error('replay provisioning unavailable');
    mocked.getUserByExternalId.mockResolvedValueOnce(appuser);
    mocked.findOne.mockResolvedValueOnce(snapshot);
    mocked.provisionHomeTenant.mockRejectedValueOnce(provisioningError);

    const action = authCallback(
      Object.assign(mockReq(), { authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId } } }),
      makeResponse(),
    );

    await expect(action).rejects.toThrow('Post-signup provisioning failed');
    expect(mocked.loggerError).toHaveBeenCalledWith(
      { appuserKey: 42, errorType: 'Error', stage: 'tenant' },
      'Auth callback provisioning failed after canonical signup',
    );
  });

  it('validates and consumes a household invite without provisioning a second tenant', async () => {
    const invite = { householdInviteKey: 17, tenantKey: { tenantKey: 99 } };
    mocked.zParse.mockResolvedValueOnce({ body: { inviteToken: 'invite-token', locale: 'en' } });
    mocked.validateInviteForEmail.mockResolvedValueOnce(invite);
    mocked.consumeInvite.mockResolvedValueOnce(invite.tenantKey);
    const response = makeResponse();

    await authCallback(Object.assign(mockReq(), { authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId } } }), response);

    expect(mocked.validateInviteForEmail).toHaveBeenCalledWith(expect.anything(), 'invite-token', appuser.emailAddress);
    expect(mocked.recordSignup).toHaveBeenCalledOnce();
    expect(mocked.consumeInvite).toHaveBeenCalledWith(expect.anything(), invite, appuser);
    expect(mocked.provisionHomeTenant).not.toHaveBeenCalled();
    expect(response.json).toHaveBeenCalledWith({ appuserKey: appuser.appuserKey, joinScope: expect.stringMatching(/^[a-f0-9]{64}$/), method: 'email', outcome: 'signup' });
  });

  it('propagates an invalid invite during signup before creating the account', async () => {
    const error = new BadRequestError('This invitation was sent to a different email address.');
    mocked.zParse.mockResolvedValueOnce({ body: { inviteToken: 'invite-token', locale: 'en' } });
    mocked.validateInviteForEmail.mockRejectedValueOnce(error);
    mocked.isAppError.mockReturnValueOnce(true);

    await expect(authCallback(
      Object.assign(mockReq(), { authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId } } }),
      makeResponse(),
    )).rejects.toBe(error);

    expect(error.status).toBe(400);
    expect(mocked.recordSignup).not.toHaveBeenCalled();
    expect(mocked.consumeInvite).not.toHaveBeenCalled();
  });

  it('reports a household that filled up during signup by its own code, not as a server error', async () => {
    const error = new ConflictError('This household is already full.', ERROR_CODE.HOUSEHOLD_FULL);
    mocked.zParse.mockResolvedValueOnce({ body: { inviteToken: 'invite-token', locale: 'en' } });
    mocked.validateInviteForEmail.mockResolvedValueOnce({ householdInviteKey: 17, tenantKey: { tenantKey: 99 } });
    mocked.consumeInvite.mockRejectedValueOnce(error);
    mocked.isAppError.mockReturnValue(true);

    await expect(authCallback(
      Object.assign(mockReq(), { authUser: { session: { id: 'session-signup' }, user: { email: appuser.emailAddress, id: externalUserId } } }),
      makeResponse(),
    )).rejects.toMatchObject({ code: ERROR_CODE.HOUSEHOLD_FULL, status: 409 });
    expect(mocked.provisionHomeTenant).not.toHaveBeenCalled();
  });
});
