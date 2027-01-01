import { beforeEach, describe, expect, it, vi } from 'vitest';

const resolveForNewLink = vi.hoisted(() => vi.fn());
const createEnableBankingClient = vi.hoisted(() => vi.fn());
const listInstitutions = vi.hoisted(() => vi.fn());

vi.mock('@service/enable-banking/enable-banking-client.service', () => ({ createEnableBankingClient }));
vi.mock('@service/enable-banking/enable-banking-credential.service', () => ({
  enableBankingCredentialService: { resolveForNewLink },
}));

import { markEnableBankingCallFailure } from '@service/enable-banking/enable-banking-error';
import { encodeEnableBankingInstitutionId } from '@utils/enable-banking-institution-id';
import { BadGatewayError, BadRequestError, ERROR_CODE, ForbiddenError, NotFoundError, UnauthorizedError } from '@utils/errors';

import { mockRes } from '../../__tests__/__helpers__/mock-request';
import { getBankList } from '../banking';

const createReq = (country?: string) => ({ query: { country }, user: { appuserKey: 1 } });
const createRes = () => {
  const json = vi.fn();
  return { json, res: mockRes({ json }) };
};

describe('getBankList (Enable Banking)', () => {
  beforeEach(() => {
    resolveForNewLink.mockReset();
    createEnableBankingClient.mockReset();
    listInstitutions.mockReset();
    createEnableBankingClient.mockReturnValue({ listInstitutions });
  });

  it('throws a typed 400 when the user has no Enable Banking credential configured', async () => {
    resolveForNewLink.mockResolvedValueOnce(null);
    const res = createRes();

    const error = await getBankList(createReq('PT') as unknown as Parameters<typeof getBankList>[0], res.res).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestError);
    expect((error as BadRequestError).status).toBe(400);
    expect(createEnableBankingClient).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it('maps institutions to a stable synthesized id and the same name/logo/country field names', async () => {
    resolveForNewLink.mockResolvedValueOnce({ credential: { applicationId: 'app-1', privateKeyPem: 'pem' }, entity: null, source: 'instance' });
    listInstitutions.mockResolvedValueOnce([
      { country: 'PT', logo: 'https://logo/a', maximum_consent_validity: 15_552_000, name: 'Bank A' },
      { country: 'PT', name: 'Bank B' },
    ]);
    const res = createRes();

    await getBankList(createReq('PT') as unknown as Parameters<typeof getBankList>[0], res.res);

    expect(createEnableBankingClient).toHaveBeenCalledWith({ applicationId: 'app-1', privateKeyPem: 'pem' });
    expect(listInstitutions).toHaveBeenCalledWith({ country: 'PT' });
    expect(res.json).toHaveBeenCalledWith([
      { country: 'PT', id: encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank A' }), logo: 'https://logo/a', name: 'Bank A' },
      { country: 'PT', id: encodeEnableBankingInstitutionId({ country: 'PT', name: 'Bank B' }), logo: '', name: 'Bank B' },
    ]);
  });

  it('produces different ids for institutions that share a name in different countries', async () => {
    resolveForNewLink.mockResolvedValueOnce({ credential: { applicationId: 'app-1', privateKeyPem: 'pem' }, entity: null, source: 'instance' });
    listInstitutions.mockResolvedValueOnce([
      { country: 'PT', name: 'Revolut' },
      { country: 'ES', name: 'Revolut' },
    ]);
    const res = createRes();

    await getBankList(createReq() as unknown as Parameters<typeof getBankList>[0], res.res);

    const payload = res.json.mock.calls[0]![0] as { id: string }[];
    expect(payload[0]!.id).not.toBe(payload[1]!.id);
  });

  it('answers 400 enable_banking_application_not_activated when Enable Banking says the application is not active', async () => {
    resolveForNewLink.mockResolvedValueOnce({ credential: { applicationId: 'app-1', privateKeyPem: 'pem' }, entity: null, source: 'user' });
    const refused = Object.assign(new ForbiddenError('Enable Banking rejected the request as forbidden'), { enableBankingError: { message: 'Application is not active', status: 403 } });
    listInstitutions.mockRejectedValueOnce(markEnableBankingCallFailure(refused));
    const res = createRes();

    const error = await getBankList(createReq('PT') as unknown as Parameters<typeof getBankList>[0], res.res).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestError);
    expect(error).toMatchObject({ code: ERROR_CODE.ENABLE_BANKING_APPLICATION_NOT_ACTIVATED, status: 400 });
  });

  // Nothing but the key signs this call. As a 401 the web app counted it towards a lost session, and
  // signed the person out after two.
  it.each<[string, object, Error]>([
    ['the key does not match the application', { message: 'Wrong signature', status: 401 }, new UnauthorizedError('refused')],
    ['a 401 gives no reason', { status: 401 }, new UnauthorizedError('refused')],
    ['the application does not exist', { message: 'Application does not exist', status: 403 }, new ForbiddenError('refused')],
    // The codes the key setup reads the same way.
    ['it answers UNAUTHORIZED_ACCESS on a 401', { code: 'UNAUTHORIZED_ACCESS', status: 401 }, new UnauthorizedError('refused')],
    ['it answers UNAUTHORIZED_ACCESS on a 404', { code: 'UNAUTHORIZED_ACCESS', status: 404 }, new NotFoundError('refused')],
    ['it answers WRONG_CREDENTIALS_PROVIDED on a 403', { code: 'WRONG_CREDENTIALS_PROVIDED', status: 403 }, new ForbiddenError('refused')],
  ])('answers 400 enable_banking_credential_refused, in our own words, when %s', async (_case, enableBankingError, refused) => {
    resolveForNewLink.mockResolvedValueOnce({ credential: { applicationId: 'app-1', privateKeyPem: 'pem' }, entity: null, source: 'user' });
    listInstitutions.mockRejectedValueOnce(markEnableBankingCallFailure(Object.assign(refused, { enableBankingError })));

    const error = await getBankList(createReq('PT') as unknown as Parameters<typeof getBankList>[0], createRes().res).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestError);
    expect(error).toMatchObject({ code: ERROR_CODE.ENABLE_BANKING_CREDENTIAL_REFUSED, status: 400 });
    expect((error as Error).message).not.toMatch(/app-1|pem|signature|does not exist/iu);
  });

  // The bank answered, so Enable Banking took the key: nobody is told to replace one that works.
  it.each(['ASPSP_ERROR', 'ASPSP_PSU_ACTION_REQUIRED'])('does not blame the key when a 401 carries the answer of the bank (%s)', async (code) => {
    resolveForNewLink.mockResolvedValueOnce({ credential: { applicationId: 'app-1', privateKeyPem: 'pem' }, entity: null, source: 'user' });
    listInstitutions.mockRejectedValueOnce(markEnableBankingCallFailure(Object.assign(new UnauthorizedError('refused'), { enableBankingError: { code, status: 401 } })));

    const error = await getBankList(createReq('PT') as unknown as Parameters<typeof getBankList>[0], createRes().res).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestError);
    expect(error).toMatchObject({ code: ERROR_CODE.BAD_REQUEST, status: 400 });
  });

  it('maps a typed provider failure to the HTTP error the handler speaks', async () => {
    resolveForNewLink.mockResolvedValueOnce({ credential: { applicationId: 'app-1', privateKeyPem: 'pem' }, entity: null, source: 'instance' });
    const providerError = new BadGatewayError('Enable Banking is temporarily unavailable');
    listInstitutions.mockRejectedValueOnce(providerError);
    const res = createRes();

    const error = await getBankList(createReq('PT') as unknown as Parameters<typeof getBankList>[0], res.res).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadGatewayError);
    expect((error as BadGatewayError).status).toBe(502);
    expect(res.json).not.toHaveBeenCalled();
  });
});
