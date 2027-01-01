import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { pgBossJob } from '@app/__tests__/__helpers__/pgboss-job';
import { DI } from '@app/database/di';
import { handleApiTokenExpiryReminderJob } from '@app/jobs/api-token-expiry.worker';
import { ApiToken } from '@entity/ApiToken';
import { AppuserTenant } from '@entity/AppuserTenant';
import { createApiToken } from '@service/api-token/api-token.service';
import type { sendApiTokenExpiryEmail } from '@service/email/email';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

const db = useTestDatabase();

const NOW = new Date('2026-06-01T09:00:00Z');
const inDays = (days: number) => new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000);

describe('API token expiry reminder job', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  beforeEach(() => {
    DI.em = db.em();
  });

  async function tokenExpiringIn(days: number, input: { revoked?: boolean } = {}) {
    const em = db.em();
    const household = await seedHousehold(em);
    const { apiToken } = await createApiToken(
      { appuser: household.appuser, expiresInDays: 30, name: 'Dashboard', scopes: ['read'], tenant: household.tenant },
      em,
    );
    apiToken.expiresAt = inDays(days);
    if (input.revoked) apiToken.revokedAt = NOW;
    await em.flush();
    return { apiToken, household };
  }

  it('emails a reminder for a token expiring inside the seven-day window', async () => {
    const { household } = await tokenExpiringIn(5);
    const sendEmail = vi.fn().mockResolvedValue({ type: 'accepted' });

    const result = await handleApiTokenExpiryReminderJob(pgBossJob({}), {
      em: db.em(),
      isEmailConfigured: () => true,
      now: () => NOW,
      sendEmail,
    });

    expect(result).toMatchObject({ sent: 1 });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ email: household.appuser.emailAddress }),
      expect.objectContaining({ tokenName: 'Dashboard' }),
    );
  });

  it('marks the reminder so a retry does not send it twice', async () => {
    await tokenExpiringIn(5);
    const sendEmail = vi.fn().mockResolvedValue({ type: 'accepted' });

    await handleApiTokenExpiryReminderJob(pgBossJob({}), {
      em: db.em(), isEmailConfigured: () => true, now: () => NOW, sendEmail,
    });
    await handleApiTokenExpiryReminderJob(pgBossJob({}), {
      em: db.em(), isEmailConfigured: () => true, now: () => NOW, sendEmail,
    });

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const stored = await db.em().findOneOrFail(ApiToken, { apiTokenKey: { $gt: 0 } });
    expect(stored.reminderSentAt?.getTime()).toBe(NOW.getTime());
  });

  const run = (sendEmail: typeof sendApiTokenExpiryEmail) => handleApiTokenExpiryReminderJob(pgBossJob({}), {
    em: db.em(), isEmailConfigured: () => true, now: () => NOW, sendEmail,
  });
  const storedToken = () => db.em().findOneOrFail(ApiToken, { apiTokenKey: { $gt: 0 } });

  it.each([
    ['a retryable rejection', () => Promise.resolve({ errorCode: 'rate_limit_exceeded', retryable: true, type: 'rejected' })],
    ['an unknown outcome from Resend', () => Promise.resolve({ type: 'unknown' })],
    // Server setup failures are not the recipient's fault: a fixed key or domain sends it.
    ['a Resend 401 (missing API key)', () => Promise.resolve({ errorCode: 'missing_api_key', retryable: false, type: 'rejected' })],
    ['a Resend 403 (invalid API key or unverified domain)', () => Promise.resolve({ errorCode: 'invalid_api_key', retryable: false, type: 'rejected' })],
    ['an SMTP 535 (authentication failed)', () => Promise.resolve({ errorCode: 'smtp_535', retryable: false, type: 'rejected' })],
    ['a thrown send', () => Promise.reject(new Error('render failed'))],
  ])('leaves the reminder unsent after %s and sends it on a later run', async (_label, failedSend) => {
    vi.stubEnv('EMAIL_DRIVER', 'resend');
    await tokenExpiringIn(5);

    await expect(run(vi.fn().mockImplementation(failedSend))).rejects.toThrow(/failed for 1 of 1/);
    expect((await storedToken()).reminderSentAt).toBeNull();

    const sendEmail = vi.fn().mockResolvedValue({ providerMessageIds: ['m-1'], type: 'accepted' });
    await expect(run(sendEmail)).resolves.toMatchObject({ sent: 1 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect((await storedToken()).reminderSentAt?.getTime()).toBe(NOW.getTime());
  });

  it.each([
    ['Resend refusing the address', { errorCode: 'validation_error', recipient: true, retryable: false, type: 'rejected' }],
    ['SMTP 550 (no such mailbox)', { errorCode: 'smtp_550', recipient: true, retryable: false, type: 'rejected' }],
  ])('records a refused recipient (%s) and does not retry it', async (_label, outcome) => {
    await tokenExpiringIn(5);
    const rejected = vi.fn().mockResolvedValue(outcome);

    await expect(run(rejected)).resolves.toMatchObject({ rejected: 1, sent: 0 });
    const stored = await storedToken();
    expect(stored.reminderSentAt).toBeNull();
    expect(stored.reminderRejectedAt?.getTime()).toBe(NOW.getTime());

    const later = vi.fn().mockResolvedValue({ providerMessageIds: ['m-1'], type: 'accepted' });
    await expect(run(later)).resolves.toMatchObject({ scanned: 0, sent: 0 });
    expect(later).not.toHaveBeenCalled();
  });

  it('does not repeat a reminder an SMTP server may have taken, as nothing would drop the second copy', async () => {
    vi.stubEnv('EMAIL_DRIVER', 'smtp');
    await tokenExpiringIn(5);
    const sendEmail = vi.fn().mockResolvedValue({ type: 'unknown' });

    await expect(run(sendEmail)).resolves.toMatchObject({ failed: 0, sent: 0, unknown: 1 });
    await expect(run(sendEmail)).resolves.toMatchObject({ scanned: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('sends each reminder with an idempotency key for that token and expiry', async () => {
    const { apiToken } = await tokenExpiringIn(5);
    const sendEmail = vi.fn().mockResolvedValue({ providerMessageIds: ['m-1'], type: 'accepted' });

    await run(sendEmail);

    expect(sendEmail.mock.calls[0]?.[1]).toMatchObject({ idempotencyKey: `api-token-expiry:${apiToken.apiTokenKey}:${inDays(5).toISOString()}` });
  });

  it('does not mark an intercepted reminder as sent', async () => {
    await tokenExpiringIn(5);

    await expect(run(vi.fn().mockResolvedValue({ type: 'intercepted' }))).resolves.toMatchObject({ intercepted: 1, sent: 0 });
    const stored = await storedToken();
    expect(stored.reminderSentAt).toBeNull();
    expect(stored.reminderRejectedAt).toBeNull();
  });

  it('ignores tokens outside the window, revoked tokens and already-expired tokens', async () => {
    await tokenExpiringIn(30);
    await tokenExpiringIn(5, { revoked: true });
    await tokenExpiringIn(-1);
    const sendEmail = vi.fn().mockResolvedValue({ type: 'accepted' });

    const result = await handleApiTokenExpiryReminderJob(pgBossJob({}), {
      em: db.em(), isEmailConfigured: () => true, now: () => NOW, sendEmail,
    });

    expect(result).toMatchObject({ scanned: 0, sent: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when no email provider is configured', async () => {
    await tokenExpiringIn(5);
    const sendEmail = vi.fn();

    const result = await handleApiTokenExpiryReminderJob(pgBossJob({}), {
      em: db.em(), isEmailConfigured: () => false, now: () => NOW, sendEmail,
    });

    expect(result).toMatchObject({ sent: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
    const stored = await db.em().findOneOrFail(ApiToken, { apiTokenKey: { $gt: 0 } });
    expect(stored.reminderSentAt).toBeNull();
  });

  it('does not remind someone about a token after their household membership ended', async () => {
    const { household } = await tokenExpiringIn(5);
    const em = db.em();
    await em.nativeUpdate(AppuserTenant, { appuserKey: household.appuser, tenantKey: household.tenant }, { recordActive: false });
    const sendEmail = vi.fn().mockResolvedValue({ type: 'accepted' });

    await expect(run(sendEmail)).resolves.toMatchObject({ sent: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
    expect((await storedToken()).reminderSentAt).toBeNull();
  });
});
