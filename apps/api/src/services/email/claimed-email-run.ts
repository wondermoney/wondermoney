import type { EntityManager } from '@mikro-orm/postgresql';

import { queryOne } from '@app/database/query-one';
import type { RenderedEmailOutcome } from '@service/email/email';
import { withEmailRecipientLock } from '@service/email/recent-optional-email';
import logger from '@utils/logger';

/** The pause between two sends, which keeps a run inside the email provider's rate limit (Resend's is 2 a second). */
const SEND_SPACING_MS = 600;
/**
 * Refusals that speak of the provider or the server's setup, not of one mailbox: a rate limit or
 * quota, a missing or refused API key or SMTP password, a connection that failed, an SMTP server that
 * is unavailable, refused to authenticate or refused the sender. The next send would meet the same,
 * so the run stops at the first.
 */
const PROVIDER_PROBLEM_CODES = new Set([
  'daily_quota_exceeded', 'econnection', 'edns', 'esocket', 'etimedout', 'etls', 'invalid_api_key', 'missing_api_key',
  'monthly_quota_exceeded', 'rate_limit_exceeded', 'restricted_api_key', 'smtp_421', 'smtp_530', 'smtp_535',
  'smtp_password_missing',
]);
const isProviderProblem = (errorCode = '') => PROVIDER_PROBLEM_CODES.has(errorCode) || errorCode.endsWith('_mail_from');
/** Refusals in a row, of any other kind, after which the run takes the provider to be the problem and stops. */
const MAX_REFUSALS_IN_A_ROW = 3;

export interface ClaimedEmailRun {
  /** People found due the email this run. */
  due: number;
  /** Sends the provider refused for the address itself; recorded failed, never retried. */
  failed: number;
  /** Sends that did not go out for a reason that may clear; a later run tries those people again. */
  postponed: number;
  sent: number;
  /** The run stopped early at a sign that the provider or the server's setup is the problem. */
  stopped: boolean;
  /** Sends whose outcome never came back; recorded unknown and never retried, since one may have arrived. */
  unknown: number;
}

export interface ClaimedEmailRunInput<Recipient extends { appuserKey: number; emailAddress: string }> {
  /** Takes the one send for this person; null when another run already has. */
  claim: (recipient: Recipient, tx: EntityManager) => Promise<EmailClaim | null>;
  em: EntityManager;
  /** Names the email in the log, as in "Activation nudge". */
  label: string;
  onAccepted?: (recipient: Recipient) => Promise<void>;
  recipients: readonly Recipient[];
  /** Re-read the person's eligibility and message details under the recipient lock for a long batch. */
  refresh?: (tx: EntityManager, appuserKey: number) => Promise<Recipient[]>;
  send: (recipient: Recipient) => Promise<RenderedEmailOutcome>;
  /** The pause between sends; tests pass 0. */
  spacingMs?: number;
}

/** One person's claim on an email: their `sent_email` row, and how to give the claim back. */
export interface EmailClaim {
  /** Undo any provisional promise while keeping the failed row that rules out a retry. */
  onRecipientRefusal?: () => Promise<unknown>;
  release: () => Promise<unknown>;
  sentEmailKey: number;
}

/**
 * Claims an email by its `sent_email` row alone: null when the person already has one of this type,
 * or when `stillDue` (SQL on the person `a`), if given, no longer holds.
 */
export async function claimSentEmail(em: EntityManager, appuserKey: number, emailType: string, stillDue: { params: unknown[]; sql: string } = { params: [], sql: 'true' }): Promise<EmailClaim | null> {
  const connection = em.getConnection();
  const claimed = await queryOne<{ sentEmailKey: number }>(
    connection,
    `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at")
     select "a"."appuser_key", ?, now(), 'sending', 1, now(), now() from "appuser" "a" where "a"."appuser_key" = ? and ${stillDue.sql}
     on conflict ("appuser_appuser_key", "email_type") do nothing returning "sent_email_key" as "sentEmailKey"`,
    [emailType, appuserKey, ...stillDue.params],
    em.getTransactionContext(),
  );
  if (!claimed) return null;
  return {
    release: () => connection.execute('delete from "sent_email" where "sent_email_key" = ?', [claimed.sentEmailKey]),
    sentEmailKey: claimed.sentEmailKey,
  };
}

