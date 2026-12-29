import { beforeEach, describe, expect, it, vi } from 'vitest';

const em = vi.hoisted(() => ({
  find: vi.fn().mockResolvedValue([]),
  findOne: vi.fn(),
  findOneOrFail: vi.fn().mockResolvedValue({}),
  flush: vi.fn().mockResolvedValue(undefined),
  getConnection: () => ({ execute: () => Promise.resolve([]) }),
  getTransactionContext: () => undefined,
  isInTransaction: () => true,
  nativeDelete: vi.fn().mockResolvedValue(0),
  nativeUpdate: vi.fn().mockResolvedValue(1),
  persist: vi.fn().mockReturnThis(),
  transactional: (work: (tx: unknown) => unknown): unknown => work(em),
}));

vi.mock('@app/app', () => ({ DI: { em } }));
vi.mock('@app/validators/banking', () => ({ bankConnectionCallbackRequestSchema: {}, bankListByCountryRequestSchema: {}, startBankConnectionRequestSchema: {}, unlinkRequisitionRequestSchema: {} }));
const provider = vi.hoisted(() => ({ decrypt: vi.fn(), deleteSession: vi.fn() }));
vi.mock('@service/enable-banking/enable-banking-client.service', () => ({ createEnableBankingClient: () => ({ deleteSession: provider.deleteSession }) }));
vi.mock('@service/enable-banking/enable-banking-credential.service', () => ({
  enableBankingCredentialService: { decryptForConnection: provider.decrypt },
}));
vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

const zParse = vi.hoisted(() => vi.fn());
vi.mock('@app/validators/parser', () => ({ zParse }));

import { mockRes } from '../../__tests__/__helpers__/mock-request';
import { unlinkRequisition } from '../banking';

