import express from 'express';
import type { CreateEmailOptions } from 'resend';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

// Signed links need a secret, and the bank recovery nudge is sent rather than intercepted only with
// a delivery mode; both are read when the modules load.
vi.hoisted(() => {
  process.env['EMAIL_OPT_OUT_SIGNING_SECRET'] = 'notification-unsubscribe-test-secret-0123456789';
  process.env['EMAIL_DELIVERY_MODE'] = 'live';
});

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { pgBossJob } from '@app/__tests__/__helpers__/pgboss-job';
import { handleBankRecoveryJob } from '@app/jobs/bank-recovery.worker';
import type { Appuser } from '@entity/Appuser';
import { SupportedLanguages } from '@entity/Appuser';
import { BankSyncAlertEventType } from '@entity/BankSyncAlertDelivery';
import { errorHandler } from '@middleware/error-handler';
import marketingRoutes from '@route/marketing';
import { createCreditCardDueReminderEmailChannel } from '@service/account/credit-card-due-reminder-email.channel';
import { createBankSyncAlertEmailChannel } from '@service/bank-sync-alerts/bank-sync-alert-email.channel';
import type { BankRecoveryService, SendBankRecoveryClaimInput } from '@service/bank-sync/bank-recovery.service';
import { type RenderedEmailInput, sendBankRecoveryEmail, sendRenderedEmail } from '@service/email/email';
import { EmailGlobalOptOutService, emailGlobalOptOutService } from '@service/email/email-global-opt-out.service';
import { EmailNotificationPreferenceService, type EmailNotificationPreferenceState } from '@service/email/email-notification-preference.service';
import { EmailCategory } from '@service/email/email-preferences';
import { FinancialEmailRenderingService } from '@service/email/financial-email-rendering.service';
import { sendImportReminderEmail } from '@service/email/import-reminder.service';
import { accountLocale } from '@utils/account-language';
import { BACKEND_URL, FRONTEND_URL } from '@utils/constants';

// The senders that take no transport of their own hand their message to this one.
vi.mock('@service/email/email', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/email/email')>(),
  sendRenderedEmail: vi.fn(),
}));

/**
 * Every notification email unsubscribes from its own kind only. Its footer opens the web app's
 * confirmation page in the email's language and its one-click `List-Unsubscribe` header points at
 * the API's POST; both carry the same token. Reading the link (what the page does when it opens)
 * names that kind and changes nothing; redeeming it (the page's button, or the mail app's own
 * unsubscribe) turns off that one preference, for that person, and nothing else. Each email is built
 * through the API's own send path.
 */

/** What a recipient's mail client sees: the headers and the HTML. */
type RecoveryClaim = Awaited<ReturnType<BankRecoveryService['claim']>>;

interface SentEmail { headers: Readonly<Partial<Record<'List-Unsubscribe' | 'List-Unsubscribe-Post', string>>>; html: string }
type Toggle = Exclude<keyof EmailNotificationPreferenceState, 'marketingOptOut'>;

const rendering = new FinancialEmailRenderingService();
const fromRendered = (input: RenderedEmailInput): SentEmail => ({ headers: input.headers, html: input.html });

/** A channel's `send`, keeping the message it was given. */
function capturedSend() {
  const sent: RenderedEmailInput[] = [];
  return {
    email: (): SentEmail => {
      const [input] = sent;
      if (!input) throw new Error('nothing was sent');
      return fromRendered(input);
    },
    send: (input: RenderedEmailInput) => {
      sent.push(input);
      return Promise.resolve({ providerMessageIds: ['m'], type: 'accepted' as const });
    },
  };
}

const budgetFact = {
  actualPercentage: '85.00', amountBudgeted: '100', amountSpent: '85', budgetKey: 1, budgetName: 'Home', budgetTemplateCategoryKey: 1,
  categoryKey: 1, categoryName: 'Groceries', claimThresholds: [80] as (80 | 100)[], currencyCode: 'EUR', month: 7, parentCategoryName: 'Home',
  remainingOrOverAmount: '15', state: 'near' as const, tenantKey: 1, threshold: 80 as const, year: 2026,
};
const storyFacts = {
  budgetPressure: null, categoryDeltas: [], incomeBaseline: '2000', incomeSubject: '2000', recurringChanges: [],
  savingsRateBaseline: '20', savingsRateSubject: '20', spendingBaseline: '1500', spendingSubject: '1600',
};

