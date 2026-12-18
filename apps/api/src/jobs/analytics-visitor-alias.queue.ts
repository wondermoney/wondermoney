import { z } from 'zod';

import { ACCOUNT_DISTINCT_ID_PATTERN, LANDING_VISITOR_ID_PATTERN } from '@service/analytics/analytics-ids';
import type { Enqueue } from '@service/queue/enqueue';
import type { PgBossLike } from '@service/queue/pgboss-client';
import { QUEUE_REGISTRY } from '@service/queue/queues';

/**
 * Links a new account to the wonder.money website visit it came from, and to the app's signup page
 * it was made on, in PostHog (`alias`), so the visit's page views, the signup page's events and the
 * account's events are one person. One job per visitor id a new signup brought, at most two
 * (`services/auth/signup-record.service.ts`); the worker delivers it only
 * with service analytics on and the person not objecting (`analytics-visitor-alias.worker.ts`).
 * The payload is the two PostHog ids and nothing else. The visitor id is also the job's singleton
 * key; as a UUID it matches pg-boss's name rule.
 */
export const ANALYTICS_VISITOR_ALIAS_QUEUE = 'analytics.visitor-alias';

/** `alias` is the visitor's id, `distinctId` the account's external id. */
const payloadSchema = z.object({
  alias: z.string().regex(LANDING_VISITOR_ID_PATTERN),
  distinctId: z.string().regex(ACCOUNT_DISTINCT_ID_PATTERN),
}).strict().refine(({ alias, distinctId }) => alias !== distinctId, { error: 'An account is not its own visitor' });

export type AnalyticsVisitorAliasPayload = z.infer<typeof payloadSchema>;

export const parseAnalyticsVisitorAliasPayload = (value: unknown): AnalyticsVisitorAliasPayload => payloadSchema.parse(value);

/**
 * One link per visitor id: a second signup that brings the same id (a shared computer, a copied
 * signup link) queues nothing while the first job is kept, 30 days, the time the API keeps a sent
 * analytics event. The worker's identify-before-alias keeps PostHog from merging accounts after.
 */
const ONE_LINK_PER_VISITOR_SECONDS = 30 * 86_400;

export const ensureAnalyticsVisitorAliasQueue = (boss: Pick<PgBossLike, 'createQueue'>) =>
  boss.createQueue(ANALYTICS_VISITOR_ALIAS_QUEUE, {
    // The finished job is the record that the visitor id was linked (pg-boss's throttle).
    deleteAfterSeconds: ONE_LINK_PER_VISITOR_SECONDS,
    expireInSeconds: 120,
    // A link not made within a day is dropped: the outbox's signup event stands on its own.
    retentionSeconds: 86_400,
    retryBackoff: true,
    retryDelay: 60,
    retryLimit: 5,
  });

/** Async, so a refused payload is a rejection for `fireAndForget`, never a throw after the signup. */
export async function enqueueAnalyticsVisitorAlias(payload: AnalyticsVisitorAliasPayload, deps: { enqueue: Enqueue }): Promise<unknown> {
  const parsed = parseAnalyticsVisitorAliasPayload(payload);
  return deps.enqueue.send(ANALYTICS_VISITOR_ALIAS_QUEUE, parsed, {
    singletonKey: parsed.alias,
    singletonSeconds: ONE_LINK_PER_VISITOR_SECONDS,
  });
}

QUEUE_REGISTRY.set(ANALYTICS_VISITOR_ALIAS_QUEUE, { ensure: ensureAnalyticsVisitorAliasQueue, name: ANALYTICS_VISITOR_ALIAS_QUEUE });
