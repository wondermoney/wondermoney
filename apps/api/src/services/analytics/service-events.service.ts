import { createHash, randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/core';
import {
  ANALYTICS_PORTFOLIO_TRANSACTION_TYPES,
  type AnalyticsAiClient,
  type AnalyticsEmailCampaign,
  type AnalyticsEmailCategory,
  type AnalyticsEventNameFor,
  type AnalyticsEventProperties,
  type AnalyticsPortfolioTransactionType,
} from '@wondermoney/shared';
import type { Request } from 'express';

import { afterCommit } from '@app/database/after-commit';
import { DI } from '@app/database/di';
import { Appuser, AppuserAccountType } from '@entity/Appuser';
import {
  isAnalyticsOutboxEnabled,
  isCanonicalExternalUserId,
  recordAnalyticsOutboxEvent,
} from '@service/analytics/analytics-outbox.service';
import type { EmailCategory } from '@service/email/email-preferences';
import logger from '@utils/logger';

/**
 * Service events: the facts the API records for product analytics, for every user of the hosted
 * instance (`packages/shared/lib/analytics/README.md`, epic #628). Each is a catalogue event with
 * `surfaces: ['server']`, keyed by the person's external id, and written to the analytics outbox,
 * which delivers only with `ANALYTICS_OUTBOX_MODE=live`.
 *
 * Recording one never fails the change it follows: a failure is logged and dropped.
 */
export type AnalyticsPlatform = NonNullable<AnalyticsEventProperties<'user_active'>['platform']>;
export type ServiceEventName = AnalyticsEventNameFor<'server'>;

type EventEm = Pick<EntityManager, 'upsert'>;
interface RecordOptions {
  env?: NodeJS.ProcessEnv;
  /**
   * The outbox's idempotency key, sent to PostHog as `$insert_id`, so it never holds a database
   * key. A stable id makes a repeat a no-op; the default is random, for an event recorded once
   * where the change is committed.
   */
  eventId?: string;
}

/**
 * The person the event is about; a missing one (an unloaded relation) records nothing, and nor
 * does one who objected to service analytics (`analyticsObjectedAt`, Settings → Privacy). The
 * outbox worker checks the objection again before delivering.
 */
type Subject = null | (Partial<Pick<Appuser, 'accountType' | 'analyticsObjectedAt'>> & Pick<Appuser, 'externalUserId'>) | undefined;

export async function recordServiceEvent<E extends ServiceEventName>(
  em: EventEm,
  subject: Subject,
  event: E,
  properties: AnalyticsEventProperties<E>,
  options: RecordOptions = {},
): Promise<void> {
  // Accounts from before the current sign-in may have no canonical identity to send.
  const distinctId = subject?.externalUserId;
  if (typeof distinctId !== 'string' || !isCanonicalExternalUserId(distinctId)) return;
  if (subject?.analyticsObjectedAt) return;
  await afterCommit(async () => {
    try {
      await recordAnalyticsOutboxEvent(em, {
        distinctId,
        eventId: options.eventId ?? `${event}.v1:${randomUUID()}`,
        eventName: event,
        properties: withoutUndefined(properties),
      }, options.env);
    } catch (error) { // no-excuse-ok: catch -- analytics must never fail the change it follows
      logger.warn({ error, event }, 'Service analytics event not recorded');
    }
  });
}

const SIGN_IN_METHODS = new Set(['apple', 'email', 'google', 'oidc']);

/** better-auth's provider id as the catalogue's `method`: a provider added later is `other`. */
export function analyticsSignInMethod(providerId: string): AnalyticsEventProperties<'login'>['method'] {
  return SIGN_IN_METHODS.has(providerId) ? (providerId as AnalyticsEventProperties<'login'>['method']) : 'other';
}

/** One `login` per session, keyed by a hash of its id, which is a better-auth key. */
export function loginEventId(sessionId: string): string {
  return `login.v2:${createHash('sha256').update(`session:${sessionId}`).digest('hex')}`;
}

/** One `import_committed` per import: its id, hashed so the session's own id is not sent. */
export function importCommittedEventId(importId: string): string {
  return `import_committed.v1:${createHash('sha256').update(`import:${importId}`).digest('hex')}`;
}

/** The id of a person's `first_*` event: the same for every later one, so only the first is kept. */
export async function recordAccountCreated(
  em: EventEm,
  subject: Subject,
  properties: AnalyticsEventProperties<'account_created'>,
  env?: NodeJS.ProcessEnv,
): Promise<void> {
  await recordServiceEvent(em, subject, 'account_created', properties, { env });
  await recordServiceEvent(em, subject, 'first_account_created', properties, {
    env,
    eventId: firstEventId('first_account_created', subject),
  });
}

export async function recordBudgetCreated(
  em: EventEm,
  subject: Subject,
  properties: AnalyticsEventProperties<'budget_created'>,
  env?: NodeJS.ProcessEnv,
): Promise<void> {
  await recordServiceEvent(em, subject, 'budget_created', properties, { env });
  await recordServiceEvent(em, subject, 'first_budget_created', properties, {
    env,
    eventId: firstEventId('first_budget_created', subject),
  });
}

export async function recordFirstManualTransaction(
  em: EventEm,
  subject: Subject,
  properties: AnalyticsEventProperties<'first_manual_transaction_created'>,
): Promise<void> {
  await recordServiceEvent(em, subject, 'first_manual_transaction_created', properties, {
    eventId: firstEventId('first_manual_transaction_created', subject),
  });
}

export async function recordGoalCreated(
  em: EventEm,
  subject: Subject,
  properties: AnalyticsEventProperties<'goal_created'>,
  env?: NodeJS.ProcessEnv,
): Promise<void> {
  await recordServiceEvent(em, subject, 'goal_created', properties, { env });
  await recordServiceEvent(em, subject, 'first_goal_created', properties, {
    env,
    eventId: firstEventId('first_goal_created', subject),
  });
}

export async function recordPortfolioCreated(
  em: EventEm,
  subject: Subject,
  properties: AnalyticsEventProperties<'portfolio_created'>,
  env?: NodeJS.ProcessEnv,
): Promise<void> {
  await recordServiceEvent(em, subject, 'portfolio_created', properties, { env });
  await recordServiceEvent(em, subject, 'first_portfolio_created', properties, {
    env,
    eventId: firstEventId('first_portfolio_created', subject),
  });
}

const PORTFOLIO_TRANSACTION_TYPES: ReadonlySet<string> = new Set(ANALYTICS_PORTFOLIO_TRANSACTION_TYPES);

/** A `financial_transaction_type` name as the catalogue's `type`: one it does not list is `other`. */
export function analyticsPortfolioTransactionType(name: string): AnalyticsPortfolioTransactionType {
  const type = name.toLowerCase();
  return PORTFOLIO_TRANSACTION_TYPES.has(type) ? (type as AnalyticsPortfolioTransactionType) : 'other';
}

/**
 * `account_deleted`, recorded in the deletion's own transaction (`account-deletion.service.ts`)
 * while the account still has its external id; the outbox delivers it although the account is gone
 * (`EVENTS_DELIVERED_AFTER_DELETION`). Nothing for someone who objected, or for the demo account.
 */
export async function recordAccountDeleted(em: EventEm & Pick<EntityManager, 'findOne'>, appuserKey: number): Promise<void> {
  const subject = await em.findOne(Appuser, { appuserKey }, { fields: ['accountType', 'analyticsObjectedAt', 'externalUserId'], filters: false });
  if (!subject || subject.accountType === AppuserAccountType.DEMO) return;
  await recordServiceEvent(em, subject, 'account_deleted', {}, { eventId: `account_deleted.v1:${subject.externalUserId}` });
}

const AI_CLIENT_HOSTS: readonly (readonly [AnalyticsAiClient, readonly string[]])[] = [
  ['chatgpt', ['chatgpt.com', 'openai.com']],
  ['claude', ['claude.ai', 'claude.com', 'anthropic.com']],
];
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);

