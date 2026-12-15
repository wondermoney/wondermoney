import type { EntityManager } from '@mikro-orm/core';

import { enqueueTransferRematchJob, type TransferRematchPayload } from '@app/jobs/transfer-rematch.queue';
import type { Enqueue } from '@service/queue/enqueue';
import logger from '@utils/logger';

import { rematchTransfersOnAccounts, type TransferReconciliationResult } from './transfer-matching.service';

/**
 * Transfer pairs after a change of who sees an account ("After a change of who sees an account" in
 * `transfer-matching.service.ts`). A pair may only join two accounts seen by the same members, so
 * every change of that queues matching for what it touched, once it has committed:
 *
 * - `{ accountKeys }`: an account's shares changed, or it switched between private and shared;
 * - `{ memberAppuserKey }`: a member left, was removed, deleted their account or rejoined, which
 *   changes who sees every private account they own or have a share in. A shared account is seen by
 *   every active member whoever they are, so it is not touched.
 */
export type AudienceChange = TransferRematchPayload;

/**
 * Queue matching after a committed change of who sees an account. Best-effort: the change stands
 * whatever happens here, so a failure to queue is logged, and the next sync or import of those
 * accounts' days makes the pairs right.
 */
export async function queueTransferRematch(enqueue: Enqueue | undefined, change: AudienceChange): Promise<void> {
  if (!enqueue) {
    logger.error({ change }, 'No queue to run transfer matching after a change of who sees an account');
    return;
  }
  try {
    await enqueueTransferRematchJob(change, { enqueue });
  } catch (error) {
    logger.error({ change, error }, 'Could not queue transfer matching after a change of who sees an account');
  }
}

/** The job's work: matching over the accounts the change touched, as they are now. */
export async function rematchTransfersAfterAudienceChange(em: EntityManager, change: AudienceChange): Promise<null | TransferReconciliationResult> {
  const accountKeys = 'accountKeys' in change ? change.accountKeys : await privateAccountsOf(em, change.tenantKey, change.memberAppuserKey);
  return rematchTransfersOnAccounts(em, { accountKeys, tenantKey: change.tenantKey });
}

/** The household's live private accounts the member owns or has a live share in, whether or not they are an active member now. */
async function privateAccountsOf(em: EntityManager, tenantKey: number, appuserKey: number): Promise<number[]> {
  const rows = (await em.getConnection().execute(
    `select a."account_key"
       from "account" a
      where a."tenant_key" = ? and a."deleted_at" is null and a."is_private" = true
        and (a."account_owner_appuser_key" = ?
          or exists (select 1 from "account_share" share
                      where share."account_key" = a."account_key" and share."tenant_key" = ? and share."appuser_key" = ? and share."deleted_at" is null))`,
    [tenantKey, appuserKey, tenantKey, appuserKey],
    'all',
    em.getTransactionContext(),
  )) as { account_key: number }[];
  return rows.map((row) => row.account_key);
}
