import { describe, expect, it, vi } from 'vitest';

import { pgBossJob } from '../../__tests__/__helpers__/pgboss-job';
import { handleFinancialEmailCoordinator } from '../financial-emails.coordinator';
import { MONTHLY_STORY_EMAIL_DELIVERY_QUEUE } from '../financial-emails.queue';

type CoordinatorJob = Parameters<typeof handleFinancialEmailCoordinator>[0];
const coordinatorJob = (input: { createdOn?: Date; data?: Record<string, unknown>; id: string }): CoordinatorJob =>
  ({ ...pgBossJob(input.data ?? {}, { id: input.id }), createdOn: input.createdOn }) as unknown as CoordinatorJob;
const WITH_EMAIL_PROVIDER = { SMTP_HOST: 'smtp.example.test' };

describe('financial email coordinator', () => {
  it('pages, deduplicates appusers and preserves immutable created timestamp', async () => {
    const page = vi.fn().mockResolvedValue([1, 2]);
    const send = vi.fn().mockResolvedValueOnce('user-1').mockResolvedValueOnce('user-2').mockResolvedValueOnce('continuation');
    const job = coordinatorJob({ createdOn: new Date('2026-07-18T08:00:00.000Z'), data: {}, id: 'job-1' });
    const result = await handleFinancialEmailCoordinator(job, 'budget', { boss: { send }, candidates: { page }, pageSize: 2 });
    expect(result).toEqual({ candidates: 2, continuation: 'queued', continued: true, nextCursor: 2, pages: 1, queued: 2, reason: 'queued' });
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls.every((call) => call[1].scheduledFor === '2026-07-18T08:00:00.000Z')).toBe(true);
    expect(send.mock.calls[2]?.[1]).toMatchObject({ cursor: 2 });
    expect(send.mock.calls[2]?.[2]).toMatchObject({ singletonKey: 'budget:20260718:cursor:2' });
    expect(JSON.stringify(result)).not.toContain('@');
  });

  it('counts only accepted user sends and reports deduplicated continuation', async () => {
    const page = vi.fn().mockResolvedValue([1, 2, 3]);
    const send = vi.fn().mockResolvedValueOnce('accepted').mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const result = await handleFinancialEmailCoordinator(coordinatorJob({ createdOn: new Date('2026-07-18T08:00:00.000Z'), data: {}, id: 'job-2' }), 'budget', { boss: { send }, candidates: { page }, pageSize: 3 });
    expect(result).toMatchObject({ candidates: 3, continuation: 'deduplicated', continued: true, queued: 1, reason: 'queued' });
  });

  it('reports replayed singleton sends as deduplicated without inflating queued', async () => {
    const page = vi.fn().mockResolvedValue([1, 2]);
    const send = vi.fn().mockResolvedValue(null);
    const result = await handleFinancialEmailCoordinator(coordinatorJob({ createdOn: new Date('2026-07-18T08:00:00.000Z'), data: { cursor: 10 }, id: 'retry' }), 'weekly', { boss: { send }, candidates: { page }, pageSize: 10 });
    expect(result).toMatchObject({ candidates: 2, continuation: 'not_needed', queued: 0, reason: 'deduplicated' });
  });

  it('keeps paginating when a duplicate row shrinks the deduplicated page below pageSize', async () => {
    // A join fan-out (plausible for a two-member household) returns the same appuserKey
    // twice. Computing `continued` from the DEDUPED array would read a full page of 3
    // rows that deduped to 2 as "no next page" — and every candidate after that cursor
    // would silently never get the email, while the run reported a clean `queued`.
    const page = vi.fn().mockResolvedValue([1, 2, 2]);
    const send = vi.fn().mockResolvedValue('queued');
    const result = await handleFinancialEmailCoordinator(coordinatorJob({ createdOn: new Date('2026-07-18T08:00:00.000Z'), data: {}, id: 'job-fanout' }), 'budget', { boss: { send }, candidates: { page }, pageSize: 3 });

    expect(result).toMatchObject({ candidates: 2, continuation: 'queued', continued: true, nextCursor: 2 });
    // Two user sends (deduped) plus the continuation job.
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[2]?.[1]).toMatchObject({ cursor: 2 });
  });

  it('still stops when the raw page is genuinely short', async () => {
    const page = vi.fn().mockResolvedValue([1, 2]);
    const send = vi.fn().mockResolvedValue('queued');
    const result = await handleFinancialEmailCoordinator(coordinatorJob({ createdOn: new Date('2026-07-18T08:00:00.000Z'), data: {}, id: 'job-short' }), 'budget', { boss: { send }, candidates: { page }, pageSize: 3 });

    expect(result).toMatchObject({ continuation: 'not_needed', continued: false });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('rejects jobs without immutable schedule timestamp', async () => {
    await expect(handleFinancialEmailCoordinator(coordinatorJob({ data: {}, id: 'x' }), 'weekly', { boss: { send: vi.fn() }, candidates: { page: vi.fn() } })).rejects.toThrow('financial_email_scheduled_for_required');
  });

  it('builds a YYYYMM period key for the JUST-CLOSED month when the monthlyStory cron fires on the 1st', async () => {
    // The cron ('0 9 1 * *') fires on the 1st. A 1st-of-August trigger narrates July 2026 (the month
    // that just closed), so the dedup/period key must be 202607, NOT 202608 (the trigger month) —
    // matching the subject-period offset in aggregateMonthlyStory.
    const page = vi.fn().mockResolvedValue([1]);
    const send = vi.fn().mockResolvedValueOnce('user-1');
    const result = await handleFinancialEmailCoordinator(coordinatorJob({ createdOn: new Date('2026-08-01T08:00:00.000Z'), data: {}, id: 'job-3' }), 'monthlyStory', { boss: { send }, candidates: { page }, env: WITH_EMAIL_PROVIDER, pageSize: 10 });
    expect(result).toMatchObject({ candidates: 1, queued: 1, reason: 'queued' });
    expect(send).toHaveBeenCalledWith(MONTHLY_STORY_EMAIL_DELIVERY_QUEUE, expect.objectContaining({ correlationId: 'monthlyStory:202607:job-3' }), expect.objectContaining({ singletonKey: 'monthlyStory:202607:1' }));
  });

  // A server with no email provider would write each story, figures and all, to the API log.
  it.each([
    ['no provider', {}],
    ['the log driver chosen', { EMAIL_DRIVER: 'log', SMTP_HOST: 'smtp.example.test' }],
  ])('queues no monthly story with %s', async (_name, env) => {
    const page = vi.fn().mockResolvedValue([1, 2]);
    const send = vi.fn().mockResolvedValue('queued');
    const result = await handleFinancialEmailCoordinator(coordinatorJob({ createdOn: new Date('2026-08-01T08:00:00.000Z'), data: {}, id: 'job-4' }), 'monthlyStory', { boss: { send }, candidates: { page }, env, pageSize: 10 });
    expect(result).toMatchObject({ candidates: 0, queued: 0, reason: 'email_not_configured' });
    expect(send).not.toHaveBeenCalled();
  });

  it('skips Weekly insights when Monday is the 1st of the month in Lisbon (Monday 2027-02-01), while Monthly story still queues', async () => {
    const weeklyPage = vi.fn().mockResolvedValue([1, 2]);
    const weeklySend = vi.fn().mockResolvedValue('queued');
    const weeklyResult = await handleFinancialEmailCoordinator(
      coordinatorJob({ createdOn: new Date('2027-02-01T09:00:00.000Z'), data: {}, id: 'job-feb1-weekly' }),
      'weekly',
      { boss: { send: weeklySend }, candidates: { page: weeklyPage }, pageSize: 10 },
    );
    expect(weeklyResult).toEqual({
      candidates: 0, continuation: 'not_needed', continued: false, nextCursor: 0, pages: 0, queued: 0, reason: 'skipped_monthly_story_day',
    });
    expect(weeklyPage).not.toHaveBeenCalled();
    expect(weeklySend).not.toHaveBeenCalled();

    const monthlyPage = vi.fn().mockResolvedValue([1]);
    const monthlySend = vi.fn().mockResolvedValue('user-1');
    const monthlyResult = await handleFinancialEmailCoordinator(
      coordinatorJob({ createdOn: new Date('2027-02-01T09:00:00.000Z'), data: {}, id: 'job-feb1-monthly' }),
      'monthlyStory',
      { boss: { send: monthlySend }, candidates: { page: monthlyPage }, env: WITH_EMAIL_PROVIDER, pageSize: 10 },
    );
    expect(monthlyResult).toMatchObject({ candidates: 1, queued: 1, reason: 'queued' });
    expect(monthlySend).toHaveBeenCalledWith(
      MONTHLY_STORY_EMAIL_DELIVERY_QUEUE,
      expect.objectContaining({ correlationId: 'monthlyStory:202701:job-feb1-monthly' }),
      expect.objectContaining({ singletonKey: 'monthlyStory:202701:1' }),
    );
  });

  it('uses Lisbon calendar date for the 1st-of-month Weekly insights skip (summer UTC boundary) and queues on other Mondays', async () => {
    // 2026-05-31T23:30:00Z is Monday 2026-06-01 00:30 WEST in Lisbon.
    const summerPage = vi.fn().mockResolvedValue([1]);
    const summerSend = vi.fn().mockResolvedValue('queued');
    await expect(handleFinancialEmailCoordinator(
      coordinatorJob({ createdOn: new Date('2026-05-31T23:30:00.000Z'), data: {}, id: 'job-jun1-lisbon' }),
      'weekly',
      { boss: { send: summerSend }, candidates: { page: summerPage }, pageSize: 10 },
    )).resolves.toMatchObject({ candidates: 0, queued: 0, reason: 'skipped_monthly_story_day' });
    expect(summerPage).not.toHaveBeenCalled();

    // Monday 2027-02-08 is not the 1st of the month: Weekly insights queues normally.
    const normalPage = vi.fn().mockResolvedValue([1]);
    const normalSend = vi.fn().mockResolvedValue('user-1');
    await expect(handleFinancialEmailCoordinator(
      coordinatorJob({ createdOn: new Date('2027-02-08T09:00:00.000Z'), data: {}, id: 'job-feb8-weekly' }),
      'weekly',
      { boss: { send: normalSend }, candidates: { page: normalPage }, pageSize: 10 },
    )).resolves.toMatchObject({ candidates: 1, queued: 1, reason: 'queued' });
  });
});