describe('unlinkRequisition (Enable Banking connection)', () => {
  beforeEach(() => {
    em.findOne.mockReset();
    em.flush.mockReset();
    em.flush.mockResolvedValue(undefined);
    em.persist.mockReset();
    em.persist.mockReturnThis();
    em.nativeUpdate.mockReset().mockResolvedValue(1);
    provider.deleteSession.mockReset().mockResolvedValue(undefined);
    provider.decrypt.mockReset().mockReturnValue({ applicationId: 'original-application', privateKeyPem: 'test-key' });
    zParse.mockReset();
    zParse.mockResolvedValue({ params: { requisitionId: 'req-123' }, query: {} });
  });

  const createReq = () => ({ tenant: { tenantKey: 113 }, user: { appuserKey: 42 } });

  it('returns not found when the connection never belonged to this user', async () => {
    em.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const req = createReq();
    const next = vi.fn();
    const sendStatus = vi.fn();
    const res = mockRes({ sendStatus });

    await unlinkRequisition(req as unknown as Parameters<typeof unlinkRequisition>[0], res, next);

    expect(em.findOne).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      {
        appuserKey: req.user,
        deletedAt: undefined,
        enableBankingConnectionKey: 'req-123',
        tenantKey: req.tenant,
      },
      { populate: ['bankConnectionKey', 'enableBankingCredentialKey'] },
    );
    expect(em.findOne).toHaveBeenNthCalledWith(2, expect.anything(), {
      appuserKey: req.user,
      enableBankingConnectionKey: 'req-123',
      tenantKey: req.tenant,
    }, { populate: ['bankConnectionKey', 'enableBankingCredentialKey'] });
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('req-123'), name: 'NotFoundError', status: 404 }));
    expect(em.persist).not.toHaveBeenCalled();
    expect(sendStatus).not.toHaveBeenCalled();
    expect(provider.deleteSession).not.toHaveBeenCalled();
  });

  it('is idempotent when the connection was already unlinked (double-delete/race)', async () => {
    em.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({ deletedAt: new Date() });
    const req = createReq();
    const next = vi.fn();
    const sendStatus = vi.fn();
    const res = mockRes({ sendStatus });

    await unlinkRequisition(req as unknown as Parameters<typeof unlinkRequisition>[0], res, next);

    expect(sendStatus).toHaveBeenCalledWith(200);
    expect(next).not.toHaveBeenCalled();
    expect(em.persist).not.toHaveBeenCalled();
  });

  it('soft-deletes both the EnableBankingConnection and its paired BankConnection', async () => {
    const bankConnection = { deletedAt: undefined as Date | undefined };
    const connection = { bankConnectionKey: bankConnection, deletedAt: undefined as Date | undefined };
    em.findOne.mockResolvedValueOnce(connection);
    const req = createReq();
    const next = vi.fn();
    const sendStatus = vi.fn();
    const res = mockRes({ sendStatus });

    await unlinkRequisition(req as unknown as Parameters<typeof unlinkRequisition>[0], res, next);

    expect(em.findOne).toHaveBeenCalledWith(
      expect.anything(),
      {
        appuserKey: req.user,
        deletedAt: undefined,
        enableBankingConnectionKey: 'req-123',
        tenantKey: req.tenant,
      },
      { populate: ['bankConnectionKey', 'enableBankingCredentialKey'] },
    );
    expect(connection.deletedAt).toBeInstanceOf(Date);
    expect(bankConnection.deletedAt).toEqual(connection.deletedAt);
    expect(em.persist).toHaveBeenCalledWith(bankConnection);
    expect(em.persist).toHaveBeenCalledWith(connection);
    expect(sendStatus).toHaveBeenCalledWith(200);
    expect(next).not.toHaveBeenCalled();
  });

  it('propagates persist failures', async () => {
    const connection = { deletedAt: undefined };
    em.findOne.mockResolvedValueOnce(connection);
    em.flush.mockRejectedValueOnce(new Error('persist failed'));
    const req = createReq();
    const next = vi.fn();
    const sendStatus = vi.fn();
    const res = mockRes({ sendStatus });

    await expect(unlinkRequisition(req as unknown as Parameters<typeof unlinkRequisition>[0], res, next)).rejects.toThrow('persist failed');

    expect(sendStatus).not.toHaveBeenCalled();
  });

  it('stops local sync before revoking the provider session', async () => {
    const bankConnection = { deletedAt: undefined as Date | undefined };
    const connection = { bankConnectionKey: bankConnection, deletedAt: undefined as Date | undefined, enableBankingConnectionKey: 123, sessionId: 'session-123' as string | undefined };
    em.findOne.mockResolvedValueOnce(connection);
    provider.deleteSession.mockImplementationOnce(() => {
      expect(connection.deletedAt).toBeInstanceOf(Date);
      expect(bankConnection.deletedAt).toEqual(connection.deletedAt);
      expect(em.flush).toHaveBeenCalled();
      return Promise.resolve();
    });
    const sendStatus = vi.fn();
    const res = mockRes({ sendStatus });

    await unlinkRequisition(createReq() as unknown as Parameters<typeof unlinkRequisition>[0], res, vi.fn());

    expect(connection.sessionId).toBeUndefined();
    expect(sendStatus).toHaveBeenCalledWith(200);
  });

  it('keeps local sync stopped when the provider is down, and retries the removed session on another disconnect', async () => {
    const connection = { deletedAt: undefined as Date | undefined, enableBankingConnectionKey: 123, sessionId: 'session-123' as string | undefined };
    em.findOne.mockResolvedValueOnce(connection);
    provider.deleteSession.mockRejectedValueOnce(new Error('provider unavailable'));
    const req = createReq() as unknown as Parameters<typeof unlinkRequisition>[0];

    await unlinkRequisition(req, mockRes(), vi.fn());
    expect(connection.deletedAt).toBeInstanceOf(Date);
    expect(connection.sessionId).toBe('session-123');

    em.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(connection);
    await unlinkRequisition(req, mockRes(), vi.fn());
    expect(connection.sessionId).toBeUndefined();
  });

  it.each([
    ['only the person can end the consent', { message: 'Application is not active', status: 403 }, true],
    ['a later try may still end it', { status: 503 }, false],
  ])('answers a client that asks whether the consent may stay open when %s', async (_case, enableBankingError, consentMayRemainOpen) => {
    zParse.mockResolvedValue({ params: { requisitionId: 'req-123' }, query: { reportConsent: 'true' } });
    em.findOne.mockResolvedValueOnce({ deletedAt: undefined, enableBankingConnectionKey: 123, sessionId: 'session-123' });
    provider.deleteSession.mockRejectedValueOnce(Object.assign(new Error('refused'), { enableBankingError }));
    const json = vi.fn();

    await unlinkRequisition(createReq() as unknown as Parameters<typeof unlinkRequisition>[0], mockRes({ json }), vi.fn());

    expect(json).toHaveBeenCalledWith({ consentMayRemainOpen });
  });

  it('fails closed when the request is missing a resolved tenant', async () => {
    const req = { user: { appuserKey: 42 } };
    const next = vi.fn();
    const sendStatus = vi.fn();
    const res = mockRes({ sendStatus });

    await expect(unlinkRequisition(req as unknown as Parameters<typeof unlinkRequisition>[0], res, next)).rejects.toThrow(/tenant is required/i);
    expect(em.findOne).not.toHaveBeenCalled();
  });
});
