import {
  type EntityManager,
  LockMode,
  QueryOrder,
} from '@mikro-orm/core';
import { ANALYTICS_EVENTS, analyticsEventProblems } from '@wondermoney/shared';
import type { Logger } from 'pino';
import { PostHog } from 'posthog-node';
import type { EventMessage } from 'posthog-node';

import { DI } from '@app/database/di';
import { isInternalAccountEmail } from '@config/internal-account';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { Appuser, AppuserAccountType } from '@entity/Appuser';
import {
  EVENTS_DELIVERED_AFTER_DELETION,
  hasSensitiveAnalyticsProperties,
  isAnalyticsOutboxEnabled,
  isCanonicalExternalUserId,
  serverSuperProperties,
} from '@service/analytics/analytics-outbox.service';
import { retentionCutoff } from '@service/privacy/retention-period';
import logger from '@utils/logger';

const ANALYTICS_OUTBOX_BATCH_SIZE = 100;
const CANONICAL_EXTERNAL_UUID_SQL_PATTERN = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
const DEFAULT_POSTHOG_HOST = 'https://eu.i.posthog.com';

export interface AnalyticsOutboxDeliverySummary {
  blocked: number;
  delivered: number;
  scanned: number;
}

export interface AnalyticsOutboxJobSummary extends AnalyticsOutboxDeliverySummary {
  purged: number;
}

interface AnalyticsOutboxWorkerDeps {
  em?: Pick<EntityManager, 'nativeDelete' | 'transactional'>;
  env?: NodeJS.ProcessEnv;
  logger?: Pick<Logger, 'error' | 'info' | 'warn'>;
  now?: () => Date;
  posthogClient?: PostHogDeliveryClient;
}

interface PostHogDeliveryClient {
  captureBatch(input: EventMessage[]): Promise<void>;
}

export class AcknowledgedPostHogClient extends PostHog implements PostHogDeliveryClient {
  async captureBatch(input: EventMessage[]): Promise<void> {
    // v6's queued lane keeps failed events for its own retry and resolves flush() either way, so
    // a queued flush cannot confirm delivery: a transport failure is not even reported. The
    // immediate send waits for the transport and reports every failure on the 'error' event,
    // which rethrows here and leaves the outbox rows unsent for the next job run.
    const failures: unknown[] = [];
    const recordFailure = (error: unknown): void => {
      failures.push(error);
    };
    const offError = this._events.on('error', recordFailure);
    try {
      for (const event of input) {
        await this.captureImmediate(event);
      }
    } finally {
      offError();
    }
    if (failures.length > 0) throw failures[0];
  }
}

