import { LockMode } from '@mikro-orm/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { Appuser, AppuserAccountType } from '@entity/Appuser';

import {
  AcknowledgedPostHogClient,
  deliverAnalyticsOutboxBatch,
  handleAnalyticsOutboxJob,
  purgeStaleAnalyticsOutboxRows,
} from '../analytics-outbox.worker';

const EXTERNAL_USER_ID = '1f8fab82-1cc1-427b-9f51-5b9fe416bd88';
const DELIVERY_TRANSACTION = { transaction: 'delivery' };

type AnalyticsOutboxDeps = Parameters<typeof deliverAnalyticsOutboxBatch>[0];

function liveEnv() {
  return { ANALYTICS_OUTBOX_MODE: 'live', POSTHOG_API_KEY: 'test-key' } as NodeJS.ProcessEnv;
}

function makeHarness(options: { accountType?: AppuserAccountType; analyticsObjectedAt?: Date; emailAddress?: string; row?: AnalyticsOutbox; signupCountry?: string } = {}) {
  const row = options.row ?? makeRow();
  const appuser = { accountType: options.accountType ?? AppuserAccountType.REGULAR, analyticsObjectedAt: options.analyticsObjectedAt, appuserKey: 42, emailAddress: options.emailAddress ?? 'ana@example.com', externalUserId: EXTERNAL_USER_ID, signupCountry: options.signupCountry ?? null };
  const execute = vi.fn().mockResolvedValue([{ analyticsOutboxKey: row.analyticsOutboxKey }]);
  const tx = {
    find: vi.fn().mockResolvedValue([row]),
    findOne: vi.fn().mockImplementation((entity: { name?: string }) => {
      if (entity === Appuser || entity.name === 'Appuser') return Promise.resolve(appuser);
      return Promise.resolve(null);
    }),
    flush: vi.fn().mockResolvedValue(undefined),
    getConnection: vi.fn(() => ({ execute })),
    getTransactionContext: vi.fn(() => DELIVERY_TRANSACTION),
  };
  const em = {
    transactional: vi.fn().mockImplementation((callback: (inner: typeof tx) => Promise<unknown>) => callback(tx)),
  };
  const posthog = {
    captureBatch: vi.fn().mockResolvedValue(undefined),
  };
  const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };

  return { appuser, em, execute, logger, posthog, row, tx };
}

function makeRow(overrides: Partial<AnalyticsOutbox> = {}) {
  return Object.assign(new AnalyticsOutbox(), {
    analyticsOutboxKey: 11,
    distinctId: EXTERNAL_USER_ID,
    eventId: `signup.v1:${EXTERNAL_USER_ID}`,
    eventName: 'signup',
    properties: { locale: 'EN', method: 'email' },
    ...overrides,
  });
}