/**
 * Sends an email that goes once per person to each recipient. Every send claims the person first, so
 * two runs at once never send twice, and their `sent_email` row records the outcome afterwards.
 *
 * A refusal of the address itself is final. Any other refusal, or a send that throws, gives that
 * person's claim back, so a later run tries them again, and the run goes on to the next: one mailbox
 * that keeps refusing (a full one) holds nobody else up. The run stops (`stopped`) only at a sign of
 * a provider or setup problem: a refusal {@link isProviderProblem} knows, or
 * {@link MAX_REFUSALS_IN_A_ROW} refusals in a row. The job then fails and pg-boss retries it. An
 * answer that never came is recorded unknown and not retried.
 */
export async function sendClaimedEmails<Recipient extends { appuserKey: number; emailAddress: string }>(input: ClaimedEmailRunInput<Recipient>): Promise<ClaimedEmailRun> {
  const { label, recipients } = input;
  const spacingMs = input.spacingMs ?? SEND_SPACING_MS;
  const connection = input.em.getConnection();
  const run: ClaimedEmailRun = { due: recipients.length, failed: 0, postponed: 0, sent: 0, stopped: false, unknown: 0 };
  let refusalsInARow = 0;

  for (const [index, candidate] of recipients.entries()) {
    if (index > 0 && spacingMs > 0) await new Promise((resolve) => setTimeout(resolve, spacingMs));
    const { appuserKey } = candidate;
    const delivery = await withEmailRecipientLock(input.em, appuserKey, async (tx) => {
      const recipient = input.refresh ? (await input.refresh(tx, appuserKey))[0] : candidate;
      // A replacement address can be considered on the next run. Never send this batch to the old one.
      if (!recipient || recipient.appuserKey !== appuserKey || recipient.emailAddress !== candidate.emailAddress) return null;
      const claimed = await input.claim(recipient, tx);
      return claimed ? { claimed, recipient } : null;
    });
    if (!delivery) continue;
    const { claimed, recipient } = delivery;

    const record = (status: 'failed' | 'sent' | 'unknown', providerOutcome: 'accepted' | 'rejected' | 'unknown' | null, messageIds: null | string[], terminalReason: null | string) =>
      connection.execute(
        `update "sent_email" set "status" = ?, "provider_outcome" = ?, "provider_message_ids" = ?::jsonb, "terminal_reason" = ?, "retryable" = false, "updated_at" = now()
         where "sent_email_key" = ?`,
        [status, providerOutcome, messageIds ? JSON.stringify(messageIds) : null, terminalReason, claimed.sentEmailKey],
      );

    /** Gives this person's claim back for a later run; true when the run should stop. */
    const postpone = async (providerProblem: boolean): Promise<boolean> => {
      await claimed.release();
      run.postponed += 1;
      refusalsInARow += 1;
      run.stopped = providerProblem || refusalsInARow >= MAX_REFUSALS_IN_A_ROW;
      return run.stopped;
    };

    let outcome: RenderedEmailOutcome;
    try {
      outcome = await input.send(recipient);
    } catch (error) { // no-excuse-ok: catch -- one failed send gives its claim back; the run stops if failures repeat
      logger.error({ appuserKey, error }, `${label} failed to send`);
      if (await postpone(false)) break;
      continue;
    }
    if (outcome.type !== 'rejected' || outcome.recipient) refusalsInARow = 0;

    if (outcome.type === 'accepted') {
      await record('sent', 'accepted', outcome.providerMessageIds, null);
      run.sent += 1;
      await input.onAccepted?.(recipient);
    } else if (outcome.type === 'intercepted') {
      await record('sent', null, null, 'intercepted');
      run.sent += 1;
    } else if (outcome.type === 'unknown') {
      await record('unknown', 'unknown', null, 'provider_outcome_unknown');
      run.unknown += 1;
    } else if (outcome.recipient) {
      logger.warn({ appuserKey, errorCode: outcome.errorCode }, `${label} refused for its recipient; it will not be retried`);
      await record('failed', 'rejected', null, outcome.errorCode ?? 'provider_rejected');
      await claimed.onRecipientRefusal?.();
      run.failed += 1;
    } else {
      logger.warn({ appuserKey, errorCode: outcome.errorCode, retryable: outcome.retryable }, `${label} not accepted; a later run tries it again`);
      if (await postpone(isProviderProblem(outcome.errorCode))) break;
    }
  }
  return run;
}
