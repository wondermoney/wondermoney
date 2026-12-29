import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { type Appuser, SupportedLanguages } from '@entity/Appuser';
import { BankSyncAlertChannel, BankSyncAlertDelivery, BankSyncAlertDeliveryStatus, BankSyncAlertEventType } from '@entity/BankSyncAlertDelivery';
import { BankSyncFinality, BankSyncFlow, BankSyncIncident, BankSyncResult, BankSyncRolloutMode } from '@entity/BankSyncIncident';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { PushDevice, PushDevicePlatform } from '@entity/PushDevice';
import type { RenderedEmailInput, RenderedEmailOutcome } from '@service/email/email';
import { renderPush } from '@service/push/push-messages';

import { createBankSyncAlertEmailChannel } from '../bank-sync-alert-email.channel';
import { loadConnectionHealth } from '../bank-sync-alert-health.repository';
import { toInAppBankSyncAlerts } from '../bank-sync-alert-in-app';
import { createBankSyncAlertPushChannel } from '../bank-sync-alert-push.channel';
import { sendBankSyncAlert, sweepBankSyncAlerts } from '../bank-sync-alert.service';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const START = new Date('2026-11-09T09:00:00.000Z');
const day = (n: number) => new Date(START.getTime() + n * DAY);

describe('bank sync alerts', () => {
  const db = useTestDatabase();
  let sequence = 0;

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function connection(em: EntityManager, household: Household, input: { accessValidUntil?: Date; lastSyncAttemptAt?: Date; owner?: Appuser; reconnects?: EnableBankingConnection; status?: EnableBankingConnectionStatus } = {}) {
    sequence += 1;
    const owner = input.owner ?? household.appuser;
    const credential = em.create(EnableBankingCredential, {
      applicationId: `app-${sequence}`, appuserKey: owner, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'ciphertext', privateKeyIv: 'iv', tenantKey: household.tenant,
    }, { partial: true });
    const created = em.create(EnableBankingConnection, {
      accessValidUntil: input.accessValidUntil ?? day(120), appuserKey: owner, aspspCountry: 'PT', aspspName: 'Banco Exemplo',
      enableBankingCredentialKey: credential, lastSyncAttemptAt: input.lastSyncAttemptAt, reconnectsEnableBankingConnectionKey: input.reconnects, sessionId: `session-${sequence}`, state: `state-${sequence}`, status: input.status ?? EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    const account = await addAccount(em, household, { owner });
    em.assign(account, { enableBankingConnectionKey: created });
    await em.flush();
    return created;
  }

  async function syncRun(conn: EnableBankingConnection, at: Date, outcome: string) {
    const em = db.em();
    const success = outcome === 'success';
    em.create(BankSyncIncident, {
      appuserKey: conn.appuserKey, attempts: 1, createdAt: at, errorCategory: success ? undefined : 'provider', errorCode: success ? undefined : outcome,
      finality: success ? BankSyncFinality.TERMINAL_SUCCESS : BankSyncFinality.TERMINAL_FAILURE, flow: BankSyncFlow.SCHEDULED_REFRESH, incidentId: randomUUID(),
      requisitionId: conn.sessionId, result: success ? BankSyncResult.SUCCESS : BankSyncResult.FAILURE, rolloutMode: BankSyncRolloutMode.OFF, successAt: success ? at : undefined, updatedAt: at,
    }, { partial: true });
    await em.flush();
  }

  /** A pg-boss stand-in: what a sweep enqueues, then delivered through the real email channel with a fake provider. */
  function harness(provider: (input: RenderedEmailInput) => RenderedEmailOutcome = () => ({ providerMessageIds: [randomUUID()], type: 'accepted' })) {
    const sent: RenderedEmailInput[] = [];
    const channel = createBankSyncAlertEmailChannel({
      optOut: { generateCategoryToken: () => 'token' },
      send: (input) => {
        const outcome = provider(input);
        if (outcome.type === 'accepted') sent.push(input);
        return Promise.resolve(outcome);
      },
    });
    const pushed: unknown[] = [];
    const push = createBankSyncAlertPushChannel({
      em: db.em(),
      enqueue: () => ({
        send: (_queue: string, payload: unknown) => { pushed.push(payload); return Promise.resolve('job'); },
        sendAfter: () => Promise.resolve('job'),
      }),
    });
    const run = async (now: Date) => {
      const queued: number[] = [];
      await sweepBankSyncAlerts({ em: db.em(), enqueueSend: (key) => { queued.push(key); return Promise.resolve(); }, now });
      const results = [];
      for (const key of queued) results.push(await sendBankSyncAlert(key, { channels: { email: channel, push }, em: db.em(), now: () => now }));
      return results;
    };
    return { channel, push, pushed, run, sent };
  }

  // Every alert records a push delivery beside the email one, suppressed unless the owner turned bank
  // alert push on; the email tests look at the email deliveries.
  const allDeliveries = () => db.em().find(BankSyncAlertDelivery, {}, { orderBy: { bankSyncAlertDeliveryKey: 'asc' } });
  const deliveries = () => db.em().find(BankSyncAlertDelivery, { channel: BankSyncAlertChannel.EMAIL }, { orderBy: { bankSyncAlertDeliveryKey: 'asc' } });

  it('emails an expiring connection exactly once at seven days and once in the last day, however often the sweep runs', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await connection(em, household, { accessValidUntil: day(10) });
    const { run, sent } = harness();

    for (let n = 0; n < 10; n += 1) {
      await run(day(n));
      await run(new Date(day(n).getTime() + 6 * HOUR));
    }

    expect(sent).toHaveLength(2);
    expect((await deliveries()).map((d) => [d.event, d.status])).toEqual([
      ['consent_expiring_7d', BankSyncAlertDeliveryStatus.SENT],
      ['consent_expiring_1d', BankSyncAlertDeliveryStatus.SENT],
    ]);
    expect(sent[0]?.to.email).toBe(household.appuser.emailAddress);
    expect(sent[0]?.text).toContain('Banco Exemplo');
    expect(sent[0]?.headers['List-Unsubscribe']).toContain('token');
  });

  it('pushes an expiring connection to an owner who turned bank-alert push on, without naming the bank', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await connection(em, household, { accessValidUntil: day(10) });
    em.create(EmailNotificationPreference, { appuserKey: household.appuser, pushBankSyncAlertsEnabled: true }, { partial: true });
    em.create(PushDevice, { appuserKey: household.appuser, platform: PushDevicePlatform.ANDROID, sessionId: 'session-1', token: 'ExponentPushToken[bank-owner-1]' }, { partial: true });
    await em.flush();
    const { pushed, run, sent } = harness();

    await run(day(3));
    await run(day(3));

    expect(sent).toHaveLength(1);
    expect(pushed).toEqual([{ appuserKey: household.appuser.appuserKey, notification: { event: 'consent_expiring_7d', kind: 'bank_sync_alert' }, type: 'send' }]);
    expect(renderPush({ event: BankSyncAlertEventType.CONSENT_EXPIRING_7D, kind: 'bank_sync_alert' }, 'en').body).not.toContain('Banco Exemplo');
    expect((await allDeliveries()).map((d) => [d.channel, d.status])).toEqual([
      ['email', BankSyncAlertDeliveryStatus.SENT],
      ['push', BankSyncAlertDeliveryStatus.SENT],
    ]);
  });

  it('records the push as undeliverable for an owner who turned it on but has no phone registered', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await connection(em, household, { accessValidUntil: day(10) });
    em.create(EmailNotificationPreference, { appuserKey: household.appuser, pushBankSyncAlertsEnabled: true }, { partial: true });
    await em.flush();
    const { pushed, run, sent } = harness();

    await run(day(3));
    await run(day(3));

    expect(sent).toHaveLength(1);
    expect(pushed).toHaveLength(0);
    expect((await allDeliveries()).map((d) => [d.channel, d.status, d.outcomeCode])).toEqual([['email', 'sent', 'sent'], ['push', 'failed', 'no_push_device']]);
  });

  it('pushes nothing to an owner with a phone who left bank-alert push off', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await connection(em, household, { accessValidUntil: day(10) });
    em.create(PushDevice, { appuserKey: household.appuser, platform: PushDevicePlatform.IOS, sessionId: 'session-1', token: 'ExponentPushToken[bank-owner-off]' }, { partial: true });
    await em.flush();
    const { pushed, run, sent } = harness();

    await run(day(3));

    expect(sent).toHaveLength(1);
    expect(pushed).toEqual([]);
    expect((await allDeliveries()).filter((d) => d.channel === BankSyncAlertChannel.PUSH).map((d) => [d.status, d.outcomeCode]))
      .toEqual([[BankSyncAlertDeliveryStatus.SUPPRESSED, 'push_bank_sync_alerts_disabled']]);
  });

  it('pushes an alert about the owner\'s connection to the owner only, never to a partner with push on', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    await connection(em, household, { accessValidUntil: day(10) });
    for (const [person, token] of [[household.appuser, 'ExponentPushToken[bank-owner-on]'], [partner, 'ExponentPushToken[bank-partner-on]']] as const) {
      em.create(EmailNotificationPreference, { appuserKey: person, pushBankSyncAlertsEnabled: true }, { partial: true });
      em.create(PushDevice, { appuserKey: person, platform: PushDevicePlatform.ANDROID, sessionId: `session-${token}`, token }, { partial: true });
    }
    await em.flush();
    const { pushed, run } = harness();

    await run(day(3));

    expect(pushed).toEqual([{ appuserKey: household.appuser.appuserKey, notification: { event: 'consent_expiring_7d', kind: 'bank_sync_alert' }, type: 'send' }]);
  });

  // A reconnect cannot fix an Enable Banking application that is no longer active, so the email
  // must not ask for one: it points to the bank provider settings instead.
  it('emails a connection failing because its Enable Banking application is not active, pointing to the bank provider settings', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const conn = await connection(em, household);
    await syncRun(conn, day(-1), 'success');
    const { run, sent } = harness();

    for (let n = 0; n < 3; n += 1) {
      await syncRun(conn, day(n), 'provider_application_inactive');
      await run(new Date(day(n).getTime() + HOUR));
    }

    expect(sent).toHaveLength(1);
    // The button opens the bank provider settings; a reconnect, needed only after a new key, follows it.
    const html = sent[0]?.html ?? '';
    expect(html.indexOf('/en/settings?tab=bank-provider')).toBeGreaterThan(-1);
    expect(html.indexOf('/en/settings?tab=connections')).toBeGreaterThan(html.indexOf('/en/settings?tab=bank-provider'));
  });

  // A bank that keeps failing or timing out is usually the bank's: the email must not promise that a
  // reconnect fixes it, but still offers one.
  it.each(['institution_unavailable', 'timeout'])('emails a connection whose bank keeps failing (%s) in its own words, still offering a reconnect', async (code) => {
    const em = db.em();
    const household = await seedHousehold(em);
    const bankFailing = await connection(em, household);
    const ours = await connection(em, household);
    for (const conn of [bankFailing, ours]) await syncRun(conn, day(-1), 'success');
    const { run, sent } = harness();

    for (let n = 0; n < 3; n += 1) {
      await syncRun(bankFailing, day(n), code);
      await syncRun(ours, day(n), 'transaction_phase_failed');
      await run(new Date(day(n).getTime() + HOUR));
    }

    expect(sent).toHaveLength(2);
    const [first, second] = sent;
    expect(first?.subject).not.toBe(second?.subject);
    expect(first?.text).not.toBe(second?.text);
    for (const email of sent) expect(email.html).toContain('/en/settings?tab=connections');
  });

  it('emails a failing connection once after 48 hours, not on every run', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const conn = await connection(em, household);
    await syncRun(conn, day(-1), 'success');
    const { run, sent } = harness();

    for (let n = 0; n < 6; n += 1) {
      await syncRun(conn, day(n), 'account_phase_failed');
      await run(new Date(day(n).getTime() + HOUR));
      expect(sent).toHaveLength(n < 2 ? 0 : 1);
    }
    expect((await deliveries()).map((d) => d.event)).toEqual(['sync_failing']);
  });

  it('never emails about transient failures, however long they last', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const conn = await connection(em, household);
    const { run, sent } = harness();

    for (let n = 0; n < 6; n += 1) {
      await syncRun(conn, day(n), n % 2 ? 'rate_limited' : 'provider_unavailable');
      await run(new Date(day(n).getTime() + HOUR));
    }

    expect(sent).toHaveLength(0);
    expect(await deliveries()).toHaveLength(0);
  });

  it('emails a consent the bank ended early right away', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await connection(em, household, { accessValidUntil: day(60), status: EnableBankingConnectionStatus.EXPIRED });
    const { run, sent } = harness();

    await run(day(0));
    await run(day(1));

    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toContain('Banco Exemplo');
  });

  describe('an access that ended and nobody renewed', () => {
    const { EXPIRED } = EnableBankingConnectionStatus;
    const wantsPush = async (em: EntityManager, person: Appuser) => {
      em.create(EmailNotificationPreference, { appuserKey: person, pushBankSyncAlertsEnabled: true }, { partial: true });
      em.create(PushDevice, { appuserKey: person, platform: PushDevicePlatform.IOS, sessionId: 'session-ended', token: 'ExponentPushToken[ended]' }, { partial: true });
      await em.flush();
    };
    const banner = async (household: Household, now: Date) => toInAppBankSyncAlerts(
      await loadConnectionHealth(db.em(), { appuserKey: household.appuser.appuserKey, scope: 'viewer', tenantKey: household.tenant.tenantKey }), now,
    ).map((alert) => alert.kind);

    it('is emailed once, three days after the end, and never pushed', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      await wantsPush(em, household.appuser);
      await connection(em, household, { accessValidUntil: day(0) });
      const { pushed, run, sent } = harness();

      for (let n = 0; n < 3; n += 1) await run(day(n));
      expect(sent).toHaveLength(0);
      for (let n = 3; n < 40; n += 1) await run(day(n));

      expect(sent).toHaveLength(1);
      expect(sent[0]?.text).toContain('9 November');
      expect(sent[0]?.headers['List-Unsubscribe']).toContain('token');
      expect(pushed).toEqual([]);
      expect((await allDeliveries()).map((d) => [d.channel, d.event, d.status])).toEqual([['email', 'access_ended', BankSyncAlertDeliveryStatus.SENT]]);
      expect(await banner(household, day(40))).toEqual(['access_ended']);
    });

    // What a server holds the day this ships, or after its worker was down for a while.
    it('sends nothing about accesses that ended long ago, whoever ended them', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      await connection(em, household, { accessValidUntil: day(-7) });
      await connection(em, household, { accessValidUntil: day(-400) });
      await connection(em, household, { accessValidUntil: day(-400), status: EXPIRED });
      await connection(em, household, { accessValidUntil: day(-90), lastSyncAttemptAt: day(-120), status: EXPIRED });
      const { pushed, run, sent } = harness();

      for (let n = 0; n < 5; n += 1) await run(day(n));

      expect(sent).toHaveLength(0);
      expect(pushed).toEqual([]);
      expect(await allDeliveries()).toHaveLength(0);
      expect(await banner(household, day(0))).toHaveLength(4);
    });

    it('drops an email whose job waited past its days', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      await connection(em, household, { accessValidUntil: day(-3) });
      const queued: number[] = [];
      await sweepBankSyncAlerts({ em: db.em(), enqueueSend: (key) => { queued.push(key); return Promise.resolve(); }, now: day(0) });
      const { channel, push, sent } = harness();

      expect(queued).toHaveLength(1);
      expect(await sendBankSyncAlert(queued[0] ?? 0, { channels: { email: channel, push }, em: db.em(), now: () => day(4) })).toMatchObject({ outcomeCode: 'too_late', retry: false });
      expect(sent).toHaveLength(0);
    });

    it('sends no second email when the bank ended it early and that was already said', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      await wantsPush(em, household.appuser);
      await connection(em, household, { accessValidUntil: day(5), lastSyncAttemptAt: day(-1), status: EXPIRED });
      const { pushed, run, sent } = harness();

      for (let n = 0; n < 20; n += 1) await run(day(n));

      expect(sent).toHaveLength(1);
      expect(pushed).toHaveLength(1);
      expect((await deliveries()).map((d) => d.event)).toEqual(['consent_revoked']);
      expect(await banner(household, day(20))).toEqual(['consent_revoked']);
    });

    // The purge before this alert existed deleted that delivery once the end date had passed.
    it('sends no second email when the delivery that says the first went is gone', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      await connection(em, household, { accessValidUntil: day(46), lastSyncAttemptAt: day(0), status: EXPIRED });
      await connection(em, household, { accessValidUntil: day(46), status: EXPIRED });
      const { run, sent } = harness();
      await run(day(1));
      expect(sent).toHaveLength(2);
      await db.em().nativeDelete(BankSyncAlertDelivery, {});

      for (let n = 46; n < 56; n += 1) await run(day(n));

      expect(sent).toHaveLength(2);
      expect(await banner(household, day(56))).toEqual(['consent_revoked', 'consent_revoked']);
    });

    it('speaks up again about the first bank once a reconnect with another login is removed, or when it took nothing over', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const first = await connection(em, household, { accessValidUntil: day(0) });
      const other = await connection(em, household, { accessValidUntil: day(180), reconnects: first });
      const { run, sent } = harness();
      expect(await banner(household, day(1))).toEqual(['access_ended']);

      await em.nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: other.enableBankingConnectionKey }, { deletedAt: day(1) });
      for (let n = 1; n < 10; n += 1) await run(day(n));

      expect(await banner(household, day(10))).toEqual(['access_ended']);
      expect(sent).toHaveLength(1);
    });

    it('still sends one when the bank ended it so late that no daily check said so before the end date', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      await wantsPush(em, household.appuser);
      await connection(em, household, { accessValidUntil: day(0), lastSyncAttemptAt: day(-0.1), status: EXPIRED });
      const { pushed, run, sent } = harness();

      for (let n = 0; n < 20; n += 1) await run(day(n));

      expect(sent).toHaveLength(1);
      expect(pushed).toEqual([]);
    });

    it('says nothing, by email or banner, once it was renewed, replaced or removed, or its accounts were closed', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const ended = async () => connection(em, household, { accessValidUntil: day(0) });
      const [renewed, replaced, removed, closed] = [await ended(), await ended(), await ended(), await ended()];
      expect(await banner(household, day(1))).toHaveLength(4);
      const { run, sent } = harness();
      await run(day(1));

      const anew = await connection(em, household, { accessValidUntil: day(180), reconnects: renewed });
      await em.nativeUpdate(Account, { enableBankingConnectionKey: replaced }, { enableBankingConnectionKey: anew });
      await em.nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: removed.enableBankingConnectionKey }, { deletedAt: day(1) });
      await em.nativeUpdate(Account, { enableBankingConnectionKey: closed }, { closed: true });
      for (let n = 2; n < 10; n += 1) await run(day(n));

      expect(sent).toHaveLength(0);
      expect(await banner(household, day(3))).toEqual([]);
    });

    it('is not emailed with bank connection alerts off, nor to the partner, who does not see the banner either', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const partner = await addPartner(em, household);
      await connection(em, household, { accessValidUntil: day(0), owner: partner });
      em.create(EmailNotificationPreference, { appuserKey: partner, bankSyncAlertsEnabled: false }, { partial: true });
      await em.flush();
      const { run, sent } = harness();

      const [result] = await run(day(3));

      expect(result).toMatchObject({ outcomeCode: 'bank_sync_alerts_disabled', status: BankSyncAlertDeliveryStatus.SUPPRESSED });
      expect(sent).toHaveLength(0);
      expect(await banner(household, day(3))).toEqual([]);
    });

    it.each([[SupportedLanguages.PT, 'pt'], [SupportedLanguages.ES, 'es'], [SupportedLanguages.IT, 'it']])('is written in the account\'s language (%s), with its date', async (language, locale) => {
      const em = db.em();
      const household = await seedHousehold(em);
      em.assign(household.appuser, { language });
      await em.flush();
      await connection(em, household, { accessValidUntil: day(0) });
      const { run, sent } = harness();

      await run(day(3));

      expect(sent[0]?.text).toContain(new Intl.DateTimeFormat(locale === 'pt' ? 'pt-PT' : locale, { day: 'numeric', month: 'long', timeZone: 'Europe/Lisbon' }).format(day(0)));
      expect(sent[0]?.html).toContain(`/${locale}/settings?tab=connections`);
    });
  });

  it('sends nothing once the owner turns bank connection alerts off', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await connection(em, household, { accessValidUntil: day(5) });
    em.create(EmailNotificationPreference, { appuserKey: household.appuser, bankSyncAlertsEnabled: false }, { partial: true });
    await em.flush();
    const { run, sent } = harness();

    const [result] = await run(day(0));

    expect(sent).toHaveLength(0);
    expect(result).toMatchObject({ outcomeCode: 'bank_sync_alerts_disabled', status: BankSyncAlertDeliveryStatus.SUPPRESSED });
  });

  it('respects the account-wide unsubscribe', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await connection(em, household, { accessValidUntil: day(5) });
    em.assign(household.appuser, { marketingOptOut: day(-30) });
    await em.flush();
    const { run, sent } = harness();

    const [result] = await run(day(0));

    expect(sent).toHaveLength(0);
    expect(result?.outcomeCode).toBe('marketing_opt_out');
  });

  it('tells only the member who owns the connection, never their partner', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    await connection(em, household, { accessValidUntil: day(5), owner: partner });
    const { run, sent } = harness();

    await run(day(0));

    expect(sent.map((email) => email.to.email)).toEqual([partner.emailAddress]);
  });

  it('writes in the owner\'s language', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    em.assign(household.appuser, { language: SupportedLanguages.PT });
    await em.flush();
    await connection(em, household, { accessValidUntil: day(5) });
    const { run, sent } = harness();

    await run(day(0));

    expect(sent[0]?.subject).toMatch(/ligação/u);
    expect(sent[0]?.html).toContain('/pt/settings?tab=connections');
  });

  it('writes to a Spanish account in Spanish, with an es-ES date and links that open the app in Spanish', async () => {
    const em = db.em();
    const spanish = await seedHousehold(em);
    em.assign(spanish.appuser, { language: SupportedLanguages.ES });
    await em.flush();
    await connection(em, spanish, { accessValidUntil: day(5) });
    const { run, sent } = harness();

    await run(day(0));

    const date = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', timeZone: 'Europe/Lisbon' }).format(day(5));
    expect(date).toMatch(/^\d{1,2} de \p{Ll}+$/u);
    expect(sent[0]?.subject).toMatch(new RegExp(`^Tu conexión con .+ termina el ${date}$`, 'u'));
    expect(sent[0]?.text).toContain('Volver a conectar el banco');
    expect(sent[0]?.text).toContain('Ajustes de notificaciones');
    expect(sent[0]?.html).toContain('/es/settings?tab=connections');
    expect(sent[0]?.html).not.toContain('/en/settings');
  });

  it('drops an alert that no longer applies by the time it is sent', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const conn = await connection(em, household, { accessValidUntil: day(5) });
    const queued: number[] = [];
    await sweepBankSyncAlerts({ em: db.em(), enqueueSend: (key) => { queued.push(key); return Promise.resolve(); }, now: day(0) });
    // Reconnected before the send ran: the consent now ends months later.
    await db.em().nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: conn.enableBankingConnectionKey }, { accessValidUntil: day(180) });
    const { push, sent } = harness();
    const channel = createBankSyncAlertEmailChannel({ optOut: { generateCategoryToken: () => 'token' }, send: (input) => { sent.push(input); return Promise.resolve({ providerMessageIds: ['id'], type: 'accepted' }); } });

    const result = await sendBankSyncAlert(queued[0] ?? 0, { channels: { email: channel, push }, em: db.em(), now: () => day(0) });

    expect(result).toMatchObject({ outcomeCode: 'resolved', status: BankSyncAlertDeliveryStatus.SUPPRESSED });
    expect(sent).toHaveLength(0);
  });

  it('retries a send the provider refused for now, and never repeats one that may have gone out', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await connection(em, household, { accessValidUntil: day(5) });
    const outcomes: RenderedEmailOutcome[] = [{ errorCode: 'rate_limit_exceeded', retryable: true, type: 'rejected' }, { type: 'unknown' }];
    const { run, sent } = harness(() => outcomes.shift() ?? { providerMessageIds: ['late'], type: 'accepted' });

    const [first] = await run(day(0));
    expect(first).toMatchObject({ retry: true, status: BankSyncAlertDeliveryStatus.PENDING });

    const [second] = await run(day(0));
    expect(second).toMatchObject({ retry: false, status: BankSyncAlertDeliveryStatus.UNKNOWN });

    expect(await run(day(1))).toEqual([]);
    expect(sent).toHaveLength(0);
  });
});
