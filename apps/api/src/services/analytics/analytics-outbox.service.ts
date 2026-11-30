import type { EntityManager } from '@mikro-orm/core';
import { ANALYTICS_EVENTS, type AnalyticsCatalogue, analyticsEventProblems, analyticsSuperProperties, toAnalyticsEnvironment } from '@wondermoney/shared';

import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';

const EVENT_ID_MAX_LENGTH = 255;
const EVENT_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;
const EMAIL_VALUE_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const FORBIDDEN_PROPERTY_KEYS = new Set([
  'email',
  'emailaddress',
  'externaluserid',
  'fullname',
  'password',
  'promocodeorreferralcode',
  'promocodeorreferralorigin',
  'set',
  'token',
]);

// Canonical lowercase UUID only: a near-miss (wrong case, whitespace, an email) is not an
// identity, and must never reach the analytics provider as one.
const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * Events about an account's end, recorded in the deletion's transaction: by the time the worker
 * reads them the account has lost its external id, so they are delivered without one. Whether the
 * person objected was checked when the event was recorded, and a deleted account cannot object.
 */
export const EVENTS_DELIVERED_AFTER_DELETION: ReadonlySet<string> = new Set(['account_deleted']);

export interface AnalyticsOutboxEventInput {
  distinctId: string;
  eventId: string;
  eventName: string;
  properties: Record<string, unknown>;
}

/**
 * The tags every server event carries (`super-properties.ts` in `@wondermoney/shared`): this app,
 * the server, and the deployment from the same setting as the rest of the API (`APP_ENV`, then
 * `DEPLOY_ENV`, then `NODE_ENV`). Added when an event is delivered (the outbox worker, the visitor alias
 * job), so a stored row stays the catalogue's properties alone.
 */
export function hasSensitiveAnalyticsProperties(properties: Record<string, unknown>): boolean {
  return containsSensitiveValue(properties, new WeakSet<object>());
}

export function isCanonicalExternalUserId(externalUserId: string): boolean {
  return CANONICAL_UUID.test(externalUserId);
}

export function serverSuperProperties(env: NodeJS.ProcessEnv = process.env) {
  return analyticsSuperProperties('server', toAnalyticsEnvironment(env['APP_ENV'] ?? env['DEPLOY_ENV'] ?? env['NODE_ENV']));
}

/**
 * The properties as the outbox stores them: an optional catalogue property with no value
 * (`undefined` or `null`) is left out. The jsonb column keeps an `undefined` as `null`, which the
 * delivery worker's catalogue check reads as a value and refuses, so the whole event would be
 * dropped. A required property is kept whatever it holds, for the catalogue check to refuse.
 */
export function withoutAbsentOptionalProperties(
  eventName: string,
  properties: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const catalogue: AnalyticsCatalogue = ANALYTICS_EVENTS;
  const spec = Object.hasOwn(catalogue, eventName) ? catalogue[eventName] : undefined;
  return Object.fromEntries(Object.entries(properties).filter(([key, value]) => {
    if (value !== undefined && value !== null) return true;
    const property = spec && Object.hasOwn(spec.properties, key) ? spec.properties[key] : undefined;
    return !property?.optional;
  }));
}

/**
 * Throws unless the event may be written: a canonical identity, a valid id and name, nothing
 * sensitive, and a catalogued service event with exactly its properties. Checked whether or not
 * delivery is on, so a drift fails in tests and on every server alike.
 */
export function assertAnalyticsOutboxEvent(input: AnalyticsOutboxEventInput): void {
  if (!isCanonicalExternalUserId(input.distinctId)) {
    throw new Error('Analytics outbox distinctId must be a canonical lowercase external UUID');
  }
  if (input.eventId.length === 0 || input.eventId.length > EVENT_ID_MAX_LENGTH) {
    throw new Error('Analytics outbox eventId is invalid');
  }
  if (!EVENT_NAME_PATTERN.test(input.eventName)) {
    throw new Error('Analytics outbox eventName is invalid');
  }
  if (hasSensitiveAnalyticsProperties(input.properties)) {
    throw new Error('Analytics outbox properties contain sensitive data');
  }
  // Only a catalogued service event, with exactly its properties (`@wondermoney/shared`'s
  // ANALYTICS_EVENTS). The problems name keys, never values.
  // `$insert_id` is the outbox's own, set from the event id on write.
  const { $insert_id: _insertId, ...properties } = input.properties;
  const problems = analyticsEventProblems(ANALYTICS_EVENTS, 'server', input.eventName, properties);
  if (problems.length > 0) {
    throw new Error(`Analytics outbox event refused: ${problems.join('; ')}`);
  }
}

/**
 * The properties an outbox row stores for the event: its optional properties with no value left
 * out (`withoutAbsentOptionalProperties`), checked (`assertAnalyticsOutboxEvent`, which throws),
 * and the row's own `$insert_id`. Every writer of an outbox row stores what this returns.
 */
export function analyticsOutboxRowProperties(input: AnalyticsOutboxEventInput): Record<string, unknown> {
  const properties = withoutAbsentOptionalProperties(input.eventName, input.properties);
  assertAnalyticsOutboxEvent({ ...input, properties });
  return { ...properties, $insert_id: input.eventId };
}

/**
 * Product analytics are opt-in: the worker delivers only with ANALYTICS_OUTBOX_MODE=live (and a
 * POSTHOG_API_KEY). Anything else, including an unset mode, is off, and then no outbox rows are
 * written either, so a self-hosted instance never accumulates events it will not send. Set the
 * mode on both the API and the worker: each writes rows.
 */
export function isAnalyticsOutboxEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['ANALYTICS_OUTBOX_MODE']?.trim() === 'live';
}

export async function recordAnalyticsOutboxEvent(
  em: Pick<EntityManager, 'upsert'>,
  input: AnalyticsOutboxEventInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const properties = analyticsOutboxRowProperties(input);
  if (!isAnalyticsOutboxEnabled(env)) return;
  const timestamp = new Date();
  await em.upsert(
    AnalyticsOutbox,
    {
      createdAt: timestamp,
      distinctId: input.distinctId,
      eventId: input.eventId,
      eventName: input.eventName,
      properties,
      updatedAt: timestamp,
    },
    { onConflictAction: 'ignore', onConflictFields: ['eventId'] },
  );
}

function containsSensitiveValue(value: unknown, seen: WeakSet<object>): boolean {
  if (typeof value === 'string') return EMAIL_VALUE_PATTERN.test(value);
  if (value === null || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);

  if (Array.isArray(value)) return value.some((entry) => containsSensitiveValue(entry, seen));

  return Object.entries(value).some(([key, entry]) => {
    const normalizedKey = key.replaceAll(/[^a-z0-9]/gi, '').toLowerCase();
    return FORBIDDEN_PROPERTY_KEYS.has(normalizedKey) || containsSensitiveValue(entry, seen);
  });
}
