import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addShare, addTransaction, type Household, seedHousehold, type TransactionInput } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { handleQuietEmailJob } from '@app/jobs/quiet-email.worker';
import type { Account } from '@entity/Account';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { type Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { BankSyncAlertChannel, BankSyncAlertDelivery, BankSyncAlertDeliveryStatus, BankSyncAlertEventType } from '@entity/BankSyncAlertDelivery';
import { BankSyncFinality, BankSyncIncident, BankSyncResult, BankSyncRolloutMode } from '@entity/BankSyncIncident';
import { CreditCardDueReminderChannel, CreditCardDueReminderDelivery, CreditCardDueReminderStatus } from '@entity/CreditCardDueReminderDelivery';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { SentEmail } from '@entity/SentEmail';
import { TenantType } from '@entity/Tenant';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { QUIET_EMAIL_TYPE, type QuietEmailInput, sendQuietEmail, sendQuietEmails } from '@service/email/quiet-email.service';
import { BANK_KEY_SETUP_LINK_EMAIL_TYPE } from '@service/email/setup-activity';
import { clearQuietEmailDates, purgeSentEmails } from '@service/privacy/retention-purge.service';

vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock('@service/email/email', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/email/email')>(),
  sendRenderedEmail: vi.fn(),
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-20T14:30:00.000Z');
const ago = (days: number, from = NOW) => new Date(from.getTime() - days * DAY_MS);
const after = (days: number) => ago(-days);
const day = (at: Date) => at.toISOString().slice(0, 10);

const unsubscribeFor = (_appuserKey: number, category: EmailCategory) => ({ headers: { 'List-Unsubscribe': `<https://app.example.test/${category}>` }, url: `https://app.example.test/${category}` });

type Send = (input: QuietEmailInput) => Promise<RenderedEmailOutcome>;

/** A provider that accepts every message and keeps what it was asked to send. */
function acceptingProvider() {
  const sent: QuietEmailInput[] = [];
  const send: Send = (input) => {
    sent.push(input);
    return Promise.resolve({ providerMessageIds: [`message-${sent.length}`], type: 'accepted' });
  };
  return { recipients: () => sent.map((input) => input.appuserKey), send, sent };
}

describe('the quiet email', () => {
  // From the migrations: logins live in better-auth's own table, which has no entity.
  const db = useTestDatabase({ schema: 'migrations' });
  const sql = (query: string, params: unknown[] = []) => db.em().getConnection().execute<Record<string, unknown>[]>(query, params);
  const run = (send: Send, now = NOW, options: { env?: NodeJS.ProcessEnv; limit?: number } = {}) => sendQuietEmails({ em: db.em(), env: {}, now, send, spacingMs: 0, ...options });
  const lastUsed = (appuser: Appuser, at: Date | null) => sql('update "appuser" set "last_used_on" = ? where "appuser_key" = ?', [at && day(at), appuser.appuserKey]);
  const emailedAt = async (appuser: Appuser) => (await sql('select "quiet_email_at" as "at" from "appuser" where "appuser_key" = ?', [appuser.appuserKey]))[0]?.['at'] ?? null;
  const sentRow = (appuser: Appuser) => db.em().fork().findOne(SentEmail, { appuser: { appuserKey: appuser.appuserKey }, emailType: QUIET_EMAIL_TYPE });

  /** A booked transaction that arrived `days` before {@link NOW}, dated the same day unless told otherwise. */
  async function arrived(em: EntityManager, home: Household, days: number, input: Partial<TransactionInput> = {}, from = NOW): Promise<void> {
    const transaction = await addTransaction(em, home, { amount: -10, date: ago(days, from), status: 'BOOKED', ...input });
    await sql('update "transaction" set "created_at" = ? where "transaction_key" = ?', [ago(days, from), transaction.transactionKey]);
  }

  /** Someone who last used the app 25 days ago, with a transaction from before and one since. */
  async function quiet(em: EntityManager, days = 25): Promise<Household> {
    const home = await seedHousehold(em);
    await lastUsed(home.appuser, ago(days));
    await arrived(em, home, days + 5);
    await arrived(em, home, 2);
    return home;
  }

  /** An Enable Banking connection of `owner`'s that syncs `account`. */
  async function link(em: EntityManager, home: Household, account: Account, owner: Appuser, input: { accessValidUntil?: Date; detailStatus?: EnableBankingConnectionStatus; status?: BankConnectionStatus } = {}): Promise<EnableBankingConnection> {
    const accessValidUntil = input.accessValidUntil ?? after(90);
    const id = randomUUID();
    const connection = em.create(BankConnection, { accessValidUntil, appuserKey: owner, externalId: id, provider: 'enable_banking', status: input.status ?? BankConnectionStatus.LINKED, tenantKey: home.tenant }, { partial: true });
    const detail = em.create(EnableBankingConnection, { accessValidUntil, appuserKey: owner, aspspCountry: 'PT', aspspName: 'Example Bank', bankConnectionKey: connection, sessionId: id, state: id, status: input.detailStatus ?? EnableBankingConnectionStatus.LINKED, tenantKey: home.tenant }, { partial: true });
    account.bankConnectionKey = connection;
    account.enableBankingConnectionKey = detail;
    await em.flush();
    return detail;
  }

  it('says how many transactions arrived in how many accounts since the person last used the app', async () => {
    const em = db.em();
    const home = await quiet(em);
    const savings = await addAccount(em, home);
    await arrived(em, home, 24);
    await arrived(em, home, 1, { account: savings });
    const provider = acceptingProvider();

    expect(await run(provider.send)).toMatchObject({ due: 1, sent: 1 });

    expect(provider.sent).toEqual([{
      appuserKey: home.appuser.appuserKey, emailAddress: home.appuser.emailAddress, emailVerified: false, firstName: 'Owner', language: SupportedLanguages.EN,
      lastUsedOn: day(ago(25)), news: { accounts: 2, newestAccountKey: savings.accountKey, transactions: 3 },
    }]);
    expect(await sentRow(home.appuser)).toMatchObject({ providerMessageIds: ['message-1'], status: 'sent' });
  });

  it('rechecks who can see and edit the news on days 29, 30 and 31 before spending the cooldown', async () => {
    const em = db.em();
    const first = await quiet(em, 31);
    const viewer = await quiet(em, 30);
    const hidden = await quiet(em, 29);
    const provider = acceptingProvider();

    await run(async (input) => {
      await sql('update appuser_tenant set role = ? where appuser_key = ?', [HouseholdRole.VIEWER, viewer.appuser.appuserKey]);
      await sql('update "transaction" set hidden = true where account_key = ?', [hidden.account.accountKey]);
      return provider.send(input);
    });

    expect(provider.recipients()).toEqual([first.appuser.appuserKey]);
    expect(await emailedAt(viewer.appuser)).toBeNull();
    expect(await emailedAt(hidden.appuser)).toBeNull();
  });

  it('leaves room for an emerging bank alert without suppressing the next person', async () => {
    const em = db.em();
    const first = await quiet(em, 31);
    const expiring = await quiet(em, 30);
    const other = await quiet(em, 29);
    const provider = acceptingProvider();

    await run(async (input) => {
      if (!provider.sent.length) await link(em, expiring, expiring.account, expiring.appuser, { accessValidUntil: after(5) });
      return provider.send(input);
    });

    expect(provider.recipients()).toEqual([first.appuser.appuserKey, other.appuser.appuserKey]);
    expect(await emailedAt(expiring.appuser)).toBeNull();
  });

  it('goes only 21 to 35 days after the last day of use', async () => {
    const em = db.em();
    await quiet(em, 20);
    const first = await quiet(em, 21);
    const last = await quiet(em, 35);
    await quiet(em, 36);
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.recipients()).toEqual([last.appuser.appuserKey, first.appuser.appuserKey]);
  });

  describe('the two-minute check-in', () => {
    async function manual(em: EntityManager, days = 14) {
      const home = await seedHousehold(em);
      await lastUsed(home.appuser, ago(days));
      await arrived(em, home, days + 1);
      return home;
    }

    it('defers a day 14 check-in if transactions arrive, then sends news only from day 21', async () => {
      const em = db.em();
      const first = await manual(em, 15);
      const next = await manual(em);
      const stillDue = await manual(em);
      const later = new Date(NOW.getTime() + 60_000);
      const provider = acceptingProvider();

      vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
      try {
        await handleQuietEmailJob({
          em, env: { SMTP_HOST: 'smtp.example.test' }, send: async (input) => {
            if (!provider.sent.length) {
              vi.setSystemTime(later);
              await arrived(em, next, 0, {}, later);
            }
            return provider.send(input);
          },
          spacingMs: 0,
        });
      } finally {
        vi.useRealTimers();
      }
      await run(provider.send, after(6));
      expect(provider.recipients()).toEqual([first.appuser.appuserKey, stillDue.appuser.appuserKey]);
      expect(new Date(String(await emailedAt(stillDue.appuser)))).toEqual(later);

      await run(provider.send, after(7));
      expect(provider.sent[2]).toMatchObject({ appuserKey: next.appuser.appuserKey, news: { transactions: 1 } });
    });

    it('reaches people with manual transactions from day 14 through day 21 even without a verified login', async () => {
      const em = db.em();
      await manual(em, 13);
      const first = await manual(em);
      const last = await manual(em, 21);
      await manual(em, 22);
      const provider = acceptingProvider();

      await run(provider.send, NOW, { env: { AI_REQUIRES_VERIFIED_EMAIL: 'true' } });

      expect(provider.recipients()).toEqual([last.appuser.appuserKey, first.appuser.appuserKey]);
      expect(provider.sent.map(({ news }) => news)).toEqual([null, null]);
    });

    it('sends a generic Home check-in or a generic news tip unless the login verifies the delivery address', async () => {
      const em = db.em();
      const checkIn = await manual(em);
      const unverified = await quiet(em, 21);
      const mismatch = await quiet(em, 21);
      const verified = await quiet(em, 21);
      for (const home of [checkIn, unverified, mismatch, verified]) {
        const { emailAddress, externalUserId } = home.appuser;
        await sql('insert into "better_auth"."user" ("id", "name", "email", "emailVerified") values (?, ?, ?, ?)',
          [externalUserId, 'Owner', home === mismatch ? 'other@example.test' : emailAddress, home === verified || home === mismatch]);
      }
      const transport = vi.mocked(sendRenderedEmail).mockReset().mockResolvedValue({ providerMessageIds: ['accepted'], type: 'accepted' });

      await run((input) => sendQuietEmail(input, unsubscribeFor), NOW, { env: { AI_REQUIRES_VERIFIED_EMAIL: 'true' } });

      const messages = new Map(transport.mock.calls.map(([message]) => [message.to.email, message]));
      expect(messages.size).toBe(4);
      for (const home of [checkIn, unverified, mismatch]) {
        const message = messages.get(home.appuser.emailAddress);
        expect(message?.to).toEqual({ email: home.appuser.emailAddress });
        expect(message?.text).not.toContain('Owner');
        expect(message?.headers).toEqual(unsubscribeFor(home.appuser.appuserKey, EmailCategory.GROWTH).headers);
        const path = home === checkIn ? '/en' : '/en/accounts/transactions';
        const campaign = home === checkIn ? 'quiet_check_in' : 'while_away';
        expect(message?.text).toContain(`${path}?utm_source=wondermoney&utm_medium=email&utm_campaign=${campaign}`);
      }
      expect(messages.get(mismatch.appuser.emailAddress)?.text).toEqual(messages.get(unverified.appuser.emailAddress)?.text);
      expect(messages.get(verified.appuser.emailAddress)?.text).toContain(`/en/accounts/${verified.account.accountKey}?`);
    });

    it('honors the tips opt-out for both quiet windows regardless of address verification', async () => {
      const em = db.em();
      for (const home of [await manual(em), await quiet(em, 21)]) {
        em.create(EmailNotificationPreference, { appuserKey: home.appuser, growthEmailsEnabled: false }, { partial: true });
      }
      await em.flush();

      expect(await run(acceptingProvider().send)).toMatchObject({ due: 0 });
    });

    it('needs a visible booked transaction in an open account of their own and no bank sync', async () => {
      const em = db.em();
      const empty = await seedHousehold(em);
      await lastUsed(empty.appuser, ago(14));
      await arrived(em, empty, 20, { hidden: true });
      await arrived(em, empty, 20, { status: 'PENDING' });
      const partner = await addPartner(em, empty);
      await arrived(em, empty, 20, { account: await addAccount(em, empty, { owner: partner }), appuser: partner });
      (await manual(em)).account.closed = true;
      (await manual(em)).appuser.accountType = AppuserAccountType.DEMO;
      const viewer = await manual(em);
      (await em.findOneOrFail(AppuserTenant, { appuserKey: viewer.appuser })).role = HouseholdRole.VIEWER;
      const mixed = await manual(em);
      await link(em, mixed, await addAccount(em, mixed), mixed.appuser);
      const broken = await manual(em);
      await link(em, broken, await addAccount(em, broken), broken.appuser, { status: BankConnectionStatus.REVOKED });
      await em.flush();

      expect(await run(acceptingProvider().send)).toMatchObject({ due: 0 });
    });

    it('shares the optional email gap and weekly cap, and spends the same six months as the news email', async () => {
      const em = db.em();
      const recent = await manual(em);
      const capped = await manual(em);
      const eligible = await manual(em);
      em.create(SentEmail, { appuser: recent.appuser, emailType: 'import-reminder:2026-11', sentAt: ago(2), status: 'sent' }, { partial: true });
      for (const days of [4, 5, 6]) {
        em.create(SentEmail, { appuser: capped.appuser, emailType: `ba:d:${day(ago(days))}`, sentAt: ago(days), status: 'sent' }, { partial: true });
      }
      await em.flush();
      const provider = acceptingProvider();

      await Promise.all([run(provider.send), run(provider.send)]);
      expect(provider.recipients()).toEqual([eligible.appuser.appuserKey]);
      await arrived(em, eligible, 1);
      await sql('update "sent_email" set "sent_at" = ? where "email_type" = ?', [NOW, QUIET_EMAIL_TYPE]);
      await run(provider.send, after(10));
      expect(provider.sent).toHaveLength(1);
    });

    it('records only the campaign, category and language on acceptance and respects analytics objections', async () => {
      const em = db.em();
      const home = await manual(em);
      (await manual(em)).appuser.analyticsObjectedAt = NOW;
      const refused = await manual(em);
      await em.flush();
      const provider = acceptingProvider();

      await run((input) => input.appuserKey === refused.appuser.appuserKey
        ? Promise.resolve({ errorCode: 'smtp_550', recipient: true, retryable: false, type: 'rejected' })
        : provider.send(input), NOW, { env: { ANALYTICS_OUTBOX_MODE: 'live' } });

      expect(provider.sent).toHaveLength(2);
      const sends = await db.em().fork().find(AnalyticsOutbox, { eventName: 'comms_email_sent' });
      expect(sends.map(({ distinctId, properties }) => ({ distinctId, properties }))).toEqual([{
        distinctId: home.appuser.externalUserId,
        properties: { $insert_id: expect.any(String), campaign: 'quiet_check_in', category: 'growth', locale: 'EN' },
      }]);
    });
  });

  it('calls nobody quiet whose last use was never recorded', async () => {
    const home = await quiet(db.em());
    await lastUsed(home.appuser, null);
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent).toEqual([]);
  });

  it('sends nothing when there is nothing new to say', async () => {
    const em = db.em();
    const same = await seedHousehold(em);
    await lastUsed(same.appuser, ago(25));
    await arrived(em, same, 30);
    // The day of the last use counts as seen: the server knows the day, not the hour.
    await arrived(em, same, 25);
    await arrived(em, same, 2, { hidden: true });
    await arrived(em, same, 2, { status: 'PENDING' });
    // An old statement's rows: the page the button opens would not list them.
    await arrived(em, same, 2, { date: ago(90) });
    const empty = await seedHousehold(em);
    await lastUsed(empty.appuser, ago(25));
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent).toEqual([]);
  });

  describe('speaks only of the person\'s own accounts', () => {
    it("never of another member's, private or shared with them, nor of another household's", async () => {
      const em = db.em();
      const home = await quiet(em);
      const partner = await addPartner(em, home);
      await lastUsed(partner, ago(25));
      const shared = await addAccount(em, home, { isPrivate: true });
      await addShare(em, home, shared, partner);
      await arrived(em, home, 1, { account: shared });
      const theirs = await addAccount(em, home, { isPrivate: true, owner: partner });
      await arrived(em, home, 1, { account: theirs, appuser: partner });
      const other = await quiet(em);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map(({ appuserKey, news }) => [appuserKey, news])).toEqual([
        [home.appuser.appuserKey, { accounts: 2, newestAccountKey: shared.accountKey, transactions: 2 }],
        [partner.appuserKey, { accounts: 1, newestAccountKey: theirs.accountKey, transactions: 1 }],
        [other.appuser.appuserKey, { accounts: 1, newestAccountKey: other.account.accountKey, transactions: 1 }],
      ]);
    });

    it('nor of an account left in a household they are no longer in, or a deleted one', async () => {
      const em = db.em();
      const left = await quiet(em);
      const membership = await em.findOneOrFail(AppuserTenant, { appuserKey: left.appuser });
      membership.recordActive = false;
      (await quiet(em)).account.deletedAt = NOW;
      await em.flush();
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toEqual([]);
    });
  });

  it('leaves out a household where the person is a viewer, who cannot correct a category', async () => {
    const em = db.em();
    const viewer = await quiet(em);
    (await em.findOneOrFail(AppuserTenant, { appuserKey: viewer.appuser })).role = HouseholdRole.VIEWER;
    const member = await quiet(em);
    (await em.findOneOrFail(AppuserTenant, { appuserKey: member.appuser })).role = HouseholdRole.MEMBER;
    await em.flush();
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.recipients()).toEqual([member.appuser.appuserKey]);
  });

  it('skips a deleted or deactivated account, demo data, and someone who turned these emails off', async () => {
    const em = db.em();
    (await quiet(em)).appuser.deletedAt = NOW;
    (await quiet(em)).appuser.recordActive = false;
    (await quiet(em)).appuser.accountType = AppuserAccountType.DEMO;
    (await quiet(em)).tenant.tenantType = TenantType.DEMO;
    (await quiet(em)).appuser.marketingOptOut = NOW;
    em.create(EmailNotificationPreference, { appuserKey: (await quiet(em)).appuser, growthEmailsEnabled: false }, { partial: true });
    const otherOff = await quiet(em);
    em.create(EmailNotificationPreference, { appuserKey: otherOff.appuser, weeklyInsightsEnabled: false }, { partial: true });
    await em.flush();
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.recipients()).toEqual([otherOff.appuser.appuserKey]);
  });

  it('reaches an unconfirmed address even when AI requires a verified email', async () => {
    const em = db.em();
    const login = ({ emailAddress, externalUserId }: Appuser, confirmed: boolean) =>
      sql('insert into "better_auth"."user" ("id", "name", "email", "emailVerified") values (?, ?, ?, ?)', [externalUserId, 'Owner', emailAddress, confirmed]);
    const unconfirmed = await quiet(em);
    await login(unconfirmed.appuser, false);
    const confirmed = await quiet(em);
    await login(confirmed.appuser, true);
    const provider = acceptingProvider();

    vi.stubEnv('AI_REQUIRES_VERIFIED_EMAIL', 'true');
    try {
      await run(provider.send, NOW);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(provider.recipients()).toEqual([unconfirmed.appuser.appuserKey, confirmed.appuser.appuserKey]);
  });

  describe('at most once in six months', () => {
    /** The daily purge, then someone quiet again at `now`, with news. */
    async function quietAgain(home: Household, now: Date): Promise<void> {
      await purgeSentEmails(db.em(), now);
      await clearQuietEmailDates(db.em(), now);
      await lastUsed(home.appuser, ago(25, now));
      await sql('update "transaction" set "created_at" = ?, "transaction_date" = ?', [ago(2, now), ago(2, now)]);
    }

    it('holds after the record of the email is purged, and ends with the six months', async () => {
      const home = await quiet(db.em());
      const provider = acceptingProvider();
      await run(provider.send);
      // The row's own times are the database's: aged to the send, so the purge sees them.
      await sql('update "sent_email" set "sent_at" = ?, "updated_at" = ?', [NOW, NOW]);

      await run(provider.send, after(1));
      await quietAgain(home, after(60));
      expect(await sentRow(home.appuser)).toBeNull();
      await run(provider.send, after(60));
      await quietAgain(home, new Date('2027-06-19T14:30:00.000Z'));
      await run(provider.send, new Date('2027-06-19T14:30:00.000Z'));
      expect(provider.sent).toHaveLength(1);

      await quietAgain(home, new Date('2027-06-20T14:30:00.000Z'));
      await run(provider.send, new Date('2027-06-20T14:30:00.000Z'));
      expect(provider.sent).toHaveLength(2);
    });

    it('goes again after six months on a server whose purge never ran', async () => {
      const home = await quiet(db.em());
      const provider = acceptingProvider();
      await run(provider.send);
      await sql('update "sent_email" set "sent_at" = ?, "updated_at" = ?', [NOW, NOW]);
      const later = after(200);
      await lastUsed(home.appuser, ago(25, later));
      await sql('update "transaction" set "created_at" = ?, "transaction_date" = ?', [ago(2, later), ago(2, later)]);

      await run(provider.send, later);

      expect(provider.sent).toHaveLength(2);
      expect(await sentRow(home.appuser)).toMatchObject({ providerMessageIds: ['message-2'], status: 'sent' });
    });

    it('is claimed by one of two runs at once', async () => {
      await quiet(db.em());
      const provider = acceptingProvider();

      await Promise.all([run(provider.send), run(provider.send)]);

      expect(provider.sent).toHaveLength(1);
    });
  });

  describe('not within three days of another optional email', () => {
    /** Every place an optional email leaves its record, each with one sent at `at`. */
    const records: Record<string, (em: EntityManager, home: Household, at: Date) => Promise<unknown>> = {
      'a bank connection alert': async (em, home, at) => {
        const connection = await link(em, home, home.account, home.appuser);
        em.create(BankSyncAlertDelivery, { appuserKey: home.appuser, channel: BankSyncAlertChannel.EMAIL, enableBankingConnectionKey: connection, episodeKey: 'episode', event: BankSyncAlertEventType.SYNC_FAILING, sentAt: at, status: BankSyncAlertDeliveryStatus.SENT, updatedAt: at }, { partial: true });
        await em.flush();
      },
      'a budget alert': (em, home, at) => sentEmail(em, home, 'ba:d:20261218', at),
      'a card payment reminder': async (em, home, at) => {
        em.create(CreditCardDueReminderDelivery, { accountKey: home.account, channel: CreditCardDueReminderChannel.EMAIL, periodEnd: at, sentAt: at, status: CreditCardDueReminderStatus.SENT, updatedAt: at }, { partial: true });
        await em.flush();
      },
      'a monthly story': (em, home, at) => sentEmail(em, home, 'ms:m:202611', at),
      'an account recovery email': async (em, home, at) => {
        const incident = em.create(BankSyncIncident, { appuserKey: home.appuser, attempts: 1, finality: BankSyncFinality.TERMINAL_FAILURE, incidentId: randomUUID(), result: BankSyncResult.FAILURE, rolloutMode: BankSyncRolloutMode.LIVE }, { partial: true });
        await em.flush();
        await sql(
          `insert into "bank_recovery_delivery" ("bank_sync_incident_key", "template_version", "treatment_mode", "status", "eligible_after", "claim_token", "sent_at", "completed_at", "language_at_send", "authorization_basis", "consent_policy_version_at_send", "provider_message_id", "attempt_count", "created_at", "updated_at")
           values (?, 'v1', 'live', 'sent', ?, ?, ?, ?, 'EN', 'lifecycle_consent', 'v1', 'message', 1, ?, ?)`,
          [incident.bankSyncIncidentKey, at, randomUUID(), at, at, at, at],
        );
      },
      'another tip to get started': (em, home, at) => sentEmail(em, home, 'first-data:v1', at),
      'a weekly summary': (em, home, at) => sentEmail(em, home, 'wi:w:2026-W50', at),
    };
    async function sentEmail(em: EntityManager, home: Household, emailType: string, at: Date, status: SentEmail['status'] = 'sent'): Promise<void> {
      em.create(SentEmail, { appuser: home.appuser, emailType, sentAt: at, status }, { partial: true });
      await em.flush();
    }

    it('keeps 72 elapsed hours across the Lisbon spring clock change, including the day 21 fallback', async () => {
      const em = db.em();
      // Friday at 14:30 local to Monday at 14:30 local is only 71 hours.
      const monday = new Date('2027-03-29T13:30:00Z');
      const friday = new Date('2027-03-26T14:30:00Z');
      const home = await seedHousehold(em);
      await lastUsed(home.appuser, ago(21, monday));
      await arrived(em, home, 1);
      await sentEmail(em, home, 'ba:d:20270326', friday);
      const provider = acceptingProvider();

      await run(provider.send, monday);
      expect(provider.sent).toHaveLength(0);
      await run(provider.send, new Date('2027-03-29T14:30:00Z'));
      expect(provider.sent.map(({ news }) => news)).toEqual([null]);
    });

    it.each(Object.keys(records))('%s', async (kind) => {
      const em = db.em();
      const recent = await quiet(em);
      await records[kind]?.(em, recent, ago(2.9));
      const longAgo = await quiet(em);
      await records[kind]?.(em, longAgo, ago(3.1));
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.recipients()).toEqual([longAgo.appuser.appuserKey]);
    });

    it('a security email, the bank key setup link they asked for, or an optional one that was refused, does not hold it back', async () => {
      const em = db.em();
      const home = await quiet(em);
      await sentEmail(em, home, 'security:password-changed:1', ago(1));
      await sentEmail(em, home, BANK_KEY_SETUP_LINK_EMAIL_TYPE, ago(1));
      await sentEmail(em, home, 'wi:w:2026-W51', ago(1), 'failed');
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.recipients()).toEqual([home.appuser.appuserKey]);
    });
  });

  describe('leaves out someone whose bank connection needs them', () => {
    it.each([
      ['its access ends within the week', { accessValidUntil: after(5) }],
      ['its access has ended', { accessValidUntil: ago(1) }],
      ['the bank ended it early', { detailStatus: EnableBankingConnectionStatus.EXPIRED }],
      ['the provider refused its credential', { status: BankConnectionStatus.REVOKED }],
    ])('%s', async (_case, problem) => {
      const em = db.em();
      const troubled = await quiet(em);
      await link(em, troubled, await addAccount(em, troubled), troubled.appuser, problem);
      const healthy = await quiet(em);
      await link(em, healthy, healthy.account, healthy.appuser);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.recipients()).toEqual([healthy.appuser.appuserKey]);
    });

    it('its syncs have failed for days, but not when the connection is another member\'s', async () => {
      const em = db.em();
      const home = await quiet(em);
      const partner = await addPartner(em, home);
      await lastUsed(partner, ago(25));
      const theirs = await addAccount(em, home, { owner: partner });
      await arrived(em, home, 2, { account: theirs, appuser: partner });
      const connection = await link(em, home, theirs, partner);
      em.create(BankSyncIncident, { appuserKey: partner, attempts: 1, createdAt: ago(4), errorCode: 'authentication', finality: BankSyncFinality.TERMINAL_FAILURE, incidentId: randomUUID(), requisitionId: connection.sessionId, result: BankSyncResult.FAILURE, rolloutMode: BankSyncRolloutMode.OFF, updatedAt: ago(4) }, { partial: true });
      await em.flush();
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.recipients()).toEqual([home.appuser.appuserKey]);
    });
  });

  it('spreads a backlog over runs, whoever has been quiet longest first', async () => {
    const em = db.em();
    const homes = [await quiet(em, 22), await quiet(em, 30), await quiet(em, 26)];
    const provider = acceptingProvider();

    expect(await run(provider.send, NOW, { limit: 2 })).toMatchObject({ due: 2, sent: 2 });
    await run(provider.send, after(1), { limit: 2 });

    expect(provider.recipients()).toEqual([homes[1], homes[2], homes[0]].map((home) => home?.appuser.appuserKey));
  });

  it('does not go to someone who comes back, or opts out, while the run is under way', async () => {
    const em = db.em();
    const first = await quiet(em, 30);
    const back = await quiet(em, 25);
    const out = await quiet(em, 24);
    const provider = acceptingProvider();

    await run(async (input) => {
      await lastUsed(back.appuser, NOW);
      await sql('update "appuser" set "marketing_opt_out" = ? where "appuser_key" = ?', [NOW, out.appuser.appuserKey]);
      return provider.send(input);
    });

    expect(provider.recipients()).toEqual([first.appuser.appuserKey]);
    expect(await emailedAt(back.appuser)).toBeNull();
  });

  it('tries again after a refusal that may clear, and spends the six months on any other answer', async () => {
    const em = db.em();
    const [full, gone, silent] = [await quiet(em, 30), await quiet(em, 29), await quiet(em, 28)];
    const send = vi.fn<Send>()
      .mockResolvedValueOnce({ errorCode: 'smtp_552', retryable: false, type: 'rejected' })
      .mockResolvedValueOnce({ errorCode: 'smtp_550', recipient: true, retryable: false, type: 'rejected' })
      .mockResolvedValueOnce({ type: 'unknown' });

    expect(await run(send)).toMatchObject({ due: 3, failed: 1, postponed: 1, unknown: 1 });
    expect(await emailedAt(full.appuser)).toBeNull();
    expect(await sentRow(full.appuser)).toMatchObject({ retryable: true, status: 'failed' });
    const provider = acceptingProvider();
    await run(provider.send);

    expect(provider.recipients()).toEqual([full.appuser.appuserKey]);
    expect(await emailedAt(gone.appuser)).not.toBeNull();
    expect(await emailedAt(silent.appuser)).not.toBeNull();
  });

  it('mailboxes that keep refusing go last, so they hold nobody up', async () => {
    const em = db.em();
    const full = [await quiet(em, 34), await quiet(em, 33), await quiet(em, 32)].map((home) => home.appuser.appuserKey);
    const behind = await quiet(em, 22);
    const provider = acceptingProvider();
    const send: Send = (input) => full.includes(input.appuserKey) ? Promise.resolve({ errorCode: 'smtp_552', retryable: false, type: 'rejected' }) : provider.send(input);

    // Three refusals in a row stop the run before the person behind them.
    expect(await run(send)).toMatchObject({ postponed: 3, sent: 0, stopped: true });
    expect(await run(send)).toMatchObject({ postponed: 3, sent: 1 });
    expect(provider.recipients()).toEqual([behind.appuser.appuserKey]);
    // Still tried again: the first to be emptied gets its email.
    await run(provider.send);
    expect(provider.recipients()).toEqual([behind.appuser.appuserKey, ...full]);
  });

  it('the job sends nothing, and spends nobody\'s email, on a server with no email provider', async () => {
    const home = await quiet(db.em());
    const provider = acceptingProvider();
    const job = (env: Record<string, string>) => handleQuietEmailJob({ em: db.em(), env, logger: { info: vi.fn() }, now: NOW, send: provider.send, spacingMs: 0 });

    expect(await job({})).toBeNull();
    expect(provider.sent).toEqual([]);
    await job({ SMTP_HOST: 'smtp.example.test' });
    expect(provider.recipients()).toEqual([home.appuser.appuserKey]);
  });

  it('forgets each date once it can no longer decide an email', async () => {
    const em = db.em();
    const [old, recent] = [await quiet(em, 36), await quiet(em, 35)];
    await sql('update "appuser" set "quiet_email_at" = ? where "appuser_key" = ?', [new Date('2026-06-20T14:30:00.000Z'), old.appuser.appuserKey]);
    await sql('update "appuser" set "quiet_email_at" = ? where "appuser_key" = ?', [new Date('2026-06-21T14:30:00.000Z'), recent.appuser.appuserKey]);

    expect(await clearQuietEmailDates(em, NOW)).toEqual({ emailed: 1, lastUsed: 1 });

    const [kept] = await sql('select "last_used_on"::text as "day" from "appuser" where "appuser_key" = ?', [recent.appuser.appuserKey]);
    expect(kept?.['day']).toBe(day(ago(35)));
    expect(await emailedAt(recent.appuser)).not.toBeNull();
    expect(await emailedAt(old.appuser)).toBeNull();
  });
});

