import { describe, expect, it, vi } from 'vitest';

import { addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { handleFirstDataEmailJob } from '@app/jobs/first-data-email.worker';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { Budget } from '@entity/Budget';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { Goal } from '@entity/Goal';
import { Portfolio } from '@entity/Portfolio';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { sendGoalFirstPlan, sendGoalFirstPlans } from '@service/email/goal-first-plan.service';
import { purgeSentEmails } from '@service/privacy/retention-purge.service';

const DAY = 86_400_000;
const now = new Date('2026-12-29T12:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * DAY);
vi.mock('@service/email/email', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/email/email')>(),
  sendRenderedEmail: vi.fn(),
}));

const accepted: RenderedEmailOutcome = { providerMessageIds: ['example'], type: 'accepted' };
const provider = () => vi.fn<typeof sendGoalFirstPlan>().mockResolvedValue(accepted);

describe('a first plan after activation', () => {
  const db = useTestDatabase({ schema: 'migrations' });
  const sql = (query: string, params: unknown[]) => db.em().getConnection().execute(query, params);
  const run = (send = provider()) =>
    sendGoalFirstPlans({ em: db.em(), now, send, spacingMs: 0 });

  async function activated(days = 4, goals: string[] = [], em = db.em()) {
    const home = await seedHousehold(em);
    home.appuser.lastUsedOn = ago(3).toISOString().slice(0, 10);
    home.appuser.preferences = { onboardingGoals: goals };
    const transaction = await addTransaction(em, home, { amount: -1, date: ago(40), status: 'BOOKED' });
    await sql('update "transaction" set created_at = ? where transaction_key = ?', [ago(days), transaction.transactionKey]);
    return { ...home, transaction };
  }

  it('uses arrival time, the primary choice and a budget fallback, once even after sent records expire', async () => {
    const send = provider();
    await activated(3, ['financial_freedom', 'credit_card']);
    await activated(5);
    await activated(2.99);
    await activated(5.01);
    expect(await run(send)).toMatchObject({ sent: 2 });
    expect(send.mock.calls).toEqual([[expect.objectContaining({ step: 'goal' })], [expect.objectContaining({ step: 'budget' })]]);
    expect(await run()).toMatchObject({ sent: 0 });
    await purgeSentEmails(db.em(), new Date('2030-01-01'));
    expect(await run()).toMatchObject({ sent: 0 });
  });

  it('withholds the spending fallback during the preview and preserves a separate goal', async () => {
    const send = provider();
    for (const onboardingGoals of [['spending'], ['spending', 'financial_freedom']]) {
      const em = db.em();
      const home = await activated(4, onboardingGoals, em);
      home.appuser.preferences = { onboardingGoals, previewFeatures: true };
      await em.flush();
    }
    await activated(4, ['spending']);
    expect(await run(send)).toMatchObject({ sent: 2 });
    expect(send.mock.calls).toEqual([[expect.objectContaining({ step: 'goal' })], [expect.objectContaining({ step: 'budget' })]]);
  });

  it('ignores a different member’s personal budget but respects household plans and own data only', async () => {
    const em = db.em();
    const personal = await activated(4, ['investments_net_worth'], em);
    const partner = await addPartner(em, personal);
    const shared = await activated(4, [], em);
    for (const home of [personal, shared]) {
      em.create(Budget, { appuserKey: home.appuser, currencyKey: home.currency, name: 'Plan', numAdults: 1, numDependents: 0,
        ownerAppuserKey: home === personal ? partner : null, tenantKey: home.tenant }, { partial: true });
    }
    const saving = await activated(4, [], em);
    em.create(Goal, { appuserKey: saving.appuser, currencyKey: saving.currency, name: 'Plan', priority: 1, targetAmount: 1, tenantKey: saving.tenant }, { partial: true });
    const investing = await activated(4, [], em);
    em.create(Portfolio, { currencyKey: investing.currency, name: 'Plan', portfolioOwnerAppuserKey: investing.appuser, tenantKey: investing.tenant }, { partial: true });
    const other = await activated(4, [], em);
    other.account.accountOwnerAppuserKey = await addPartner(em, other);
    other.account.isPrivate = true;
    const pending = await activated(4, [], em);
    pending.transaction.transactionStatusKey = pending.statuses.PENDING;
    await em.flush();
    const send = provider();
    expect(await run(send)).toMatchObject({ sent: 1 });
    expect(send.mock.calls).toEqual([[expect.objectContaining({ appuserKey: personal.appuser.appuserKey, step: 'portfolio' })]]);
  });

  it('checks consent again when the worker reaches the next person in a batch', async () => {
    await activated();
    const second = await activated();
    const sendPlan = provider().mockImplementationOnce(async () => {
      await sql('update appuser set marketing_opt_out = ? where appuser_key = ?', [now, second.appuser.appuserKey]);
      return accepted;
    });
    const job = { em: db.em(), logger: { info: vi.fn() }, now, send: () => Promise.resolve(accepted), sendPlan, spacingMs: 0 };
    await handleFirstDataEmailJob({ ...job, env: {} });
    expect(sendPlan).not.toHaveBeenCalled();
    await handleFirstDataEmailJob({ ...job, env: { SMTP_HOST: 'smtp.example.test' } });
    expect(sendPlan).toHaveBeenCalledTimes(1);
  });

  it('records only accepted mail without an analytics objection, with no plan details', async () => {
    const em = db.em();
    await activated(4, ['financial_freedom'], em);
    (await activated(4, [], em)).appuser.analyticsObjectedAt = ago(1);
    await activated(4, ['credit_card'], em);
    const send = provider().mockResolvedValueOnce(accepted).mockResolvedValueOnce(accepted).mockResolvedValueOnce({ type: 'intercepted' });
    await sendGoalFirstPlans({ em, env: { ANALYTICS_OUTBOX_MODE: 'live' }, now, send, spacingMs: 0 });
    const events = await em.find(AnalyticsOutbox, { eventName: 'comms_email_sent' });
    expect(events.map((event) => event.properties)).toEqual([{
      $insert_id: expect.any(String), campaign: 'goal_first_plan', category: 'growth', locale: 'EN',
    }]);
  });

  it('releases a temporary refusal and keeps an uncertain delivery claimed', async () => {
    await activated(4, ['credit_card']);
    const send = provider().mockResolvedValueOnce({ retryable: true, type: 'rejected' })
      .mockResolvedValueOnce({ type: 'unknown' });
    expect(await run(send)).toMatchObject({ postponed: 1 });
    expect(await run(send)).toMatchObject({ unknown: 1 });
    expect(await run(send)).toMatchObject({ sent: 0 });
    expect(send.mock.calls[0]?.[0].step).toBe('card');
  });

  it('does not restart the window after an older transaction is removed', async () => {
    const home = await activated();
    const earlier = await addTransaction(db.em(), home, { amount: -1, date: ago(40), status: 'BOOKED' });
    await sql('update "transaction" set created_at = ?, deleted_at = ? where transaction_key = ?', [ago(8), ago(6), earlier.transactionKey]);
    expect(await run()).toMatchObject({ sent: 0 });
  });

  it('holds back for recent or unknown activity, preferences, demo, a recent optional send or a full week', async () => {
    const em = db.em();
    (await activated(4, [], em)).appuser.lastUsedOn = ago(1).toISOString().slice(0, 10);
    (await activated(4, [], em)).appuser.lastUsedOn = null;
    (await activated(4, [], em)).appuser.lastActivationEmailAt = ago(5);
    (await activated(4, [], em)).appuser.marketingOptOut = ago(1);
    (await activated(4, [], em)).appuser.accountType = AppuserAccountType.DEMO;
    em.create(EmailNotificationPreference, { appuserKey: (await activated(4, [], em)).appuser, growthEmailsEnabled: false }, { partial: true });
    await em.flush();
    for (const ages of [[2], [4, 5, 6]]) {
      const home = await activated(4, [], em);
      for (const age of ages) {
        await sql('insert into sent_email (appuser_appuser_key, email_type, sent_at, status, created_at, updated_at) values (?, ?, ?, ?, ?, ?)',
          [home.appuser.appuserKey, 'weekly:' + String(age), ago(age), 'sent', ago(age), ago(age)]);
      }
    }
    expect(await run()).toMatchObject({ sent: 0 });
  });
});

