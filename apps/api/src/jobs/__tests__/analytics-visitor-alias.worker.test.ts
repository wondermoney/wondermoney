import type { EntityManager } from '@mikro-orm/core';
import { describe, expect, it, vi } from 'vitest';

import { Appuser, AppuserAccountType } from '@entity/Appuser';
import type { Enqueue } from '@service/queue/enqueue';
import type { PgBossLike } from '@service/queue/pgboss-client';

import { enqueueAnalyticsVisitorAlias, ensureAnalyticsVisitorAliasQueue } from '../analytics-visitor-alias.queue';
import { handleAnalyticsVisitorAliasJob, TaggedPostHogAliasClient } from '../analytics-visitor-alias.worker';

const ACCOUNT_ID = 'd429ca40-d20c-4c37-bfbd-f1dbaeced27a';
const VISITOR_ID = '019d5d0b-d629-73b4-a00a-901f7c2392e9';
const LIVE = { ANALYTICS_OUTBOX_MODE: 'live', POSTHOG_API_KEY: 'test-key' };

function account(overrides: Partial<Appuser> = {}): Appuser {
  return Object.assign(new Appuser(), {
    accountType: AppuserAccountType.REGULAR,
    analyticsObjectedAt: null,
    appuserKey: 7,
    externalUserId: ACCOUNT_ID,
    ...overrides,
  });
}

const OTHER_ACCOUNT_ID = '5b0e7e1e-3f7a-4c41-9a43-2f1d4f6f0b11';

/**
 * PostHog's persons as far as the worker can change them, applied when a batch is flushed, with
 * the merge rules PostHog documents: `identify` makes the distinct id's person identified; `alias`
 * puts the alias on the distinct id's person, merging an anonymous person into it, and refuses to
 * merge two identified persons. A distinct id with no person yet joins the alias's person outright,
 * which is how an alias alone could put a second account into the first one's person.
 */
function posthogModel(options: { failFlush?: boolean } = {}) {
  let nextPerson = 1;
  const personOf = new Map<string, number>();
  const identified = new Set<number>();
  const queued: (() => void)[] = [];
  const newPerson = (distinctId: string) => {
    const person = nextPerson++;
    personOf.set(distinctId, person);
    return person;
  };
  return {
    client: {
      alias: ({ alias, distinctId }: { alias: string; distinctId: string }) => {
        queued.push(() => {
          const aliasPerson = personOf.get(alias);
          const ownPerson = personOf.get(distinctId);
          if (ownPerson === undefined) {
            if (aliasPerson === undefined) personOf.set(alias, newPerson(distinctId));
            else personOf.set(distinctId, aliasPerson);
            return;
          }
          if (aliasPerson === undefined) return void personOf.set(alias, ownPerson);
          if (aliasPerson === ownPerson || (identified.has(aliasPerson) && identified.has(ownPerson))) return;
          for (const [id, person] of personOf) if (person === aliasPerson) personOf.set(id, ownPerson);
        });
      },
      flush: () => {
        if (options.failFlush) return Promise.reject(new Error('PostHog unavailable'));
        for (const apply of queued.splice(0)) apply();
        return Promise.resolve();
      },
      identify: ({ distinctId }: { distinctId: string; properties?: Record<string, unknown> }) => {
        queued.push(() => { identified.add(personOf.get(distinctId) ?? newPerson(distinctId)); });
      },
    },
    linked: () => personOf.size > 0,
    samePerson: (a: string, b: string) => personOf.has(a) && personOf.get(a) === personOf.get(b),
  };
}

const quietLogger = { info: vi.fn(), warn: vi.fn() };

