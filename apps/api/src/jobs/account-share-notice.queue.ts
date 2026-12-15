import { z } from 'zod';

import type { Enqueue } from '@service/queue/enqueue';
import type { PgBossLike } from '@service/queue/pgboss-client';
import { QUEUE_REGISTRY } from '@service/queue/queues';

/**
 * Tells an account's owner that another member now sees one of their private accounts, because that
 * member linked the same bank account and chose to use it (`existing-account-offer.service.ts`). One
 * job per share the choice created, queued after it committed; the worker reads the share again and
 * sends only while it still stands (`account-share-notice.worker.ts`).
 */
export const ACCOUNT_SHARE_NOTICE_QUEUE = 'account-share.notice';

const payloadSchema = z.object({ accountShareKey: z.number().int().positive() }).strict();
export type AccountShareNoticePayload = z.infer<typeof payloadSchema>;
export const parseAccountShareNoticePayload = (value: unknown): AccountShareNoticePayload => payloadSchema.parse(value);

export const ensureAccountShareNoticeQueue = (boss: Pick<PgBossLike, 'createQueue'>) =>
  // One render and one provider call. A retry follows only a refusal the provider says may clear;
  // the idempotency key per share keeps a retried send from arriving twice.
  boss.createQueue(ACCOUNT_SHARE_NOTICE_QUEUE, {
    expireInSeconds: 300,
    retentionSeconds: 86_400,
    retryBackoff: true,
    retryDelay: 300,
    retryLimit: 3,
  });

/** Async, so a refused payload is a rejection the caller logs, never a throw after the share committed. */
export async function enqueueAccountShareNotice(payload: AccountShareNoticePayload, deps: { enqueue: Enqueue }): Promise<unknown> {
  const parsed = parseAccountShareNoticePayload(payload);
  return deps.enqueue.send(ACCOUNT_SHARE_NOTICE_QUEUE, parsed, { singletonKey: `account-share-notice:${parsed.accountShareKey}` });
}

QUEUE_REGISTRY.set(ACCOUNT_SHARE_NOTICE_QUEUE, { ensure: ensureAccountShareNoticeQueue, name: ACCOUNT_SHARE_NOTICE_QUEUE });
