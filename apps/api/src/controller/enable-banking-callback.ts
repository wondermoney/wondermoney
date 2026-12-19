import * as Sentry from '@sentry/node';
import type { Request, Response } from 'express';

import { DI } from '@app/database/di';
import { EnableBankingReturnTo } from '@app/types/enable-banking-return-to';
import { zParse } from '@app/validators/parser';
import { BankConnection } from '@entity/BankConnection';
import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import accountInitialSyncEnqueueService, { AccountInitialSyncQueueError } from '@service/account/account-initial-sync-enqueue.service';
import { type BankConnectionFailureReason, bankConnectionFailureReason, bankConnectionOutcomeEventId, enableBankingPlatform } from '@service/analytics/bank-connection-events';
import { recordServiceEvent } from '@service/analytics/service-events.service';
import { BankProviderError } from '@service/bank-providers/errors';
import { ENABLE_BANKING_PROVIDER_ID, requireBankProvider } from '@service/bank-providers/registry';
import { ENABLE_BANKING_CALLBACK_REDIRECT_URL, FRONTEND_URL } from '@utils/constants';
import { scrubDatabaseError } from '@utils/database-error';
import { sanitizeProviderResponse } from '@utils/error-sanitizer';
import logger from '@utils/logger';
import { enableBankingCallbackRequestSchema } from '@validators/enable-banking-callback';

/**
 * Handles the end user's browser being redirected back here directly by Enable Banking (via
 * their bank) — this is NOT called by WonderMoney's own frontend as an API call, and the browser
 * arriving here has no WonderMoney session necessarily active. Enable Banking's callback carries
 * no WonderMoney auth token either way, so safety here comes entirely from validating `state`
 * server-side against our own DB, not from auth middleware.
 *
 * The provider implementation owns the exchange/link/account-creation work; this controller owns
 * the browser redirect and the best-effort first-sync enqueue.
 */
