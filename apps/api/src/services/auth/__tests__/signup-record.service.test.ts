import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({
  transactional: vi.fn(),
}));

vi.mock('@app/database/di', () => ({
  DI: { em: { transactional: mocked.transactional } },
}));

import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { Appuser, SupportedLanguages } from '@entity/Appuser';

import { AppuserRepository } from '../../../database/repositories/AppuserRepository';
import { recordSignup } from '../signup-record.service';

beforeEach(() => {
  mocked.transactional.mockReset();
  vi.unstubAllEnvs();
  vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
});

const signupInput = {
  email: 'person@example.com',
  externalUserId: 'd429ca40-d20c-4c37-bfbd-f1dbaeced27a',
  firstName: 'Person',
  language: SupportedLanguages.EN,
  method: 'email',
  platform: 'web',
} as const;

/**
 * An in-memory stand-in for the database: committed appusers keyed by external id, plus the
 * analytics rows that committed with them. A flush that finds the appuser already committed
 * fails with the unique-violation code, like Postgres would.
 */
function fakeDatabase() {
  const appusers = new Map<string, Appuser>();
  const outbox: AnalyticsOutbox[] = [];
  let nextKey = 40;
  let readGate: Promise<void> = Promise.resolve();
  const holdInitialReads = (readers: number) => {
    let release: () => void = () => undefined;
    readGate = new Promise<void>((resolve) => { release = resolve; });
    let waiting = 0;
    return () => {
      waiting += 1;
      if (waiting === readers) release();
    };
  };
  let onInitialRead: () => void = () => undefined;

  mocked.transactional.mockImplementation(async (callback: (em: unknown) => Promise<unknown>) => {
    const staged: object[] = [];
    let created: Appuser | undefined;
    const tx = {
      flush: vi.fn(() => {
        if (created && appusers.has(created.externalUserId)) {
          return Promise.reject(Object.assign(new Error('duplicate key'), { code: '23505' }));
        }
        if (created) appusers.set(created.externalUserId, created);
        outbox.push(...staged.filter((row): row is AnalyticsOutbox => row instanceof AnalyticsOutbox));
        staged.length = 0;
        return Promise.resolve();
      }),
      // The first-account check (instance-admin.service.ts): this server already has accounts.
      getConnection: vi.fn(() => ({ execute: vi.fn(() => Promise.resolve([{ exists: true }])) })),
      getRepository: vi.fn(() => ({
        createUser: vi.fn((input: { email: string; externalUserId: string; language: SupportedLanguages }) => {
          nextKey += 1;
          created = Object.assign(new Appuser(), { appuserKey: nextKey, emailAddress: input.email, externalUserId: input.externalUserId, language: input.language });
          return Promise.resolve(created);
        }),
        getUserByExternalId: vi.fn(async (externalUserId: string) => {
          const committed = appusers.get(externalUserId);
          if (committed) return committed;
          onInitialRead();
          await readGate;
          return appusers.get(externalUserId) ?? null;
        }),
      })),
      getTransactionContext: vi.fn(() => undefined),
      persist: vi.fn((entity: object) => {
        staged.push(entity);
      }),
    };
    return callback(tx);
  });

  return {
    appusers,
    outbox,
    raceInitialReads(readers: number) {
      onInitialRead = holdInitialReads(readers);
    },
  };
}

describe('AppuserRepository createUser baseline', () => {
  it('normalizes email and leaves marketing opt-in unset when receiveUpdates is false', async () => {
    // Given: the current repository dependencies and an explicit opt-out
    const currency = { code: 'EUR', currencyKey: 1 };
    const em = {
      findOne: vi.fn().mockResolvedValue(null),
      findOneOrFail: vi.fn().mockResolvedValue(currency),
      flush: vi.fn().mockResolvedValue(undefined),
      persist: vi.fn(),
    };
    em.persist.mockReturnValue(em);
    const repository: AppuserRepository = Reflect.construct(AppuserRepository, [em, Appuser]);

    // When: the repository creates the user
    const appuser = await repository.createUser({
      email: '  Person@Example.COM ',
      externalUserId: 'd429ca40-d20c-4c37-bfbd-f1dbaeced27a',
      receiveUpdates: false,
    });

    // Then: its existing normalization/default behavior is preserved
    expect(appuser).toMatchObject({
      currencyKey: currency,
      emailAddress: 'person@example.com',
      externalUserId: 'd429ca40-d20c-4c37-bfbd-f1dbaeced27a',
      firstName: 'person',
    });
    expect(appuser.marketingOptIn).toBeUndefined();
    expect(em.flush).toHaveBeenCalledOnce();
  });
});

