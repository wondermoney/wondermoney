import { z } from 'zod';

import { ACCOUNT_DISTINCT_ID_PATTERN, LANDING_VISITOR_ID_PATTERN } from '@service/analytics/analytics-ids';
import type { Enqueue } from '@service/queue/enqueue';
import type { PgBossLike } from '@service/queue/pgboss-client';
import { QUEUE_REGISTRY } from '@service/queue/queues';

/**
 * Links a new account to the wonder.money website visit it came from, in PostHog (`alias`), so
 * the visit's page views and the account's events are one person. One job per signup that
 * brought a visitor id (`services/auth/signup-record.service.ts`); the worker delivers it only
 * with service analytics on and the person not objecting (`analytics-visitor-alias.worker.ts`).
 * The payload is the two PostHog ids and nothing else.
 */
export const ANALYTICS_VISITOR_ALIAS_QUEUE = 'analytics.visitor-alias';

/** `alias` is the visitor's id, `distinctId` the account's external id. */
const payloadSchema = z.object({
  alias: z.string().regex(LANDING_VISITOR_ID_PATTERN),
  distinctId: z.string().regex(ACCOUNT_DISTINCT_ID_PATTERN),
}).strict().refine(({ alias, distinctId }) => alias !== distinctId, { message: 'An account is not its own visitor' });

export type AnalyticsVisitorAliasPayload = z.infer<typeof payloadSchema>;

export const parseAnalyticsVisitorAliasPayload = (value: unknown): AnalyticsVisitorAliasPayload => payloadSchema.parse(value);

export const ensureAnalyticsVisitorAliasQueue = (boss: Pick<PgBossLike, 'createQueue'>) =>
  boss.createQueue(ANALYTICS_VISITOR_ALIAS_QUEUE, {
    expireInSeconds: 120,
    // A link not made within a day is dropped: the outbox's signup event stands on its own.
    retentionSeconds: 86_400,
    retryBackoff: true,
    retryDelay: 60,
    retryLimit: 5,
  });

export function enqueueAnalyticsVisitorAlias(payload: AnalyticsVisitorAliasPayload, deps: { enqueue: Enqueue }): Promise<unknown> {
  return deps.enqueue.send(ANALYTICS_VISITOR_ALIAS_QUEUE, parseAnalyticsVisitorAliasPayload(payload));
}

QUEUE_REGISTRY.set(ANALYTICS_VISITOR_ALIAS_QUEUE, { ensure: ensureAnalyticsVisitorAliasQueue, name: ANALYTICS_VISITOR_ALIAS_QUEUE });
