import { ACCOUNT_AUTO_SYNC_REQUISITION_OPERATION_TYPE } from '@app/jobs/account-auto-sync.queue';
import { ACCOUNT_INITIAL_SYNC_QUEUE } from '@app/jobs/account-initial-sync.queue';
import { BackgroundOperationStatus } from '@entity/BackgroundOperation';

/** A sync or import still marked in progress after this long has stopped without saying so, and holds nothing up. */
const IN_PROGRESS_MS = 24 * 60 * 60 * 1000;
/**
 * The syncs and imports a person's data arrives through (`background_operation.operation_type`). The
 * last is `TRANSACTION_IMPORT_OPERATION`, spelled out: its module loads the whole import service.
 */
const ARRIVAL_OPERATIONS = [ACCOUNT_INITIAL_SYNC_QUEUE, ACCOUNT_AUTO_SYNC_REQUISITION_OPERATION_TYPE, 'transaction-import'];

/** SQL: no sync or import of the person `a`'s is queued or running at `now`. */
export function noArrivalInProgress(now: Date, scope?: 'membership'): { params: unknown[]; sql: string } {
  return {
    params: [...ARRIVAL_OPERATIONS, BackgroundOperationStatus.QUEUED, BackgroundOperationStatus.RUNNING, new Date(now.getTime() - IN_PROGRESS_MS)],
    sql: `not exists (
          select 1 from "background_operation" "o"
           where "o"."appuser_key" = "a"."appuser_key" ${scope === 'membership' ? 'and "o"."tenant_key" = "m"."tenant_key"' : ''} and "o"."operation_type" in (${ARRIVAL_OPERATIONS.map(() => '?').join(', ')})
             and "o"."status" in (?, ?) and "o"."updated_at" > ?)`,
  };
}

/**
 * The `sent_email` key of the link to the web's bank key setup a person asked for by email
 * (`bank-key-setup-link-email.service.ts`). One row per person: asking again moves its `sent_at`, so
 * the row says when they last asked. Asking is a setup step, and the email is an account email, never
 * an optional one (`recent-optional-email.ts`).
 */
export const BANK_KEY_SETUP_LINK_EMAIL_TYPE = 'bank-key-setup-link:v1';

/** The columns of the surrounding query that name the person and their household. Written by the caller, never input. */
export interface SetupActivityScope {
  appuserKey: string;
  tenantKey: string;
}

/**
 * SQL: the person took no setup step between `since` and `now`, that is, they neither generated nor
 * activated a bank key, nor asked for the setup's link by email (whether or not it could be sent),
 * and no account was added to their household. The server records all of them whichever app the
 * person uses, so a reminder or tip can wait until they stop, on the web and in the mobile app alike.
 */
export function noSetupStepSince(scope: SetupActivityScope, since: Date, now: Date): { params: unknown[]; sql: string } {
  return {
    params: [since, now, BANK_KEY_SETUP_LINK_EMAIL_TYPE, since, now, since, now],
    sql: `not exists (
          select 1 from "enable_banking_credential" "step_key"
           where "step_key"."appuser_key" = ${scope.appuserKey} and "step_key"."updated_at" > ? and "step_key"."updated_at" <= ?)
        and not exists (
          select 1 from "sent_email" "step_link"
           where "step_link"."appuser_appuser_key" = ${scope.appuserKey} and "step_link"."email_type" = ? and "step_link"."sent_at" > ? and "step_link"."sent_at" <= ?)
        and not exists (
          select 1 from "account" "step_account"
           where "step_account"."tenant_key" = ${scope.tenantKey} and "step_account"."deleted_at" is null and "step_account"."created_at" > ? and "step_account"."created_at" <= ?)`,
  };
}