/** Each notification email, sent to `appuser` through the API path that sends it. */
const KINDS: { category: EmailCategory; language: SupportedLanguages; name: string; send: (appuser: Appuser) => Promise<SentEmail>; toggle: Toggle }[] = [
  {
    category: EmailCategory.BUDGET_ALERTS,
    language: SupportedLanguages.EN,
    name: 'budget alert',
    send: async (appuser) => fromRendered(await rendering.renderBudget({ appuserKey: appuser.appuserKey, facts: [budgetFact], language: appuser.language, recipient: appuser.emailAddress })),
    toggle: 'budgetAlerts',
  },
  {
    category: EmailCategory.WEEKLY_INSIGHTS,
    language: SupportedLanguages.PT,
    name: 'weekly insights',
    send: async (appuser) => fromRendered(await rendering.renderWeekly({
      appuserKey: appuser.appuserKey, currencyCode: 'EUR', facts: { activeBudgetStatus: null, comparisonPercentage: null, comparisonWeekTotal: null, isoWeek: 29, isoWeekYear: 2026, subjectWeekTotal: '80', topCategory: { amount: '50', categoryKey: 1, displayName: 'Groceries' } }, language: appuser.language,
      recipient: appuser.emailAddress,
      subjectWeek: { end: new Date('2026-07-12T23:00:00Z'), start: new Date('2026-07-05T23:00:00Z') },
    })),
    toggle: 'weeklyInsights',
  },
  {
    category: EmailCategory.MONTHLY_STORY,
    language: SupportedLanguages.ES,
    name: 'monthly story',
    send: async (appuser) => fromRendered(await rendering.renderMonthlyStory({
      appuserKey: appuser.appuserKey, currencyCode: 'EUR', facts: storyFacts, language: appuser.language, monthLabel: 'July 2026',
      narrativeSentences: ['You spent a little more than usual.'], netWorth: null, recipient: appuser.emailAddress,
    })),
    toggle: 'monthlyStory',
  },
  {
    category: EmailCategory.MONTHLY_STORY,
    language: SupportedLanguages.IT,
    name: 'monthly story (not enough history yet)',
    send: async (appuser) => fromRendered(await rendering.renderMonthlyStoryInsufficient({
      appuserKey: appuser.appuserKey, currencyCode: 'EUR', language: appuser.language, monthLabel: 'July 2026', monthsAvailable: 1, monthsNeeded: 2, reason: 'insufficient_history', recipient: appuser.emailAddress,
    })),
    toggle: 'monthlyStory',
  },
  {
    category: EmailCategory.BANK_SYNC_ALERTS,
    language: SupportedLanguages.PT,
    name: 'bank connection alert',
    send: async (appuser) => {
      const channel = capturedSend();
      await createBankSyncAlertEmailChannel({ send: channel.send })
        .deliver({ accessValidUntil: null, action: 'reconnect', bankName: 'Example Bank', deliveryId: 'delivery-1', event: BankSyncAlertEventType.CONSENT_REVOKED, failingSince: null, recipient: appuser });
      return channel.email();
    },
    toggle: 'bankSyncAlerts',
  },
  {
    category: EmailCategory.CREDIT_CARD_DUE_REMINDERS,
    language: SupportedLanguages.ES,
    name: 'card payment reminder',
    send: async (appuser) => {
      const channel = capturedSend();
      await createCreditCardDueReminderEmailChannel({ isEmailConfigured: () => true, send: channel.send })
        .deliver({ accountKey: 1, accountName: 'Gold Card', amountDue: 120, currencyCode: 'EUR', daysUntilDue: 3, dueDate: '2026-07-25', periodEnd: '2026-06-30', periodStart: '2026-06-01', recipient: appuser });
      return channel.email();
    },
    toggle: 'creditCardDueReminders',
  },
  {
    category: EmailCategory.IMPORT_REMINDERS,
    language: SupportedLanguages.IT,
    name: 'import reminder',
    send: async (appuser) => {
      vi.mocked(sendRenderedEmail).mockClear();
      await sendImportReminderEmail({ accounts: [{ accountKey: 1, name: 'Savings' }], appuserKey: appuser.appuserKey, emailAddress: appuser.emailAddress, language: appuser.language, month: '2026-12-01' });
      const input = vi.mocked(sendRenderedEmail).mock.calls[0]?.[0];
      if (!input) throw new Error('nothing was sent');
      return fromRendered(input);
    },
    toggle: 'importReminders',
  },
  {
    category: EmailCategory.ACCOUNT_RECOVERY,
    language: SupportedLanguages.IT,
    name: 'bank recovery nudge',
    send: async (appuser) => {
      let sent: CreateEmailOptions | undefined;
      const capture = (payload: CreateEmailOptions) => { sent = payload; return Promise.resolve({ data: { id: '11111111-2222-4333-8444-555555555555' }, error: null, headers: null }); };
      const incidentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      await handleBankRecoveryJob(pgBossJob({ deliveryKey: 1, incidentId, templateVersion: 'bank-recovery.v1' }, { id: 'job-1' }) as Parameters<typeof handleBankRecoveryJob>[0], {
        bankRecoveryService: {
          claim: () => Promise.resolve({ claimToken: 'claim', delivery: { templateVersion: 'bank-recovery.v1' }, incident: { incidentId } } as unknown as RecoveryClaim),
          sendClaim: async (input: SendBankRecoveryClaimInput) => ({ authorized: true, outcome: await input.send({ appuser, signal: new AbortController().signal } as Parameters<SendBankRecoveryClaimInput['send']>[0]), shouldRetry: false }),
        },
        logger: { info: vi.fn(), warn: vi.fn() },
        sendEmail: (input) => sendBankRecoveryEmail(input, { send: capture }),
      });
      if (!sent) throw new Error('the bank recovery nudge was not sent');
      return { headers: sent.headers ?? {}, html: sent.html ?? '' };
    },
    toggle: 'accountRecovery',
  },
];

