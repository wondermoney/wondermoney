import { raw } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import { EnableBankingConnection, INSTANCE_CREDENTIAL_REFERENCE } from '@entity/EnableBankingConnection';
import { NotFoundError } from '@utils/errors';
import logger from '@utils/logger';

import { createEnableBankingClient } from './enable-banking-client.service';
import { enableBankingCredentialService } from './enable-banking-credential.service';
import { enableBankingErrorOf, isEnableBankingApplicationInactive, isEnableBankingSessionOver } from './enable-banking-error';

/**
 * - `ended`: no session is left, or its consent has run out.
 * - `pending`: the call failed in a way that can pass, so a later sweep may succeed.
 * - `blocked`: WonderMoney has no way to end it, because the application is no longer active at
 *   Enable Banking or its key was erased. Only the person can, at their bank or Enable Banking.
 */
export type SessionRevocation = 'blocked' | 'ended' | 'pending';

/**
 * Local removal is committed first, so an unavailable provider never keeps a feed syncing.
 * A removed row with a session ID is the durable retry record. A successful DELETE clears it, as
 * does a session that is already over and a consent past its own end date. The sweep also handles
 * account deletion and household departure, whose transactions must not wait on a remote service.
 */
export async function revokeDeletedEnableBankingSession(em: EntityManager, connection: EnableBankingConnection): Promise<SessionRevocation> {
  if (!connection.deletedAt) return 'pending';
  const sessionId = connection.sessionId;
  if (!sessionId) return 'ended';

  const clearSession = async (): Promise<SessionRevocation> => {
    await em.nativeUpdate(
      EnableBankingConnection,
      { deletedAt: { $ne: null }, enableBankingConnectionKey: connection.enableBankingConnectionKey, sessionId },
      { sessionId: null },
      { filters: false },
    );
    connection.sessionId = undefined;
    return 'ended';
  };
  if (connection.accessValidUntil && connection.accessValidUntil.getTime() <= Date.now()) return clearSession();

  // Retention can erase a retired BYOK key and detach its FK. That never turns an old
  // connection into an instance-credential connection; its paired row keeps the provenance.
  const reference = connection.bankConnectionKey?.credentialReference;
  let blocked = !connection.enableBankingCredentialKey && Boolean(reference) && reference !== INSTANCE_CREDENTIAL_REFERENCE;
  if (!blocked) {
    try {
      const client = createEnableBankingClient(enableBankingCredentialService.decryptForConnection(connection));
      await client.deleteSession(sessionId);
      return await clearSession();
    } catch (error) {
      const info = enableBankingErrorOf(error);
      const absent = error instanceof NotFoundError && info?.code !== 'UNAUTHORIZED_ACCESS' && info?.code !== 'WRONG_CREDENTIALS_PROVIDED';
      if (absent || isEnableBankingSessionOver(info)) return clearSession();
      blocked = isEnableBankingApplicationInactive(info?.status, info);
    }
  }
  // Move a failure behind the other pending rows so a missing key or persistent provider
  // refusal cannot starve the bounded sweep; it also starts the wait before the next try
  // (`RETRY_IS_DUE`). Never log the session ID, key or remote error.
  await em.nativeUpdate(
    EnableBankingConnection,
    { deletedAt: { $ne: null }, enableBankingConnectionKey: connection.enableBankingConnectionKey, sessionId },
    { updatedAt: new Date() },
    { filters: false },
  );
  logger.warn({ blocked, enableBankingConnectionKey: connection.enableBankingConnectionKey }, 'Enable Banking session revocation remains pending');
  return blocked ? 'blocked' : 'pending';
}

/**
 * Wait as long again as the row had been waiting at its last try, up to a day. A provider that is
 * down for a moment is asked again at the next sweeps, and a refusal that lasts is asked once a day.
 */
const RETRY_IS_DUE = (alias: string) => `(now() - ${alias}.updated_at >= least(interval '1 day', ${alias}.updated_at - ${alias}.deleted_at))`;

/** System cleanup across households; live connections are excluded in both query and handler. */
export async function revokeDeletedEnableBankingSessions(em: EntityManager): Promise<{ pending: number; revoked: number }> {
  // At most 20 × the client's 15-second timeout, below the job's ten-minute lease.
  const connections = await em.find(
    EnableBankingConnection,
    { deletedAt: { $ne: null }, [raw(RETRY_IS_DUE)]: true, sessionId: { $ne: null } },
    { filters: false, limit: 20, orderBy: [{ updatedAt: 'ASC' }, { enableBankingConnectionKey: 'ASC' }], populate: ['bankConnectionKey', 'enableBankingCredentialKey'] },
  );
  const result = { pending: 0, revoked: 0 };
  for (const connection of connections) {
    if (await revokeDeletedEnableBankingSession(em, connection) === 'ended') result.revoked += 1;
    else result.pending += 1;
  }
  return result;
}