export async function deliverAnalyticsOutboxBatch(
  deps: AnalyticsOutboxWorkerDeps = {},
): Promise<AnalyticsOutboxDeliverySummary> {
  const env = deps.env ?? process.env;
  // Product analytics are opt-in: delivery runs only with ANALYTICS_OUTBOX_MODE=live (which then
  // requires POSTHOG_API_KEY). Anything else, including an unset mode, is off.
  if (!isAnalyticsOutboxEnabled(env)) return { blocked: 0, delivered: 0, scanned: 0 };

  const posthogClient = deps.posthogClient ?? createPostHogDeliveryClient(env);
  const em = deps.em ?? DI.em;
  const log = deps.logger ?? logger;
  const now = deps.now ?? (() => new Date());

  return em.transactional(async (tx) => {
    const eligibleIds = await claimEligibleAnalyticsOutboxIds(tx);
    if (eligibleIds.length === 0) return { blocked: 0, delivered: 0, scanned: 0 };

    const rows = await tx.find(
      AnalyticsOutbox,
      {
        analyticsOutboxKey: { $in: eligibleIds },
        deletedAt: null,
        sentAt: null,
      },
      {
        limit: ANALYTICS_OUTBOX_BATCH_SIZE,
        lockMode: LockMode.PESSIMISTIC_PARTIAL_WRITE,
        orderBy: { analyticsOutboxKey: QueryOrder.ASC },
      },
    );
    const deliverable: { person: Record<string, unknown>; row: AnalyticsOutbox }[] = [];
    let blocked = 0;
    let dirty = false;

    for (const row of rows) {
      if (!isCanonicalExternalUserId(row.distinctId)) {
        blocked += 1;
        row.deletedAt = now();
        dirty = true;
        log.warn({ analyticsOutboxKey: row.analyticsOutboxKey, reason: 'identity_not_eligible' }, 'Analytics outbox row blocked');
        continue;
      }

      // An account's last event outlives its identity: the deletion that recorded it, after the
      // objection check, also took the account's external id away.
      let person: Record<string, unknown> = {};
      if (!EVENTS_DELIVERED_AFTER_DELETION.has(row.eventName)) {
        const appuser = await tx.findOne(
          Appuser,
          { deletedAt: null, externalUserId: row.distinctId, recordActive: true },
        );
        if (!appuser) {
          blocked += 1;
          log.warn({ analyticsOutboxKey: row.analyticsOutboxKey, reason: 'appuser_not_found' }, 'Analytics outbox row blocked');
          continue;
        }

        // The person objected to service analytics after this row was written.
        if (appuser.analyticsObjectedAt) {
          blocked += 1;
          row.deletedAt = now();
          dirty = true;
          log.info({ analyticsOutboxKey: row.analyticsOutboxKey, reason: 'objected' }, 'Analytics outbox row blocked');
          continue;
        }
        person = personUpdate(appuser, env);
      }

      if (hasSensitiveAnalyticsProperties(row.properties)) {
        blocked += 1;
        row.deletedAt = now();
        dirty = true;
        log.error({ analyticsOutboxKey: row.analyticsOutboxKey, reason: 'sensitive_properties' }, 'Analytics outbox row blocked');
        continue;
      }

      // A row written before the catalogue check (an older API during a deploy) is held to it too.
      const { $insert_id: _insertId, ...catalogued } = row.properties;
      if (analyticsEventProblems(ANALYTICS_EVENTS, 'server', row.eventName, catalogued).length > 0) {
        blocked += 1;
        row.deletedAt = now();
        dirty = true;
        log.error({ analyticsOutboxKey: row.analyticsOutboxKey, eventName: row.eventName, reason: 'not_catalogued' }, 'Analytics outbox row blocked');
        continue;
      }

      deliverable.push({ person, row });
    }

    if (deliverable.length > 0) {
      const tags = serverSuperProperties(env);
      // What is said about the person is never part of the stored row.
      await posthogClient.captureBatch(deliverable.map(({ person, row }) => ({
        distinctId: row.distinctId,
        event: row.eventName,
        properties: { ...tags, ...row.properties, $insert_id: row.eventId, ...person },
      })));
      const sentAt = now();
      for (const { row } of deliverable) row.sentAt = sentAt;
      dirty = true;
    }
    if (dirty) await tx.flush();

    return { blocked, delivered: deliverable.length, scanned: rows.length };
  });
}

export async function purgeStaleAnalyticsOutboxRows(
  deps: { em?: Pick<EntityManager, 'nativeDelete'>; now?: () => Date } = {},
): Promise<number> {
  const em = deps.em ?? DI.em;
  const now = deps.now ?? (() => new Date());
  // Undelivered rows past the retention period are dropped: rows written before delivery became
  // opt-in, or rows the worker could never deliver (their user is gone). Delivered rows go 30 days
  // after delivery, in the daily retention purge (`services/privacy/retention-purge.service.ts`).
  return em.nativeDelete(AnalyticsOutbox, { createdAt: { $lt: retentionCutoff(now()) }, sentAt: null });
}

/**
 * The person properties an event sets: the sign-up's `country` when it is known, and `internal`
 * for the team's and test accounts (`internal-account.ts`). Nobody else has the property: it is
 * unset for them, which also clears it from an account whose address changed. The public demo is
 * never internal, even at a listed domain: its sessions are visitors'.
 */
function personUpdate(
  appuser: Pick<Appuser, 'accountType' | 'emailAddress' | 'signupCountry'>,
  env: NodeJS.ProcessEnv,
): Record<string, unknown> {
  const internal = appuser.accountType !== AppuserAccountType.DEMO
    && isInternalAccountEmail(appuser.emailAddress, env);
  const set = {
    ...(appuser.signupCountry ? { country: appuser.signupCountry } : {}),
    ...(internal ? { internal: true } : {}),
  };
  return {
    ...(Object.keys(set).length > 0 ? { $set: set } : {}),
    ...(internal ? {} : { $unset: ['internal'] }),
  };
}

