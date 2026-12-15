import type { Request, Response } from 'express';

import { DI } from '@app/database/di';
import { enqueueAccountShareNotice } from '@app/jobs/account-share-notice.queue';
import { zParse } from '@app/validators/parser';
import { authedUser } from '@middleware/authed-context';
import accountInitialSyncEnqueueService from '@service/account/account-initial-sync-enqueue.service';
import { recordAccountCreated, requestPlatform } from '@service/analytics/service-events.service';
import { bankConnectionFor, decideExistingAccountOffer, listExistingAccountOffers } from '@service/enable-banking/existing-account-offer.service';
import { answerReconnectCardQuestion, listReconnectCardQuestions } from '@service/enable-banking/reconnect-card-question.service';
import { queueTransferMatchingAfterAudienceChange } from '@service/transaction/transfer-audience.service';
import { InternalServerError } from '@utils/errors';
import logger from '@utils/logger';
import { answerReconnectCardQuestionRequestSchema, decideExistingAccountOfferRequestSchema } from '@validators/banking';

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
 * The caller's choice for one of their offers: `use_existing` (access to the household's account,
 * no second copy; their connection stands by for it, or takes it over at once when the account's
 * own connection is not live) or `add_separate` (their own account). A new share is told to the
 * account's owner, and an account that moved or was added gets its first sync queued. Another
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
      logger.warn({ bankConnectionKey: result.bankConnectionKey, errorMessage: error instanceof Error ? error.message : undefined }, 'An account added or moved by a bank link choice could not queue its first sync');
    }
  }
  // The owner hears that someone new sees their private account, once the share committed. A failed
  // enqueue is logged: the share stands, and the owner sees it in the account's sharing.
  if (result.grantedShareKey !== undefined) {
    // Someone new sees the account: transfer pairs, which join only accounts seen by the same
    // members, are matched again for the household.
    await queueTransferMatchingAfterAudienceChange(req.enqueue, { tenantKey });
    await enqueueAccountShareNotice({ accountShareKey: result.grantedShareKey }, { enqueue: req.enqueue }).catch((error: unknown) => {
      logger.warn({ accountShareKey: result.grantedShareKey, errorMessage: error instanceof Error ? error.message : undefined }, 'Could not queue the account share notice');
    });
  }

  return res.json({ accountKey: result.accountKey, choice: result.choice });
}

/**
 * Cards the caller's Reconnects could not match, each listing the caller's own accounts it may be
 * (`reconnect-card-question.service.ts`). Only the caller's own questions. Empty list is a 200.
 */
export async function getReconnectCardQuestions(req: Request, res: Response) {
  const user = authedUser(req);
  const tenantKey = requireTenantKey(req);
  const questions = await listReconnectCardQuestions(systemEm(), { appuserKey: user.appuserKey, tenantKey });
  return res.json({ questions });
}

/**
 * The caller's answer for one of their questions: `same_card` (the named look-alike is re-keyed onto
 * the new connection; 409 `reconnect_card_unavailable` when it no longer can be), `different` (the
 * card is added as a new account), or `dismiss` (nothing is added). The first two are refused with 409
 * `reconnect_card_connection_ended` once the connection has ended (the next Reconnect asks again), and
 * queue the account's first sync. Another person's question, or one already answered, is a 404.
 */
export async function answerReconnectCardQuestionHandler(req: Request, res: Response) {
  const user = authedUser(req);
  const tenantKey = requireTenantKey(req);
  const { body, params: { questionId } } = await zParse(answerReconnectCardQuestionRequestSchema, req);
  const em = systemEm();
  const result = await answerReconnectCardQuestion(em, questionId, { appuserKey: user.appuserKey, householdRole: req.householdRole, tenantKey }, body);

  for (let added = 0; added < result.accountsAdded; added += 1) {
    await recordAccountCreated(DI.em, user, { method: 'bank_connection', platform: requestPlatform(req) });
  }
  // Best-effort after the answer is stored, as at the consent callback.
  if (result.bankConnectionKey !== undefined) {
    try {
      await accountInitialSyncEnqueueService.enqueue(await bankConnectionFor(em, result.bankConnectionKey), { enqueue: req.enqueue });
    } catch (error) {
      logger.warn({ bankConnectionKey: result.bankConnectionKey, errorMessage: error instanceof Error ? error.message : undefined }, 'A card added or moved by a Reconnect answer could not queue its first sync');
    }
  }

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
