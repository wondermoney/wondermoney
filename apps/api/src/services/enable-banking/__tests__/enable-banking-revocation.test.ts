import type { EntityManager } from '@mikro-orm/postgresql';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';

const provider = vi.hoisted(() => ({
  createClient: vi.fn(),
  decrypt: vi.fn(),
  deleteSession: vi.fn(),
}));
vi.mock('../enable-banking-client.service', () => ({ createEnableBankingClient: provider.createClient }));
vi.mock('../enable-banking-credential.service', () => ({ enableBankingCredentialService: { decryptForConnection: provider.decrypt } }));
vi.mock('@utils/logger', () => ({ default: { warn: vi.fn() } }));

import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { BadGatewayError, ForbiddenError, NotFoundError, UnauthorizedError } from '@utils/errors';

import { revokeDeletedEnableBankingSession, revokeDeletedEnableBankingSessions } from '../enable-banking-revocation';

function harness(overrides: Partial<EnableBankingConnection> = {}) {
  const connection = entityFixture(EnableBankingConnection, {
    deletedAt: new Date('2026-12-01T10:00:00Z'),
    enableBankingConnectionKey: 123,
    sessionId: 'session-123',
    ...overrides,
  });
  const em = { find: vi.fn().mockResolvedValue([connection]), nativeUpdate: vi.fn().mockResolvedValue(1) };
  return { connection, em, manager: em as unknown as EntityManager };
}

describe('revoking removed Enable Banking connections', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    provider.decrypt.mockReturnValue({ applicationId: 'original-application', privateKeyPem: 'original-key' });
    provider.createClient.mockReturnValue({ deleteSession: provider.deleteSession });
    provider.deleteSession.mockResolvedValue(undefined);
  });

  it('uses the connection’s original credential and clears its session only after provider deletion', async () => {
    const h = harness();
    provider.deleteSession.mockImplementationOnce(() => {
      expect(h.connection.sessionId).toBe('session-123');
      expect(h.em.nativeUpdate).not.toHaveBeenCalled();
      return Promise.resolve();
    });

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('ended');

    expect(provider.decrypt).toHaveBeenCalledWith(h.connection);
    expect(provider.createClient).toHaveBeenCalledWith({ applicationId: 'original-application', privateKeyPem: 'original-key' });
    expect(provider.deleteSession).toHaveBeenCalledWith('session-123');
    expect(h.connection.sessionId).toBeUndefined();
  });

  it.each([new BadGatewayError('unavailable'), new UnauthorizedError('wrong key')])('keeps a failed deletion pending for the next sweep', async (error) => {
    const h = harness();
    provider.deleteSession.mockRejectedValueOnce(error);

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('pending');
    expect(h.connection.sessionId).toBe('session-123');

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('ended');
    expect(h.connection.sessionId).toBeUndefined();
  });

  it('treats a provider session that is already absent as successfully revoked', async () => {
    const h = harness();
    provider.deleteSession.mockRejectedValueOnce(new NotFoundError('already gone'));

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('ended');
    expect(h.connection.sessionId).toBeUndefined();
  });

  it('never revokes a live connection, even if a caller passes it to the cleanup', async () => {
    const h = harness({ deletedAt: undefined });

    await revokeDeletedEnableBankingSession(h.manager, h.connection);

    expect(provider.deleteSession).not.toHaveBeenCalled();
    expect(h.em.nativeUpdate).not.toHaveBeenCalled();
    expect(h.connection.sessionId).toBe('session-123');
  });

  it('does not mistake an application-authentication 404 for an absent session', async () => {
    const h = harness();
    provider.deleteSession.mockRejectedValueOnce(Object.assign(new NotFoundError('wrong application'), { enableBankingError: { code: 'UNAUTHORIZED_ACCESS', status: 404 } }));

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('pending');

    expect(h.connection.sessionId).toBe('session-123');
  });

  it('needs no provider call for a removed connection without a session', async () => {
    const h = harness({ sessionId: undefined });

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('ended');

    expect(provider.deleteSession).not.toHaveBeenCalled();
  });

  it('keeps a session pending when its original key is unavailable', async () => {
    const h = harness();
    provider.decrypt.mockImplementationOnce(() => { throw new Error('key unavailable'); });

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('pending');

    expect(provider.deleteSession).not.toHaveBeenCalled();
    expect(h.connection.sessionId).toBe('session-123');
  });

  it('does not substitute an instance key for a BYOK key erased under the retention policy', async () => {
    const h = harness({ bankConnectionKey: { credentialReference: '456' } as EnableBankingConnection['bankConnectionKey'], enableBankingCredentialKey: null });

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('blocked');

    expect(provider.decrypt).not.toHaveBeenCalled();
    expect(h.connection.sessionId).toBe('session-123');
  });

  it.each(['CLOSED_SESSION', 'EXPIRED_SESSION', 'REVOKED_SESSION', 'SESSION_DOES_NOT_EXIST'])('has nothing left to end when the provider answers %s', async (code) => {
    const h = harness();
    provider.deleteSession.mockRejectedValueOnce(Object.assign(new UnauthorizedError('over'), { enableBankingError: { code, status: 401 } }));

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('ended');
    expect(h.connection.sessionId).toBeUndefined();
  });

  it('keeps retrying a session whose status the provider does not say', async () => {
    const h = harness();
    provider.deleteSession.mockRejectedValueOnce(Object.assign(new UnauthorizedError('status'), { enableBankingError: { code: 'WRONG_SESSION_STATUS', status: 401 } }));

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('pending');
    expect(h.connection.sessionId).toBe('session-123');
  });

  it('reports a session only the person can end when their application is no longer active', async () => {
    const h = harness({ accessValidUntil: new Date(Date.now() + 86_400_000) });
    provider.deleteSession.mockRejectedValueOnce(Object.assign(new ForbiddenError('refused'), { enableBankingError: { message: 'Application is not active', status: 403 } }));

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('blocked');
    expect(h.connection.sessionId).toBe('session-123');
  });

  it('stops at the end date of the consent without asking the provider', async () => {
    const h = harness({ accessValidUntil: new Date(Date.now() - 1000) });

    await expect(revokeDeletedEnableBankingSession(h.manager, h.connection)).resolves.toBe('ended');
    expect(provider.deleteSession).not.toHaveBeenCalled();
    expect(h.connection.sessionId).toBeUndefined();
  });

  it('continues the sweep after a failed revocation and retries only what is still pending', async () => {
    const h = harness();
    const second = harness({ enableBankingConnectionKey: 124, sessionId: 'session-124' }).connection;
    h.em.find.mockResolvedValue([h.connection, second]);
    provider.deleteSession.mockRejectedValueOnce(new BadGatewayError('unavailable'));

    await expect(revokeDeletedEnableBankingSessions(h.manager)).resolves.toEqual({ pending: 1, revoked: 1 });
    expect(h.connection.sessionId).toBe('session-123');
    expect(second.sessionId).toBeUndefined();
  });
});
