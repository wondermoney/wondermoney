import type { EntityManager } from '@mikro-orm/postgresql';

import { EnableBankingReturnTo } from '@app/types/enable-banking-return-to';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { Tenant } from '@entity/Tenant';
import { enableBankingConsentOf, type EnableBankingConsentState } from '@service/enable-banking/enable-banking-consent';
import { getRef } from '@utils/em-helpers';
import { NotFoundError } from '@utils/errors';

export interface ReconnectTargetInput {
  appuserId: number;
  /** The bank the new link is to. */
  institution: { country: string; name: string };
  /** The connection the person chose to Reconnect, null for a new connection, undefined when the client did not say. */
  reconnectConnectionId?: null | number;
  returnTo?: null | string;
  tenantId: number;
}

/**
 * The connection a link that is starting renews, or null for a new connection. The link reads it back
 * at the consent callback, which has no session, to know whose accounts it may take by name
 * (`createInitialEnableBankingAccounts`), so it is checked here, while the person is known.
 *
 * A chosen connection must be one the person may Reconnect: theirs (as for removing it), in the
 * household they are acting in, not removed, and to the same bank. Anything else is not found (404),
 * before any call to Enable Banking.
 *
 * Mobile builds released before the choice existed say nothing, Reconnect or not. For them a link
 * renews the one connection of theirs to the bank whose consent has ended (expired, or ended by the
 * bank), when exactly one has and it still holds an account; otherwise it is a new connection. A
 * consent that is ending soon or failed can still sync, and may be another login at the same bank
 * that this link is adding, so it is never taken. Remove this once the oldest supported mobile build
 * sends the choice.
 */
export async function resolveReconnectTarget(em: EntityManager, input: ReconnectTargetInput): Promise<EnableBankingConnection | null> {
  const tenant = getRef(em, Tenant, input.tenantId);
  const theirsAtThisBank = {
    appuserKey: getRef(em, Appuser, input.appuserId),
    aspspCountry: input.institution.country,
    aspspName: input.institution.name,
    deletedAt: null,
    tenantKey: tenant,
  };
  if (typeof input.reconnectConnectionId === 'number') {
    const chosen = await em.findOne(EnableBankingConnection, { ...theirsAtThisBank, enableBankingConnectionKey: input.reconnectConnectionId });
    if (!chosen) throw new NotFoundError(`Connection ${input.reconnectConnectionId} not found`);
    return chosen;
  }
  if (input.reconnectConnectionId === null || input.returnTo !== EnableBankingReturnTo.MOBILE) return null;

  const ended = (await em.find(EnableBankingConnection, theirsAtThisBank, { orderBy: { enableBankingConnectionKey: 'asc' } }))
    .filter((connection) => ENDED_STATES.has(enableBankingConsentOf(connection).state));
  const withAccounts: EnableBankingConnection[] = [];
  for (const connection of ended) {
    if (await em.count(Account, { deletedAt: null, enableBankingConnectionKey: connection, tenantKey: tenant }) > 0) withAccounts.push(connection);
  }
  return withAccounts.length === 1 ? withAccounts[0] ?? null : null;
}

/** Consents that no longer sync (`enableBankingConsentOf`): reached their end date, or ended by the bank. */
const ENDED_STATES = new Set<EnableBankingConsentState>(['expired', 'revoked']);
