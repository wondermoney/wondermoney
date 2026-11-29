import type { EntityManager } from '@mikro-orm/core';
import { describe, expect, it, vi } from 'vitest';

import { Appuser, AppuserAccountType } from '@entity/Appuser';
import type { Enqueue } from '@service/queue/enqueue';
import type { PgBossLike } from '@service/queue/pgboss-client';

import { enqueueAnalyticsVisitorAlias, ensureAnalyticsVisitorAliasQueue } from '../analytics-visitor-alias.queue';
import { handleAnalyticsVisitorAliasJob } from '../analytics-visitor-alias.worker';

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

/** PostHog as the worker sees it: the links it was asked to make, kept only once flushed. */
function posthogDouble(options: { failFlush?: boolean } = {}) {
  const queued: { alias: string; distinctId: string }[] = [];
  const sent: { alias: string; distinctId: string }[] = [];
  return {
    client: {
      alias: (input: { alias: string; distinctId: string }) => { queued.push(input); },
      flush: () => {
        if (options.failFlush) return Promise.reject(new Error('PostHog unavailable'));
        sent.push(...queued.splice(0));
        return Promise.resolve();
      },
    },
    sent,
  };
}

const quietLogger = { info: vi.fn(), warn: vi.fn() };

function run(data: unknown, deps: { appuser?: Appuser | null; env?: NodeJS.ProcessEnv; failFlush?: boolean } = {}) {
  const posthog = posthogDouble({ failFlush: deps.failFlush });
  const findOne = vi.fn((_entity: unknown, where: { externalUserId: string }) =>
    Promise.resolve(deps.appuser === undefined ? (where.externalUserId === ACCOUNT_ID ? account() : null) : deps.appuser));
  const outcome = handleAnalyticsVisitorAliasJob({ data, id: 'job-1' }, {
    em: { findOne } as unknown as Pick<EntityManager, 'findOne'>,
    env: deps.env ?? LIVE,
    logger: quietLogger,
    posthogClient: posthog.client,
  });
  return { outcome, sent: posthog.sent };
}

describe('linking a website visitor to the account they created', () => {
  it("makes the visitor's id an alias of the account in PostHog", async () => {
    const { outcome, sent } = run({ alias: VISITOR_ID, distinctId: ACCOUNT_ID });

    await expect(outcome).resolves.toBe('delivered');
    expect(sent).toEqual([{ alias: VISITOR_ID, distinctId: ACCOUNT_ID }]);
  });

  it('links nothing while this server sends no service analytics', async () => {
    const { outcome, sent } = run({ alias: VISITOR_ID, distinctId: ACCOUNT_ID }, { env: { ANALYTICS_OUTBOX_MODE: 'off' } });

    await expect(outcome).resolves.toBe('disabled');
    expect(sent).toEqual([]);
  });

  it('links nothing for a person who objected to service analytics after signing up', async () => {
    const { outcome, sent } = run({ alias: VISITOR_ID, distinctId: ACCOUNT_ID }, { appuser: account({ analyticsObjectedAt: new Date() }) });

    await expect(outcome).resolves.toBe('skipped');
    expect(sent).toEqual([]);
  });

  it('links nothing to the shared demo account or to an account that is gone', async () => {
    for (const appuser of [account({ accountType: AppuserAccountType.DEMO }), null]) {
      const { outcome, sent } = run({ alias: VISITOR_ID, distinctId: ACCOUNT_ID }, { appuser });

      await expect(outcome).resolves.toBe('skipped');
      expect(sent).toEqual([]);
    }
  });

  it("never merges two accounts: an alias that is not a website visitor's id is dropped", async () => {
    const otherAccount = '5b0e7e1e-3f7a-4c41-9a43-2f1d4f6f0b11';
    for (const alias of [otherAccount, ACCOUNT_ID, VISITOR_ID.toUpperCase(), 'person@example.com']) {
      const { outcome, sent } = run({ alias, distinctId: ACCOUNT_ID });

      await expect(outcome).resolves.toBe('skipped');
      expect(sent).toEqual([]);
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
});
