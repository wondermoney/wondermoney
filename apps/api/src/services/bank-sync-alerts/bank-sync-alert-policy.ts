import { BankSyncAlertEventType } from '@entity/BankSyncAlertDelivery';
import { EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { PERSONAL_DATA_RETENTION_MS } from '@service/privacy/retention-period';

/**
 * What a bank connection needs the user to know, and when. This module only decides; it sends
 * nothing. Every channel reads the same decision: the email sweep (`bank-sync-alert.service.ts`),
 * the in-app banner (`GET /v1/banking/alerts`), and a push channel once mobile push exists.
 *
 * - `consent_expiring_7d` / `consent_expiring_1d`: the consent ends within 7 days / within a day.
 * - `consent_revoked`: the bank ended the consent before its end date (the sync worker marks the
 *   connection `EXPIRED` only after Enable Banking confirms the session is no longer authorized). It
 *   stays this alert once the end date passes: the date is not when access ended, and the person has
 *   been told of this loss already.
 * - `access_ended`: the consent reached its end date and nobody renewed it. The banner shows it for as
 *   long as that is so; the email waits three days ({@link endedAccessEmailTiming}); no push.
 * - `sync_failing`: scheduled syncs have failed for at least 48 hours and the latest failure is one
 *   the user can act on. Transient failures (rate limits, a bank or provider outage, our own errors)
 *   never alert on their own: they clear up without the user. A bank that keeps timing out or
 *   failing (`timeout`, `institution_unavailable`) does alert: two days of it is not passing, and the
 *   alert is how the user learns their data is stale.
 *
 * A connection has at most one alert at a time; the consent alerts win, since reconnecting fixes a
 * failing sync too. A consent that ended, on its date or early, says nothing while another one that
 * renewed its connection lives, even with an account left behind (one the person did not share
 * again, or was asked about).
 * `episodeKey` identifies the occurrence: the consent's end date, or the start
 * of the failure streak. A delivery is deduplicated on (connection, event, episode), so a renewed
 * consent or a new failure streak alerts again, and the same one never does.
 */

export interface BankSyncAlertDecision {
  episodeKey: string;
  event: BankSyncAlertEvent;
}

export type BankSyncAlertEvent = BankSyncAlertEventType;

export interface ConnectionHealth {
  accessValidUntil: Date | null;
  /** Final failed scheduled syncs since the connection last synced successfully, if any. */
  failureStreak: null | {
    /** The error code of the most recent failure (`analytics/bank-sync-contract.ts` codes). */
    latestErrorCode: null | string;
    /** When the first failure after the last success happened. */
    since: Date;
  };
  /** When a sync last tried to reach the bank: for an `EXPIRED` connection, when it was found to have ended. */
  lastSyncAttemptAt: Date | null;
  /** Whether a connection the person made with Reconnect took over accounts in its place, and lives. */
  renewed: boolean;
  status: EnableBankingConnectionStatus;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const CONSENT_EXPIRING_FIRST_WARNING_MS = 7 * DAY_MS;
const CONSENT_EXPIRING_LAST_WARNING_MS = DAY_MS;
const SYNC_FAILING_AFTER_MS = 48 * HOUR_MS;
/** The email about an access that ended goes this long after the end, if nothing was done. */
const ACCESS_ENDED_EMAIL_AFTER_MS = 3 * DAY_MS;
/** And at most this long after that: an access that ended long ago (before this alert existed, or while the worker was down) sends nothing. */
const ACCESS_ENDED_EMAIL_WITHIN_MS = 3 * DAY_MS;
/**
 * An early end found at least this long before the end date counts as already told. Its delivery, the
 * only record that it was, may have been purged by the time the email about the ended access is due;
 * one found later is still within the retention period then, so its delivery is there to stop a second.
 */
const EARLY_END_TOLD_BEFORE_MS = PERSONAL_DATA_RETENTION_MS - (ACCESS_ENDED_EMAIL_AFTER_MS + ACCESS_ENDED_EMAIL_WITHIN_MS);

/**
 * Failure codes that clear up without the user, or that nothing the user does here can change
 * (`account_in_other_household`: the accounts stay with a household they left;
 * `account_unavailable`: the bank no longer has one of the accounts, and the rest sync), so they
 * never alert by themselves. A code not listed here (authentication, invalid_requisition,
 * account_phase_failed, ...) is one reconnecting or fixing the bank key can solve;
 * `provider_application_inactive` (the Enable Banking application is not active) is fixed at Enable
 * Banking, and the alert says so ({@link bankSyncAlertAction}). A bank that has timed out or failed
 * (`timeout`, `institution_unavailable`) for two days alerts too, with the usual reconnect copy:
 * waiting has not helped, and a new consent is what the household can try. `unknown` and a missing code are
 * treated as transient: an alert should not ask the user to act on a failure nobody has classified.
 */
const TRANSIENT_ERROR_CODES: ReadonlySet<string> = new Set([
  'account_in_other_household',
  'account_unavailable',
  'balance_unavailable',
  'cancelled',
  'internal',
  'provider_unavailable',
  'queue_unavailable',
  'rate_limited',
  'unknown',
]);

export function decideBankSyncAlert(health: ConnectionHealth, now: Date): BankSyncAlertDecision | null {
  const validUntil = health.accessValidUntil;
  if (validUntil && Number.isFinite(validUntil.getTime())) {
    const remaining = validUntil.getTime() - now.getTime();
    const episodeKey = validUntil.toISOString();
    if (health.renewed && (remaining <= 0 || health.status === EnableBankingConnectionStatus.EXPIRED)) return null;
    if (remaining <= 0) {
      if (endedEarly(health, validUntil)) return { episodeKey, event: BankSyncAlertEventType.CONSENT_REVOKED };
      if (health.status !== EnableBankingConnectionStatus.EXPIRED && health.status !== EnableBankingConnectionStatus.LINKED) return null;
      return { episodeKey, event: BankSyncAlertEventType.ACCESS_ENDED };
    }
    if (health.status === EnableBankingConnectionStatus.EXPIRED) return { episodeKey, event: BankSyncAlertEventType.CONSENT_REVOKED };
    if (health.status !== EnableBankingConnectionStatus.LINKED) return null;
    if (remaining <= CONSENT_EXPIRING_LAST_WARNING_MS) return { episodeKey, event: BankSyncAlertEventType.CONSENT_EXPIRING_1D };
    if (remaining <= CONSENT_EXPIRING_FIRST_WARNING_MS) return { episodeKey, event: BankSyncAlertEventType.CONSENT_EXPIRING_7D };
  }
  if (health.status !== EnableBankingConnectionStatus.LINKED) return null;
  const streak = health.failureStreak;
  if (!streak || !Number.isFinite(streak.since.getTime()) || isTransientSyncError(streak.latestErrorCode)) return null;
  if (now.getTime() - streak.since.getTime() < SYNC_FAILING_AFTER_MS) return null;
  return { episodeKey: streak.since.toISOString(), event: BankSyncAlertEventType.SYNC_FAILING };
}

/**
 * Where an access that ended stands with its email, or null while the access has not ended. Past the
 * end date only the email goes, never a push, and only while it is `due`: three to six days after the
 * end. `never` is for good: those days are over, or the bank ended the access early, long enough ago
 * that the person was told then. The banner does not read this.
 */
export type EndedAccessEmailTiming = 'due' | 'never' | 'waiting';

export function endedAccessEmailTiming(health: Pick<ConnectionHealth, 'accessValidUntil' | 'lastSyncAttemptAt' | 'status'>, now: Date): EndedAccessEmailTiming | null {
  const validUntil = health.accessValidUntil;
  if (!validUntil) return null;
  const since = now.getTime() - validUntil.getTime();
  if (!(since >= 0)) return null;
  if (since > ACCESS_ENDED_EMAIL_AFTER_MS + ACCESS_ENDED_EMAIL_WITHIN_MS) return 'never';
  if (endedEarly(health, validUntil) && !foundEndedWithin(health, validUntil, EARLY_END_TOLD_BEFORE_MS)) return 'never';
  return since < ACCESS_ENDED_EMAIL_AFTER_MS ? 'waiting' : 'due';
}

/**
 * What a `sync_failing` alert asks the user to do, from the latest failure's code: reconnect the
 * bank, or `fix-provider-application` when Enable Banking refuses the household's application
 * (`provider_application_inactive`): reactivate it there, or register a new one, add its key and
 * reconnect each bank. Only that code: another failure fixed at the bank data provider
 * (`institution_action_required`) needs other words. Every channel reads this.
 */
export type BankSyncAlertAction = 'fix-provider-application' | 'reconnect';

export function bankSyncAlertAction(latestErrorCode: null | string | undefined): BankSyncAlertAction {
  return latestErrorCode === 'provider_application_inactive' ? 'fix-provider-application' : 'reconnect';
}

/**
 * Why a `sync_failing` alert's syncs fail, when that changes its words but not its action:
 * `bank-not-responding` when the bank itself kept failing or timing out (`institution_unavailable`,
 * `timeout`). That is usually the bank's and passes, so the alert says the bank isn't responding
 * and that reconnecting may help if it persists, rather than that reconnecting usually fixes it.
 * Both the email and in-app alerts use the reason with the `reconnect` action.
 */
export type BankSyncAlertReason = 'bank-not-responding';

export function bankSyncAlertReason(latestErrorCode: null | string | undefined): BankSyncAlertReason | undefined {
  return latestErrorCode === 'institution_unavailable' || latestErrorCode === 'timeout' ? 'bank-not-responding' : undefined;
}

/**
 * Whether the bank ended the consent before its end date. A connection found to have ended only once
 * that date had passed (a sync queued before the end that ran after it) reached its date like any other.
 */
function endedEarly(health: Pick<ConnectionHealth, 'lastSyncAttemptAt' | 'status'>, validUntil: Date): boolean {
  return health.status === EnableBankingConnectionStatus.EXPIRED && !foundEndedWithin(health, validUntil, 0);
}

/** Whether the end was found less than `ms` before the end date, or after it (`0`: on the date or after). Unknown is no. */
function foundEndedWithin(health: Pick<ConnectionHealth, 'lastSyncAttemptAt'>, validUntil: Date, ms: number): boolean {
  if (health.lastSyncAttemptAt === null) return false;
  const before = validUntil.getTime() - health.lastSyncAttemptAt.getTime();
  return before <= 0 || before < ms;
}

function isTransientSyncError(code: null | string | undefined): boolean {
  return !code || TRANSIENT_ERROR_CODES.has(code);
}
