import { EMAIL_CAMPAIGNS, renderBankRecoveryEmail } from '@wondermoney/react-email';
import { ANALYTICS_EMAIL_CAMPAIGNS, EMAIL_LINK_MEDIUM, EMAIL_LINK_SOURCE } from '@wondermoney/shared';
import { describe, expect, it } from 'vitest';

describe('the campaigns of the optional emails', () => {
  it('are the ones the event catalogue counts, marked the way the web app reads them', async () => {
    expect([...EMAIL_CAMPAIGNS].sort()).toEqual([...ANALYTICS_EMAIL_CAMPAIGNS].sort());

    const app = 'https://app.example.test/en';
    const { html } = await renderBankRecoveryEmail({ language: 'en', recoveryUrl: `${app}/accounts`, settingsUrl: `${app}/settings?tab=notifications`, unsubscribeUrl: `${app}/unsubscribe?token=t` });
    expect(html).toContain(`href="${app}/accounts?utm_source=${EMAIL_LINK_SOURCE}&amp;utm_medium=${EMAIL_LINK_MEDIUM}&amp;utm_campaign=bank_recovery"`);
  });
});
