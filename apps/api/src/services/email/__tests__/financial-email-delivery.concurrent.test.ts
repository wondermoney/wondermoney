import { afterEach, describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { SupportedLanguages } from '@entity/Appuser';
import { sendActivationNudges } from '@service/email/activation-nudge.service';
import { budgetCrossingKey, budgetEnvelopeKey, type CrossingReservation, FinancialEmailReservationService } from '@service/email/financial-email-delivery.service';
import { FinancialEmailOrchestrationService } from '@service/email/financial-email-orchestration.service';
import { FinancialEmailRenderingService } from '@service/email/financial-email-rendering.service';

// Separate worker connections must contend on real Postgres; PGlite serialises every query.
describe.runIf(process.env['TEST_POSTGRES_URL'])('financial email delivery across workers', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  afterEach(async () => { await db.em().getConnection().execute('drop function if exists pause_budget_handoff() cascade'); });

  it('does not let a nudge use the last weekly slot while a digest is reserving it', async () => {
    const { appuser: { appuserKey }, tenant } = await seedHousehold(db.em());
    const connection = db.em().getConnection();
    await connection.execute('delete from account where tenant_key = ?', [tenant.tenantKey]);
    await connection.execute(`update appuser set created_at = now() - interval '2 days' where appuser_key = ?`, [appuserKey]);
    const digest = { appuserKey, isoWeekYear: 2026, snapshot: {} };
    for (const isoWeek of [1, 2]) {
      await new FinancialEmailReservationService(db.em()).reserveWeekly({ ...digest, isoWeek });
    }

    // Hold the third reservation open while a separate connection selects the same person.
    const worker = db.em();
    await worker.begin();
    await expect(new FinancialEmailReservationService(worker).reserveWeekly({ ...digest, isoWeek: 3 })).resolves.toMatchObject({ result: 'reserved' });
    const send = vi.fn().mockResolvedValue({ providerMessageIds: ['nudge'], type: 'accepted' });
    const nudge = sendActivationNudges({ em: db.em(), env: {}, importAvailable: true, mayUseSharedKey: () => Promise.resolve(false), now: new Date(), send, spacingMs: 0 });
    try {
      await vi.waitFor(async () => {
        const waiting = await connection.execute<unknown[]>(`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
        expect(waiting.length > 0 || send.mock.calls.length > 0).toBe(true);
      }, { interval: 10, timeout: 5000 });
    } finally {
      await worker.commit();
    }
    await expect(nudge).resolves.toMatchObject({ due: 1, sent: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  const staleBudget = async (crossingCount = 1) => {
    const { appuser, tenant } = await seedHousehold(db.em());
    const crossing: CrossingReservation = { budgetKey: 1, budgetTemplateCategoryKey: 1, month: 10, tenantKey: tenant.tenantKey, threshold: 80, year: 2026 };
    const crossings = [crossing, ...(crossingCount === 2 ? [{ ...crossing, threshold: 100 as const }] : [])];
    const previous = { appuserKey: appuser.appuserKey, crossings, localDate: '2026-10-28', snapshot: { crossings } };
    await expect(new FinancialEmailReservationService(db.em()).reserveBudget(previous)).resolves.toMatchObject({ result: 'reserved' });
    await db.em().getConnection().execute('update "sent_email" set "updated_at" = now() - interval \'31 minutes\' where "appuser_appuser_key" = ?', [appuser.appuserKey]);
    return { crossing, previous, replacement: { ...previous, crossings: [crossing], localDate: '2026-10-29', snapshot: { crossings: [crossing] } } };
  };

  it('lets a new budget envelope take stale claims while the old worker tries to start, without a lock cycle', async () => {
    const { previous, replacement } = await staleBudget();
    // Pause the handoff while it holds the crossing, before it locks the former envelope.
    // This is the same row the real claim acquisition locks; no service calls are mocked.
    await db.em().getConnection().execute(`
      create function pause_budget_handoff() returns trigger language plpgsql as $$
      begin
        if new.email_type like 'ba:c:%' then
          perform 1 from sent_email where appuser_appuser_key = new.appuser_appuser_key and email_type = new.email_type for update;
          perform pg_advisory_xact_lock(oid::integer, 787) from pg_database where datname = current_database();
        end if;
        return new;
      end $$;
      create trigger pause_budget_handoff before insert on sent_email for each row execute function pause_budget_handoff();
    `);
    const blocker = db.em();
    await blocker.begin();
    await blocker.getConnection().execute('select pg_advisory_xact_lock(oid::integer, 787) from pg_database where datname = current_database()', [], 'all', blocker.getTransactionContext());
    const handoff = new FinancialEmailReservationService(db.em()).reserveBudget(replacement);
    let starting: Promise<boolean> | undefined;
    let outcomes: PromiseSettledResult<unknown>[];
    try {
      await vi.waitFor(async () => {
        const [row] = await db.em().getConnection().execute<{ count: string }[]>(
          'select count(*) from pg_locks where locktype = \'advisory\' and classid = (select oid from pg_database where datname = current_database()) and objid = 787 and not granted',
        );
        expect(Number(row?.count)).toBe(1);
      }, { interval: 10, timeout: 5_000 });
      starting = new FinancialEmailReservationService(db.em()).recordProviderStart(previous.appuserKey, budgetEnvelopeKey(previous.localDate));
      await vi.waitFor(async () => {
        const [row] = await db.em().getConnection().execute<{ count: string }[]>(
          'select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = \'Lock\'',
        );
        expect(Number(row?.count)).toBe(2);
      }, { interval: 10, timeout: 5_000 });
    } finally {
      await blocker.commit();
      outcomes = await Promise.allSettled([handoff, starting]);
    }

    for (const outcome of outcomes) {
      if (outcome.status === 'rejected') throw outcome.reason instanceof Error ? outcome.reason : new Error(String(outcome.reason));
    }
    expect(outcomes).toMatchObject([{ status: 'fulfilled', value: { result: 'reserved' } }, { status: 'fulfilled', value: false }]);
  });

  it.each([1, 2])('blocks the old envelope after one of its %i stale crossings moves to a new envelope', async (crossingCount) => {
    const { previous, replacement } = await staleBudget(crossingCount);
    const service = new FinancialEmailReservationService(db.em());
    await expect(service.reserveBudget(replacement)).resolves.toMatchObject({ result: 'reserved' });

    await expect(service.recordProviderStart(previous.appuserKey, budgetEnvelopeKey(previous.localDate))).resolves.toBe(false);
    await expect(service.recordProviderStart(previous.appuserKey, budgetEnvelopeKey(replacement.localDate))).resolves.toBe(true);
  });

  it('keeps an envelope retired when the earlier handoff recorded only its terminal reason', async () => {
    const { previous, replacement } = await staleBudget(2);
    const service = new FinancialEmailReservationService(db.em());
    await service.reserveBudget(replacement);
    // Older workers left the retired envelope in "sending", marked by its terminal reason.
    await db.em().getConnection().execute(
      'update "sent_email" set "updated_at" = now() - interval \'31 minutes\' where "appuser_appuser_key" = ?',
      [previous.appuserKey],
    );
    await db.em().getConnection().execute(
      'update "sent_email" set "status" = \'sending\' where "appuser_appuser_key" = ? and "email_type" = ?',
      [previous.appuserKey, budgetEnvelopeKey(previous.localDate)],
    );

    await expect(service.recordProviderStart(previous.appuserKey, budgetEnvelopeKey(previous.localDate))).resolves.toBe(false);
    await service.failBeforeProvider(previous.appuserKey, budgetEnvelopeKey(previous.localDate), 'render_failed');
    await expect(service.loadRetrySnapshot(previous.appuserKey, budgetEnvelopeKey(previous.localDate))).resolves.toBeNull();
    await expect(service.reserveBudget(previous)).resolves.toMatchObject({ result: 'suppressed' });
    await expect(service.recordProviderStart(previous.appuserKey, budgetEnvelopeKey(replacement.localDate))).resolves.toBe(true);
  });

  it('keeps the previous envelopes able to send when a new reservation cannot acquire every crossing', async () => {
    const { crossing, previous, replacement } = await staleBudget();
    const service = new FinancialEmailReservationService(db.em());
    const otherCrossing: CrossingReservation = { ...crossing, threshold: 100 };
    const other = { ...previous, crossings: [otherCrossing], localDate: '2026-10-30', snapshot: { crossings: [otherCrossing] } };
    await service.reserveBudget(other);
    const crossings = [...replacement.crossings, otherCrossing];

    await expect(service.reserveBudget({ ...replacement, crossings, snapshot: { crossings } })).resolves.toMatchObject({ result: 'suppressed' });
    await expect(service.recordProviderStart(previous.appuserKey, budgetEnvelopeKey(previous.localDate))).resolves.toBe(true);
    await expect(service.recordProviderStart(previous.appuserKey, budgetEnvelopeKey(other.localDate))).resolves.toBe(true);
    await expect(service.recordProviderStart(previous.appuserKey, budgetEnvelopeKey(replacement.localDate))).resolves.toBe(false);
  });

  it('sends each crossing once when jobs of two days run together after an unclear email', async () => {
    const { appuser, tenant } = await seedHousehold(db.em());
    const crossing = (budgetTemplateCategoryKey: number): CrossingReservation => ({ budgetKey: 1, budgetTemplateCategoryKey, month: 10, tenantKey: tenant.tenantKey, threshold: 80, year: 2026 });
    const { appuserKey } = appuser;
    const service = new FinancialEmailReservationService(db.em());
    await service.reserveBudget({ appuserKey, crossings: [crossing(1)], localDate: '2026-10-27', snapshot: {} });
    await service.recordProviderStart(appuserKey, budgetEnvelopeKey('2026-10-27'));
    await service.transitionOutcome(appuserKey, budgetEnvelopeKey('2026-10-27'), { type: 'unknown' });

    const claims = await Promise.all(['2026-10-28', '2026-10-29', '2026-10-28', '2026-10-29'].map((localDate) =>
      new FinancialEmailReservationService(db.em()).reserveBudget({ appuserKey, crossings: [crossing(1), crossing(2), crossing(3)], localDate, snapshot: {} })));

    expect(claims.flatMap((claim) => claim.result === 'reserved' ? claim.newlyAcquiredCrossingKeys : []).sort()).toEqual([budgetCrossingKey(crossing(2)), budgetCrossingKey(crossing(3))]);
  });

  it('sends one retry when workers retry the same refused monthly story together', async () => {
    const { appuser } = await seedHousehold(db.em());
    const send = vi.fn()
      .mockResolvedValueOnce({ retryable: true, type: 'rejected' })
      .mockResolvedValue({ providerMessageIds: ['monthly-message'], type: 'accepted' });
    const render = vi.fn().mockResolvedValue({ headers: {}, html: '<p>Monthly story</p>', subject: 'Monthly story', text: 'Monthly story' });
    const input = {
      appuserKey: appuser.appuserKey,
      deliverySupported: true,
      effectivelyEnabled: true,
      language: SupportedLanguages.EN,
      month: 10,
      recipient: appuser.emailAddress,
      render,
      year: 2026,
    };
    const worker = () => new FinancialEmailOrchestrationService(
      new FinancialEmailReservationService(db.em()), new FinancialEmailRenderingService(), send, () => false,
    );

    await expect(worker().deliverMonthlyStory(input)).resolves.toEqual({ result: 'retryable_failed' });
    const outcomes = await Promise.all(Array.from({ length: 4 }, () => worker().deliverMonthlyStory(input)));

    expect(outcomes.filter((outcome) => outcome.result === 'accepted')).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(render).toHaveBeenCalledTimes(1);
    await expect(worker().deliverMonthlyStory(input)).resolves.toMatchObject({ result: 'suppressed' });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('keeps one weekly reservation and one provider start when workers retry it together', async () => {
    const { appuser } = await seedHousehold(db.em());
    const input = { appuserKey: appuser.appuserKey, isoWeek: 44, isoWeekYear: 2026, snapshot: {} };
    const service = new FinancialEmailReservationService(db.em());
    const initial = await service.reserveWeekly(input);
    if (initial.result !== 'reserved') throw new Error('The initial weekly envelope was not reserved');
    await expect(service.recordProviderStart(appuser.appuserKey, initial.deliveryKey)).resolves.toBe(true);
    await service.transitionOutcome(appuser.appuserKey, initial.deliveryKey, { retryable: true, type: 'rejected' });

    const retried = await Promise.all(Array.from({ length: 4 }, () => new FinancialEmailReservationService(db.em()).reserveWeekly(input)));
    expect(retried.filter((outcome) => outcome.result === 'reserved')).toHaveLength(1);
    const started = await Promise.all(Array.from({ length: 4 }, () => new FinancialEmailReservationService(db.em()).recordProviderStart(appuser.appuserKey, initial.deliveryKey)));
    expect(started.filter(Boolean)).toHaveLength(1);
    await service.transitionOutcome(appuser.appuserKey, initial.deliveryKey, { providerMessageIds: ['weekly-message'], type: 'accepted' });
    await expect(service.reserveWeekly(input)).resolves.toMatchObject({ result: 'suppressed' });
  });
});
