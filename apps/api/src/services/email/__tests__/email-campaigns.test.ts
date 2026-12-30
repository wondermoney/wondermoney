import { EMAIL_CAMPAIGNS, renderBankRecoveryEmail } from '@wondermoney/react-email';
import {
  ANALYTICS_EMAIL_CAMPAIGNS,
  ANALYTICS_EMAIL_CATEGORIES,
  ANALYTICS_PUSH_CATEGORIES,
  EMAIL_LINK_MEDIUM,
  EMAIL_LINK_SOURCE,
} from '@wondermoney/shared';
import { describe, expect, it } from 'vitest';

import { EmailCategory } from '@service/email/email-preferences';
import { PUSH_CATEGORIES } from '@service/push/push-preference.service';

describe('the campaigns and categories of optional comms', () => {
  it('are the ones the event catalogue counts, marked the way the apps read them', async () => {
    expect([...EMAIL_CAMPAIGNS].sort()).toEqual([...ANALYTICS_EMAIL_CAMPAIGNS].sort());
    expect([...ANALYTICS_EMAIL_CATEGORIES].sort()).toEqual(Object.values(EmailCategory).map((c) => c.toLowerCase()).sort());
    expect([...ANALYTICS_PUSH_CATEGORIES].sort()).toEqual([...PUSH_CATEGORIES, 'weeklyReview'].sort());

    const app = 'https://app.example.test/en';
    const { html } = await renderBankRecoveryEmail({ language: 'en', recoveryUrl: `${app}/accounts`, settingsUrl: `${app}/settings?tab=notifications`, unsubscribeUrl: `${app}/unsubscribe?token=t` });
    expect(html).toContain(`href="${app}/accounts?utm_source=${EMAIL_LINK_SOURCE}&amp;utm_medium=${EMAIL_LINK_MEDIUM}&amp;utm_campaign=bank_recovery"`);
  });
});