describe('what the quiet email sends', () => {
  const input: QuietEmailInput = { appuserKey: 7, emailAddress: 'ada@example.test', emailVerified: true, language: SupportedLanguages.PT, lastUsedOn: '2026-11-25', news: { accounts: 1, newestAccountKey: 42, transactions: 48 } };
  const send = async (overrides: Partial<QuietEmailInput> = {}) => {
    vi.mocked(sendRenderedEmail).mockReset().mockResolvedValue({ providerMessageIds: ['id'], type: 'accepted' });
    await sendQuietEmail({ ...input, ...overrides }, unsubscribeFor);
    const message = vi.mocked(sendRenderedEmail).mock.calls[0]?.[0];
    if (!message) throw new Error('Nothing was sent');
    return message;
  };

  it('sends a generic check-in with one localized Home button and the tips unsubscribe', async () => {
    const message = await send({ firstName: 'ExampleName', news: null });
    expect(message.to).toEqual({ email: input.emailAddress });
    expect(message.headers).toEqual({ 'List-Unsubscribe': `<https://app.example.test/${EmailCategory.GROWTH}>` });
    expect(message.html).toContain(`https://app.example.test/${EmailCategory.GROWTH}`);
    expect(message.html).toContain('/pt?utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=quiet_check_in');
    expect(message.html.match(/utm_campaign=/gu)).toHaveLength(1);
    expect(message.text).not.toMatch(/ExampleName|accounts\/|2026|[€£$]/u);
  });

  it("carries the tips category's own unsubscribe, in the account's language", async () => {
    const message = await send();

    expect(message.headers).toEqual({ 'List-Unsubscribe': `<https://app.example.test/${EmailCategory.GROWTH}>` });
    expect(message.html).toContain(`https://app.example.test/${EmailCategory.GROWTH}`);
    expect(message.html).toContain('lang="pt"');
    expect(message.text).toContain('48');
  });

  it('opens the account the news is in, or every account\'s transactions when it is in several', async () => {
    expect((await send()).html).toContain('/pt/accounts/42?utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=while_away');
    expect((await send({ news: { accounts: 2, newestAccountKey: 42, transactions: 48 } })).html).toContain('/pt/accounts/transactions?utm_source=wondermoney');
  });
});
