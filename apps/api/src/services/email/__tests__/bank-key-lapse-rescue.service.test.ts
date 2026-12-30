import { randomUUID } from 'node:crypto';

import { RequestContext } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { ACCOUNT_INITIAL_SYNC_QUEUE } from '@app/jobs/account-initial-sync.queue';
import { handleBankSyncAlertSweepJob } from '@app/jobs/bank-sync-alert.worker';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { type Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { EnableBankingCredential, EnableBankingCredentialStatus } from '@entity/EnableBankingCredential';
import { SentEmail } from '@entity/SentEmail';
import { sendActivationNudgeEmail } from '@service/email/activation-nudge.service';
import { BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE } from '@service/email/bank-key-lapse-rescue-window';
import {
  type BankKeyLapseRescueEmailInput,
  sendBankKeyLapseRescueEmail,
  sendBankKeyLapseRescueEmails,
} from '@service/email/bank-key-lapse-rescue.service';
import { sendBankKeySetupLink } from '@service/email/bank-key-setup-link-email.service';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { purgeSentEmails } from '@service/privacy/retention-purge.service';
import { accountLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';

vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock('@service/email/email', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/email/email')>(),
  sendRenderedEmail: vi.fn(),
}));

const LIVE_ANALYTICS = { ANALYTICS_OUTBOX_MODE: 'live', SMTP_HOST: 'smtp.example.test' };
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NOW = new Date('2026-12-28T08:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const after = (ms: number) => new Date(NOW.getTime() + ms);

type Send = (input: BankKeyLapseRescueEmailInput) => Promise<RenderedEmailOutcome>;

function acceptingProvider() {
  const sent: BankKeyLapseRescueEmailInput[] = [];
  const send: Send = (input) => {
    sent.push(input);
    return Promise.resolve({ providerMessageIds: [`rescue-${sent.length}`], type: 'accepted' });
  };
  return { recipients: () => sent.map((input) => input.appuserKey), send, sent };
}

describe('bank key lapse rescue email', () => {
  const db = useTestDatabase({ schema: 'migrations' });
  const sql = (query: string, params: unknown[] = []) => db.em().getConnection().execute<Record<string, number>[]>(query, params);

  async function addPendingKey(em: EntityManager, home: Household, ageMs: number, owner: Appuser = home.appuser): Promise<EnableBankingCredential> {
    const key = em.create(EnableBankingCredential, {
      applicationId: null,
      appuserKey: owner,
      certificatePem: '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n',
      encryptionKeyVersion: 1,
      privateKeyAuthTag: 'tag',
      privateKeyCiphertext: 'cipher',
      privateKeyIv: 'iv',
      status: EnableBankingCredentialStatus.PENDING,
      tenantKey: home.tenant,
    }, { partial: true });
    await em.flush();
    await sql('update "enable_banking_credential" set "created_at" = ? where "enable_banking_credential_key" = ?', [ago(ageMs), key.enableBankingCredentialKey]);
    return key;
  }

  async function addActiveKey(em: EntityManager, home: Household, owner: Appuser = home.appuser): Promise<void> {
    em.create(EnableBankingCredential, {
      applicationId: randomUUID(),
      appuserKey: owner,
      encryptionKeyVersion: 1,
      privateKeyAuthTag: 'tag',
      privateKeyCiphertext: 'cipher',
      privateKeyIv: 'iv',
      status: EnableBankingCredentialStatus.ACTIVE,
      tenantKey: home.tenant,
    }, { partial: true });
    await em.flush();
  }

  async function addBetterAuthUser(appuser: Appuser, verified = true): Promise<void> {
    await sql('insert into "better_auth"."user" ("id", "name", "email", "emailVerified") values (?, ?, ?, ?)', [appuser.externalUserId, '', appuser.emailAddress, verified]);
  }

  async function newcomerWithLapsedKey(em: EntityManager, { ageMs = 8 * DAY_MS, keepAccount = false, verified = true }: { ageMs?: number; keepAccount?: boolean; verified?: boolean } = {}): Promise<Household> {
    const home = await seedHousehold(em);
    if (!keepAccount) await sql('delete from "account" where "tenant_key" = ?', [home.tenant.tenantKey]);
    await addBetterAuthUser(home.appuser, verified);
    await addPendingKey(em, home, ageMs);
    return home;
  }

  async function addTrade(home: Household, owner: Appuser): Promise<void> {
    const [portfolio] = await sql(
      `insert into "portfolio" ("name", "currency_key", "tenant_key", "portfolio_owner_appuser_key", "created_at", "updated_at") values ('Broker', ?, ?, ?, now(), now()) returning "portfolio_key" as "key"`,
      [home.currency.currencyKey, home.tenant.tenantKey, owner.appuserKey],
    );
    await sql(
      `insert into "financial_transaction" ("portfolio_key", "tenant_key", "appuser_key", "quantity", "settlement_amount", "settlement_currency_key", "settlement_unit_amount", "internal_transaction_id", "transaction_date", "created_at", "updated_at")
       values (?, ?, ?, 1, 10, ?, 10, ?, now(), now(), now())`,
      [portfolio?.['key'], home.tenant.tenantKey, owner.appuserKey, home.currency.currencyKey, randomUUID()],
    );
  }

  const runSweep = (sendLapseRescue?: Send, { env = { SMTP_HOST: 'smtp.example.test' }, now = NOW }: { env?: NodeJS.ProcessEnv; now?: Date } = {}) => {
    DI.em = db.orm.em;
    return RequestContext.create(db.orm.em, () => handleBankSyncAlertSweepJob({
      enqueue: { send: () => Promise.resolve(null), sendAfter: () => Promise.resolve(null) },
      env,
      logger: { info: vi.fn(), warn: vi.fn() },
      now,
      ...(sendLapseRescue ? { sendLapseRescue } : {}),
      spacingMs: 0,
    }));
  };

  it('requires seven full days at the sweep and never repeats the same lapse', async () => {
    const em = db.em();
    const justBefore = await newcomerWithLapsedKey(em, { ageMs: 7 * DAY_MS - 1 });
    const exact = await newcomerWithLapsedKey(em, { ageMs: 7 * DAY_MS });
    const justAfter = await newcomerWithLapsedKey(em, { ageMs: 7 * DAY_MS + 1 });
    const provider = acceptingProvider();

    await runSweep(provider.send);
    expect(provider.recipients()).toEqual([exact.appuser.appuserKey, justAfter.appuser.appuserKey]);
    await runSweep(provider.send, { now: after(DAY_MS) });
    expect(provider.recipients()).toEqual([exact.appuser.appuserKey, justAfter.appuser.appuserKey, justBefore.appuser.appuserKey]);
  });

  it('sends once when a pending key lapses at Day 7 and the household has zero transactions or trades', async () => {
    const em = db.em();
    const lapsed = await newcomerWithLapsedKey(em, { ageMs: 7 * DAY_MS + HOUR_MS });
    await newcomerWithLapsedKey(em, { ageMs: 6 * DAY_MS });
    const provider = acceptingProvider();

    await runSweep(provider.send, { env: { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test', SMTP_HOST: 'smtp.example.test' } });

    expect(provider.sent).toEqual([{
      appuserKey: lapsed.appuser.appuserKey,
      emailAddress: lapsed.appuser.emailAddress,
      emailVerified: true,
      firstName: 'Owner',
      importAvailable: true,
      language: SupportedLanguages.EN,
      now: NOW,
    }]);
    expect(await db.em().fork().findOne(SentEmail, { appuser: { appuserKey: lapsed.appuser.appuserKey }, emailType: BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE })).toMatchObject({
      providerOutcome: 'accepted',
      status: 'sent',
    });
  });

  it('enforces the 90-day cooldown even after daily retention purges, then allows a new rescue after 90 days', async () => {
    const em = db.em();
    const home = await newcomerWithLapsedKey(em);
    const provider = acceptingProvider();

    await runSweep(provider.send);
    expect(provider.sent).toHaveLength(1);

    // Retention purge at day 45 keeps the rescue record so another lapsed key at day 60 does not send again.
    // The delivery record is old enough for normal retention even when the test clock differs.
    await sql('update "sent_email" set "updated_at" = ?', [NOW]);
    await purgeSentEmails(db.em(), after(45 * DAY_MS));
    expect(await sql('select "provider_message_ids" from "sent_email"')).toEqual([{ provider_message_ids: null }]);
    await addPendingKey(db.em(), home, -52 * DAY_MS);
    await runSweep(provider.send, { now: after(60 * DAY_MS) });
    expect(provider.sent).toHaveLength(1);

    // After 90 days (day 91), retention purge removes the old record and a new lapsed key can send once more.
    await purgeSentEmails(db.em(), after(91 * DAY_MS));
    expect(await db.em().fork().count(SentEmail, { emailType: BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE })).toBe(0);
    await addPendingKey(db.em(), home, -83 * DAY_MS);
    await runSweep(provider.send, { now: after(92 * DAY_MS) });
    expect(provider.sent).toHaveLength(2);
  });

  it('removes the claim at normal retention when the account has been deleted', async () => {
    const home = await newcomerWithLapsedKey(db.em());
    const provider = acceptingProvider();
    await runSweep(provider.send);
    expect(provider.sent).toHaveLength(1);
    await sql('update "appuser" set "deleted_at" = ? where "appuser_key" = ?', [NOW, home.appuser.appuserKey]);
    await sql('update "sent_email" set "updated_at" = ?', [NOW]);
    await purgeSentEmails(db.em(), after(31 * DAY_MS));
    expect(await db.em().fork().count(SentEmail, { emailType: BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE })).toBe(0);
  });

  it('renews an expired claim even if the retention job has yet to remove it', async () => {
    const home = await newcomerWithLapsedKey(db.em());
    const provider = acceptingProvider();
    await runSweep(provider.send, { env: LIVE_ANALYTICS });
    await addPendingKey(db.em(), home, -83 * DAY_MS);
    await runSweep(provider.send, { env: LIVE_ANALYTICS, now: after(90 * DAY_MS) });
    expect(provider.sent).toHaveLength(2);
    expect(await db.em().fork().count(SentEmail, { emailType: BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE })).toBe(1);
    const sends = await db.em().fork().find(AnalyticsOutbox, { eventName: 'comms_email_sent' });
    expect(sends).toHaveLength(2);
    expect(new Set(sends.map((event) => event.properties['$insert_id'])).size).toBe(2);
    for (const event of sends) {
      expect(event.distinctId).toBe(home.appuser.externalUserId);
      expect(event.properties).toEqual({ $insert_id: expect.any(String), campaign: 'bank_key_lapse_rescue', category: 'growth', locale: 'EN' });
    }
  });

  it('records no send for an objection, interception, refusal, or unknown outcome', async () => {
    const em = db.em();
    const objected = await newcomerWithLapsedKey(em);
    objected.appuser.analyticsObjectedAt = NOW;
    await em.flush();
    await newcomerWithLapsedKey(em);
    await newcomerWithLapsedKey(em);
    await newcomerWithLapsedKey(em);
    const send = vi.fn<Send>()
      .mockResolvedValueOnce({ providerMessageIds: ['accepted'], type: 'accepted' })
      .mockResolvedValueOnce({ type: 'intercepted' })
      .mockResolvedValueOnce({ recipient: true, retryable: false, type: 'rejected' })
      .mockResolvedValueOnce({ type: 'unknown' });
    await runSweep(send, { env: LIVE_ANALYTICS });
    expect(send).toHaveBeenCalledTimes(4);
    expect(send.mock.calls[0]?.[0].appuserKey).toBe(objected.appuser.appuserKey);
    expect(await db.em().fork().count(AnalyticsOutbox, { eventName: 'comms_email_sent' })).toBe(0);
  });

  const previousEmail = async (home: Household, type: string, days: number) => sql(
    `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at")
       values (?, ?, ?, 'sent', 1, ?, ?)`,
    [home.appuser.appuserKey, type, ago(days * DAY_MS), NOW, NOW],
  );

  it('gives up a weekly slot claimed by another sender after selection', async () => {
    const em = db.em();
    const first = await newcomerWithLapsedKey(em);
    const second = await newcomerWithLapsedKey(em);
    await previousEmail(second, 'activation-nudge:v2', 6);
    await previousEmail(second, 'ba:d:1', 4);
    const provider = acceptingProvider();
    await runSweep(async (input) => {
      if (input.appuserKey === first.appuser.appuserKey) await previousEmail(second, 'weekly-insights:1', 5);
      return provider.send(input);
    });
    expect(provider.recipients()).toEqual([first.appuser.appuserKey]);
  });

  it('counts optional mail across seven days, excluding always-sent mail and budget crossing details', async () => {
    const em = db.em();
    const atLimit = await newcomerWithLapsedKey(em);
    const belowLimit = await newcomerWithLapsedKey(em);
    for (const home of [atLimit, belowLimit]) {
      await previousEmail(home, 'activation-nudge:v2', 6);
      await previousEmail(home, 'ba:d:1', 4);
      await previousEmail(home, 'ba:c:1', 4);
      await previousEmail(home, 'welcome:v1', 6);
    }
    await previousEmail(atLimit, 'activation-nudge-last:v1', 5);
    await previousEmail(belowLimit, 'activation-nudge-last:v1', 7);
    const provider = acceptingProvider();
    await runSweep(provider.send);
    expect(provider.recipients()).toEqual([belowLimit.appuser.appuserKey]);
  });

  it('rechecks the next household at claim time if a transaction arrived during the run', async () => {
    const em = db.em();
    const first = await newcomerWithLapsedKey(em);
    const second = await newcomerWithLapsedKey(em, { keepAccount: true });
    const provider = acceptingProvider();
    await runSweep(async (input) => {
      await addTransaction(em, second, { amount: -10, date: NOW, status: 'BOOKED' });
      return provider.send(input);
    });
    expect(provider.recipients()).toEqual([first.appuser.appuserKey]);
  });

  it('skips when the household already has transactions, trades, an active key, or an arrival in progress', async () => {
    const em = db.em();
    const withTx = await newcomerWithLapsedKey(em, { keepAccount: true });
    await addTransaction(em, withTx, { amount: -10, date: NOW, status: 'BOOKED' });

    const withPartnerTx = await newcomerWithLapsedKey(em);
    const partner = await addPartner(em, withPartnerTx);
    const partnerAccount = await addAccount(em, withPartnerTx, { isPrivate: true, owner: partner });
    await addTransaction(em, withPartnerTx, { account: partnerAccount, amount: -15, appuser: partner, date: NOW, status: 'BOOKED' });

    const withTrade = await newcomerWithLapsedKey(em);
    await addTrade(withTrade, withTrade.appuser);

    const withActiveKey = await newcomerWithLapsedKey(em);
    await addActiveKey(em, withActiveKey);

    const replaced = await newcomerWithLapsedKey(em);
    await addPendingKey(em, replaced, DAY_MS);

    const syncing = await newcomerWithLapsedKey(em);
    await sql(
      `insert into "background_operation" ("appuser_key", "attempt_count", "correlation_id", "operation_type", "queue_provider", "resource_id", "retryable", "status", "created_at", "updated_at")
       values (?, 1, ?, ?, 'pg-boss', 'resource', true, 'running', ?, ?)`,
      [syncing.appuser.appuserKey, randomUUID(), ACCOUNT_INITIAL_SYNC_QUEUE, ago(HOUR_MS), ago(HOUR_MS)],
    );

    const provider = acceptingProvider();
    await runSweep(provider.send);

    expect(provider.sent).toEqual([]);
  });

  it.each(['missing', 'mismatched', 'unverified'])('sends only a general setup tip when the login is %s even if AI requires confirmation', async (state) => {
    const home = await newcomerWithLapsedKey(db.em(), { keepAccount: true, verified: state !== 'unverified' });
    if (state === 'missing') await sql('delete from "better_auth"."user" where "id" = ?', [home.appuser.externalUserId]);
    if (state === 'mismatched') await sql('update "better_auth"."user" set "email" = ? where "id" = ?', ['different@example.test', home.appuser.externalUserId]);
    const send = vi.mocked(sendRenderedEmail).mockClear().mockResolvedValue({ providerMessageIds: ['rescue'], type: 'accepted' });
    const unsubscribe = { headers: { 'List-Unsubscribe': '<https://api.example.test/opt-out?token=T>' }, url: 'https://app.example.test/en/unsubscribe?token=T' };
    await runSweep(
      (input) => sendBankKeyLapseRescueEmail(input, () => unsubscribe),
      { env: { ...LIVE_ANALYTICS, AI_REQUIRES_VERIFIED_EMAIL: 'true', AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test' } },
    );
    expect(send).toHaveBeenCalledTimes(1);
    const message = send.mock.lastCall?.[0];
    expect(message?.to).toEqual({ email: home.appuser.emailAddress });
    expect(message?.headers).toEqual(unsubscribe.headers);
    expect(message?.text).toContain('utm_campaign=activation_first_account');
    expect(message?.text).toContain(unsubscribe.url);
    expect([message?.subject, message?.html, message?.text].join(' ')).not.toMatch(/Owner|bank_key|bankKeyStep|start=|Enable Banking|expir|pending|transactions|certificate|\/accounts\/\d+/iu);
    const sends = await db.em().fork().find(AnalyticsOutbox, { eventName: 'comms_email_sent' });
    expect(sends.map((event) => event.properties['campaign'])).toEqual(['activation_first_account']);
  });

  it('rechecks the destination after selection even when AI does not require confirmation', async () => {
    const em = db.em();
    const first = await newcomerWithLapsedKey(em);
    const second = await newcomerWithLapsedKey(em);
    const provider = acceptingProvider();
    await runSweep(async (input) => {
      if (input.appuserKey === first.appuser.appuserKey) {
        await sql('update "better_auth"."user" set "emailVerified" = false where "id" = ?', [second.appuser.externalUserId]);
      }
      return provider.send(input);
    }, { env: { ...LIVE_ANALYTICS, AI_REQUIRES_VERIFIED_EMAIL: 'false' } });
    expect(provider.sent.map(({ appuserKey, emailVerified }) => [appuserKey, emailVerified])).toEqual([
      [first.appuser.appuserKey, true], [second.appuser.appuserKey, false],
    ]);
  });

  it('respects GROWTH opt-out, pause-all, demo, household viewers, and noOptionalEmailSince(3d)', async () => {
    const em = db.em();
    const growthOff = await newcomerWithLapsedKey(em);
    em.create(EmailNotificationPreference, { appuserKey: growthOff.appuser, growthEmailsEnabled: false }, { partial: true });

    const pausedAll = await newcomerWithLapsedKey(em);
    pausedAll.appuser.marketingOptOut = NOW;

    const demo = await newcomerWithLapsedKey(em);
    demo.appuser.accountType = AppuserAccountType.DEMO;

    const viewerHome = await seedHousehold(em);
    const viewer = await addPartner(em, viewerHome, { role: HouseholdRole.VIEWER });
    await addBetterAuthUser(viewer);
    await addPendingKey(em, viewerHome, 8 * DAY_MS, viewer);

    const leftHome = await newcomerWithLapsedKey(em);
    await em.flush();
    await em.nativeUpdate(AppuserTenant, { appuserKey: leftHome.appuser }, { recordActive: false });

    const recentOptional = await newcomerWithLapsedKey(em);
    await sql(
      `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at")
       values (?, 'activation-nudge-last:v1', ?, 'sent', 1, ?, ?)`,
      [recentOptional.appuser.appuserKey, ago(2 * DAY_MS), ago(2 * DAY_MS), ago(2 * DAY_MS)],
    );

    // Someone who got an optional email 4 days ago, or only asked for the bank-key setup link yesterday, still receives it.
    const eligibleOldOptional = await newcomerWithLapsedKey(em);
    await sql(
      `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at")
       values (?, 'activation-nudge-last:v1', ?, 'sent', 1, ?, ?)`,
      [eligibleOldOptional.appuser.appuserKey, ago(4 * DAY_MS), ago(4 * DAY_MS), ago(4 * DAY_MS)],
    );
    const eligibleWithSetupLink = await newcomerWithLapsedKey(em);
    await sendBankKeySetupLink(em, eligibleWithSetupLink.appuser, 'activate', {
      now: ago(DAY_MS),
      send: () => Promise.resolve({ providerMessageIds: ['link'], type: 'accepted' }),
    });

    const provider = acceptingProvider();
    await runSweep(provider.send, { env: { AI_REQUIRES_VERIFIED_EMAIL: 'true', SMTP_HOST: 'smtp.example.test' } });

    expect(provider.recipients().toSorted((a, b) => a - b)).toEqual(
      [eligibleOldOptional.appuser.appuserKey, eligibleWithSetupLink.appuser.appuserKey].toSorted((a, b) => a - b),
    );
  });

  it('skips preparing or sending rescue emails when no email provider is configured', async () => {
    const em = db.em();
    await newcomerWithLapsedKey(em);
    vi.mocked(sendRenderedEmail).mockClear();

    await runSweep(undefined, { env: { EMAIL_DRIVER: '', RESEND_API_KEY: '', SMTP_HOST: '' } });

    expect(sendRenderedEmail).not.toHaveBeenCalled();
    expect(await db.em().fork().count(SentEmail, { emailType: BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE })).toBe(0);
  });

  it('sends only once when two concurrent runs overlap', async () => {
    const em = db.em();
    const home = await newcomerWithLapsedKey(em);
    const provider = acceptingProvider();

    await Promise.all([
      sendBankKeyLapseRescueEmails({ appuserKeys: [home.appuser.appuserKey], em: db.em(), importAvailable: true, now: NOW, send: provider.send, spacingMs: 0 }),
      sendBankKeyLapseRescueEmails({ appuserKeys: [home.appuser.appuserKey], em: db.em(), importAvailable: true, now: NOW, send: provider.send, spacingMs: 0 }),
    ]);

    expect(provider.sent).toHaveLength(1);
  });
});

describe('bank key lapse rescue email rendering', () => {
  const unsubscribe = { headers: { 'List-Unsubscribe': '<https://api.example.test/v1/marketing/email-opt-out?token=T>' }, url: 'https://app.example.test/pt/unsubscribe?token=T' };
  const input: BankKeyLapseRescueEmailInput = {
    appuserKey: 7,
    emailAddress: 'ana@example.test',
    emailVerified: true,
    firstName: 'Ana',
    importAvailable: true,
    language: SupportedLanguages.PT,
    now: NOW,
  };

  async function send(overrides: Partial<BankKeyLapseRescueEmailInput> = {}) {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ providerMessageIds: ['m'], type: 'accepted' });
    const unsubscribeFor = vi.fn(() => unsubscribe);
    await sendBankKeyLapseRescueEmail({ ...input, ...overrides }, unsubscribeFor);
    const message = vi.mocked(sendRenderedEmail).mock.lastCall?.[0];
    if (!message) throw new Error('No email was sent');
    const links = [...message.html.matchAll(/href="[^"]*\/pt([^"]*?)[?&](?:amp;)?utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=bank_key_lapse_rescue"/g)].map((match) => match[1]);
    return { links, message, unsubscribeFor };
  }

  it.each(Object.values(SupportedLanguages).flatMap((language) => [
    { importAvailable: true, language }, { importAvailable: false, language },
  ]))('keeps the entire general tip identical to first-account help in $language (imports: $importAvailable)', async ({ importAvailable, language }) => {
    const recipient = { ...input, emailVerified: false, firstName: 'PrivateName', importAvailable, language };
    const { message } = await send(recipient);
    await sendActivationNudgeEmail({ ...recipient, variant: { kind: 'first_account' } }, () => unsubscribe);
    const tip = vi.mocked(sendRenderedEmail).mock.lastCall?.[0];
    expect(message).toEqual({ ...tip, idempotencyKey: message.idempotencyKey });
    expect(message.to).toEqual({ email: input.emailAddress });
    const home = `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(language)}`;
    const links = [`${home}?utm_source=wondermoney&utm_medium=email&utm_campaign=activation_first_account`, unsubscribe.url, `${home}/settings?tab=notifications`];
    expect([...message.html.matchAll(/href="([^"]+)"/g)].map(([, url]) => url?.replaceAll('&amp;', '&'))).toEqual(links);
    for (const link of links) expect(message.text).toContain(link);
    expect([message.subject, message.html, message.text].join(' ')).not.toMatch(/PrivateName|bank_key|bankKeyStep|start=|Enable Banking/iu);

    const detailed = await send({ language });
    expect(detailed.message.subject).not.toBe(message.subject);
    expect(detailed.message.text).toContain('Enable Banking');
    expect(detailed.message.to.name).toBe(input.firstName);
  });

  it('leads with importing a statement when file storage is on, with a fresh bank key as secondary option', async () => {
    expect((await send()).links).toEqual(['?start=import', '?bankKeyStep=create_application', '?start=import']);
  });

  it('leads with starting a fresh bank key when file storage is unavailable', async () => {
    expect((await send({ importAvailable: false })).links).toEqual(['?bankKeyStep=create_application']);
  });

  it('carries the GROWTH unsubscribe and invites a reply only with a support inbox', async () => {
    vi.stubEnv('SUPPORT_EMAIL', '');
    const quiet = await send();
    expect(quiet.unsubscribeFor).toHaveBeenCalledWith(7, EmailCategory.GROWTH, SupportedLanguages.PT);
    expect(quiet.message).toMatchObject({ headers: unsubscribe.headers, idempotencyKey: 'bank-key-lapse-rescue:v1:7:2026-12-28', to: { email: 'ana@example.test', name: 'Ana' } });
    expect(quiet.message.replyTo).toBeUndefined();

    vi.stubEnv('SUPPORT_EMAIL', 'help@example.test');
    const { message } = await send();
    expect(message.replyTo).toEqual({ email: 'help@example.test' });
    expect(message.text.length).toBeGreaterThan(quiet.message.text.length);
    vi.unstubAllEnvs();
  });
});