const TOGGLES: Toggle[] = ['accountRecovery', 'bankSyncAlerts', 'budgetAlerts', 'creditCardDueReminders', 'growth', 'importReminders', 'monthlyStory', 'weeklyInsights'];

function optOutApp() {
  const app = express();
  app.use(express.urlencoded({ extended: true }));
  app.use('/v1/marketing', marketingRoutes);
  app.use(errorHandler);
  return app;
}

/** The web app's locale the links open in: a French account's is English until the web app has French. */
const LOCALE: Record<SupportedLanguages, string> = { EN: 'en', ES: 'es', FR: accountLocale(SupportedLanguages.FR), IT: 'it', PT: 'pt' };

/**
 * The two ways out of a notification email: the footer's link to the web app's confirmation page,
 * in the email's language, and the `List-Unsubscribe` one-click POST. They carry the same token.
 */
function unsubscribeLinks(email: SentEmail, language: SupportedLanguages): { oneClick: string; page: URL } {
  const header = /^<(.+)>$/u.exec(email.headers['List-Unsubscribe'] ?? '')?.[1];
  if (!header) throw new Error('a notification email carries a List-Unsubscribe header');
  expect(email.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  const oneClick = new URL(header);
  expect(`${oneClick.origin}${oneClick.pathname}`).toBe(`${BACKEND_URL.replace(/\/$/u, '')}/v1/marketing/email-opt-out`);

  const href = /href="([^"]*\/unsubscribe\?token=[^"]*)"/u.exec(email.html)?.[1];
  if (!href) throw new Error('a notification email links its unsubscribe page in the footer');
  const page = new URL(href.replaceAll('&amp;', '&'));
  expect(`${page.origin}${page.pathname}`).toBe(`${FRONTEND_URL.replace(/\/$/u, '')}/${LOCALE[language]}/unsubscribe`);
  expect(page.searchParams.get('token')).toBe(oneClick.searchParams.get('token'));
  // Only the one-click header reaches the API directly: the footer never links the POST's address.
  expect(email.html).not.toContain('/v1/marketing/email-opt-out');
  return { oneClick: `${oneClick.pathname}${oneClick.search}`, page };
}

describe('each notification email unsubscribes from its own kind only', () => {
  const db = useTestDatabase();

  const stored = async (appuserKey: number) => {
    const state = await new EmailNotificationPreferenceService(db.em()).getForAppuser(appuserKey);
    return { marketingOptOut: state.marketingOptOut, ...Object.fromEntries(TOGGLES.map((toggle) => [toggle, state[toggle].storedEnabled])) };
  };
  const allOn = { marketingOptOut: false, ...Object.fromEntries(TOGGLES.map((toggle) => [toggle, true])) };

  it.each(KINDS)('the $name ($language) opens a page that names it, and its button turns off $toggle and nothing else, for its recipient only', async ({ category, language, send, toggle }) => {
    const recipient = (await seedHousehold(db.em())).appuser;
    const neighbour = (await seedHousehold(db.em())).appuser;
    recipient.language = language;

    const { oneClick, page } = unsubscribeLinks(await send(recipient), language);
    const token = page.searchParams.get('token') ?? '';

    // Opening the footer link: the page reads the token, which names the kind and changes nothing.
    const opened = await request(optOutApp()).get(`/v1/marketing/email-opt-out?token=${encodeURIComponent(token)}`);
    expect(opened.status).toBe(200);
    expect(opened.body).toEqual({ action: 'confirm_email_opt_out', categories: [category], scope: 'categories' });
    expect(await stored(recipient.appuserKey)).toEqual(allOn);

    // Pressing the page's button sends the one-click POST the header also carries.
    const response = await request(optOutApp()).post(oneClick).type('form').send({ 'List-Unsubscribe': 'One-Click' });

    expect(response.status).toBe(204);
    expect(await stored(recipient.appuserKey)).toEqual({ ...allOn, [toggle]: false });
    expect(await stored(neighbour.appuserKey)).toEqual(allOn);
  });

  it("accepts the unsubscribe page's button exactly as the web app sends it: the RFC 8058 form body", async () => {
    const recipient = (await seedHousehold(db.em())).appuser;
    const token = emailGlobalOptOutService.generateCategoryToken(recipient.appuserKey, EmailCategory.MONTHLY_STORY);

    // `new URLSearchParams({ 'List-Unsubscribe': 'One-Click' })` with the content type the page sets.
    const response = await request(optOutApp())
      .post(`/v1/marketing/email-opt-out?token=${encodeURIComponent(token)}`)
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }).toString());

    expect(response.status).toBe(204);
    expect(await stored(recipient.appuserKey)).toEqual({ ...allOn, monthlyStory: false });
  });

  it('still honours an old link from before each kind had its own: it names and turns off budget alerts and weekly insights', async () => {
    const recipient = (await seedHousehold(db.em())).appuser;
    const neighbour = (await seedHousehold(db.em())).appuser;
    const token = emailGlobalOptOutService.generateToken(recipient.appuserKey);

    const opened = await request(optOutApp()).get(`/v1/marketing/email-opt-out?token=${encodeURIComponent(token)}`);
    expect(opened.body).toEqual({ action: 'confirm_email_opt_out', categories: ['BUDGET_ALERTS', 'WEEKLY_INSIGHTS'], scope: 'categories' });
    expect(await stored(recipient.appuserKey)).toEqual(allOn);

    const response = await request(optOutApp()).post(`/v1/marketing/email-opt-out?token=${encodeURIComponent(token)}`).type('form').send({ 'List-Unsubscribe': 'One-Click' });

    expect(response.status).toBe(204);
    expect(await stored(recipient.appuserKey)).toEqual({ ...allOn, budgetAlerts: false, weeklyInsights: false });
    expect(await stored(neighbour.appuserKey)).toEqual(allOn);
  });

  it.each([
    ['an expired', () => new EmailGlobalOptOutService({ now: () => new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) }).generateCategoryToken(1, EmailCategory.BUDGET_ALERTS)],
    ['a tampered', () => `${emailGlobalOptOutService.generateCategoryToken(1, EmailCategory.BUDGET_ALERTS)}x`],
    ['a malformed', () => 'not-a-token'],
  ])('answers %s link with the same 400 on open and on press, so the page explains it', async (_kind, token) => {
    const path = `/v1/marketing/email-opt-out?token=${encodeURIComponent(token())}`;

    const opened = await request(optOutApp()).get(path);
    const pressed = await request(optOutApp()).post(path).type('form').send({ 'List-Unsubscribe': 'One-Click' });

    for (const response of [opened, pressed]) {
      expect(response.status).toBe(400);
      expect(JSON.stringify(response.body)).toContain('INVALID_EMAIL_OPT_OUT_TOKEN');
    }
  });
});