// Purges on every run, whatever the mode, so an instance with delivery off drains old rows.
export async function handleAnalyticsOutboxJob(
  deps: AnalyticsOutboxWorkerDeps = {},
): Promise<AnalyticsOutboxJobSummary> {
  const purged = await purgeStaleAnalyticsOutboxRows({ em: deps.em, now: deps.now });
  return { ...(await deliverAnalyticsOutboxBatch(deps)), purged };
}

// Runs on the delivery transaction's own connection (its context passed explicitly), so the outbox
// and appuser rows stay locked until delivery commits: an objection committed meanwhile waits for
// the batch instead of racing it. Without the context the query takes another pooled connection
// and commits its locks away at once.
//
// The person's row takes the lightest lock that an objection, the deletion of the account and another
// batch still wait for or pass over. It leaves out the rows that only point at the person, such as
// everything they add while PostHog is waited for.
async function claimEligibleAnalyticsOutboxIds(em: EntityManager): Promise<number[]> {
  const [withAccount, afterDeletion] = [await claimRowsWithLiveAccount(em), await claimRowsAfterDeletion(em)];
  return [...new Set([...withAccount, ...afterDeletion])].sort((a, b) => a - b).slice(0, ANALYTICS_OUTBOX_BATCH_SIZE);
}

async function claimRowsWithLiveAccount(em: EntityManager): Promise<number[]> {
  const claimed = await em.getConnection().execute(
    `
      select outbox.analytics_outbox_key as "analyticsOutboxKey"
      from analytics_outbox as outbox
      inner join appuser as appuser
        on appuser.external_user_id = outbox.distinct_id
        and appuser.deleted_at is null
        and appuser.record_active = true
      where outbox.deleted_at is null
        and outbox.sent_at is null
        and outbox.distinct_id ~ '${CANONICAL_EXTERNAL_UUID_SQL_PATTERN}'
      order by outbox.analytics_outbox_key asc
      limit ?
      for update of outbox skip locked
      for no key update of appuser skip locked
    `,
    [ANALYTICS_OUTBOX_BATCH_SIZE],
    'all',
    em.getTransactionContext(),
  ) as { analyticsOutboxKey: number | string }[];

  return claimed.map(({ analyticsOutboxKey }) => Number(analyticsOutboxKey));
}

/** The rows of `EVENTS_DELIVERED_AFTER_DELETION`, whose account no longer answers to their id. */
async function claimRowsAfterDeletion(em: EntityManager): Promise<number[]> {
  const claimed = await em.getConnection().execute(
    `
      select outbox.analytics_outbox_key as "analyticsOutboxKey"
      from analytics_outbox as outbox
      where outbox.deleted_at is null
        and outbox.sent_at is null
        and outbox.event_name in (?)
        and outbox.distinct_id ~ '${CANONICAL_EXTERNAL_UUID_SQL_PATTERN}'
      order by outbox.analytics_outbox_key asc
      limit ?
      for update of outbox skip locked
    `,
    [[...EVENTS_DELIVERED_AFTER_DELETION], ANALYTICS_OUTBOX_BATCH_SIZE],
    'all',
    em.getTransactionContext(),
  ) as { analyticsOutboxKey: number | string }[];

  return claimed.map(({ analyticsOutboxKey }) => Number(analyticsOutboxKey));
}

/**
 * Cached per API key.
 *
 * This job runs once a minute; a fresh `PostHog` client per run would mean 1 440 clients
 * a day, each holding its own HTTP agent. One client per key, reused for the process's
 * life; `flush()` is called explicitly at the end of each batch.
 */
let cachedPostHogClient: undefined | { apiKey: string; client: PostHogDeliveryClient };

function createPostHogDeliveryClient(env: NodeJS.ProcessEnv): PostHogDeliveryClient {
  const apiKey = env['POSTHOG_API_KEY']?.trim();
  if (!apiKey) throw new Error('POSTHOG_API_KEY is required when analytics outbox delivery is enabled');
  if (cachedPostHogClient?.apiKey === apiKey) return cachedPostHogClient.client;

  const client = new AcknowledgedPostHogClient(apiKey, {
    flushAt: ANALYTICS_OUTBOX_BATCH_SIZE + 1,
    // PostHog's GeoIP would read the server's own address, never the person's: off for every event.
    disableGeoip: true,
    flushInterval: 0,
    host: env['POSTHOG_HOST']?.trim() || DEFAULT_POSTHOG_HOST,
  });
  cachedPostHogClient = { apiKey, client };
  return client;
}