function run(
  data: unknown,
  deps: { appuser?: Appuser | null; env?: NodeJS.ProcessEnv; failFlush?: boolean; posthog?: ReturnType<typeof posthogModel> } = {},
) {
  const posthog = deps.posthog ?? posthogModel({ failFlush: deps.failFlush });
  const findOne = vi.fn((_entity: unknown, where: { externalUserId: string }) => Promise.resolve(
    deps.appuser === undefined
      ? ([ACCOUNT_ID, OTHER_ACCOUNT_ID].includes(where.externalUserId) ? account({ externalUserId: where.externalUserId }) : null)
      : deps.appuser,
  ));
  const outcome = handleAnalyticsVisitorAliasJob({ data, id: 'job-1' }, {
    em: { findOne } as unknown as Pick<EntityManager, 'findOne'>,
    env: deps.env ?? LIVE,
    logger: quietLogger,
    posthogClient: posthog.client,
  });
  return { outcome, posthog };
}

describe('linking a website visitor to the account they created', () => {
  it("makes the visitor's id an alias of the account in PostHog", async () => {
    const { outcome, posthog } = run({ alias: VISITOR_ID, distinctId: ACCOUNT_ID });

    await expect(outcome).resolves.toBe('delivered');
    expect(posthog.samePerson(ACCOUNT_ID, VISITOR_ID)).toBe(true);
  });

  it('never puts a second account into the first one: a visitor id reused by another signup links nothing', async () => {
    const posthog = posthogModel();
    await run({ alias: VISITOR_ID, distinctId: ACCOUNT_ID }, { posthog }).outcome;

    // The same browser's id on a second signup: a shared computer, or a copied signup link.
    await run({ alias: VISITOR_ID, distinctId: OTHER_ACCOUNT_ID }, { posthog }).outcome;

    expect(posthog.samePerson(OTHER_ACCOUNT_ID, ACCOUNT_ID)).toBe(false);
    expect(posthog.samePerson(ACCOUNT_ID, VISITOR_ID)).toBe(true);
  });

  it('tags the identify and the alias it sends with the app, the server and its environment', async () => {
    const fetch = vi.fn((_url: string, _init: { body: string }) => Promise.resolve({ json: () => Promise.resolve({}), status: 200, text: () => Promise.resolve('') }));
    const client = new TaggedPostHogAliasClient('test-key', { disableCompression: true, fetch, fetchRetryCount: 0, flushAt: 1, flushInterval: 0 });

    await expect(handleAnalyticsVisitorAliasJob({ data: { alias: VISITOR_ID, distinctId: ACCOUNT_ID }, id: 'job-1' }, {
      em: { findOne: () => Promise.resolve(account({ externalUserId: ACCOUNT_ID })) } as unknown as Pick<EntityManager, 'findOne'>,
      env: { ...LIVE, APP_ENV: 'staging' },
      logger: quietLogger,
      posthogClient: client,
    })).resolves.toBe('delivered');

    const sent = fetch.mock.calls.flatMap(([, init]) => (JSON.parse(init.body) as { batch: { event: string; properties: Record<string, unknown> }[] }).batch);
    expect(sent.map((event) => [event.event, event.properties['app'], event.properties['surface'], event.properties['environment']])).toEqual([
      ['$identify', 'wondermoney', 'server', 'staging'],
      ['$create_alias', 'wondermoney', 'server', 'staging'],
    ]);
    expect(sent[1]?.properties).toMatchObject({ alias: VISITOR_ID, distinct_id: ACCOUNT_ID });
    expect(sent[0]?.properties).not.toHaveProperty('$set.app');
  });

  it('links nothing while this server sends no service analytics', async () => {
    const { outcome, posthog } = run({ alias: VISITOR_ID, distinctId: ACCOUNT_ID }, { env: { ANALYTICS_OUTBOX_MODE: 'off' } });

    await expect(outcome).resolves.toBe('disabled');
    expect(posthog.linked()).toBe(false);
  });

  it('links nothing for a person who objected to service analytics after signing up', async () => {
    const { outcome, posthog } = run({ alias: VISITOR_ID, distinctId: ACCOUNT_ID }, { appuser: account({ analyticsObjectedAt: new Date() }) });

    await expect(outcome).resolves.toBe('skipped');
    expect(posthog.linked()).toBe(false);
  });

  it('links nothing to the shared demo account or to an account that is gone', async () => {
    for (const appuser of [account({ accountType: AppuserAccountType.DEMO }), null]) {
      const { outcome, posthog } = run({ alias: VISITOR_ID, distinctId: ACCOUNT_ID }, { appuser });

      await expect(outcome).resolves.toBe('skipped');
      expect(posthog.linked()).toBe(false);
    }
  });

  it("drops an alias that is not a website visitor's id, such as another account's id", async () => {
    for (const alias of [OTHER_ACCOUNT_ID, ACCOUNT_ID, VISITOR_ID.toUpperCase(), 'person@example.com']) {
      const { outcome, posthog } = run({ alias, distinctId: ACCOUNT_ID });

      await expect(outcome).resolves.toBe('skipped');
      expect(posthog.linked()).toBe(false);
    }
  });

  it('fails the job when PostHog does not take the link, so pg-boss tries again', async () => {
    const { outcome } = run({ alias: VISITOR_ID, distinctId: ACCOUNT_ID }, { failFlush: true });

    await expect(outcome).rejects.toThrow('PostHog unavailable');
  });
});