/**
 * Which assistant an OAuth client is, for `ai_client_connected` and `_disconnected`, from the hosts
 * of its client ID (a metadata document URL) and redirects: only the class leaves the API, never a
 * host. A client known by neither is `other`.
 */
export function analyticsAiClient(urls: readonly (null | string | undefined)[]): AnalyticsAiClient {
  const hosts = urls.flatMap((value) => {
    if (!value) return [];
    try {
      return [new URL(value).hostname.toLowerCase()];
    } catch {
      return [];
    }
  });
  for (const [client, domains] of AI_CLIENT_HOSTS) {
    if (hosts.some((host) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`)))) return client;
  }
  if (hosts.length > 0 && hosts.every((host) => LOOPBACK_HOSTS.has(host) || LOOPBACK_HOSTS.has(`[${host}]`))) return 'local';
  return 'other';
}

const INVITE_ROLES = new Set(['admin', 'member', 'viewer']);

/** A household role as the invite events' `role`, or null for one an invite never carries (owner). */
export function analyticsInviteRole(role: string): AnalyticsEventProperties<'household_invite_sent'>['role'] | null {
  return INVITE_ROLES.has(role) ? (role as AnalyticsEventProperties<'household_invite_sent'>['role']) : null;
}

/** Whether a personal API token's scopes let an AI client use the MCP server. */
export function isMcpTokenScopes(scopes: readonly string[]): boolean {
  return scopes.some((scope) => scope.startsWith('mcp:'));
}

/**
 * `ai_client_connected` for an OAuth consent, from better-auth's consent hook
 * (`mcp-oauth.ts`), which runs outside any request's entity manager: the person is looked up by
 * their better-auth id on a fork of their own.
 */
export async function recordOAuthClientConnected(
  input: Readonly<{ clientId: string; redirectUri: null | string; userId: string }>,
  em: EntityManager = DI.em.fork(),
): Promise<void> {
  const subject = await em.findOne(Appuser, { deletedAt: null, externalUserId: input.userId, recordActive: true }, { filters: false });
  await recordServiceEvent(em, subject, 'ai_client_connected', { client: analyticsAiClient([input.clientId, input.redirectUri]), method: 'oauth' });
}

function firstEventId(event: ServiceEventName, subject: Subject): string {
  return `${event}.v1:${subject?.externalUserId}`;
}

/**
 * Which client sent an authenticated request. No client names itself, so this reads how it
 * authenticated: a personal API token or MCP token is `api`, a better-auth session token in
 * `Authorization: Bearer` is the mobile app, and a session cookie is the web app.
 */
export function requestPlatform(req: Pick<Request, 'apiToken' | 'headers'>): AnalyticsPlatform {
  if (req.apiToken) return 'api';
  // A request built without headers (a job, a test double) reads as web.
  const headers = req.headers as Request['headers'] | undefined;
  return /^bearer\s/iu.test(headers?.authorization ?? '') ? 'mobile' : 'web';
}

/** The people and clients whose `user_active` this process has already recorded today. */
const recordedActiveDays = new Set<string>();
let recordedActiveDay = '';

/**
 * `user_active`, once per person, client and UTC day, on their first authenticated request from
 * that client: someone who opens the web app and then lets an AI client read their data the same
 * day is active on both. The outbox's event id (person, day and client) deduplicates across
 * processes; the in-process set saves the write on every later request.
 */
export async function recordUserActive(
  em: EventEm,
  subject: Subject,
  platform: AnalyticsPlatform,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  // The demo account is one identity shared by every visitor: not a person.
  if (!isAnalyticsOutboxEnabled(env) || !subject || subject.accountType === AppuserAccountType.DEMO) return;
  const day = now.toISOString().slice(0, 10);
  if (day !== recordedActiveDay) {
    recordedActiveDays.clear();
    recordedActiveDay = day;
  }
  const seen = `${subject.externalUserId}:${day}:${platform}`;
  if (recordedActiveDays.has(seen)) return;
  recordedActiveDays.add(seen);
  await recordServiceEvent(em, subject, 'user_active', { platform }, {
    env,
    eventId: `user_active.v2:${subject.externalUserId}:${day}:${platform}`,
  });
}

/** Maps an `EmailCategory` enum value to the catalogue's lowercase `category` enum. */
export function analyticsEmailCategory(category: EmailCategory): AnalyticsEmailCategory {
  return category.toLowerCase() as AnalyticsEmailCategory;
}

/**
 * Records `comms_email_sent` once the email provider accepts an optional email. Skips the demo
 * account, missing canonical identities, and accounts that objected to service analytics.
 */
export async function recordCommsEmailSent(
  em: EventEm,
  subject: Subject,
  properties: Readonly<{ campaign: AnalyticsEmailCampaign; category: EmailCategory; locale: AnalyticsEventProperties<'comms_email_sent'>['locale'] }>,
  options: { deliveryKey?: number | string; env?: NodeJS.ProcessEnv } = {},
): Promise<void> {
  if (!subject || subject.accountType === AppuserAccountType.DEMO) return;
  // One per recipient and campaign unless the sender has a recurring delivery. Only the digest
  // becomes the outbox's $insert_id, never a delivery row key or a person's last active day.
  const digest = createHash('sha256').update(`${subject.externalUserId}:${properties.campaign}:${options.deliveryKey ?? ''}`).digest('hex');
  await recordServiceEvent(em, subject, 'comms_email_sent', {
    campaign: properties.campaign,
    category: analyticsEmailCategory(properties.category),
    locale: properties.locale,
  }, { env: options.env, eventId: `comms_email_sent.v1:${digest}` });
}

/** Test seam: forgets the days this process recorded. */
export function resetRecordedActiveDays(): void {
  recordedActiveDays.clear();
  recordedActiveDay = '';
}

function withoutUndefined(properties: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(properties).filter(([, value]) => value !== undefined));
}
