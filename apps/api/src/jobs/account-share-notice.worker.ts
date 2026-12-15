import type { EntityManager } from '@mikro-orm/postgresql';
import type { Job } from 'pg-boss';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { parseAccountShareNoticePayload } from '@app/jobs/account-share-notice.queue';
import { AccountShare } from '@entity/AccountShare';
import { AppuserTenant } from '@entity/AppuserTenant';
import { sendAccountSharedEmail } from '@service/email/email';
import type { EmailOutcome } from '@service/email/email-transport';
import { accountNameOrNull } from '@utils/account-name';
import logger from '@utils/logger';

export type AccountShareNoticeOutcome = 'not_sent' | 'sent' | 'skipped';

interface AccountShareNoticeDeps {
  em?: EntityManager;
  logger?: Pick<Logger, 'info' | 'warn'>;
  sendEmail?: typeof sendAccountSharedEmail;
}

/**
 * Emails an account's owner that another member now sees one of their private accounts: the member
 * linked the same bank account and chose to use it, which gave them view access
 * (`existing-account-offer.service.ts`). Account mail, so no preference turns it off. There is no
 * push category for it: who sees an account is not among the pushes a person opts into.
 *
 * Read again here, whatever the producer saw: nothing is sent once the share is gone, the account
 * is shared with the household or removed, or the owner or the member is no longer an active member
 * of the share's household. The email names the member and the account, nothing else of it.
 *
 * A refusal the provider says may clear is thrown, so pg-boss retries it; the idempotency key per
 * share lets the provider drop a repeat it already accepted. Any other outcome ends the job.
 */
export async function handleAccountShareNoticeJob(job: Job<unknown>, deps: AccountShareNoticeDeps = {}): Promise<AccountShareNoticeOutcome> {
  const em = deps.em ?? DI.em;
  const log = deps.logger ?? logger;
  let payload;
  try {
    payload = parseAccountShareNoticePayload(job.data);
  } catch {
    log.warn({ jobId: job.id, queue: 'account-share.notice' }, 'Account share notice payload is invalid');
    return 'skipped';
  }

  const share = await em.findOne(
    AccountShare,
    { accountShareKey: payload.accountShareKey, deletedAt: null },
    { filters: false, populate: ['accountKey', 'accountKey.accountOwnerAppuserKey', 'appuserKey'] },
  );
  const account = share?.accountKey;
  const owner = account?.accountOwnerAppuserKey;
  const member = share?.appuserKey;
  if (!share || !account || account.deletedAt || !account.isPrivate || !owner || !member || owner.appuserKey === member.appuserKey || !owner.emailAddress || owner.deletedAt) {
    log.info({ accountShareKey: payload.accountShareKey, jobId: job.id }, 'Account share notice skipped: the share no longer stands');
    return 'skipped';
  }
  const active = await em.count(AppuserTenant, { appuserKey: { $in: [owner, member] }, deletedAt: null, recordActive: true, tenantKey: share.tenantKey }, { filters: false });
  if (active < 2) {
    log.info({ accountShareKey: payload.accountShareKey, jobId: job.id }, 'Account share notice skipped: the owner or the member left the household');
    return 'skipped';
  }

  const send = deps.sendEmail ?? sendAccountSharedEmail;
  const accountName = accountNameOrNull(account.accountName);
  const outcome: EmailOutcome = await send({
    accountKey: account.accountKey,
    ...(accountName ? { accountName } : {}),
    emailAddress: owner.emailAddress,
    ...(owner.firstName ? { firstName: owner.firstName } : {}),
    idempotencyKey: `account-share-notice-${share.accountShareKey}`,
    language: owner.language,
    // Their first name, never their email address; the template has a neutral phrase without one.
    ...(member.firstName?.trim() ? { memberName: member.firstName.trim() } : {}),
  });
  if (outcome.type === 'rejected' && outcome.retryable) throw new Error('Account share notice was refused; retrying');
  const sent = outcome.type === 'accepted' || outcome.type === 'intercepted';
  log.info({ accountShareKey: share.accountShareKey, jobId: job.id, outcome: outcome.type }, sent ? 'Account share notice sent' : 'Account share notice not sent');
  return sent ? 'sent' : 'not_sent';
}
