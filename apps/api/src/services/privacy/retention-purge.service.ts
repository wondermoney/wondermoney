import type { EntityManager } from '@mikro-orm/postgresql';
import type { Logger } from 'pino';

import { PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { TransactionImportSessionStatus } from '@entity/TransactionImportSession';
import { CREDIT_CARD_STATEMENT_WINDOW_DAYS } from '@service/account/credit-card-due-reminder.service';
import { ImportSessionCounts, logUncommittedImportsDeleted } from '@service/analytics/import-diagnostics';
import { loadConnectionHealth } from '@service/bank-sync-alerts/bank-sync-alert-health.repository';
import { decideBankSyncAlert, endedAccessEmailTiming } from '@service/bank-sync-alerts/bank-sync-alert-policy';
import { BANK_KEY_LAPSE_RESCUE_COOLDOWN_MS, BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE } from '@service/email/bank-key-lapse-rescue-window';
import { IMPORTED_WITHIN, reviewsReadFrom } from '@service/email/import-reminder-window';
import { QUIET_EMAIL_EVERY, QUIET_UNTIL_DAYS } from '@service/email/quiet-email-window';
import { RECOVERY_WINDOW_MS } from '@service/transaction-import/import-recovery';
import { importedAtSql } from '@service/transaction-import/reached-accounts';
import { errorText } from '@utils/database-error';

import { eraseDeletedAccounts } from './deleted-account-erasure';
import { retentionCutoff } from './retention-period';
import { defaultRetentionStorage, type RetentionStorage } from './retention-storage';
import { storageKeyFromUrl } from './row-erasure';

/**
 * The daily retention purge (`jobs/privacy-retention.queue.ts`): deletes, in every household, the
 * personal data the privacy policy promises to keep for 30 days (`PERSONAL_DATA_RETENTION_DAYS`)
 * once it has served its purpose. Each kind is its own step; one that fails is logged and retried
 * the next day without holding the others back.
 *
 * | Step | Deleted | 30 days after |
 * |---|---|---|
 * | `deletedAccounts` | a dissolved household's records, the anonymised account record, the rows only that person saw | the account deletion |
 * | `deletedLogins` | a login that outlived its account, and the request to delete it | (not 30 days) retry daily from deletion, unless the login was used again |
 * | `enableBankingKeys` | a retired Enable Banking key | it was removed, or its account deleted, and its last connection ended |
 * | `assistantAuditLog` | assistant and MCP audit log rows | they were written |
 * | `sentEmails` | sent email records | the last send attempt |
 * | `quietPeople` | the day an account was last used, and when its quiet email went | (not 30 days) they can no longer decide a quiet email |
 * | `statementPreviews` | the last pre-session CSV preview time | once the 48-hour recovery window ends |
 * | `importReminders` | which accounts an import reminder named, and when | (not 30 days) it can no longer decide one: three months |
 * | `reachedAccounts` | which accounts a statement import reached, and the newest day in each | (not 30 days) an import reminder no longer reads it: three months after the import, or the 9th after a file was reviewed and not imported; at once for a deleted account |
 * | `signInDevices` | the kinds of device an account signed in from | the device was last seen |
 * | `pushClaims` | push notification dedupe rows | they were written |
 * | `bankSyncAlerts` | bank sync alert deliveries | the delivery last changed |
 * | `creditCardReminders` | payment-due reminder deliveries | the delivery last changed |
 * | `requestKeys` | the key a request was sent with, and its answer | (not 30 days) no repeat can use it: a day after the request |
 * | `analyticsEvents` | our copy of a service event | it was delivered to PostHog |
 * | `receiptScans` | a receipt image sent for reading, with its file | it was read |
 * | `portfolioImports` | an imported portfolio file, its rows and its file | the import last changed |
 * | `attachmentUploads` | an attachment upload never confirmed, with its file | its deadline to be confirmed passed |
 *
 * A few records outlive the period only while deleting them would undo what they are for (a
 * dedupe whose message could otherwise go again, a key a live bank connection signs with, a file
 * that became an attachment); each step says which and what is kept.
 */

export interface BankSyncAlertPurge {
  deleted: number;
  /** Older deliveries kept because their alert still applies; their provider message id is cleared. */
  kept: number;
}

export interface BatchedDelete {
  deleted: number;
  /** Whether the step stopped at its per-run limit with rows left. */
  more: boolean;
}

export interface FileBackedDelete extends BatchedDelete {
  /** Files that could not be removed: their rows stay, for the next run. */
  fileErrors: number;
  files: number;
}

export interface ReminderPurge extends BatchedDelete {
  /** Rows kept as the dedupe of a statement still in the window, whose provider message id was cleared. */
  cleared: number;
}

export interface RetentionPurgeInput {
  /** Rows per delete statement. */
  batchSize?: number;
  em: EntityManager;
  logger?: Pick<Logger, 'info' | 'warn'>;
  /** Batches per step and run; what is left waits for the next run. */
  maxBatches?: number;
  now: Date;
  storage?: RetentionStorage;
}

export interface RetentionPurgeResult {
  failed: string[];
  steps: Record<string, unknown>;
}

const DEFAULT_BATCH_SIZE = 1_000;
const DEFAULT_MAX_BATCHES = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

interface Limits {
  batchSize: number;
  maxBatches: number;
}

const placeholders = (values: readonly unknown[]) => values.map(() => '?').join(', ');
const affected = (result: unknown) => {
  const value = result as { affectedRows?: number; rowCount?: number };
  return value.affectedRows ?? value.rowCount ?? 0;
};

/** Runs every step, each on its own; the names of the steps that failed come back in `failed`. */
export async function runRetentionPurge(input: RetentionPurgeInput): Promise<RetentionPurgeResult> {
  const limits = { batchSize: input.batchSize ?? DEFAULT_BATCH_SIZE, maxBatches: input.maxBatches ?? DEFAULT_MAX_BATCHES };
  const storage = input.storage ?? defaultRetentionStorage;
  const { em, now } = input;
  const steps: [string, () => Promise<unknown>][] = [
    ['deletedAccounts', () => eraseDeletedAccounts({ em, logger: input.logger, now, storage })],
    ['deletedLogins', () => retryLoginDeletions(em, limits.batchSize)],
    ['enableBankingKeys', () => purgeRetiredEnableBankingKeys(em, now, limits)],
    ['assistantAuditLog', () => purgeAssistantAuditLog(em, now, limits)],
    ['sentEmails', () => purgeSentEmails(em, now, limits)],
    ['quietPeople', () => clearQuietEmailDates(em, now)],
    ['statementPreviews', async () => affected(await em.getConnection().execute(
      'update appuser_tenant set statement_preview_at = null where statement_preview_at <= ?', [new Date(now.getTime() - RECOVERY_WINDOW_MS)], 'run',
    ))],
    ['importReminders', () => purgeImportReminders(em, now, limits)],
    ['reachedAccounts', () => purgeReachedAccounts(em, now, limits)],
    ['signInDevices', () => purgeSignInDevices(em, now, limits)],
    ['pushClaims', () => purgePushNotificationClaims(em, now, limits)],
    ['bankSyncAlerts', () => purgeBankSyncAlertDeliveries(em, now)],
    ['creditCardReminders', () => purgeCreditCardReminderDeliveries(em, now, limits)],
    ['requestKeys', () => purgeRequestKeys(em, now, limits)],
    ['analyticsEvents', () => purgeDeliveredAnalyticsEvents(em, now, limits)],
    ['receiptScans', () => purgeReceiptScans(em, now, storage, limits)],
    ['portfolioImports', () => purgePortfolioImports(em, now, storage, limits, input.logger)],
    ['attachmentUploads', () => purgeExpiredAttachmentUploads(em, now, storage, limits)],
  ];
  const result: RetentionPurgeResult = { failed: [], steps: {} };
  for (const [name, step] of steps) {
    try {
      result.steps[name] = await step();
    } catch (error) {
      result.failed.push(name);
      // The message alone: an error from a row-level query can quote the row.
      input.logger?.warn({ error: errorText(error), step: name }, 'Retention purge step failed');
    }
  }
  return result;
}

/**
 * A login is removed immediately on account deletion. Retry failures independently of erasing
 * the account, which may have gone by now. Each attempt claims its request in the same transaction
 * that deletes the login, so failure restores just that request for tomorrow.
 */
async function retryLoginDeletions(em: EntityManager, limit: number) {
  const requests = await em.getConnection().execute<{ login_id: string }[]>(
    'select login_id from pending_login_deletion order by requested_at, login_id limit ?', [limit],
  );
  let failed = 0;
  for (const { login_id: id } of requests) {
    try {
      await em.fork().transactional(async (tx) => {
        const connection = tx.getConnection();
        const context = tx.getTransactionContext();
        const [request] = await connection.execute<{ requested_at: Date }[]>(
          'delete from pending_login_deletion where login_id = ? returning requested_at', [id], 'all', context,
        );
        if (!request) return;
        // A session insert references this row. Lock it first so a sign-in already underway
        // finishes before we check for a new session or an account using this login again.
        await connection.execute('select id from better_auth."user" where id = ? for update', [id], 'all', context);
        await connection.execute(
          `delete from better_auth."user" u where u.id = ?
             and not exists (select 1 from appuser where external_user_id = u.id)
             and not exists (select 1 from better_auth.session where "userId" = u.id and "createdAt" > ?)`,
          [id, request.requested_at], 'run', context,
        );
      });
    } catch {
      failed += 1;
    }
  }
  // Report the failure without logging the login id or a query that contains it.
  if (failed > 0) throw new Error(`Could not remove ${failed} deleted account logins`);
  return { processed: requests.length };
}

/**
 * Deletes, a batch at a time, the rows of `table` matching `where` (on alias `t`), oldest key
 * first. Every condition here is on the row alone, so the batches need no transaction.
 */
async function deleteInBatches(em: EntityManager, table: string, key: string, where: string, params: unknown[], limits: Limits): Promise<BatchedDelete> {
  const connection = em.getConnection();
  let deleted = 0;
  for (let batch = 0; batch < limits.maxBatches; batch += 1) {
    const result = await connection.execute(
      `delete from ${table} where ${key} in (select t.${key} from ${table} t where ${where} order by t.${key} limit ?)`,
      [...params, limits.batchSize],
      'run',
    );
    const count = affected(result);
    deleted += count;
    if (count < limits.batchSize) return { deleted, more: false };
  }
  const left = await connection.execute<unknown[]>(`select 1 from ${table} t where ${where} limit 1`, params);
  return { deleted, more: left.length > 0 };
}

/** The assistant's and the MCP server's tool-call log: 30 days after each row was written. */
export function purgeAssistantAuditLog(em: EntityManager, now: Date, limits: Limits = defaultLimits()): Promise<BatchedDelete> {
  return deleteInBatches(em, 'assistant_audit_log', 'assistant_audit_log_key', 't.created_at < ?', [retentionCutoff(now)], limits);
}

/**
 * Our copy of a service event, 30 days after PostHog acknowledged it. (An event never delivered
 * goes 30 days after it was written, in `analytics-outbox.worker.ts`, every minute.)
 */
export function purgeDeliveredAnalyticsEvents(em: EntityManager, now: Date, limits: Limits = defaultLimits()): Promise<BatchedDelete> {
  return deleteInBatches(em, 'analytics_outbox', 'analytics_outbox_key', 't.sent_at < ?', [retentionCutoff(now)], limits);
}

/**
 * A budget alert's crossing key (`ba:c:<tenant>:<budget>:<category>:<yyyymm>:<threshold>`,
 * `financial-email-delivery.service.ts`) names the month the threshold was crossed in. The alert
 * sweep reads the current month only, so the key is the dedupe until that month is over: an alert
 * sent on the 1st would otherwise go again on the 31st. Kept until a day after the month ends (the
 * sweep runs in Lisbon time), then deleted with the rest.
 *
 * `regexp_match` rather than `substring` with the keyword `from`: tsc-alias reads that keyword
 * followed by a quoted string as an import path and rewrote the pattern in the build (see the
 * matching rule in `eslint.config.ts`).
 */
const crossingMonthOver = (column: string) => `coalesce(
  to_date((regexp_match(t.${column}, '^ba:c:\\d+:\\d+:\\d+:(\\d{6}):\\d+$'))[1], 'YYYYMM') + interval '1 month 1 day' <= ?,
  true)`;

/**
 * Sent email records (`sent_email`), 30 days after the last attempt. They are the dedupe of the
 * budget, weekly and monthly emails, each keyed to its day, week or month, which is over by then,
 * except a budget crossing still in its month (see {@link crossingMonthOver}) and the bank key
 * lapse rescue email (`bank-key-lapse-rescue:v1`), which is kept for its 90-day cooldown. That row
 * keeps only the user key, its key, its status and its times. The welcome email's row (`welcome:v1`) goes too:
 * it guards the sign-up that created the account, and no later sign-in sends a welcome. So does the
 * activation nudge's (`activation-nudge:v2`, `v1` before it): the nudge goes only in an account's first four days.
 * The last reminder's (`activation-nudge-last:v1`) too: `appuser.last_activation_email_at` keeps its
 * "this is the last email" promise past the 30-day purge.
 * And the first-data email's (`first-data:v1`): `appuser.first_data_email_from` keeps it to one. The
 * quiet email's (`quiet:v1`) too: `appuser.quiet_email_at` keeps it to one in six months.
 * Import recovery remains one-time through `appuser.import_recovery_claimed`.
 * An import reminder's (`import-reminder:<yyyy-mm>`) names its month, which goes on for days, not weeks.
 */
export async function purgeSentEmails(em: EntityManager, now: Date, limits: Limits = defaultLimits()): Promise<BatchedDelete> {
  // Both the original one-off nudge and the later last reminder promised silence. Preserve
  // older sends without overwriting a manual promise or restoring data to an erased account.
  await em.getConnection().execute(
    `update appuser a set last_activation_email_at = s.sent_at
       from sent_email s
      where s.email_type in ('activation-nudge:v1', 'activation-nudge-last:v1') and s.status <> 'failed'
        and a.appuser_key = s.appuser_appuser_key and a.deleted_at is null and a.last_activation_email_at is null`,
  );
  // The cooldown needs only a claim. Provider identifiers and delivery diagnostics expire as usual.
  await em.getConnection().execute(
    `update "sent_email" set "provider_message_ids" = null, "provider_outcome" = null, "terminal_reason" = null
      where "email_type" = ? and "updated_at" < ?
        and ("provider_message_ids" is not null or "provider_outcome" is not null or "terminal_reason" is not null)`,
    [BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE, retentionCutoff(now)],
  );
  return deleteInBatches(
    em,
    'sent_email',
    'sent_email_key',
    `t.updated_at < ? and ${crossingMonthOver('email_type')} and (t.email_type <> ? or t.sent_at <= ?
      or exists (select 1 from appuser a where a.appuser_key = t.appuser_appuser_key and a.deleted_at is not null))`,
    [retentionCutoff(now), now, BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE, new Date(now.getTime() - BANK_KEY_LAPSE_RESCUE_COOLDOWN_MS)],
    limits,
  );
}

/**
 * The two dates the quiet email goes by, on the account itself, each cleared once it can no longer
 * decide one: the last day of use past the days it looks back, when the person was last sent it
 * past its six months. Someone who comes back has the day recorded again.
 */
export async function clearQuietEmailDates(em: EntityManager, now: Date): Promise<{ emailed: number; lastUsed: number }> {
  const connection = em.getConnection();
  const lastUsed = affected(await connection.execute(
    'update appuser set last_used_on = null where last_used_on < ?::date',
    [new Date(now.getTime() - QUIET_UNTIL_DAYS * DAY_MS).toISOString().slice(0, 10)],
    'run',
  ));
  const emailed = affected(await connection.execute(
    `update appuser set quiet_email_at = null where quiet_email_at <= ?::timestamptz - interval '${QUIET_EMAIL_EVERY}'`,
    [now],
    'run',
  ));
  return { emailed, lastUsed };
}

/**
 * Request keys (`keyed_request`), once a request sent again no longer gets the first answer. That
 * includes a claim whose process died: it expires with the day it was taken.
 */
function purgeRequestKeys(em: EntityManager, now: Date, limits: Limits): Promise<BatchedDelete> {
  return deleteInBatches(em, 'keyed_request', 'keyed_request_key', 't.expires_at <= ?::timestamptz', [now], limits);
}

/**
 * What the import reminders go by (`import_reminder`), once a reminder is as old as the last import
 * may be: an account reminded about again has been imported into since, which answers this one.
 */
export function purgeImportReminders(em: EntityManager, now: Date, limits: Limits = defaultLimits()): Promise<BatchedDelete> {
  return deleteInBatches(em, 'import_reminder', 'import_reminder_key', `t.reminded_at < ?::timestamptz - interval '${IMPORTED_WITHIN}'`, [now], limits);
}

/**
 * Which accounts a statement import reached and the newest day in each
 * (`transaction_import_session.reached_accounts`), once no import reminder reads it. An import's go
 * three months after it, and its summary stays. A file reviewed and not imported has nothing else
 * left once it expired (`transaction-import-sweep.ts`), so its session goes. Those of a deleted
 * account go whatever their age: its deletion clears them, but cannot see one that a sweep or a
 * cancel is writing at that moment.
 */
export async function purgeReachedAccounts(em: EntityManager, now: Date, limits: Limits = defaultLimits()): Promise<{ imports: { cleared: number; more: boolean }; reviews: BatchedDelete }> {
  const imports = { cleared: 0, more: true };
  for (let batch = 0; imports.more && batch < limits.maxBatches; batch += 1) {
    const cleared = affected(await em.getConnection().execute(
      `update transaction_import_session set reached_accounts = null where transaction_import_session_key in (
         select s.transaction_import_session_key from transaction_import_session s
          where s.reached_accounts is not null and (
            (s.status in (?, ?) and ${importedAtSql('s')} <= ?::timestamptz - interval '${IMPORTED_WITHIN}')
            or exists (select 1 from appuser a where a.appuser_key = s.appuser_key and a.deleted_at is not null))
          order by s.transaction_import_session_key limit ?)`,
      [TransactionImportSessionStatus.SUCCEEDED, TransactionImportSessionStatus.PARTIAL, now, limits.batchSize],
      'run',
    ));
    imports.cleared += cleared;
    imports.more = cleared === limits.batchSize;
  }
  const reviews = await deleteInBatches(em, 'transaction_import_session', 'transaction_import_session_key', 't.status = ? and t.details_deleted_at is not null and t.updated_at < ?', [TransactionImportSessionStatus.CANCELLED, reviewsReadFrom(now)], limits);
  return { imports, reviews };
}

/**
 * The kinds of device an account signed in from (`sign_in_device`), 30 days after one was last
 * seen (a sign-in or a session refresh). A device that comes back after that counts as new, and
 * its sign-in is emailed about again.
 */
export function purgeSignInDevices(em: EntityManager, now: Date, limits: Limits = defaultLimits()): Promise<BatchedDelete> {
  return deleteInBatches(em, 'sign_in_device', 'sign_in_device_key', 't.last_seen_at < ?', [retentionCutoff(now)], limits);
}

/** The push side of the same dedupe (`push_notification_claim`): the same rule as {@link purgeSentEmails}. */
export function purgePushNotificationClaims(em: EntityManager, now: Date, limits: Limits = defaultLimits()): Promise<BatchedDelete> {
  return deleteInBatches(em, 'push_notification_claim', 'push_notification_claim_key', `t.created_at < ? and ${crossingMonthOver('dedupe_key')}`, [retentionCutoff(now), now], limits);
}

/**
 * Payment-due reminder deliveries, 30 days after the delivery last changed, once their statement
 * has left the window the reminder sweep reads (it closed over 40 days ago): until then the row is
 * what stops the reminder going twice. A row kept for that loses its provider message id; it holds
 * the card's account key, the statement's close day, the channel and the outcome, never an address.
 */
export async function purgeCreditCardReminderDeliveries(em: EntityManager, now: Date, limits: Limits = defaultLimits()): Promise<ReminderPurge> {
  const cutoff = retentionCutoff(now);
  const outOfWindow = new Date(now.getTime() - (CREDIT_CARD_STATEMENT_WINDOW_DAYS + 1) * DAY_MS).toISOString().slice(0, 10);
  const purged = await deleteInBatches(em, 'credit_card_due_reminder_delivery', 'credit_card_due_reminder_delivery_key', 't.updated_at < ? and t.period_end < ?::date', [cutoff, outOfWindow], limits);
  const cleared = affected(await em.getConnection().execute(
    `update credit_card_due_reminder_delivery set provider_message_id = null
      where updated_at < ? and period_end >= ?::date and provider_message_id is not null`,
    [cutoff, outOfWindow],
    'run',
  ));
  return { ...purged, cleared };
}

/**
 * Bank sync alert deliveries, 30 days after the delivery last changed. A delivery is the dedupe of
 * its alert (connection, event, episode), and some alerts last longer than that: a revoked consent
 * alerts until the consent's end date, a failing sync for as long as the streak lasts. A delivery
 * whose alert could still go today is kept (an ended access raises its alert for as long as nobody
 * reconnects, but its email only for a few days; one silent because it was renewed can go again once
 * the connection that renewed it is removed), holding the user key, the connection key, the
 * event, the episode, the channel and the status, and nothing that names the message.
 */
export async function purgeBankSyncAlertDeliveries(em: EntityManager, now: Date): Promise<BankSyncAlertPurge> {
  const connection = em.getConnection();
  const old = await connection.execute<{ connection: number; episode: string; event: string; key: number }[]>(
    `select bank_sync_alert_delivery_key as key, enable_banking_connection_key as connection, event, episode_key as episode
       from bank_sync_alert_delivery where updated_at < ? order by bank_sync_alert_delivery_key`,
    [retentionCutoff(now)],
  );
  if (old.length === 0) return { deleted: 0, kept: 0 };

  const live = new Set<string>();
  for (const health of await loadConnectionHealth(em, { scope: 'all' })) {
    const decision = decideBankSyncAlert({ ...health, renewed: false }, now);
    if (decision && endedAccessEmailTiming(health, now) !== 'never') live.add(`${health.enableBankingConnectionKey}|${decision.event}|${decision.episodeKey}`);
  }
  const keep = old.filter((row) => live.has(`${row.connection}|${row.event}|${row.episode}`)).map((row) => row.key);
  const drop = old.filter((row) => !live.has(`${row.connection}|${row.event}|${row.episode}`)).map((row) => row.key);
  let deleted = 0;
  for (const chunk of chunks(drop)) {
    deleted += affected(await connection.execute(`delete from bank_sync_alert_delivery where bank_sync_alert_delivery_key in (${placeholders(chunk)})`, chunk, 'run'));
  }
  for (const chunk of chunks(keep)) {
    await connection.execute(`update bank_sync_alert_delivery set provider_message_id = null where provider_message_id is not null and bank_sync_alert_delivery_key in (${placeholders(chunk)})`, chunk, 'run');
  }
  return { deleted, kept: keep.length };
}

/**
 * Retired Enable Banking keys (encrypted), 30 days after they were removed (`deleted_at`) or their
 * owner's account was deleted, or 30 days after the last bank connection made with them ended,
 * whichever is later. A key a live bank connection was made with is kept while that connection is:
 * Enable Banking ties the connection's session to the application the key signs for, so deleting
 * it would stop the connection syncing. The ended connections that still point at it lose the
 * reference. A pending key lapses after 7 days on its own (`purgeLapsedPendingCredentials`).
 */
export async function purgeRetiredEnableBankingKeys(em: EntityManager, now: Date, limits: Limits = defaultLimits()): Promise<BatchedDelete> {
  const cutoff = retentionCutoff(now);
  let deleted = 0;
  for (let batch = 0; batch < limits.maxBatches; batch += 1) {
    const count = await em.fork().transactional(async (tx) => {
      const connection = tx.getConnection();
      const context = tx.getTransactionContext();
      const keys = (await connection.execute<{ key: number }[]>(
        `select c.enable_banking_credential_key as key
           from enable_banking_credential c join appuser a on a.appuser_key = c.appuser_key
          where c.status <> 'pending' and coalesce(c.deleted_at, a.deleted_at) < ?
            and not exists (select 1 from enable_banking_connection x
                             where x.enable_banking_credential_key = c.enable_banking_credential_key
                               and (x.deleted_at is null or x.deleted_at >= ?))
          order by c.enable_banking_credential_key
          limit ? for update of c skip locked`,
        [cutoff, cutoff, limits.batchSize],
        'all',
        context,
      )).map((row) => row.key);
      if (keys.length === 0) return 0;
      await connection.execute(
        `update enable_banking_connection set enable_banking_credential_key = null
          where deleted_at is not null and enable_banking_credential_key in (${placeholders(keys)})`,
        keys,
        'run',
        context,
      );
      return affected(await connection.execute(`delete from enable_banking_credential where enable_banking_credential_key in (${placeholders(keys)})`, keys, 'run', context));
    });
    deleted += count;
    if (count < limits.batchSize) return { deleted, more: false };
  }
  return { deleted, more: true };
}

/**
 * Receipt and invoice images sent for automatic reading (`transaction_ocr_import`), with the file,
 * 30 days after they were read. A receipt the person confirmed became its transaction's first
 * attachment, which is the same stored file: while that attachment exists the file stays, as the
 * attachment, and goes when the person removes it.
 */
export async function purgeReceiptScans(em: EntityManager, now: Date, storage: RetentionStorage, limits: Limits = defaultLimits()): Promise<FileBackedDelete> {
  const result: FileBackedDelete = { deleted: 0, fileErrors: 0, files: 0, more: false };
  for (let batch = 0; batch < limits.maxBatches; batch += 1) {
    const outcome = await em.fork().transactional(async (tx) => {
      const connection = tx.getConnection();
      const context = tx.getTransactionContext();
      const rows = await connection.execute<{ file_key: null | string; file_url: null | string; key: number }[]>(
        `select transaction_ocrimport_key as key, file_key, file_url from transaction_ocr_import
          where created_at < ? order by transaction_ocrimport_key limit ? for update skip locked`,
        [retentionCutoff(now), limits.batchSize],
        'all',
        context,
      );
      const keep = new Set<number>();
      let files = 0;
      for (const row of rows) {
        const key = row.file_key ?? (row.file_url ? storageKeyFromUrl(row.file_url) : null);
        if (!key) continue;
        const attached = await connection.execute<unknown[]>('select 1 from transaction_attachment where storage_key = ? and deleted_at is null limit 1', [key], 'all', context);
        if (attached.length > 0) continue;
        const removed = await removeFile(storage, null, key);
        if (removed === 'failed') keep.add(row.key);
        if (removed === 'removed') files += 1;
      }
      const gone = rows.map((row) => row.key).filter((key) => !keep.has(key));
      const deleted = gone.length === 0 ? 0 : affected(await connection.execute(`delete from transaction_ocr_import where transaction_ocrimport_key in (${placeholders(gone)})`, gone, 'run', context));
      return { deleted, fileErrors: keep.size, files, scanned: rows.length };
    });
    result.deleted += outcome.deleted;
    result.fileErrors += outcome.fileErrors;
    result.files += outcome.files;
    // A batch of files that could not go would come back first every time: stop for today.
    if (outcome.scanned < limits.batchSize || outcome.deleted === 0) return result;
  }
  return { ...result, more: true };
}

const COMMITTED_PORTFOLIO_IMPORT: ReadonlySet<PortfolioImportSessionStatus> = new Set([PortfolioImportSessionStatus.PARTIAL, PortfolioImportSessionStatus.SUCCEEDED]);

/**
 * Portfolio file imports (`portfolio_import_session`, with its rows, asset groups and candidates,
 * which go with it), and the uploaded file, 30 days after the import last changed: when it
 * finished, failed, was cancelled or was left. A file another import still uses stays with it. How
 * many of them never imported anything is logged by last status.
 */
export async function purgePortfolioImports(em: EntityManager, now: Date, storage: RetentionStorage, limits: Limits = defaultLimits(), logger?: Pick<Logger, 'info'>): Promise<FileBackedDelete> {
  const result: FileBackedDelete = { deleted: 0, fileErrors: 0, files: 0, more: false };
  for (let batch = 0; batch < limits.maxBatches; batch += 1) {
    const outcome = await em.fork().transactional(async (tx) => {
      const connection = tx.getConnection();
      const context = tx.getTransactionContext();
      const sessions = await connection.execute<{ bucket: string; key: number; s3_key: string; status: PortfolioImportSessionStatus }[]>(
        `select portfolio_import_session_key as key, s3_bucket as bucket, s3_key, status from portfolio_import_session
          where updated_at < ? order by portfolio_import_session_key limit ? for update skip locked`,
        [retentionCutoff(now), limits.batchSize],
        'all',
        context,
      );
      if (sessions.length === 0) return { deleted: 0, fileErrors: 0, files: 0, scanned: 0, statuses: [] };
      const keys = sessions.map((session) => session.key);
      const stillUsed = await connection.execute<{ s3_bucket: string; s3_key: string }[]>(
        `select distinct s3_bucket, s3_key from portfolio_import_session
          where portfolio_import_session_key not in (${placeholders(keys)})
            and (s3_bucket, s3_key) in (${sessions.map(() => '(?, ?)').join(', ')})`,
        [...keys, ...sessions.flatMap((session) => [session.bucket, session.s3_key])],
        'all',
        context,
      );
      const used = new Set(stillUsed.map((file) => `${file.s3_bucket}\u0000${file.s3_key}`));
      const failedFiles = new Set<string>();
      let files = 0;
      for (const [id, session] of new Map(sessions.map((session) => [`${session.bucket}\u0000${session.s3_key}`, session]))) {
        if (used.has(id) || !session.s3_key) continue;
        const removed = await removeFile(storage, session.bucket, session.s3_key);
        if (removed === 'failed') failedFiles.add(id);
        if (removed === 'removed') files += 1;
      }
      const gone = sessions.filter((session) => !failedFiles.has(`${session.bucket}\u0000${session.s3_key}`));
      const goneKeys = gone.map((session) => session.key);
      const deleted = gone.length === 0 ? 0 : affected(await connection.execute(`delete from portfolio_import_session where portfolio_import_session_key in (${placeholders(goneKeys)})`, goneKeys, 'run', context));
      return { deleted, fileErrors: sessions.length - gone.length, files, scanned: sessions.length, statuses: gone.map((session) => session.status) };
    });
    result.deleted += outcome.deleted;
    const uncommitted = new ImportSessionCounts();
    for (const status of outcome.statuses) if (!COMMITTED_PORTFOLIO_IMPORT.has(status)) uncommitted.add('broker_csv', status);
    logUncommittedImportsDeleted(uncommitted, 'portfolio', logger);
    result.fileErrors += outcome.fileErrors;
    result.files += outcome.files;
    if (outcome.scanned < limits.batchSize || outcome.deleted === 0) return result;
  }
  return { ...result, more: true };
}

/**
 * Attachment uploads the API issued and nobody confirmed (`transaction_attachment_upload`), with
 * the file a client may have put in the store, once their deadline to be confirmed has passed
 * (`services/transaction/transaction-attachment.service.ts`). A confirmed upload has no row left;
 * should an attachment name the key all the same, the file stays with it and only the row goes.
 */
export async function purgeExpiredAttachmentUploads(em: EntityManager, now: Date, storage: RetentionStorage, limits: Limits = defaultLimits()): Promise<FileBackedDelete> {
  const result: FileBackedDelete = { deleted: 0, fileErrors: 0, files: 0, more: false };
  for (let batch = 0; batch < limits.maxBatches; batch += 1) {
    const outcome = await em.fork().transactional(async (tx) => {
      const connection = tx.getConnection();
      const context = tx.getTransactionContext();
      const rows = await connection.execute<{ key: number; storage_key: string }[]>(
        `select transaction_attachment_upload_key as key, storage_key from transaction_attachment_upload
          where expires_at <= ? order by transaction_attachment_upload_key limit ? for update skip locked`,
        [now, limits.batchSize],
        'all',
        context,
      );
      const keep = new Set<number>();
      let files = 0;
      for (const row of rows) {
        const attached = await connection.execute<unknown[]>('select 1 from transaction_attachment where storage_key = ? and deleted_at is null limit 1', [row.storage_key], 'all', context);
        if (attached.length > 0) continue;
        const removed = await removeFile(storage, null, row.storage_key);
        if (removed === 'failed') keep.add(row.key);
        if (removed === 'removed') files += 1;
      }
      const gone = rows.map((row) => row.key).filter((key) => !keep.has(key));
      const deleted = gone.length === 0 ? 0 : affected(await connection.execute(`delete from transaction_attachment_upload where transaction_attachment_upload_key in (${placeholders(gone)})`, gone, 'run', context));
      return { deleted, fileErrors: keep.size, files, scanned: rows.length };
    });
    result.deleted += outcome.deleted;
    result.fileErrors += outcome.fileErrors;
    result.files += outcome.files;
    if (outcome.scanned < limits.batchSize || outcome.deleted === 0) return result;
  }
  return { ...result, more: true };
}

function chunks<T>(values: T[], size = DEFAULT_BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < values.length; index += size) out.push(values.slice(index, index + size));
  return out;
}

function defaultLimits(): Limits {
  return { batchSize: DEFAULT_BATCH_SIZE, maxBatches: DEFAULT_MAX_BATCHES };
}

/**
 * Removes one stored file: `removed`, or `failed` when the store refused, and the row that names
 * it is kept for the next run. A server without file storage has no file it could remove
 * (`none`): the row goes on its own.
 */
async function removeFile(storage: RetentionStorage, bucket: null | string, key: string): Promise<'failed' | 'none' | 'removed'> {
  if (!storage.isEnabled()) return 'none';
  try {
    await storage.deleteObject(bucket ?? storage.filesBucket(), key);
    return 'removed';
  } catch {
    return 'failed';
  }
}
