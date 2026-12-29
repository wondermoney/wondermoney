import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Appuser } from '@entity/Appuser';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { BankRecoveryDelivery, BankRecoveryDeliveryStatus, BankRecoveryTreatmentMode } from '@entity/BankRecoveryDelivery';
import { BankSyncAlertChannel, BankSyncAlertDelivery, BankSyncAlertDeliveryStatus, BankSyncAlertEventType } from '@entity/BankSyncAlertDelivery';
import { BankSyncFinality, BankSyncIncident, BankSyncResult, BankSyncRolloutMode } from '@entity/BankSyncIncident';
import { CreditCardDueReminderChannel, CreditCardDueReminderDelivery, CreditCardDueReminderStatus } from '@entity/CreditCardDueReminderDelivery';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { SentEmail } from '@entity/SentEmail';
import { TransactionImportRow, TransactionImportRowStatus } from '@entity/TransactionImportRow';
import { TransactionImportSession, TransactionImportSessionStatus } from '@entity/TransactionImportSession';
import { createCreditCardDueReminderEmailChannel } from '@service/account/credit-card-due-reminder-email.channel';
import { createBankSyncAlertEmailChannel } from '@service/bank-sync-alerts/bank-sync-alert-email.channel';
import { BankRecoveryService } from '@service/bank-sync/bank-recovery.service';
import { sendActivationNudges } from '@service/email/activation-nudge.service';
import type { RenderedEmailOutcome } from '@service/email/email';
import { EmailGlobalOptOutService } from '@service/email/email-global-opt-out.service';
import { FinancialEmailReservationService } from '@service/email/financial-email-delivery.service';
import { FinancialEmailOrchestrationService } from '@service/email/financial-email-orchestration.service';
import { FinancialEmailRenderingService } from '@service/email/financial-email-rendering.service';
import { FinancialEmailUserWorkerService } from '@service/email/financial-email-user-worker.service';
import { sendFirstDataEmails } from '@service/email/first-data-email.service';
import { sendImportReminders } from '@service/email/import-reminder.service';
import { sendLastActivationNudges } from '@service/email/last-activation-nudge.service';
import { sendQuietEmails } from '@service/email/quiet-email.service';
import { countOptionalEmailsSince, isWithinOptionalEmailWeeklyCap, OPTIONAL_EMAIL_WEEKLY_CAP } from '@service/email/recent-optional-email';
import { BANK_KEY_SETUP_LINK_EMAIL_TYPE } from '@service/email/setup-activity';
import { WELCOME_EMAIL_TYPE } from '@service/email/welcome-email.service';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Tuesday 5 January 2027 — inside the import-reminder window (4th–8th). */
const NOW = new Date('2027-01-05T15:30:00.000Z');
const ago = (ms: number, from = NOW) => new Date(from.getTime() - ms);
const ACCEPTED: RenderedEmailOutcome = { providerMessageIds: ['msg-1'], type: 'accepted' };

