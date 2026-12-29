import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { analyticsEmailCategory, recordCommsEmailSent } from '@service/analytics/service-events.service';
import { EmailCategory } from '@service/email/email-preferences';
import { sendPushNotification } from '@service/push/push-sender';
import type { Enqueue } from '@service/queue/enqueue';
import { authCallbackRequestSchema } from '@validators/auth';

const CANONICAL_ID = '0195a3f0-1111-7000-8000-000000000001';
const LIVE_ENV: NodeJS.ProcessEnv = { ANALYTICS_OUTBOX_MODE: 'live' };

describe('comms telemetry service events', () => {
  it('records comms_email_sent with allowlisted campaign, lowercase category and locale', async () => {
    const upsert = vi.fn().mockResolvedValue(undefined);
    const em = { upsert };

    await recordCommsEmailSent(
      em,
      { accountType: AppuserAccountType.REGULAR, analyticsObjectedAt: null, externalUserId: CANONICAL_ID },
      { campaign: 'weekly_insights', category: EmailCategory.WEEKLY_INSIGHTS, locale: SupportedLanguages.PT },
      { env: LIVE_ENV, eventId: 'comms_email_sent.v1:weekly_insights:test' },
    );

    expect(upsert).toHaveBeenCalledTimes(1);
    const [, row] = upsert.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(row).toMatchObject({
      distinctId: CANONICAL_ID,
      eventId: 'comms_email_sent.v1:weekly_insights:test',
      eventName: 'comms_email_sent',
      properties: {
        $insert_id: 'comms_email_sent.v1:weekly_insights:test',
        campaign: 'weekly_insights',
        category: 'weekly_insights',
        locale: 'PT',
      },
    });
  });

  it('maps every EmailCategory to a lowercase analytics category', () => {
    expect(analyticsEmailCategory(EmailCategory.ACCOUNT_RECOVERY)).toBe('account_recovery');
    expect(analyticsEmailCategory(EmailCategory.BANK_SYNC_ALERTS)).toBe('bank_sync_alerts');
    expect(analyticsEmailCategory(EmailCategory.BUDGET_ALERTS)).toBe('budget_alerts');
    expect(analyticsEmailCategory(EmailCategory.CREDIT_CARD_DUE_REMINDERS)).toBe('credit_card_due_reminders');
    expect(analyticsEmailCategory(EmailCategory.GROWTH)).toBe('growth');
    expect(analyticsEmailCategory(EmailCategory.IMPORT_REMINDERS)).toBe('import_reminders');
    expect(analyticsEmailCategory(EmailCategory.MONTHLY_STORY)).toBe('monthly_story');
    expect(analyticsEmailCategory(EmailCategory.WEEKLY_INSIGHTS)).toBe('weekly_insights');
  });

  it('skips comms_email_sent for demo accounts, opted-out accounts and missing canonical ids', async () => {
    const upsert = vi.fn().mockResolvedValue(undefined);
    const em = { upsert };

    await recordCommsEmailSent(
      em,
      { accountType: AppuserAccountType.DEMO, analyticsObjectedAt: null, externalUserId: CANONICAL_ID },
      { campaign: 'budget_alert', category: EmailCategory.BUDGET_ALERTS, locale: SupportedLanguages.EN },
      { env: LIVE_ENV },
    );
    await recordCommsEmailSent(
      em,
      { accountType: AppuserAccountType.REGULAR, analyticsObjectedAt: new Date(), externalUserId: CANONICAL_ID },
      { campaign: 'budget_alert', category: EmailCategory.BUDGET_ALERTS, locale: SupportedLanguages.EN },
      { env: LIVE_ENV },
    );
    await recordCommsEmailSent(
      em,
      { accountType: AppuserAccountType.REGULAR, analyticsObjectedAt: null, externalUserId: 'not-a-uuid' },
      { campaign: 'budget_alert', category: EmailCategory.BUDGET_ALERTS, locale: SupportedLanguages.EN },
      { env: LIVE_ENV },
    );

    expect(upsert).not.toHaveBeenCalled();
  });

  it('records comms_push_sent when Expo accepts tickets for a push category, and skips test notifications', async () => {
    const upsert = vi.fn().mockResolvedValue(undefined);
    const execute = vi.fn((sql: string) => {
      if (sql.includes('from "appuser"')) {
        return Promise.resolve({
          accountType: AppuserAccountType.REGULAR,
          analyticsObjectedAt: null,
          externalUserId: CANONICAL_ID,
          language: SupportedLanguages.ES,
        });
      }
      if (sql.includes('from "email_notification_preference"')) {
        return Promise.resolve({ bankSyncAlerts: true, budgetAlerts: true, creditCardDueReminders: true });
      }
      if (sql.includes('from "push_device"')) {
        return Promise.resolve([{ lastSeenAt: new Date('2026-11-13T08:00:00Z'), live: true, pushDeviceKey: 1, token: 'ExponentPushToken[abc]' }]);
      }
      return Promise.resolve([]);
    });
    const em = { getConnection: () => ({ execute }), upsert } as unknown as EntityManager;
    const client = {
      getReceipts: vi.fn(),
      send: vi.fn().mockResolvedValue([{ id: 'ticket-1', status: 'ok' }]),
    };
    const enqueue = { send: vi.fn(), sendAfter: vi.fn().mockResolvedValue('job-1') } as unknown as Enqueue;

    const outcome = await sendPushNotification(
      { appuserKey: 7, notification: { accountKey: 4, daysUntilDue: 2, kind: 'credit_card_due' } },
      { client, em, enqueue, env: LIVE_ENV, now: () => new Date('2026-11-13T09:00:00Z') },
    );

    expect(outcome).toEqual({ failed: 0, sent: 1, status: 'sent', unregistered: 0 });
    expect(upsert).toHaveBeenCalledTimes(1);
    const [, row] = upsert.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(row).toMatchObject({
      distinctId: CANONICAL_ID,
      eventName: 'comms_push_sent',
      properties: {
        category: 'creditCardDueReminders',
        locale: 'ES',
      },
    });

    upsert.mockClear();
    await sendPushNotification(
      { appuserKey: 7, notification: { kind: 'test' } },
      { client, em, enqueue, env: LIVE_ENV, now: () => new Date('2026-11-13T09:00:00Z') },
    );
    expect(upsert).not.toHaveBeenCalled();
  });

  it('validates fromDemo as an optional boolean in authCallbackRequestSchema', () => {
    expect(authCallbackRequestSchema.parse({ body: { fromDemo: true, locale: 'en' } }).body.fromDemo).toBe(true);
    expect(authCallbackRequestSchema.parse({ body: { locale: 'en' } }).body.fromDemo).toBeUndefined();
    expect(authCallbackRequestSchema.parse({ body: { fromDemo: 'invalid', locale: 'en' } }).body.fromDemo).toBeUndefined();
  });
});
