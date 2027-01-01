import type { NextFunction, Request, Response } from 'express';

import {
  bankListByCountryRequestSchema,
  bankSyncStatusRequestSchema,
  startBankConnectionRequestSchema,
  unlinkRequisitionRequestSchema,
} from '@app/validators/banking';
import { zParse } from '@app/validators/parser';
import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { authedUser } from '@middleware/authed-context';
import { HOUSEHOLD_READ_ONLY_MESSAGE } from '@middleware/household';
import { bankConnectionFailureReason } from '@service/analytics/bank-connection-events';
import { recordServiceEvent, requestPlatform } from '@service/analytics/service-events.service';
import { BankProviderError } from '@service/bank-providers/errors';
import { toHttpError } from '@service/bank-providers/http-errors';
import { ENABLE_BANKING_PROVIDER_ID, requireBankProvider } from '@service/bank-providers/registry';
import { BankSyncStatusService } from '@service/bank-sync/bank-sync-status.service';
import { forgetConnectionLinks } from '@service/enable-banking/account-standby.service';
import { revokeDeletedEnableBankingSession, type SessionRevocation } from '@service/enable-banking/enable-banking-revocation';
import { lockTenant } from '@service/household/household-membership.service';
import { householdCan } from '@service/household/household-permissions';
import { accountsOnConnections, endBankWaits } from '@service/transaction/bank-wait.service';
import { lockAccounts } from '@service/transaction/transaction-lock';
import { ENABLE_BANKING_CALLBACK_URL } from '@utils/constants';
import { ERROR_CODE, ForbiddenError, InternalServerError, NotFoundError } from '@utils/errors';

import { DI } from '../app';

export async function getBankList(req: Request, res: Response) {
  // #swagger.responses[400] = { description: 'Code `enable_banking_credential_refused`: Enable Banking refused the key. Code `enable_banking_application_not_activated`: the Enable Banking application is not active. Code `bad_request`: there is no key, or the request is not valid.' }
  const user = authedUser(req);
  const {
    query: { country },
  } = await zParse(bankListByCountryRequestSchema, req);

  // The user's own Enable Banking application, or the instance-wide one when this household may
  // use it (`instance-credential-policy.ts`). Without either, listing banks is refused.
  let institutions;
  try {
    institutions = await requireBankProvider(ENABLE_BANKING_PROVIDER_ID).listInstitutions({ appuserId: user.appuserKey, country, tenantId: req.tenant?.tenantKey });
  } catch (error) {
    throw toHttpError(error);
  }

  return res.json(institutions);
}

export async function getBankSyncStatus(req: Request, res: Response) {
  const user = authedUser(req);
  const { params: { incidentId } } = await zParse(bankSyncStatusRequestSchema, req);
  const status = await new BankSyncStatusService(DI.em).getStatus(incidentId, user);
  return res.status(200).json(status);
}

/** A 4xx the API raised itself, as opposed to the provider's error (`BankProviderError`). */
export async function startBankConnection(req: Request, res: Response) {
  // #swagger.responses[400] = { description: 'Code `enable_banking_credential_refused`: Enable Banking refused the key. Code `enable_banking_application_not_activated`: the Enable Banking application is not active. Code `bad_request`: there is no key, or the request is not valid.' }
  const user = authedUser(req);
  const {
    body,
    params: { bankId },
    query: { returnTo },
  } = await zParse(startBankConnectionRequestSchema, req);
  // Fail closed if the request is missing the resolved tenant context. The
  // new connection must dual-write the tenant that the user is
  // operating in, so the controller must never reach the repository without one.
  if (!req.tenant || !Number.isInteger(req.tenant.tenantKey) || req.tenant.tenantKey <= 0) {
    throw new InternalServerError('Authenticated tenant is required to start a bank connection');
  }
  // A link adds accounts every member sees: a write on shared data, refused to a viewer here and
  // not only by the route's method (`blockViewerWrite`).
  if (!householdCan(req.householdRole, 'writeSharedData')) {
    throw new ForbiddenError(HOUSEHOLD_READ_ONLY_MESSAGE, ERROR_CODE.HOUSEHOLD_READ_ONLY);
  }

  let redirectUrl: string;
  try {
    ({ redirectUrl } = await requireBankProvider(ENABLE_BANKING_PROVIDER_ID).startConnection({
      appuserId: user.appuserKey,
      institutionId: bankId,
      reconnectConnectionId: body?.reconnectConnectionId,
      redirectUrl: ENABLE_BANKING_CALLBACK_URL,
      returnTo: returnTo ?? null,
      tenantId: req.tenant.tenantKey,
    }));
  } catch (error) {
    // The person never reached the bank, so no client sent bank_connection_started. The API's own
    // refusals of the request (an unknown institution, no credential) are not a bank failing.
    if (!isOwnRefusal(error)) {
      await recordServiceEvent(DI.em, user, 'bank_connection_failed', {
        platform: requestPlatform(req),
        provider: 'enable_banking',
        reason: bankConnectionFailureReason(error),
        step: 'start',
      });
    }
    throw toHttpError(error);
  }

  return res.json({ redirectUrl });
}

