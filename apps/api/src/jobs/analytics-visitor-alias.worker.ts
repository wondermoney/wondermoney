import type { EntityManager } from '@mikro-orm/core';
import type { Logger } from 'pino';
import { PostHog } from 'posthog-node';

import { DI } from '@app/database/di';
import { parseAnalyticsVisitorAliasPayload } from '@app/jobs/analytics-visitor-alias.queue';
import { Appuser, AppuserAccountType } from '@entity/Appuser';
import { isAnalyticsOutboxEnabled, serverSuperProperties } from '@service/analytics/analytics-outbox.service';
import logger from '@utils/logger';

const DEFAULT_POSTHOG_HOST = 'https://eu.i.posthog.com';

export type AnalyticsVisitorAliasOutcome = 'delivered' | 'disabled' | 'skipped';

/**
 * The part of posthog-node this job uses: queue the calls, then send them and wait for the answer.
 * `properties` are the `$identify` and `$create_alias` events' own: the server's tags
 * (`serverSuperProperties`), never person properties.
 */
export interface PostHogAliasClient {
  alias(input: { alias: string; distinctId: string; properties?: Record<string, string> }): void;
  flush(): Promise<void>;
  identify(input: { distinctId: string; properties?: Record<string, string> }): void;
}

/**
 * posthog-node's `identify` reads its properties as person properties and its `alias` takes none,
 * so the two events are sent through its stateless calls, which carry event properties.
 */
interface AnalyticsVisitorAliasDeps {
  em?: Pick<EntityManager, 'findOne'>;
  env?: NodeJS.ProcessEnv;
  logger?: Pick<Logger, 'info' | 'warn'>;
  posthogClient?: PostHogAliasClient;
}

export class TaggedPostHogAliasClient extends PostHog implements PostHogAliasClient {
  override alias(input: { alias: string; distinctId: string; properties?: Record<string, string> }): void {
    this.aliasStateless(input.alias, input.distinctId, input.properties);
  }

  override identify(input: { distinctId: string; properties?: Record<string, string> }): void {
    this.identifyStateless(input.distinctId, input.properties);
  }
}

/**
 * Makes a visitor's PostHog id (the website's, or the app's signup page's) an alias of the new
 * account's distinct id, so the visit's page views, the signup page's events and the account's
 * events are one person (`docs/landing-attribution.md`).
 *
 * Held to the same rules as the analytics outbox (`analytics-outbox.worker.ts`): nothing is sent
 * unless `ANALYTICS_OUTBOX_MODE=live`, and nothing for an account that is gone, is the shared demo,
 * or objected to service analytics before the job ran. A payload that is not a visitor id and an
 * account id is dropped, never retried; a PostHog failure is thrown, so pg-boss retries it.
 *
 * The account is identified first, with no properties, so it has an identified person of its own
 * before the alias. A visitor id can come back on a second signup (a shared computer keeps it for
 * up to a year, a copied link carries it), and its person is then the first account's: PostHog
 * refuses to merge two identified persons, so the second account is never put into the first one.
 * The queue also takes one job per visitor id (`analytics-visitor-alias.queue.ts`).
 */
export async function handleAnalyticsVisitorAliasJob(
  job: { data?: unknown; id: string },
  deps: AnalyticsVisitorAliasDeps = {},
): Promise<AnalyticsVisitorAliasOutcome> {
  const env = deps.env ?? process.env;
  const log = deps.logger ?? logger;
  if (!isAnalyticsOutboxEnabled(env)) return 'disabled';

  let payload: ReturnType<typeof parseAnalyticsVisitorAliasPayload>;
  try {
    payload = parseAnalyticsVisitorAliasPayload(job.data);
  } catch { // no-excuse-ok: catch -- a malformed payload can never succeed; dropping it is the outcome
    log.warn({ jobId: job.id, reason: 'invalid_payload' }, 'Analytics visitor alias dropped');
    return 'skipped';
  }

  const em = deps.em ?? DI.em;
  const appuser = await em.findOne(Appuser, { deletedAt: null, externalUserId: payload.distinctId, recordActive: true });
  if (!appuser || appuser.accountType === AppuserAccountType.DEMO || appuser.analyticsObjectedAt) {
    log.info({ jobId: job.id, reason: appuser ? 'not_eligible' : 'appuser_not_found' }, 'Analytics visitor alias dropped');
    return 'skipped';
  }

  const client = deps.posthogClient ?? createPostHogAliasClient(env);
  const properties = { ...serverSuperProperties(env) };
  client.identify({ distinctId: payload.distinctId, properties });
  client.alias({ alias: payload.alias, distinctId: payload.distinctId, properties });
  await client.flush();
  return 'delivered';
}

/** One client per API key for the process's life, as the outbox worker keeps its own. */
let cachedClient: undefined | { apiKey: string; client: PostHogAliasClient };

function createPostHogAliasClient(env: NodeJS.ProcessEnv): PostHogAliasClient {
  const apiKey = env['POSTHOG_API_KEY']?.trim();
  if (!apiKey) throw new Error('POSTHOG_API_KEY is required when analytics outbox delivery is enabled');
  if (cachedClient?.apiKey === apiKey) return cachedClient.client;

  const client = new TaggedPostHogAliasClient(apiKey, {
    flushAt: 1,
    flushInterval: 0,
    host: env['POSTHOG_HOST']?.trim() || DEFAULT_POSTHOG_HOST,
  });
  cachedClient = { apiKey, client };
  return client;
}
