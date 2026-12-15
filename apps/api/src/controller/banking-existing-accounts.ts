import type { Request, Response } from 'express';

import { DI } from '@app/database/di';
import { enqueueAccountShareNotice } from '@app/jobs/account-share-notice.queue';
import { zParse } from '@app/validators/parser';
import { authedUser } from '@middleware/authed-context';
import accountInitialSyncEnqueueService from '@service/account/account-initial-sync-enqueue.service';
import { recordAccountCreated, requestPlatform } from '@service/analytics/service-events.service';
import { revokeDeletedEnableBankingSession } from '@service/enable-banking/enable-banking-revocation';
import { bankConnectionFor, decideExistingAccountOffer, listExistingAccountOffers } from '@service/enable-banking/existing-account-offer.service';
import { InternalServerError } from '@utils/errors';
import logger from '@utils/logger';
import { decideExistingAccountOfferRequestSchema } from '@validators/banking';

/**
 * Accounts the caller's bank links found already in the household as another member's, waiting for
 * them to choose (`existing-account-offer.service.ts`). Only the caller's own offers; each names the
 * existing account and its owner, nothing else of it. Empty list is a 200.
 */
export async function getExistingAccountOffers(req: Request, res: Response) {
  const user = authedUser(req);
  const tenantKey = requireTenantKey(req);
  const offers = await listExistingAccountOffers(systemEm(), { appuserKey: user.appuserKey, tenantKey });
  return res.json({ offers });
}

/**
 * The caller's choice for one of their offers: `use_existing` (access to the household's account, no
 * second copy) or `add_separate` (their own account, whose first sync is then queued). Another
 * member's offer, or one already decided, is a 404.
 */
export async function decideExistingAccountOfferHandler(req: Request, res: Response) {
  const user = authedUser(req);
  const tenantKey = requireTenantKey(req);
  const { body: { choice }, params: { offerId } } = await zParse(decideExistingAccountOfferRequestSchema, req);
  const em = systemEm();
  const result = await decideExistingAccountOffer(em, offerId, { appuserKey: user.appuserKey, householdRole: req.householdRole, tenantKey }, choice);

  for (let added = 0; added < result.accountsAdded; added += 1) {
    await recordAccountCreated(DI.em, user, { method: 'bank_connection', platform: requestPlatform(req) });
  }
  // Best-effort after the choice is stored, as at the consent callback: the account stands either
  // way, and the scheduled sync catches it up when the first sync cannot be queued.
  if (result.bankConnectionKey !== undefined) {
    try {
      await accountInitialSyncEnqueueService.enqueue(await bankConnectionFor(em, result.bankConnectionKey), { enqueue: req.enqueue });
    } catch (error) {
      logger.warn({ bankConnectionKey: result.bankConnectionKey, errorMessage: error instanceof Error ? error.message : undefined }, 'Adding a separate copy of a household account could not queue its first sync');
    }
  }
  // The owner hears that someone new sees their private account, once the share committed. A failed
  // enqueue is logged: the share stands, and the owner sees it in the account's sharing.
  if (result.grantedShareKey !== undefined) {
    await enqueueAccountShareNotice({ accountShareKey: result.grantedShareKey }, { enqueue: req.enqueue }).catch((error: unknown) => {
      logger.warn({ accountShareKey: result.grantedShareKey, errorMessage: error instanceof Error ? error.message : undefined }, 'Could not queue the account share notice');
    });
  }
  // Committed first; a failed revocation stays on the removed row for the sweep.
  if (result.retiredConnection) await revokeDeletedEnableBankingSession(em, result.retiredConnection);

  return res.json({ accountKey: result.accountKey, choice: result.choice });
}

function requireTenantKey(req: Request): number {
  const tenantKey = req.tenant?.tenantKey;
  if (!tenantKey || !Number.isInteger(tenantKey) || tenantKey <= 0) {
    throw new InternalServerError('Authenticated tenant is required for bank link offers');
  }
  return tenantKey;
}

/**
 * A context without the request's tenant filter, as the consent callback runs: the link's account
 * code names the household and the member in every query itself.
 */
function systemEm() {
  if (!DI.orm) throw new InternalServerError('Database is not connected');
  return DI.orm.em.fork();
}