function isOwnRefusal(error: unknown): boolean {
  if (error instanceof BankProviderError) return false;
  const status = typeof error === 'object' && error !== null && 'status' in error ? error.status : undefined;
  return typeof status === 'number' && status < 500;
}

/**
 * Unlink a bank connection. The route/param name (`requisitionId`) is a legacy name
 * kept for the URL contract; it resolves an `EnableBankingConnection` by its
 * `enableBankingConnectionKey`.
 *
 * Stop local sync first, then DELETE the provider session. A failed remote deletion remains
 * on the removed row for the background revocation sweep (and a repeated disconnect) to retry.
 *
 * With `?reportConsent=true` the answer is `{ consentMayRemainOpen }`: true when WonderMoney has no
 * way to end the consent (the person's Enable Banking application is inactive or its key is gone),
 * so the client can point them to where they can. Without it the answer is a bare 200, which
 * released mobile apps require.
 */
export async function unlinkRequisition(req: Request, res: Response, next: NextFunction) {
  const user = authedUser(req);
  const {
    params: { requisitionId },
    query,
  } = await zParse(unlinkRequisitionRequestSchema, req);
  const answer = (revocation: SessionRevocation) => query?.reportConsent
    ? res.json({ consentMayRemainOpen: revocation === 'blocked' })
    : res.sendStatus(200);
  if (!req.tenant || !Number.isInteger(req.tenant.tenantKey) || req.tenant.tenantKey <= 0) {
    throw new InternalServerError('Authenticated tenant is required to unlink a requisition');
  }

  // Owner + tenant + active predicate. A connection created in a
  // different tenant context (legacy or cross-tenant account) is not visible
  // here even if the appuserKey matches.
  const connection = await DI.em.findOne(
    EnableBankingConnection,
    {
      appuserKey: user,
      deletedAt: undefined,
      enableBankingConnectionKey: requisitionId,
      tenantKey: req.tenant,
    },
    { populate: ['bankConnectionKey', 'enableBankingCredentialKey'] },
  );
  if (!connection) {
    // Idempotent delete: a duplicate/retried unlink request (double-click, client
    // retry, or a connection already revoked at the bank) can race the first
    // delete and land here after `deletedAt` is already set. The user's desired
    // end state (unlinked) is already true, so treat it as a no-op success
    // instead of surfacing a 404 for something that already happened. Only a
    // connection that never belonged to this (appuser, tenant) is a genuine
    // not-found.
    const existingConnection = await DI.em.findOne(EnableBankingConnection, {
      appuserKey: user,
      enableBankingConnectionKey: requisitionId,
      tenantKey: req.tenant,
    }, { populate: ['bankConnectionKey', 'enableBankingCredentialKey'] });
    if (existingConnection?.deletedAt) {
      return answer(await revokeDeletedEnableBankingSession(DI.em, existingConnection));
    }
    next(new NotFoundError(`Connection ${requisitionId} not found`));
    return;
  }
  const { tenantKey } = req.tenant;
  await DI.em.transactional(async (tx) => {
    // The household first, as whoever puts an account on a connection does, then the accounts on this one.
    await lockTenant(tx, tenantKey);
    const onConnection = await accountsOnConnections(tx, tenantKey, { enableBankingConnectionKeys: [connection.enableBankingConnectionKey] });
    await lockAccounts(tx, tenantKey, onConnection);
    const now = new Date();
    connection.deletedAt = now;
    // Soft-delete the paired provider-agnostic BankConnection too so the auto-sync scheduler
    // and admin health stop syncing/counting the unlinked connection (matching disconnectSimplefin).
    if (connection.bankConnectionKey && !connection.bankConnectionKey.deletedAt) {
      connection.bankConnectionKey.deletedAt = now;
      tx.persist(connection.bankConnectionKey);
    }
    await tx.persist(connection).flush();
    // What the connection held back or served goes with it: its offers carry the bank's IBAN.
    await forgetConnectionLinks(tx, [connection.enableBankingConnectionKey]);
    await endBankWaits(tx, tenantKey, onConnection);
  });
  return answer(await revokeDeletedEnableBankingSession(DI.em, connection));
}

