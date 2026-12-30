import { describe, expect, it, vi } from 'vitest';

import { SupportedLanguages } from '@entity/Appuser';
import { sendActivationNudgeEmail } from '@service/email/activation-nudge.service';
import { sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { sendFirstDataEmail } from '@service/email/first-data-email.service';
import { sendImportReminderEmail } from '@service/email/import-reminder.service';
import { sendLastActivationNudgeEmail } from '@service/email/last-activation-nudge.service';
import { notificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { sendQuietEmail } from '@service/email/quiet-email.service';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';

vi.mock('@utils/constants', async (importOriginal) => ({
  ...await importOriginal<typeof import('@utils/constants')>(),
  FRONTEND_URL: 'https://app.example.test/finance/',
}));
vi.mock('@service/email/email', () => ({ sendRenderedEmail: vi.fn() }));

describe('lifecycle mail to an unverified destination', () => {
  it.each(Object.values(SupportedLanguages))('delivers localized tips without personal details or links in %s', async (language) => {
    const recipient = { appuserKey: 7, emailAddress: 'reader@example.test', emailVerified: false, firstName: 'PrivateName', language };
    const home = `https://app.example.test/finance/${accountLocale(language)}`;
    const unsubscribe = (key: number, category: EmailCategory, lang: AccountLanguage) =>
      notificationUnsubscribe(key, category, lang, { generateCategoryToken: () => `example-${category}` });
    const date = new Date('2038-05-21T00:00:00Z');
    const accountKey = 975312;
    const transport = vi.mocked(sendRenderedEmail).mockReset().mockResolvedValue({ providerMessageIds: ['m'], type: 'accepted' });

    await sendActivationNudgeEmail({ ...recipient, importAvailable: true, variant: { keyExpiresAt: date, kind: 'bank_key_waiting' } }, unsubscribe);
    await sendActivationNudgeEmail({ ...recipient, importAvailable: true, variant: { accountKey, kind: 'first_transactions' } }, unsubscribe);
    await sendLastActivationNudgeEmail({ ...recipient, importAvailable: true, start: { accountKey, kind: 'own_account' } }, unsubscribe);
    for (const arrivedIn of ['accounts', 'portfolios'] as const) {
      await sendFirstDataEmail({
        ...recipient, arrival: { arrivedIn, newest: date, newestPlaceKey: accountKey, places: 1, since: date, transactions: 871 }, now: date,
      }, unsubscribe);
    }
    await sendQuietEmail({ ...recipient, lastUsedOn: '2038-05-01', news: null }, unsubscribe);
    await sendQuietEmail({ ...recipient, lastUsedOn: '2038-05-01', news: { accounts: 1, newestAccountKey: accountKey, transactions: 672 } }, unsubscribe);
    await sendImportReminderEmail({ ...recipient, accounts: [{ accountKey, name: 'PrivateAccount' }, { accountKey: 975313, name: null }], month: '2038-05-01' }, unsubscribe);

    const messages = transport.mock.calls.map(([message]) => message);
    const campaigns = ['activation_first_account', 'activation_first_account', 'activation_last_reminder', 'first_data', 'first_data', 'quiet_check_in', 'while_away', 'import_reminder'];
    expect(messages).toHaveLength(campaigns.length);
    for (const [index, message] of messages.entries()) {
      const campaign = campaigns[index];
      const category = campaign === 'import_reminder' ? EmailCategory.IMPORT_REMINDERS : EmailCategory.GROWTH;
      const optOut = unsubscribe(7, category, language);
      expect(message.to).toEqual({ email: recipient.emailAddress });
      expect(message.headers).toEqual(optOut.headers);
      expect(message.html).toContain(`lang="${copyLocale(language)}"`);
      const path = campaign === 'import_reminder' ? '/accounts' : campaign === 'while_away' ? '/accounts/transactions' : '';
      const cta = `${home}${path}?utm_source=wondermoney&utm_medium=email&utm_campaign=${campaign}`;
      const links = [cta, optOut.url, `${home}/settings?tab=notifications`];
      expect([...message.html.matchAll(/href="([^"]+)"/g)].map(([, url]) => url?.replaceAll('&amp;', '&'))).toEqual(links);
      for (const link of links) expect(message.text).toContain(link);
      expect([message.subject, message.html, message.text].join(' ')).not.toMatch(/PrivateName|PrivateAccount|97531[23]|\b(?:871|672|2038)\b|bankKeyStep|verification/i);
    }
    // Neither setup progress nor the kind of financial data can be inferred from the message.
    expect(messages[0]).toEqual(messages[1]);
    expect(messages[1]?.text).not.toMatch(/start=(?:add|import)|activation_first_transactions/);
    expect(messages[3]).toEqual(messages[4]);
  });

  it('names the statement import in the first tip only when the server can import files', async () => {
    const transport = vi.mocked(sendRenderedEmail).mockReset().mockResolvedValue({ providerMessageIds: ['m'], type: 'accepted' });
    const recipient = { appuserKey: 7, emailAddress: 'reader@example.test', emailVerified: false, language: SupportedLanguages.EN };
    for (const importAvailable of [true, false]) {
      await sendActivationNudgeEmail({ ...recipient, importAvailable, variant: { kind: 'first_account' } }, () => ({ headers: {}, url: 'https://app.example.test/unsubscribe' }));
    }
    const [withImport, without] = transport.mock.calls.map(([message]) => message);
    expect(withImport?.text).toContain('import a statement');
    expect(without?.text).toContain('connect a bank or add an account by hand');
    expect(without?.text).not.toContain('import');
  });
});
