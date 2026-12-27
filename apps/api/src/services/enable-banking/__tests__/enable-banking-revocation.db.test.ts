import { beforeEach, describe, expect, it, vi } from 'vitest';

const provider = vi.hoisted(() => ({ deleteSession: vi.fn<(sessionId: string) => Promise<void>>() }));
vi.mock('../enable-banking-client.service', () => ({ createEnableBankingClient: () => ({ deleteSession: provider.deleteSession }) }));
vi.mock('../enable-banking-credential.service', () => ({ enableBankingCredentialService: { decryptForConnection: () => ({ applicationId: 'test-application', privateKeyPem: 'test-key' }) } }));
vi.mock('@utils/logger', () => ({ default: { warn: vi.fn() } }));

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { BankConnection } from '@entity/BankConnection';
import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { BadGatewayError } from '@utils/errors';

import { revokeDeletedEnableBankingSessions } from '../enable-banking-revocation';

describe('persisted Enable Banking session revocation', () => {
  const db = useTestDatabase();

  beforeEach(() => {
    provider.deleteSession.mockReset().mockResolvedValue(undefined);
  });

  async function link(household: Household, sessionId: string, removed: boolean) {
    const em = db.em();
    const deletedAt = removed ? new Date() : undefined;
    const bank = em.create(BankConnection, {
      appuserKey: household.appuser, credentialReference: 'instance', deletedAt,
      externalId: sessionId, provider: 'enable_banking', tenantKey: household.tenant,
    }, { partial: true });
    const connection = em.create(EnableBankingConnection, {
      appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Example Bank', bankConnectionKey: bank,
      deletedAt, sessionId, state: `state-${sessionId}`, tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    return connection.enableBankingConnectionKey;
  }

  /** As if the row was removed and last tried this many minutes ago. */
  const age = (key: number, removedMinutes: number, triedMinutes: number) => db.em().getConnection().execute(
    `update enable_banking_connection set deleted_at = now() - ? * interval '1 minute', updated_at = now() - ? * interval '1 minute' where enable_banking_connection_key = ?`,
    [removedMinutes, triedMinutes, key],
  );
  const stored = (key: number) => db.em().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: key }, { filters: false });

  it('revokes removed sessions across households, persists completion and leaves live sessions alone', async () => {
    const first = await seedHousehold(db.em());
    const second = await seedHousehold(db.em());
    const removed = await link(first, 'removed-first', true);
    const otherRemoved = await link(second, 'removed-second', true);
    const live = await link(second, 'live-second', false);

    await expect(revokeDeletedEnableBankingSessions(db.em())).resolves.toEqual({ pending: 0, revoked: 2 });

    expect(provider.deleteSession.mock.calls.map(([session]) => session).sort()).toEqual(['removed-first', 'removed-second']);
    expect((await stored(removed)).sessionId ?? null).toBeNull();
    expect((await stored(otherRemoved)).sessionId ?? null).toBeNull();
    expect((await stored(live)).sessionId).toBe('live-second');
    provider.deleteSession.mockClear();
    await expect(revokeDeletedEnableBankingSessions(db.em())).resolves.toEqual({ pending: 0, revoked: 0 });
    expect(provider.deleteSession).not.toHaveBeenCalled();
  });

  it('retains failed sessions in the database for a later successful sweep', async () => {
    const household = await seedHousehold(db.em());
    const removed = await link(household, 'retry-session', true);
    provider.deleteSession.mockRejectedValueOnce(new BadGatewayError('unavailable'));

    await expect(revokeDeletedEnableBankingSessions(db.em())).resolves.toEqual({ pending: 1, revoked: 0 });
    expect((await stored(removed)).sessionId).toBe('retry-session');
    expect((await stored(removed)).deletedAt).toBeInstanceOf(Date);

    await age(removed, 6, 5);
    await expect(revokeDeletedEnableBankingSessions(db.em())).resolves.toEqual({ pending: 0, revoked: 1 });
    expect((await stored(removed)).sessionId ?? null).toBeNull();
  });

  it('lets later removed sessions progress when the first batch keeps failing', async () => {
    const household = await seedHousehold(db.em());
    for (let index = 0; index < 20; index += 1) await link(household, `unavailable-${index}`, true);
    const later = await link(household, 'later-session', true);
    provider.deleteSession.mockImplementation((sessionId) => sessionId === 'later-session' ? Promise.resolve() : Promise.reject(new BadGatewayError('unavailable')));

    await expect(revokeDeletedEnableBankingSessions(db.em())).resolves.toEqual({ pending: 20, revoked: 0 });
    await expect(revokeDeletedEnableBankingSessions(db.em())).resolves.toMatchObject({ revoked: 1 });

    expect((await stored(later)).sessionId ?? null).toBeNull();
  });

  it('waits longer between tries the longer a session has been refused, up to a day', async () => {
    const household = await seedHousehold(db.em());
    const removed = await link(household, 'refused', true);
    provider.deleteSession.mockRejectedValue(new BadGatewayError('unavailable'));
    const triedNow = async (removedMinutes: number, triedMinutes: number) => {
      provider.deleteSession.mockClear();
      await age(removed, removedMinutes, triedMinutes);
      await revokeDeletedEnableBankingSessions(db.em());
      return provider.deleteSession.mock.calls.length === 1;
    };

    // Last tried when it was an hour old: the next try is an hour later.
    await expect(triedNow(60 + 59, 59)).resolves.toBe(false);
    await expect(triedNow(60 + 61, 61)).resolves.toBe(true);
    // Refused for weeks: once a day.
    await expect(triedNow(30 * 1440, 23 * 60)).resolves.toBe(false);
    await expect(triedNow(30 * 1440, 24 * 60 + 1)).resolves.toBe(true);
  });
});