/** pg-boss's own check (attorney.assertObjectName): anything else crashes the worker at start-up. */
const PG_BOSS_NAME = /^[\w./-]+$/u;

describe('analytics visitor alias queue', () => {
  it('gives pg-boss only names it accepts', async () => {
    const names: string[] = [];
    const boss = { createQueue: (name: string) => { names.push(name); return Promise.resolve(); } } as unknown as Pick<PgBossLike, 'createQueue'>;
    await ensureAnalyticsVisitorAliasQueue(boss);
    const enqueue = {
      send: (queue: string) => { names.push(queue); return Promise.resolve('job'); },
      sendAfter: (queue: string) => { names.push(queue); return Promise.resolve('job'); },
    } as unknown as Enqueue;
    await enqueueAnalyticsVisitorAlias({ alias: VISITOR_ID, distinctId: ACCOUNT_ID }, { enqueue });

    expect(names).toHaveLength(2);
    for (const name of names) expect(name).toMatch(PG_BOSS_NAME);
  });

  it('queues one link per visitor id: a second signup with the same id queues nothing', async () => {
    // pg-boss's throttle: one job per singleton key and time slot, while the job is kept.
    const jobs = new Map<string>();
    const enqueue = {
      send: (_queue: string, payload: unknown, options?: { singletonKey?: string; singletonSeconds?: number }) => {
        const key = options?.singletonSeconds ? options.singletonKey : undefined;
        if (key === undefined) return Promise.resolve(String(jobs.set(String(jobs.size), payload).size));
        if (jobs.has(key)) return Promise.resolve(null);
        jobs.set(key, payload);
        return Promise.resolve('job');
      },
      sendAfter: () => Promise.resolve(null),
    } as unknown as Enqueue;

    await enqueueAnalyticsVisitorAlias({ alias: VISITOR_ID, distinctId: ACCOUNT_ID }, { enqueue });
    await enqueueAnalyticsVisitorAlias({ alias: VISITOR_ID, distinctId: OTHER_ACCOUNT_ID }, { enqueue });

    expect([...jobs.values()]).toEqual([{ alias: VISITOR_ID, distinctId: ACCOUNT_ID }]);
  });

  it('never throws at the caller: a payload it would refuse is a rejected promise', async () => {
    const enqueue = { send: vi.fn(), sendAfter: vi.fn() } as unknown as Enqueue;

    const queued = enqueueAnalyticsVisitorAlias({ alias: 'person@example.com', distinctId: ACCOUNT_ID }, { enqueue });

    await expect(queued).rejects.toThrow();
  });
});