describe('analytics outbox worker', () => {
  beforeEach(() => vi.clearAllMocks());

  it('waits for the installed PostHog SDK transport before acknowledging a batch', async () => {
    const fetch = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({}),
      status: 200,
      text: () => Promise.resolve('{"results": {}}'),
    });
    const client = new AcknowledgedPostHogClient('test-key', {
      disableCompression: true,
      fetch,
      fetchRetryCount: 0,
      flushAt: 101,
      flushInterval: 0,
    });

    await client.captureBatch([{
      distinctId: EXTERNAL_USER_ID,
      event: 'signup',
      properties: { $insert_id: `signup.v1:${EXTERNAL_USER_ID}` },
    }]);

    expect(fetch).toHaveBeenCalledOnce();
  });

  it('propagates installed PostHog SDK transport failures', async () => {
    const client = new AcknowledgedPostHogClient('test-key', {
      disableCompression: true,
      fetch: vi.fn().mockRejectedValue(new Error('network unavailable')),
      fetchRetryCount: 0,
      flushAt: 101,
      flushInterval: 0,
    });

    await expect(client.captureBatch([{
      distinctId: EXTERNAL_USER_ID,
      event: 'signup',
      properties: { $insert_id: `signup.v1:${EXTERNAL_USER_ID}` },
    }])).rejects.toMatchObject({ name: 'CaptureError' });
  });

  it('does not claim or deliver rows while delivery mode is off', async () => {
    const harness = makeHarness();

    await expect(deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: { ANALYTICS_OUTBOX_MODE: 'off' },
      logger: harness.logger,
      posthogClient: harness.posthog,
    })).resolves.toEqual({ blocked: 0, delivered: 0, scanned: 0 });

    expect(harness.em.transactional).not.toHaveBeenCalled();
    expect(harness.posthog.captureBatch).not.toHaveBeenCalled();
  });

  it('claims pending rows with FOR UPDATE SKIP LOCKED in the delivery transaction and sends the canonical external UUID', async () => {
    const harness = makeHarness();

    await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: liveEnv(),
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    expect(harness.tx.find).toHaveBeenCalledWith(
      AnalyticsOutbox,
      expect.objectContaining({ sentAt: null }),
      expect.objectContaining({ limit: expect.any(Number), lockMode: LockMode.PESSIMISTIC_PARTIAL_WRITE }),
    );
    expect(harness.execute).toHaveBeenCalledWith(
      expect.stringMatching(/for update of outbox skip locked\s+for no key update of appuser skip locked/i),
      [expect.any(Number)],
      'all',
      DELIVERY_TRANSACTION,
    );
    expect(harness.posthog.captureBatch).toHaveBeenCalledWith([
      {
        distinctId: EXTERNAL_USER_ID,
        event: 'signup',
        properties: expect.objectContaining({ $insert_id: `signup.v1:${EXTERNAL_USER_ID}` }),
      },
    ]);
  });

  it('tags every delivered event with the app, the server and its environment, keeping the stored row as it was', async () => {
    const harness = makeHarness();

    await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: { ...liveEnv(), APP_ENV: 'staging' },
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    expect(harness.posthog.captureBatch).toHaveBeenCalledWith([
      expect.objectContaining({
        properties: { $insert_id: `signup.v1:${EXTERNAL_USER_ID}`, $unset: ['internal'], app: 'wondermoney', environment: 'staging', locale: 'EN', method: 'email', surface: 'server' },
      }),
    ]);
    expect(harness.row.properties).toEqual({ locale: 'EN', method: 'email' });
  });

  it('sends the sign-up\'s country as a person property, never on the stored row', async () => {
    const harness = makeHarness({ signupCountry: 'PT' });

    await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: liveEnv(),
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    expect(harness.posthog.captureBatch).toHaveBeenCalledWith([
      expect.objectContaining({ properties: expect.objectContaining({ $set: { country: 'PT' }, locale: 'EN' }) }),
    ]);
    expect(harness.row.properties).toEqual({ locale: 'EN', method: 'email' });
  });

  it('sets no country for an account without one', async () => {
    const harness = makeHarness();

    await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: liveEnv(),
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    expect(harness.posthog.captureBatch.mock.calls[0]?.[0]?.[0]?.properties).not.toHaveProperty('$set');
  });

  it.each([
    ['a test address', 'test+0b8f7c1e@example.invalid', {}],
    ['an address on the team list', 'rui@team.example', { ANALYTICS_INTERNAL_EMAILS: '@team.example' }],
  ])('marks the person of %s as internal, and sends no address', async (_case, emailAddress, env) => {
    const harness = makeHarness({ emailAddress, signupCountry: 'PT' });

    await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: { ...liveEnv(), ...env },
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    const sent = harness.posthog.captureBatch.mock.calls[0]?.[0]?.[0];
    expect(sent.properties.$set).toEqual({ country: 'PT', internal: true });
    expect(sent.properties).not.toHaveProperty('$unset');
    expect(JSON.stringify(sent)).not.toContain(emailAddress);
    expect(JSON.stringify(sent)).not.toContain(emailAddress.split('@')[1]);
    expect(harness.row.properties).toEqual({ locale: 'EN', method: 'email' });
  });

  it('never marks the public demo, even at a listed domain', async () => {
    const harness = makeHarness({ accountType: AppuserAccountType.DEMO, emailAddress: 'demo@team.example' });

    await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: { ...liveEnv(), ANALYTICS_INTERNAL_EMAILS: '@team.example' },
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    const sent = harness.posthog.captureBatch.mock.calls[0]?.[0]?.[0];
    expect(sent.properties).not.toHaveProperty('$set');
    expect(sent.properties.$unset).toEqual(['internal']);
  });

  it('clears the mark once the address is no longer internal', async () => {
    const harness = makeHarness({ emailAddress: 'test+a@example.invalid' });
    const deliver = () => deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: liveEnv(),
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    await deliver();
    harness.appuser.emailAddress = 'ana@example.com';
    await deliver();

    const sent = harness.posthog.captureBatch.mock.calls
      .map((call) => (call[0] as { properties: Record<string, unknown> }[])[0]?.properties);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toHaveProperty('$set', { internal: true });
    expect(sent[1]).not.toHaveProperty('$set');
    expect(sent[1]).toHaveProperty('$unset', ['internal']);
  });

  it('delivers an account_deleted although the account no longer answers to its id', async () => {
    const harness = makeHarness({ row: makeRow({ eventId: `account_deleted.v1:${EXTERNAL_USER_ID}`, eventName: 'account_deleted', properties: {} }) });
    harness.tx.findOne.mockResolvedValue(null);

    const result = await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: liveEnv(),
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    expect(result).toEqual({ blocked: 0, delivered: 1, scanned: 1 });
    expect(harness.posthog.captureBatch).toHaveBeenCalledWith([expect.objectContaining({ distinctId: EXTERNAL_USER_ID, event: 'account_deleted' })]);
  });

  it('holds any other event of an account that no longer answers to its id', async () => {
    const harness = makeHarness();
    harness.tx.findOne.mockResolvedValue(null);

    const result = await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: liveEnv(),
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    expect(result).toEqual({ blocked: 1, delivered: 0, scanned: 1 });
    expect(harness.posthog.captureBatch).not.toHaveBeenCalled();
  });

  it('sets sentAt only after the PostHog buffer is acknowledged', async () => {
    const harness = makeHarness();
    harness.posthog.captureBatch.mockImplementationOnce(() => {
      expect(harness.row.sentAt).toBeUndefined();
      return Promise.resolve();
    });

    const result = await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: liveEnv(),
      logger: harness.logger,
      now: () => new Date('2026-07-14T12:00:00.000Z'),
      posthogClient: harness.posthog,
    });

    expect(result).toEqual({ blocked: 0, delivered: 1, scanned: 1 });
    expect(harness.row.sentAt).toEqual(new Date('2026-07-14T12:00:00.000Z'));
    expect(harness.tx.flush).toHaveBeenCalledAfter(harness.posthog.captureBatch);
  });

  it('leaves sentAt empty after a PostHog failure and retries with the same insert id', async () => {
    const harness = makeHarness();
    harness.posthog.captureBatch.mockRejectedValueOnce(new Error('posthog unavailable'));
    const deps = {
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: liveEnv(),
      logger: harness.logger,
      posthogClient: harness.posthog,
    };

    await expect(deliverAnalyticsOutboxBatch(deps)).rejects.toThrow('posthog unavailable');
    expect(harness.row.sentAt).toBeUndefined();
    expect(harness.tx.flush).not.toHaveBeenCalled();

    harness.posthog.captureBatch.mockResolvedValueOnce(undefined);
    await expect(deliverAnalyticsOutboxBatch(deps)).resolves.toEqual({ blocked: 0, delivered: 1, scanned: 1 });
    expect(harness.posthog.captureBatch).toHaveBeenNthCalledWith(1, [expect.objectContaining({
      properties: expect.objectContaining({ $insert_id: harness.row.eventId }),
    })]);
    expect(harness.posthog.captureBatch).toHaveBeenNthCalledWith(2, [expect.objectContaining({
      properties: expect.objectContaining({ $insert_id: harness.row.eventId }),
    })]);
  });

  it('fails instead of treating a missing PostHog key as an acknowledgement', async () => {
    const harness = makeHarness();

    await expect(deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: { ANALYTICS_OUTBOX_MODE: 'live' },
      logger: harness.logger,
    })).rejects.toThrow('POSTHOG_API_KEY');

    expect(harness.em.transactional).not.toHaveBeenCalled();
    expect(harness.row.sentAt).toBeUndefined();
  });

  it('treats the retired internal-allowlist mode as off', async () => {
    const harness = makeHarness();

    await expect(deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: { ANALYTICS_OUTBOX_MODE: 'internal-allowlist', POSTHOG_API_KEY: 'test-key' },
      logger: harness.logger,
      posthogClient: harness.posthog,
    })).resolves.toEqual({ blocked: 0, delivered: 0, scanned: 0 });

    expect(harness.em.transactional).not.toHaveBeenCalled();
  });

  it('never delivers properties containing an email address', async () => {
    const harness = makeHarness({ row: makeRow({ properties: { email: 'ada@example.com' } }) });

    const result = await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: liveEnv(),
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    expect(result).toEqual({ blocked: 1, delivered: 0, scanned: 1 });
    expect(harness.posthog.captureBatch).not.toHaveBeenCalled();
    expect(harness.row.deletedAt).toBeInstanceOf(Date);
  });

  it.each([
    ['a database key written by an older API', makeRow({ properties: { appuser_key: '42', locale: 'EN', method: 'email' } })],
    ['an event that is not a catalogued service event', makeRow({ eventName: 'account_delete', properties: {} })],
  ])('never delivers %s', async (_case, row) => {
    const harness = makeHarness({ row });

    const result = await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: liveEnv(),
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    expect(result).toEqual({ blocked: 1, delivered: 0, scanned: 1 });
    expect(harness.posthog.captureBatch).not.toHaveBeenCalled();
    expect(harness.row.deletedAt).toBeInstanceOf(Date);
  });

  it('never delivers a row of someone who objected after it was written', async () => {
    const harness = makeHarness({ analyticsObjectedAt: new Date('2026-11-21T10:00:00Z') });

    const result = await deliverAnalyticsOutboxBatch({
      em: harness.em as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: liveEnv(),
      logger: harness.logger,
      posthogClient: harness.posthog,
    });

    expect(result).toEqual({ blocked: 1, delivered: 0, scanned: 1 });
    expect(harness.posthog.captureBatch).not.toHaveBeenCalled();
    expect(harness.row.deletedAt).toBeInstanceOf(Date);
  });

  it('purges undelivered rows older than 30 days', async () => {
    const nativeDelete = vi.fn().mockResolvedValue(3);
    const now = new Date('2026-11-06T12:00:00Z');

    await expect(purgeStaleAnalyticsOutboxRows({ em: { nativeDelete }, now: () => now })).resolves.toBe(3);

    expect(nativeDelete).toHaveBeenCalledWith(AnalyticsOutbox, {
      createdAt: { $lt: new Date('2026-10-07T12:00:00Z') },
      sentAt: null,
    });
  });

  // Rows written before delivery became opt-in would otherwise sit undelivered forever.
  it('purges stale rows on every run, even while delivery is off', async () => {
    const harness = makeHarness();
    const nativeDelete = vi.fn().mockResolvedValue(0);

    await expect(handleAnalyticsOutboxJob({
      em: { ...harness.em, nativeDelete } as unknown as NonNullable<AnalyticsOutboxDeps>['em'],
      env: { ANALYTICS_OUTBOX_MODE: 'off' },
      logger: harness.logger,
      posthogClient: harness.posthog,
    })).resolves.toEqual({ blocked: 0, delivered: 0, purged: 0, scanned: 0 });

    expect(nativeDelete).toHaveBeenCalledOnce();
    expect(harness.em.transactional).not.toHaveBeenCalled();
  });
});