export async function enableBankingCallback(req: Request, res: Response) {
  const {
    query: { code, error, state },
  } = await zParse(enableBankingCallbackRequestSchema, req);

  if (!state) {
    logger.warn({}, 'Enable Banking callback received without a state value');
    res.redirect(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ status: 'error' }));
    return;
  }

  // Where the browser came from (web or mobile) is stored on the connection, so an error can
  // still send the user back to the surface that started the flow.
  const known = await DI.em.getRepository(EnableBankingConnection).findByState(state).catch(() => null);
  const returnTo = (known?.returnTo ?? null);
  // One outcome per connection attempt: a reloaded callback (whose spent code then fails) repeats
  // the first outcome's event id, so the outbox keeps only the first.
  const outcomeEventId = bankConnectionOutcomeEventId(state);
  const recordFailure = async (reason: BankConnectionFailureReason) => {
    if (!known) return;
    await recordServiceEvent(DI.em, known.appuserKey, 'bank_connection_failed', {
      platform: enableBankingPlatform(returnTo),
      provider: 'enable_banking',
      reason,
      step: 'link',
    }, { eventId: outcomeEventId });
  };

  if (error) {
    logger.warn({ error }, 'Enable Banking callback returned a provider error');
    await recordFailure('authorization_denied');
    res.redirect(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ returnTo, status: 'error' }));
    return;
  }

  if (!code) {
    logger.warn({}, 'Enable Banking callback missing both code and error');
    await recordFailure('invalid_callback');
    res.redirect(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ returnTo, status: 'error' }));
    return;
  }

  let completed: Awaited<ReturnType<ReturnType<typeof requireBankProvider>['completeConnection']>>;
  try {
    completed = await requireBankProvider(ENABLE_BANKING_PROVIDER_ID).completeConnection({ code, state });
  } catch (exchangeError) {
    const providerResponse = sanitizeProviderResponse(exchangeError);
    logger.warn({ providerResponse }, 'Enable Banking session exchange failed');
    // The browser only ever sees the error page, so our own failure is reported here or nowhere.
    if (isOwnFailure(exchangeError)) Sentry.captureException(scrubDatabaseError(exchangeError), { tags: { stage: 'enable-banking-callback' } });
    await recordFailure(bankConnectionFailureReason(exchangeError));
    res.redirect(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ returnTo, status: 'error' }));
    return;
  }

  if (completed.migrationReviewKey) {
    const review = new URL('/settings', FRONTEND_URL);
    review.searchParams.set('tab', 'connections');
    review.searchParams.set('legacyBankMigration', String(completed.migrationReviewKey));
    res.redirect(review.toString());
    return;
  }

  if (completed.noAccountsShared) {
    logger.warn({ bankConnectionKey: completed.bankConnectionKey }, 'Enable Banking consent shared no accounts — connection removed');
    await recordFailure('no_accounts_shared');
    res.redirect(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ returnTo, status: 'no_accounts' }));
    return;
  }

  if (known) {
    if (completed.postLinkError) {
      await recordFailure('account_setup_failed');
    } else {
      await recordServiceEvent(DI.em, known.appuserKey, 'bank_connection_completed', {
        platform: enableBankingPlatform(returnTo),
        provider: 'enable_banking',
      }, { eventId: outcomeEventId });
    }
  }

  // The bank connection itself has already succeeded above (status is `linked` and committed) —
  // everything from here on is "kick off the first sync," which is best-effort with respect to
  // *this redirect*. A failure here must not turn a genuinely-linked bank connection into an
  // `error` redirect.
  try {
    if (completed.postLinkError) {
      const providerResponse = sanitizeProviderResponse(completed.postLinkError);
      logger.warn(
        {
          bankConnectionKey: completed.bankConnectionKey,
          errorMessage: completed.postLinkError instanceof Error ? completed.postLinkError.message : undefined,
          providerResponse,
        },
        'Enable Banking callback linked the connection but account creation or initial-sync enqueue failed',
      );
    } else if (completed.accountsCreated > 0) {
      const connection = await DI.em.findOneOrFail(BankConnection, { bankConnectionKey: completed.bankConnectionKey });
      await accountInitialSyncEnqueueService.enqueue(connection, { enqueue: req.enqueue });
    } else if ((completed.offersHeld ?? 0) + (completed.questionsHeld ?? 0) > 0) {
      // Every account is already in the household, or may be: nothing to sync until the person chooses.
      logger.info({ bankConnectionKey: completed.bankConnectionKey, offersHeld: completed.offersHeld, questionsHeld: completed.questionsHeld }, 'Enable Banking callback linked only accounts the household already holds or may hold — waiting for the person to choose');
    } else {
      logger.warn({ bankConnectionKey: completed.bankConnectionKey }, 'Enable Banking callback linked but created zero accounts — skipping initial sync enqueue');
    }
  } catch (postLinkError) {
    const providerResponse = sanitizeProviderResponse(postLinkError);
    logger.warn(
      {
        bankConnectionKey: completed.bankConnectionKey,
        errorMessage: postLinkError instanceof Error ? postLinkError.message : undefined,
        providerResponse,
        queueAccepted: postLinkError instanceof AccountInitialSyncQueueError ? postLinkError.queueAccepted : undefined,
      },
      'Enable Banking callback linked the connection but account creation or initial-sync enqueue failed',
    );
  }

  res.redirect(ENABLE_BANKING_CALLBACK_REDIRECT_URL({ returnTo: completed.returnTo === EnableBankingReturnTo.MOBILE ? EnableBankingReturnTo.MOBILE : null, status: 'success' }));
}

/**
 * Whether a failed link is our own failure: not Enable Banking's (a `BankProviderError`) and not this
 * link being refused on purpose (a 4xx such as an unknown, spent or no longer permitted state).
 */
function isOwnFailure(error: unknown): boolean {
  if (error instanceof BankProviderError) return false;
  const status = (error as null | { status?: unknown })?.status;
  return !(typeof status === 'number' && status >= 400 && status < 500);
}