describe('recordSignup', () => {
  it('creates the appuser and one signup analytics event', async () => {
    const db = fakeDatabase();

    const result = await recordSignup(signupInput);

    expect(result.created).toBe(true);
    expect(db.appusers.get(signupInput.externalUserId)).toBe(result.appuser);
    expect(db.outbox).toHaveLength(1);
    expect(db.outbox[0]).toMatchObject({
      distinctId: signupInput.externalUserId,
      eventId: `signup.v1:${signupInput.externalUserId}`,
      eventName: 'signup',
      properties: { locale: 'EN', method: 'email', platform: 'web' },
    });
  });

  it('records an Italian account as IT, like every other account language', async () => {
    const db = fakeDatabase();

    await recordSignup({ ...signupInput, language: SupportedLanguages.IT });

    expect(db.outbox[0]?.properties).toMatchObject({ locale: 'IT' });
  });

  it('keeps the sign-up\'s country on the account while analytics delivery is on, and nothing else of the address', async () => {
    const db = fakeDatabase();

    const { appuser } = await recordSignup({ ...signupInput, country: 'PT' });

    expect(appuser.signupCountry).toBe('PT');
    expect(db.outbox[0]?.properties).not.toHaveProperty('country');
  });

  it('keeps no country while analytics delivery is off', async () => {
    fakeDatabase();
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'off');
    try {
      const { appuser } = await recordSignup({ ...signupInput, country: 'PT' });
      expect(appuser.signupCountry).toBeUndefined();
    } finally {
      vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    }
  });

  it('records which app the person signed up in', async () => {
    const db = fakeDatabase();

    await recordSignup({ ...signupInput, platform: 'mobile' });

    expect(db.outbox[0]?.properties).toMatchObject({ platform: 'mobile' });
  });

  it('records the landing page the signup came from on the signup event', async () => {
    const db = fakeDatabase();

    await recordSignup({ ...signupInput, landingSource: 'toolMortgage' });

    expect(db.outbox[0]?.properties).toMatchObject({ landing_source: 'toolMortgage' });
  });

  it('leaves the landing source off a signup that did not come from a landing page', async () => {
    const db = fakeDatabase();

    await recordSignup(signupInput);

    expect(db.outbox[0]?.properties).not.toHaveProperty('landing_source');
  });

  // The outbox's jsonb would keep a null, and the delivery worker refuses the whole event for it.
  it.each([undefined, null])('leaves out a landing source and referrer class that are %s', async (value) => {
    const db = fakeDatabase();

    await recordSignup({ ...signupInput, landingSource: value as unknown as string, referrerClass: value as unknown as 'ai_assistant' });

    expect(db.outbox).toHaveLength(1);
    expect(db.outbox[0]?.properties).toEqual({ $insert_id: `signup.v1:${signupInput.externalUserId}`, locale: 'EN', method: 'email', platform: 'web' });
  });

  it('records the referrer class on the signup event, beside the landing source', async () => {
    const db = fakeDatabase();

    await recordSignup({ ...signupInput, landingSource: 'toolMortgage', referrerClass: 'ai_assistant' });

    expect(db.outbox[0]?.properties).toMatchObject({ landing_source: 'toolMortgage', referrer_class: 'ai_assistant' });
  });

  it('leaves the referrer class off a signup sent without one', async () => {
    const db = fakeDatabase();

    await recordSignup(signupInput);

    expect(db.outbox[0]?.properties).not.toHaveProperty('referrer_class');
  });

  it('records from_demo on signup when initiated from the demo banner, and omits it otherwise', async () => {
    const db = fakeDatabase();

    await recordSignup({ ...signupInput, fromDemo: true });

    expect(db.outbox[0]?.properties).toMatchObject({ from_demo: true });

    const db2 = fakeDatabase();
    await recordSignup(signupInput);
    expect(db2.outbox[0]?.properties).not.toHaveProperty('from_demo');
  });

  const landingVisitorId = '019d5d0b-d629-73b4-a00a-901f7c2392e9';
  const signupVisitorId = '019d5d0c-1a2b-7c3d-8e4f-5a6b7c8d9e0f';

  it("links a new account to the website visit it came from", async () => {
    fakeDatabase();

    const result = await recordSignup({ ...signupInput, landingVisitorId });

    expect(result.visitorAliases).toEqual([{ alias: landingVisitorId, distinctId: signupInput.externalUserId }]);
  });

  it('links a new account to the signup page it was made on, beside the website visit', async () => {
    fakeDatabase();
    expect((await recordSignup({ ...signupInput, signupVisitorId })).visitorAliases)
      .toEqual([{ alias: signupVisitorId, distinctId: signupInput.externalUserId }]);

    fakeDatabase();
    expect((await recordSignup({ ...signupInput, landingVisitorId, signupVisitorId })).visitorAliases).toEqual([
      { alias: landingVisitorId, distinctId: signupInput.externalUserId },
      { alias: signupVisitorId, distinctId: signupInput.externalUserId },
    ]);
  });

  it('links an id sent as both the visit and the signup page once', async () => {
    fakeDatabase();

    const result = await recordSignup({ ...signupInput, landingVisitorId, signupVisitorId: landingVisitorId });

    expect(result.visitorAliases).toEqual([{ alias: landingVisitorId, distinctId: signupInput.externalUserId }]);
  });

  it('links nothing to a signup that brought no id, or while delivery is off', async () => {
    fakeDatabase();
    expect((await recordSignup(signupInput)).visitorAliases).toEqual([]);

    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'off');
    fakeDatabase();
    expect((await recordSignup({ ...signupInput, landingVisitorId, signupVisitorId })).visitorAliases).toEqual([]);
  });

  it('links a visit or a signup page only to a new account, never to one that already existed', async () => {
    fakeDatabase();
    await recordSignup(signupInput);

    const replay = await recordSignup({ ...signupInput, landingVisitorId, signupVisitorId });

    expect(replay.created).toBe(false);
    expect(replay.visitorAliases).toBeUndefined();
  });

  it("never links an account's own id, or anything but a visitor id, as a visit or a signup page", async () => {
    for (const id of [signupInput.externalUserId, '5b0e7e1e-3f7a-4c41-9a43-2f1d4f6f0b11', 'person@example.com']) {
      fakeDatabase();
      expect((await recordSignup({ ...signupInput, landingVisitorId: id, signupVisitorId: id })).visitorAliases).toEqual([]);
    }
  });

  it('creates the appuser but no analytics event while delivery is off', async () => {
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'off');
    const db = fakeDatabase();

    const result = await recordSignup(signupInput);

    expect(result.created).toBe(true);
    expect(db.appusers.get(signupInput.externalUserId)).toBe(result.appuser);
    expect(db.outbox).toHaveLength(0);
  });

  it('keeps email and names out of the analytics event', async () => {
    const db = fakeDatabase();

    await recordSignup(signupInput);

    expect(JSON.stringify(db.outbox[0]?.properties)).not.toContain('person@example.com');
    expect(JSON.stringify(db.outbox[0]?.properties)).not.toContain('Person');
  });

  it('replays an existing signup without creating anything', async () => {
    const db = fakeDatabase();
    const first = await recordSignup(signupInput);

    const replay = await recordSignup(signupInput);

    expect(replay).toEqual({ appuser: first.appuser, created: false });
    expect(db.appusers).toHaveLength(1);
    expect(db.outbox).toHaveLength(1);
  });

  it('fulfils two simultaneous callbacks with exactly one created appuser', async () => {
    const db = fakeDatabase();
    db.raceInitialReads(2);

    const outcomes = await Promise.all([recordSignup(signupInput), recordSignup(signupInput)]);

    expect(outcomes.map(({ created }) => created).sort()).toEqual([false, true]);
    expect(outcomes[0].appuser).toBe(outcomes[1].appuser);
    expect(db.appusers).toHaveLength(1);
    expect(db.outbox).toHaveLength(1);
  });

  it('rejects a non-UUID external identity before opening a transaction', async () => {
    fakeDatabase();

    await expect(recordSignup({ ...signupInput, externalUserId: 'person+unsafe@example.com' })).rejects.toThrow();
    expect(mocked.transactional).not.toHaveBeenCalled();
  });

  it('propagates an error that is not a duplicate signup', async () => {
    mocked.transactional.mockRejectedValue(new Error('connection lost'));

    await expect(recordSignup(signupInput)).rejects.toThrow('connection lost');
  });
});
