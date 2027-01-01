import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createConnection = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const em = vi.hoisted(() => ({ count: vi.fn(), find: vi.fn(), findOne: vi.fn(), findOneOrFail: vi.fn(), getReference: vi.fn((_entity: unknown, id: number) => ({ id })), getRepository: vi.fn(() => ({ createConnection })), upsert: vi.fn() }));
const resolveForNewLink = vi.hoisted(() => vi.fn());
const createEnableBankingClient = vi.hoisted(() => vi.fn());
const listInstitutions = vi.hoisted(() => vi.fn());
const startAuthorization = vi.hoisted(() => vi.fn());

vi.mock('@app/app', () => ({ DI: { em } }));
vi.mock('@app/database/di', () => ({ DI: { em } }));
vi.mock('@service/enable-banking/enable-banking-client.service', () => ({ createEnableBankingClient }));
vi.mock('@service/enable-banking/enable-banking-credential.service', () => ({
  enableBankingCredentialService: { resolveForNewLink },
}));

import { HouseholdRole } from '@entity/AppuserTenant';
import { markEnableBankingCallFailure } from '@service/enable-banking/enable-banking-error';
import { ENABLE_BANKING_CALLBACK_URL } from '@utils/constants';
import { encodeEnableBankingInstitutionId } from '@utils/enable-banking-institution-id';
import { BadGatewayError, BadRequestError, ERROR_CODE, ForbiddenError, InternalServerError, NotFoundError, UnauthorizedError } from '@utils/errors';

import { mockReq, mockRes } from '../../__tests__/__helpers__/mock-request';
import { startBankConnection } from '../banking';

const credentialEntity = { enableBankingCredentialKey: 7 };
const decryptedCredential = { applicationId: 'app-1', privateKeyPem: 'pem' };

const createReq = (bankId: string, tenant: null | { tenantKey: number } = { tenantKey: 113 }, query: Record<string, string> = {}, householdRole: HouseholdRole | null = HouseholdRole.MEMBER) =>
  Object.assign(mockReq({ params: { bankId }, query }), {
    householdRole: householdRole ?? undefined,
    tenant: tenant ?? undefined,
    user: { appuserKey: 1, externalUserId: '6b1d5f0e-8f4a-4c55-9d2e-3a7b9c0d1e2f' },
  });
const createRes = () => mockRes();

