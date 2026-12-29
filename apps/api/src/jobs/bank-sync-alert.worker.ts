import type { Job } from 'pg-boss';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { enqueueBankSyncAlertSend, parseBankSyncAlertSendPayload } from '@app/jobs/bank-sync-alert.queue';
import type { BankSyncAlertChannels } from '@service/bank-sync-alerts/bank-sync-alert-channel';
import { createBankSyncAlertEmailChannel } from '@service/bank-sync-alerts/bank-sync-alert-email.channel';
import { createBankSyncAlertPushChannel } from '@service/bank-sync-alerts/bank-sync-alert-push.channel';
import { sendBankSyncAlert, sweepBankSyncAlerts } from '@service/bank-sync-alerts/bank-sync-alert.service';
import { type BankKeyLapseRescueDeps, sendBankKeyLapseRescueEmails } from '@service/email/bank-key-lapse-rescue.service';
import type { ClaimedEmailRun } from '@service/email/claimed-email-run';
import { isEmailConfigured } from '@service/email/email-transport';
import { EnableBankingCredentialService } from '@service/enable-banking/enable-banking-credential.service';
import type { Enqueue } from '@service/queue/enqueue';
import { resolveStorageConfig } from '@service/storage/s3';
import logger from '@utils/logger';

/**
 * The daily bank sync pass: first it deletes the generated Enable Banking keys whose seven days ran
 * out unactivated (their encrypted private key has no further use), emails eligible owners whose
 * household still has no data a single rescue option, and then decides the bank connection alerts.
 */
export async function handleBankSyncAlertSweepJob(deps: {
  enqueue: Enqueue;
  env?: NodeJS.ProcessEnv;
  logger?: Pick<Logger, 'info' | 'warn'>;
  now?: Date;
  sendLapseRescue?: BankKeyLapseRescueDeps['send'];
  spacingMs?: number;
}) {
  const now = deps.now ?? new Date();
  const env = deps.env ?? process.env;
  const log = deps.logger ?? logger;
  // A failed purge waits for tomorrow's run; it never costs today's alerts. The rows hold only
  // ciphertext, and the error is logged by its message alone.
  let purgedPendingCredentials: null | number = null;
  let lapsedAppuserKeys: readonly number[] = [];
  try {
    purgedPendingCredentials = await new EnableBankingCredentialService(DI.em).purgeLapsedPendingCredentials(now, {
      onLapsed: (keys) => { lapsedAppuserKeys = keys; },
    });
  } catch (error) {
    log.warn({ error: error instanceof Error ? error.message : String(error), queue: 'bank-sync-alert.sweep' }, 'Purging lapsed pending Enable Banking keys failed');
  }

  let lapseRescueEmails: ClaimedEmailRun | null = null;
  if (lapsedAppuserKeys.length > 0 && isEmailConfigured(env)) {
    try {
      lapseRescueEmails = await sendBankKeyLapseRescueEmails({
        appuserKeys: lapsedAppuserKeys,
        em: DI.em,
        env,
        importAvailable: resolveStorageConfig(env) !== null,
        now,
        ...(deps.sendLapseRescue ? { send: deps.sendLapseRescue } : {}),
        ...(deps.spacingMs === undefined ? {} : { spacingMs: deps.spacingMs }),
      });
    } catch (error) {
      log.warn({ error: error instanceof Error ? error.message : String(error), queue: 'bank-sync-alert.sweep' }, 'Sending bank key lapse rescue emails failed');
    }
  }

  const result = await sweepBankSyncAlerts({
    em: DI.em,
    enqueueSend: (deliveryKey) => enqueueBankSyncAlertSend(deliveryKey, { enqueue: deps.enqueue }),
    now,
  });
  log.info({ ...result, lapseRescueEmails, purgedPendingCredentials, queue: 'bank-sync-alert.sweep' }, 'Bank sync alert sweep finished');
  return result;
}

/** A provider refusal before acceptance throws, so pg-boss retries the job; every other outcome is final. */
export async function handleBankSyncAlertSendJob(job: Job<unknown>, deps: { channels?: BankSyncAlertChannels; enqueue: Enqueue; logger?: Pick<Logger, 'info' | 'warn'> }) {
  const log = deps.logger ?? logger;
  let deliveryKey: number;
  try {
    ({ deliveryKey } = parseBankSyncAlertSendPayload(job.data));
  } catch {
    log.warn({ jobId: job.id, queue: 'bank-sync-alert.send' }, 'Bank sync alert job payload is invalid');
    return false;
  }
  const { enqueue } = deps;
  const channels = deps.channels ?? {
    email: createBankSyncAlertEmailChannel(),
    push: createBankSyncAlertPushChannel({
      em: DI.em,
      enqueue: () => enqueue,
    }),
  };
  const result = await sendBankSyncAlert(deliveryKey, { channels, em: DI.em });
  log.info({ deliveryKey, jobId: job.id, outcomeCode: result?.outcomeCode, status: result?.status ?? 'not_pending' }, 'Bank sync alert job resolved');
  if (result?.retry) throw new Error('Bank sync alert provider refused the message before acceptance');
  return true;
}
