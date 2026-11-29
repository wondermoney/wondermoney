import { randomUUID } from 'node:crypto';

import { ANALYTICS_EVENTS, analyticsEventProblems } from '@wondermoney/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { deliverAnalyticsOutboxBatch } from '@app/jobs/analytics-outbox.worker';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { BankSyncIncidentService, type FinalizeBankSyncAttemptInput } from '@service/bank-sync/bank-sync-incident.service';

const LIVE = { ANALYTICS_OUTBOX_MODE: 'live', POSTHOG_API_KEY: 'test-key' } as NodeJS.ProcessEnv;
const TEST_POSTGRES_URL = process.env['TEST_POSTGRES_URL'];

type Flow = 'initial-add' | 'scheduled-refresh';
type Outcome = Pick<FinalizeBankSyncAttemptInput, 'accountCount' | 'errorCode' | 'result'>;

const SYNCS: [string, Flow, Outcome, string][] = [
  ['a scheduled refresh that fully succeeded', 'scheduled-refresh', { accountCount: 2, result: 'full_success' }, 'account_sync_succeeded'],
  ['a first sync that fully succeeded, without an account count', 'initial-add', { result: 'full_success' }, 'bank_sync_completed'],
  ['a scheduled refresh that failed', 'scheduled-refresh', { errorCode: 'rate_limited', result: 'failed' }, 'bank_sync_completed'],
];

// The real producer, outbox writer and database; only PostHog is a double. The delivery worker
// claims rows on a second connection inside its transaction, which PGlite's single backend cannot
// serve, so delivery runs on the throwaway Postgres server when one is set.
describe('bank sync analytics, from the sync to the outbox and PostHog', () => {
  const db = useTestDatabase({ postgresUrl: TEST_POSTGRES_URL });

  afterEach(() => vi.unstubAllEnvs());

  async function sync(flow: Flow, outcome: Outcome): Promise<AnalyticsOutbox> {
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    const household = await seedHousehold(db.em());
    const service = new BankSyncIncidentService({ em: db.em() });
    const incident = await service.allocateIncident({
      appuserKey: household.appuser.appuserKey,
      correlationId: `bank-sync-test:${randomUUID()}`,
      distinctId: household.appuser.externalUserId,
      environment: 'production',
      flow,
      producer: flow === 'initial-add' ? 'pgboss-initial' : 'pgboss-scheduled',
      requisitionId: `requisition-${randomUUID()}`,
      userVisible: flow === 'initial-add',
    });
    const attempt = await service.startAttempt({ incidentId: incident.incidentId, queueAttempt: 1, queueJobId: 'job-1' });
    await service.finalizeAttempt({ ...outcome, attempt: attempt.attempt, final: true, incidentId: incident.incidentId, treatmentEligible: false });

    const [row, ...others] = await db.em().find(AnalyticsOutbox, {});
    if (!row || others.length > 0) throw new Error('The sync did not write exactly one outbox row');
    return row;
  }

  it.each(SYNCS)('stores %s as an event the catalogue accepts', async (_case, flow, outcome, eventName) => {
    const row = await sync(flow, outcome);

    expect(row.eventName).toBe(eventName);
    const { $insert_id: _insertId, ...stored } = row.properties;
    expect(analyticsEventProblems(ANALYTICS_EVENTS, 'server', eventName, stored)).toEqual([]);
    // An optional property with no value is left out, not stored as null.
    expect(Object.values(stored)).not.toContain(null);
  });

  it.runIf(TEST_POSTGRES_URL).each(SYNCS)('delivers %s', async (_case, flow, outcome, eventName) => {
    await sync(flow, outcome);
    const posthogClient = { captureBatch: vi.fn().mockResolvedValue(undefined) };

    const summary = await deliverAnalyticsOutboxBatch({ em: db.em(), env: LIVE, posthogClient });

    expect(summary).toEqual({ blocked: 0, delivered: 1, scanned: 1 });
    expect(posthogClient.captureBatch).toHaveBeenCalledWith([expect.objectContaining({ event: eventName })]);
    const [delivered] = await db.em().find(AnalyticsOutbox, {});
    expect(delivered?.sentAt).toBeInstanceOf(Date);
  });

  it('keeps the error of a failed sync', async () => {
    const row = await sync('scheduled-refresh', { errorCode: 'rate_limited', result: 'failed' });

    expect(row.properties).toMatchObject({ error_category: 'provider', error_code: 'rate_limited' });
  });
});