describe('weekly optional-email cap (max 3 in rolling 7 days)', () => {
  const db = useTestDatabase({ schema: 'migrations' });
  const sql = (query: string, params: unknown[] = []) => db.em().getConnection().execute<Record<string, unknown>[]>(query, params);

  async function recordSentEmail(em: EntityManager, appuser: Appuser, emailType: string, at: Date, status: SentEmail['status'] = 'sent') {
    em.create(SentEmail, { appuser, emailType, sentAt: at, status }, { partial: true });
    await em.flush();
  }

  async function recordBankSyncAlert(em: EntityManager, home: Household, at: Date, status = BankSyncAlertDeliveryStatus.SENT) {
    const id = randomUUID();
    const conn = em.create(BankConnection, { appuserKey: home.appuser, externalId: id, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: home.tenant }, { partial: true });
    const detail = em.create(EnableBankingConnection, { appuserKey: home.appuser, aspspCountry: 'PT', aspspName: 'Example Bank', bankConnectionKey: conn, sessionId: id, state: id, status: EnableBankingConnectionStatus.LINKED, tenantKey: home.tenant }, { partial: true });
    em.create(BankSyncAlertDelivery, { appuserKey: home.appuser, channel: BankSyncAlertChannel.EMAIL, enableBankingConnectionKey: detail, episodeKey: id, event: BankSyncAlertEventType.SYNC_FAILING, sentAt: at, status, updatedAt: at }, { partial: true });
    await em.flush();
  }

  async function recordBankRecovery(em: EntityManager, home: Household, at: Date, status = 'sent') {
    const incident = em.create(BankSyncIncident, { appuserKey: home.appuser, attempts: 1, finality: BankSyncFinality.TERMINAL_FAILURE, incidentId: randomUUID(), result: BankSyncResult.FAILURE, rolloutMode: BankSyncRolloutMode.LIVE }, { partial: true });
    await em.flush();
    await sql(
      `insert into "bank_recovery_delivery" ("bank_sync_incident_key", "template_version", "treatment_mode", "status", "eligible_after", "claim_token", "sent_at", "completed_at", "language_at_send", "authorization_basis", "consent_policy_version_at_send", "provider_message_id", "attempt_count", "created_at", "updated_at")
       values (?, 'v1', 'live', ?, ?, ?, ?, ?, 'EN', 'lifecycle_consent', 'v1', 'message', 1, ?, ?)`,
      [incident.bankSyncIncidentKey, status, at, randomUUID(), at, at, at, at],
    );
  }

  async function recordCardReminder(em: EntityManager, home: Household, at: Date, status = CreditCardDueReminderStatus.SENT) {
    em.create(CreditCardDueReminderDelivery, { accountKey: home.account, channel: CreditCardDueReminderChannel.EMAIL, periodEnd: at, sentAt: at, status, updatedAt: at }, { partial: true });
    await em.flush();
  }

  it('counts optional emails across all four tables, excludes always-sent and budget crossing rows, and expires them after 7 days', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const { appuser } = home;

    // Always-sent emails and failed deliveries never count.
    await recordSentEmail(em, appuser, WELCOME_EMAIL_TYPE, ago(DAY_MS));
    await recordSentEmail(em, appuser, 'security:password-changed:1', ago(DAY_MS));
    await recordSentEmail(em, appuser, BANK_KEY_SETUP_LINK_EMAIL_TYPE, ago(DAY_MS));
    await recordSentEmail(em, appuser, 'wi:w:2026-W53', ago(DAY_MS), 'failed');
    // Emails older than 7 days (or exactly 7 days old) do not count.
    await recordSentEmail(em, appuser, 'wi:w:2026-W51', ago(7 * DAY_MS));
    await recordSentEmail(em, appuser, 'ms:m:202611', ago(8 * DAY_MS));

    expect(await countOptionalEmailsSince(em, appuser.appuserKey, ago(7 * DAY_MS))).toBe(0);
    expect(await isWithinOptionalEmailWeeklyCap(em, appuser.appuserKey, NOW)).toBe(true);

    // One budget alert envelope with multiple crossing sub-rows counts as 1 email, not 3.
    await recordSentEmail(em, appuser, 'ba:d:20270102', ago(3 * DAY_MS));
    await recordSentEmail(em, appuser, 'ba:c:1:1:1:202701:80', ago(3 * DAY_MS));
    await recordSentEmail(em, appuser, 'ba:c:1:1:2:202701:100', ago(3 * DAY_MS));
    expect(await countOptionalEmailsSince(em, appuser.appuserKey, ago(7 * DAY_MS))).toBe(1);

    // Urgent optional emails still count toward the 7-day total for non-urgent senders.
    await recordBankSyncAlert(em, home, ago(2 * DAY_MS));
    expect(await countOptionalEmailsSince(em, appuser.appuserKey, ago(7 * DAY_MS))).toBe(2);
    expect(await isWithinOptionalEmailWeeklyCap(em, appuser.appuserKey, NOW)).toBe(true);

    await recordCardReminder(em, home, ago(DAY_MS));
    expect(await countOptionalEmailsSince(em, appuser.appuserKey, ago(7 * DAY_MS))).toBe(OPTIONAL_EMAIL_WEEKLY_CAP);
    expect(await isWithinOptionalEmailWeeklyCap(em, appuser.appuserKey, NOW)).toBe(false);

    // Excluding a specific envelope (for retry/reclaim) does not self-block.
    expect(await isWithinOptionalEmailWeeklyCap(em, appuser.appuserKey, NOW, { excludeEmailType: 'ba:d:20270102' })).toBe(true);

    // Bank recovery delivery also counts.
    await recordBankRecovery(em, home, ago(12 * HOUR_MS));
    expect(await countOptionalEmailsSince(em, appuser.appuserKey, ago(7 * DAY_MS))).toBe(4);
  });

  it('lets the Monday monthly story reclaim the third slot after a worker stopped before sending', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const { appuserKey } = home.appuser;
    const now = new Date('2027-02-01T10:00:00Z');
    const scheduledFor = '2027-02-01T09:00:00Z';
    await addTransaction(em, home, { amount: -10, date: ago(2 * DAY_MS, now), status: 'BOOKED' });
    await recordSentEmail(em, home.appuser, 'ba:d:20270129', ago(3 * DAY_MS, now));
    await recordSentEmail(em, home.appuser, 'ba:d:20270130', ago(2 * DAY_MS, now));
    await recordSentEmail(em, home.appuser, 'ms:m:202701', new Date(scheduledFor), 'sending');
    await sql(`update sent_email set updated_at = now() - interval '1 hour' where status = 'sending'`);

    const rendering = new FinancialEmailRenderingService({ optOutService: new EmailGlobalOptOutService({ secret: '0'.repeat(32) }) });
    const send = vi.fn().mockResolvedValue(ACCEPTED);
    const orchestration = new FinancialEmailOrchestrationService(new FinancialEmailReservationService(em), rendering, send, () => false);
    const worker = new FinancialEmailUserWorkerService({ em, now: () => now, orchestration, rendering });
    await expect(worker.process({ appuserKey, scheduledFor, stream: 'weekly' })).resolves.toMatchObject({ reason: 'skipped_monthly_story_day' });
    await expect(worker.process({ appuserKey, scheduledFor, stream: 'monthlyStory' })).resolves.toMatchObject({ result: 'accepted' });
    expect(send).toHaveBeenCalledOnce();
  });

  it('blocks the 4th financial email (budget, weekly, monthly) at reservation while allowing the 3rd', async () => {
    const em = db.em();
    const { appuser, tenant } = await seedHousehold(em);
    const reservations = new FinancialEmailReservationService(em);

    // Seed 2 recent optional emails (count = 2 < 3).
    await recordSentEmail(em, appuser, 'ba:d:20270101', ago(4 * DAY_MS));
    await recordSentEmail(em, appuser, 'ba:d:20270102', ago(3 * DAY_MS));
    // Also seed always-sent welcome + security emails to prove they do not consume cap slots.
    await recordSentEmail(em, appuser, WELCOME_EMAIL_TYPE, ago(2 * DAY_MS));
    await recordSentEmail(em, appuser, 'security:new-device:1', ago(DAY_MS));

    // 3rd optional email (weekly) succeeds.
    const third = await reservations.reserveWeekly({ appuserKey: appuser.appuserKey, isoWeek: 1, isoWeekYear: 2027, now: NOW, snapshot: {} });
    expect(third).toMatchObject({ result: 'reserved' });
    await sql('update "sent_email" set "sent_at" = ? where "appuser_appuser_key" = ? and "email_type" = ?', [ago(HOUR_MS), appuser.appuserKey, 'wi:w:2027-W01']);

    // 4th optional email is blocked across all three financial streams.
    await expect(reservations.reserveBudget({
      appuserKey: appuser.appuserKey,
      crossings: [{ budgetKey: 1, budgetTemplateCategoryKey: 1, month: 1, tenantKey: tenant.tenantKey, threshold: 80, year: 2027 }],
      localDate: '2027-01-05',
      now: NOW,
      snapshot: {},
    })).resolves.toEqual({ reason: 'weekly_cap_reached', result: 'suppressed' });
    await expect(reservations.reserveMonthly({ appuserKey: appuser.appuserKey, month: 12, now: NOW, snapshot: {}, year: 2026 })).resolves.toEqual({ reason: 'weekly_cap_reached', result: 'suppressed' });
    await expect(reservations.reserveWeekly({ appuserKey: appuser.appuserKey, isoWeek: 2, isoWeekYear: 2027, now: NOW, snapshot: {} })).resolves.toEqual({ reason: 'weekly_cap_reached', result: 'suppressed' });
  });

  it.each([2, 3])('checks both activation nudges, first data, quiet email and import reminders after %i optional emails', async (count) => {
    const em = db.em();
    const expected = (home: Household) => count === 3 ? [] : [home.appuser.appuserKey];

    const firstReminder = await seedHousehold(em);
    await sql('delete from "account" where "tenant_key" = ?', [firstReminder.tenant.tenantKey]);
    await sql('update "appuser" set "created_at" = ? where "appuser_key" = ?', [ago(2 * DAY_MS), firstReminder.appuser.appuserKey]);
    await recordSentEmail(em, firstReminder.appuser, 'ba:d:20270101', ago(4 * DAY_MS));
    await recordSentEmail(em, firstReminder.appuser, 'ba:d:20270102', ago(3 * DAY_MS));
    if (count === 3) await recordSentEmail(em, firstReminder.appuser, 'wi:w:2026-W53', ago(2 * DAY_MS));
    const actSent: number[] = [];
    await sendActivationNudges({ em, env: {}, importAvailable: true, mayUseSharedKey: () => Promise.resolve(false), now: NOW, send: (i) => { actSent.push(i.appuserKey); return Promise.resolve(ACCEPTED); }, spacingMs: 0 });
    expect(actSent).toEqual(expected(firstReminder));

    // The first nudge counts toward the limit for the last one.
    const lastReminder = await seedHousehold(em);
    await sql('delete from "account" where "tenant_key" = ?', [lastReminder.tenant.tenantKey]);
    await sql('update "appuser" set "created_at" = ? where "appuser_key" = ?', [ago(4 * DAY_MS), lastReminder.appuser.appuserKey]);
    await recordSentEmail(em, lastReminder.appuser, 'activation-nudge:v2', ago(3 * DAY_MS));
    await recordSentEmail(em, lastReminder.appuser, 'ba:d:20270102', ago(2 * DAY_MS));
    if (count === 3) await recordSentEmail(em, lastReminder.appuser, 'ba:d:20270103', ago(DAY_MS));
    const lastSent: number[] = [];
    await sendLastActivationNudges({ em, env: {}, importAvailable: true, now: NOW, send: (i) => { lastSent.push(i.appuserKey); return Promise.resolve(ACCEPTED); }, spacingMs: 0 });
    expect(lastSent).toEqual(expected(lastReminder));

    const firstData = await seedHousehold(em);
    await sql('update "appuser" set "first_data_email_from" = ? where "appuser_key" = ?', [ago(2 * DAY_MS), firstData.appuser.appuserKey]);
    await sql('update "account" set "created_at" = ? where "account_key" = ?', [ago(DAY_MS), firstData.account.accountKey]);
    const [bc] = await sql(`insert into "bank_connection" ("appuser_key", "provider", "status", "created_at", "updated_at") values (?, 'enable_banking', 'linked', ?, ?) returning "bank_connection_key" as "key"`, [firstData.appuser.appuserKey, ago(DAY_MS), ago(DAY_MS)]);
    await sql('update "account" set "bank_connection_key" = ?, "transactions_refreshed_at" = ? where "account_key" = ?', [bc?.['key'], ago(3 * HOUR_MS), firstData.account.accountKey]);
    const tx = await addTransaction(em, firstData, { amount: -10, date: ago(10 * DAY_MS), enableBankingTransactionId: randomUUID(), status: 'BOOKED' });
    await sql('update "transaction" set "created_at" = ? where "transaction_key" = ?', [ago(3 * HOUR_MS), tx.transactionKey]);
    await recordSentEmail(em, firstData.appuser, 'ba:d:20270101', ago(4 * DAY_MS));
    await recordSentEmail(em, firstData.appuser, 'ba:d:20270102', ago(3 * DAY_MS));
    if (count === 3) await recordSentEmail(em, firstData.appuser, 'ba:d:20270103', ago(2 * DAY_MS));
    const fdSent: number[] = [];
    await sendFirstDataEmails({ em, env: {}, now: NOW, send: (i) => { fdSent.push(i.appuserKey); return Promise.resolve(ACCEPTED); }, spacingMs: 0 });
    expect(fdSent).toEqual(expected(firstData));

    // For quiet email and import reminders keep all emails outside the three-day quiet period.
    const quiet = await seedHousehold(em);
    await sql('update "appuser" set "last_used_on" = ? where "appuser_key" = ?', [ago(25 * DAY_MS).toISOString().slice(0, 10), quiet.appuser.appuserKey]);
    const qTx = await addTransaction(em, quiet, { amount: -10, date: ago(2 * DAY_MS), status: 'BOOKED' });
    await sql('update "transaction" set "created_at" = ? where "transaction_key" = ?', [ago(2 * DAY_MS), qTx.transactionKey]);
    await recordSentEmail(em, quiet.appuser, 'ba:d:20261230', ago(6 * DAY_MS));
    await recordSentEmail(em, quiet.appuser, 'ba:d:20261231', ago(5 * DAY_MS));
    if (count === 3) await recordSentEmail(em, quiet.appuser, 'ba:d:20270101', ago(4 * DAY_MS));
    const quietSent: number[] = [];
    await sendQuietEmails({ em, env: {}, now: NOW, send: (i) => { quietSent.push(i.appuserKey); return Promise.resolve(ACCEPTED); }, spacingMs: 0 });
    expect(quietSent).toEqual(expected(quiet));

    const importer = await seedHousehold(em);
    const importAt = new Date('2026-12-20T12:00:00.000Z');
    const session = em.create(TransactionImportSession, {
      accountKey: importer.account, appuserKey: importer.appuser, committedAt: importAt, createdAt: importAt,
      expiresAt: new Date(importAt.getTime() + 7 * DAY_MS), format: 'generic-csv', publicId: randomUUID(),
      s3Bucket: 'bucket', s3Key: randomUUID(), status: TransactionImportSessionStatus.SUCCEEDED, tenantKey: importer.tenant, updatedAt: importAt,
    }, { partial: true });
    await em.flush();
    const impTx = await addTransaction(em, importer, { amount: -10, date: new Date('2026-11-20T12:00:00.000Z'), status: 'BOOKED' });
    await sql('update "transaction" set "created_at" = ? where "transaction_key" = ?', [importAt, impTx.transactionKey]);
    em.create(TransactionImportRow, { importedTransactionKey: impTx, raw: {}, sourceRow: 1, status: TransactionImportRowStatus.IMPORTED, transactionImportSessionKey: session }, { partial: true });
    await em.flush();
    await recordSentEmail(em, importer.appuser, 'ba:d:20261230', ago(6 * DAY_MS));
    await recordSentEmail(em, importer.appuser, 'ba:d:20261231', ago(5 * DAY_MS));
    if (count === 3) await recordSentEmail(em, importer.appuser, 'ba:d:20270101', ago(4 * DAY_MS));
    const impSent: number[] = [];
    await sendImportReminders({ em, env: {}, now: NOW, send: (i) => { impSent.push(i.appuserKey); return Promise.resolve(ACCEPTED); }, spacingMs: 0 });
    expect(impSent).toEqual(expected(importer));
  });

  it('exempts urgent categories (bank sync alerts, account recovery, credit card due reminders) even after 3+ optional emails in 7 days', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const { appuser } = home;
    // Saturate the 7-day cap with 4 optional emails.
    await recordSentEmail(em, appuser, 'ba:d:20270101', ago(4 * DAY_MS));
    await recordSentEmail(em, appuser, 'ba:d:20270102', ago(3 * DAY_MS));
    await recordSentEmail(em, appuser, 'ba:d:20270103', ago(2 * DAY_MS));
    await recordSentEmail(em, appuser, 'wi:w:2027-W01', ago(DAY_MS));
    expect(await isWithinOptionalEmailWeeklyCap(em, appuser.appuserKey, NOW)).toBe(false);

    const optOut = new EmailGlobalOptOutService({ secret: '0'.repeat(32) });

    // 1. BANK_SYNC_ALERTS is exempt and still delivers.
    const bankAlertSend = vi.fn().mockResolvedValue(ACCEPTED);
    const bankAlertChannel = createBankSyncAlertEmailChannel({ optOut, send: bankAlertSend });
    expect(bankAlertChannel.gate(appuser, null)).toBeUndefined();
    await expect(bankAlertChannel.deliver({
      accessValidUntil: new Date('2027-01-08T00:00:00.000Z'),
      action: 'reconnect',
      bankName: 'Example Bank',
      deliveryId: 'alert-1',
      event: BankSyncAlertEventType.CONSENT_EXPIRING_1D,
      failingSince: null,
      recipient: appuser,
    })).resolves.toMatchObject({ type: 'delivered' });
    expect(bankAlertSend).toHaveBeenCalledOnce();

    // 2. CREDIT_CARD_DUE_REMINDERS is exempt and still delivers.
    const cardSend = vi.fn().mockResolvedValue(ACCEPTED);
    const cardChannel = createCreditCardDueReminderEmailChannel({ isEmailConfigured: () => true, optOut, send: cardSend });
    expect(cardChannel.gate(appuser, null)).toBeUndefined();
    await expect(cardChannel.deliver({
      accountKey: home.account.accountKey,
      accountName: 'Card',
      amountDue: 120,
      currencyCode: 'EUR',
      daysUntilDue: 2,
      dueDate: '2027-01-07',
      periodEnd: '2026-12-31',
      periodStart: '2026-12-01',
      recipient: appuser,
    })).resolves.toMatchObject({ type: 'delivered' });
    expect(cardSend).toHaveBeenCalledOnce();

    // 3. ACCOUNT_RECOVERY (bank recovery) is exempt and still authorizes & delivers.
    const incident = em.create(BankSyncIncident, { appuserKey: appuser, attempts: 1, distinctId: appuser.externalUserId, finality: BankSyncFinality.TERMINAL_FAILURE, incidentId: randomUUID(), result: BankSyncResult.FAILURE, rolloutMode: BankSyncRolloutMode.LIVE }, { partial: true });
    const delivery = em.create(BankRecoveryDelivery, {
      eligibleAfter: ago(HOUR_MS), incidentKey: incident, status: BankRecoveryDeliveryStatus.PENDING, templateVersion: 'v1', treatmentMode: BankRecoveryTreatmentMode.LIVE,
    }, { partial: true });
    await em.flush();
    const recovery = new BankRecoveryService({ em, getDatabaseNow: () => Promise.resolve(NOW) });
    const claimed = await recovery.claim(delivery.bankRecoveryDeliveryKey, 'job-1', 60_000);
    if (!claimed) throw new Error('Expected bank recovery delivery to be claimed');
    const recoverySend = vi.fn().mockResolvedValue({ messageId: 'rec-1', type: 'accepted' as const });
    const outcome = await recovery.sendClaim({ claimToken: claimed.claimToken, deliveryKey: delivery.bankRecoveryDeliveryKey, send: recoverySend, timeoutMs: 5_000 });
    expect(outcome).toMatchObject({ authorized: true, outcome: { type: 'accepted' } });
    expect(recoverySend).toHaveBeenCalledOnce();
  });
});