describe('startBankConnection (Enable Banking)', () => {
  beforeEach(() => {
    createConnection.mockReset().mockResolvedValue(undefined);
    em.getRepository.mockReset().mockReturnValue({ createConnection });
    em.find.mockReset().mockResolvedValue([]);
    em.count.mockReset().mockResolvedValue(0);
    em.findOne.mockReset().mockResolvedValue({ tenantKey: 113 });
    em.findOneOrFail.mockReset().mockResolvedValue({ appuserKey: 1 });
    resolveForNewLink.mockReset().mockResolvedValue({ credential: decryptedCredential, entity: credentialEntity, source: 'user' });
    createEnableBankingClient.mockReset().mockReturnValue({ listInstitutions, startAuthorization });
    listInstitutions.mockReset();
    startAuthorization.mockReset().mockResolvedValue({ authorizationId: 'auth-1', psuIdHash: 'hash', url: 'https://bank.example/consent' });
    em.upsert.mockReset().mockResolvedValue({});
  });

  it('fails closed when the request is missing a resolved tenant', async () => {
    const bankId = encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank A' });
    const res = createRes();

    const error = await startBankConnection(createReq(bankId, null), res).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(InternalServerError);
    expect(resolveForNewLink).not.toHaveBeenCalled();
  });

  // Linking a bank adds shared accounts to the household, whatever HTTP method reaches it.
  it.each([HouseholdRole.VIEWER, null])('refuses a %s role with 403 household_read_only before resolving a credential', async (role) => {
    const bankId = encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank A' });
    const res = createRes();

    const error = await startBankConnection(createReq(bankId, undefined, {}, role), res).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error).toMatchObject({ code: ERROR_CODE.HOUSEHOLD_READ_ONLY });
    expect(resolveForNewLink).not.toHaveBeenCalled();
    expect(createConnection).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it('rejects a malformed institution id', async () => {
    const res = createRes();

    const error = await startBankConnection(createReq('not-a-valid-id'), res).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestError);
    expect(resolveForNewLink).not.toHaveBeenCalled();
  });

  it('throws a typed 400 when the user has no Enable Banking credential configured', async () => {
    resolveForNewLink.mockResolvedValueOnce(null);
    const bankId = encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank A' });
    const res = createRes();

    const error = await startBankConnection(createReq(bankId), res).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestError);
    expect(createEnableBankingClient).not.toHaveBeenCalled();
  });

  it('404s when the institution is no longer present in a fresh listing', async () => {
    listInstitutions.mockResolvedValueOnce([{ country: 'PT', maximum_consent_validity: 1000, name: 'A Different Bank' }]);
    const bankId = encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank A' });
    const res = createRes();

    const error = await startBankConnection(createReq(bankId), res).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundError);
    expect(startAuthorization).not.toHaveBeenCalled();
  });

  it('500s when the matched institution has no maximum_consent_validity', async () => {
    listInstitutions.mockResolvedValueOnce([{ country: 'PT', name: 'Bank A' }]);
    const bankId = encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank A' });
    const res = createRes();

    const error = await startBankConnection(createReq(bankId), res).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(InternalServerError);
    expect(startAuthorization).not.toHaveBeenCalled();
  });

  it('resolves maximum_consent_validity per-institution — picks the matched bank, not the first in the list', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-01T00:00:00.000Z'));
    listInstitutions.mockResolvedValueOnce([
      { country: 'PT', maximum_consent_validity: 7_776_000, name: 'Bank A' }, // 90 days
      { country: 'PT', maximum_consent_validity: 15_552_000, name: 'Bank B' }, // 180 days
    ]);
    const bankId = encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank B' });
    const res = createRes();

    await startBankConnection(createReq(bankId), res);

    const expectedValidUntil = new Date(Date.parse('2027-01-01T00:00:00.000Z') + 15_552_000 * 1000).toISOString();
    expect(startAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({ aspsp: { country: 'PT', name: 'Bank B' }, validUntil: expectedValidUntil }),
    );
    expect(createConnection).toHaveBeenCalledWith(
      expect.objectContaining({ appuserKey: 1 }),
      expect.objectContaining({ tenantKey: 113 }),
      credentialEntity,
      expect.any(String),
      'Bank B',
      'PT',
      15_552_000,
      null,
      null,
    );
    vi.useRealTimers();
  });

  it('persists a created-status connection with the redirect URL registered for this app, and returns the provider redirect url', async () => {
    listInstitutions.mockResolvedValueOnce([{ country: 'PT', maximum_consent_validity: 7_776_000, name: 'Bank A' }]);
    const bankId = encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank A' });
    const res = createRes();

    await startBankConnection(createReq(bankId), res);

    expect(startAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({ psuType: 'personal', redirectUrl: ENABLE_BANKING_CALLBACK_URL }),
    );
    expect(createConnection).toHaveBeenCalledWith(
      expect.objectContaining({ appuserKey: 1 }),
      expect.objectContaining({ tenantKey: 113 }),
      credentialEntity,
      expect.any(String),
      'Bank A',
      'PT',
      7_776_000,
      null,
      null,
    );
    expect(res.json).toHaveBeenCalledWith({ redirectUrl: 'https://bank.example/consent' });
  });

  describe('analytics', () => {
    const bankId = encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank A' });
    const outboxEvents = () => em.upsert.mock.calls.map(([, row]) => row as { eventName: string; properties: Record<string, unknown> });

    beforeEach(() => {
      vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
      listInstitutions.mockResolvedValue([{ country: 'PT', maximum_consent_validity: 7_776_000, name: 'Bank A' }]);
    });
    afterEach(() => { vi.unstubAllEnvs(); });

    it('records a connection the provider refused to start, which no client can see', async () => {
      // What the client throws when Enable Banking is down: a failed call, not our own error.
      startAuthorization.mockRejectedValueOnce(markEnableBankingCallFailure(new BadGatewayError('Enable Banking is temporarily unavailable')));

      await expect(startBankConnection(createReq(bankId), createRes())).rejects.toBeDefined();

      expect(outboxEvents()).toEqual([
        expect.objectContaining({
          eventName: 'bank_connection_failed',
          properties: expect.objectContaining({ platform: 'web', provider: 'enable_banking', reason: 'provider_unavailable', step: 'start' }),
        }),
      ]);
    });

    // The provider's account-gone error carries 410 for the sync path; a request path answers 400,
    // as for any request Enable Banking refused.
    it('answers 400 when Enable Banking says an account is not accessible', async () => {
      startAuthorization.mockRejectedValueOnce(markEnableBankingCallFailure(Object.assign(new BadRequestError('Enable Banking rejected the request'), { enableBankingError: { code: 'ASPSP_ACCOUNT_NOT_ACCESSIBLE', status: 400 } })));

      const error = await startBankConnection(createReq(bankId), createRes()).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestError);
      expect(error).toMatchObject({ status: 400 });
    });

    // A household whose Enable Banking application is not active is told so, with the code the key
    // setup already uses, instead of a generic 400.
    it.each([
      ['answers that the application is not active', { message: 'Application is not active', status: 403 }],
      ['has no linked account (NO_ACCOUNTS_ADDED)', { code: 'NO_ACCOUNTS_ADDED', message: 'No allowed accounts added to the application', status: 403 }],
    ])('answers 400 enable_banking_application_not_activated when Enable Banking %s, and records it', async (_case, enableBankingError) => {
      startAuthorization.mockRejectedValueOnce(markEnableBankingCallFailure(Object.assign(new ForbiddenError('Enable Banking rejected the request as forbidden'), { enableBankingError })));

      const error = await startBankConnection(createReq(bankId), createRes()).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestError);
      expect(error).toMatchObject({ code: ERROR_CODE.ENABLE_BANKING_APPLICATION_NOT_ACTIVATED, status: 400 });
      expect(outboxEvents()).toEqual([
        expect.objectContaining({ eventName: 'bank_connection_failed', properties: expect.objectContaining({ reason: 'provider_application_inactive', step: 'start' }) }),
      ]);
    });

    it.each([
      ['bank list', listInstitutions, { message: 'Wrong signature', status: 401 }],
      ['authorization', startAuthorization, { message: 'Wrong signature', status: 401 }],
      ['authorization', startAuthorization, { code: 'WRONG_CREDENTIALS_PROVIDED', status: 401 }],
    ])('answers 400 enable_banking_credential_refused when the %s call refuses the key, and records it', async (_call, call, enableBankingError) => {
      call.mockReset().mockRejectedValueOnce(markEnableBankingCallFailure(Object.assign(new UnauthorizedError('refused'), { enableBankingError })));

      const error = await startBankConnection(createReq(bankId), createRes()).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestError);
      expect(error).toMatchObject({ code: ERROR_CODE.ENABLE_BANKING_CREDENTIAL_REFUSED, status: 400 });
      expect(createConnection).not.toHaveBeenCalled();
      expect(outboxEvents()).toEqual([
        expect.objectContaining({ eventName: 'bank_connection_failed', properties: expect.objectContaining({ reason: 'authentication', step: 'start' }) }),
      ]);
    });

    it('records nothing for its own refusal of the request: a bank that is not listed is not a bank failing', async () => {
      listInstitutions.mockResolvedValueOnce([{ country: 'PT', maximum_consent_validity: 1000, name: 'A Different Bank' }]);

      await expect(startBankConnection(createReq(bankId), createRes())).rejects.toBeInstanceOf(NotFoundError);

      expect(outboxEvents()).toEqual([]);
    });

    it('records nothing when the connection starts: the client sends bank_connection_started', async () => {
      await startBankConnection(createReq(bankId), createRes());

      expect(outboxEvents()).toEqual([]);
    });
  });

  it('generates a fresh, unique state per call', async () => {
    listInstitutions.mockResolvedValue([{ country: 'PT', maximum_consent_validity: 7_776_000, name: 'Bank A' }]);
    const bankId = encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank A' });

    await startBankConnection(createReq(bankId), createRes());
    await startBankConnection(createReq(bankId), createRes());

    const [firstState] = startAuthorization.mock.calls[0] as [{ state: string }];
    const [secondState] = startAuthorization.mock.calls[1] as [{ state: string }];
    expect(firstState.state).not.toBe(secondState.state);
  });

  describe('which client the callback returns to', () => {
    const bankId = encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank A' });
    const storedReturnTo = (): unknown => createConnection.mock.calls[0]?.[7];

    beforeEach(() => {
      listInstitutions.mockResolvedValue([{ country: 'PT', maximum_consent_validity: 7_776_000, name: 'Bank A' }]);
    });

    it('stores mobile for a connection the mobile app starts', async () => {
      await startBankConnection(createReq(bankId, undefined, { returnTo: 'mobile' }), createRes());
      expect(storedReturnTo()).toBe('mobile');
    });

    it('stores nothing (the web app) when no client is named, as older mobile builds do', async () => {
      await startBankConnection(createReq(bankId, undefined, { redirectPage: 'accounts' }), createRes());
      expect(storedReturnTo()).toBeNull();
    });

    it('treats an unknown client as the web app', async () => {
      await startBankConnection(createReq(bankId, undefined, { returnTo: 'https://evil.example' }), createRes());
      expect(storedReturnTo()).toBeNull();
    });
  });
});