it('marks a localized link and unsubscribes only from tips', async () => {
  vi.mocked(sendRenderedEmail).mockResolvedValue(accepted);
  const unsubscribe = (_key: number, category: EmailCategory) => ({
    headers: { 'List-Unsubscribe': '<https://example.test/' + category + '>' },
    url: 'https://example.test/' + category,
  });
  await sendGoalFirstPlan({ appuserKey: 1, emailAddress: 'person@example.test', emailVerified: true, language: SupportedLanguages.FR, step: 'goal' }, unsubscribe);
  const message = vi.mocked(sendRenderedEmail).mock.lastCall?.[0];
  expect(message?.headers).toEqual(unsubscribe(1, EmailCategory.GROWTH).headers);
  expect(message?.html).toContain('/fr/goals?create=true&amp;utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=goal_first_plan');

  await sendGoalFirstPlan({ appuserKey: 1, emailAddress: 'person@example.test', emailVerified: false, language: SupportedLanguages.FR, step: 'goal' }, unsubscribe);
  const generic = vi.mocked(sendRenderedEmail).mock.lastCall?.[0];
  expect(generic?.html).toContain('/fr?utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=goal_first_plan');
  expect(generic?.html).not.toContain('/fr/goals');
  expect(generic?.headers).toEqual(message?.headers);
});
