import type { EntityManager } from '@mikro-orm/postgresql';

import type { InstantRange } from '@service/budget/aggregation-periods';
import { notExpiredTransactionSql } from '@service/transaction/transaction-status';

/** The transaction types the story leaves out (`classifyTransactions`). */
const TRANSFER_TYPES = ['TRANSFER_IN', 'TRANSFER_OUT'] as const;

/**
 * The households among `tenantKeys` in which this person had activity in the story's month, read
 * the way the story reads it (`MikroOrmTenantAggregationRepository.loadTransactions` and
 * `classifyTransactions`): a visible transaction of theirs in that household, not deleted or expired
 * and not a transfer, dated inside `range`, on an account of that household they own that is not
 * deleted (closed since or not: the month still had that spending). The monthly story goes only
 * where there is such a household: someone with nothing of their own that month, or only
 * transfers, gets no email rather than one saying there was nothing.
 *
 * Raw SQL bypasses the tenant filter, so the household is named on both the transaction and the
 * account, and the person on both too: another household's rows, or another member's, can neither
 * make one of these active nor hide it. No row leaves this query, only household keys.
 */
export async function householdsWithStoryActivity(em: EntityManager, appuserKey: number, tenantKeys: readonly number[], range: InstantRange): Promise<number[]> {
  if (tenantKeys.length === 0) return [];
  const placeholders = tenantKeys.map(() => '?').join(', ');
  const rows = await em.getConnection().execute<{ tenantKey: number }[]>(
    `select distinct tx."tenant_key" as "tenantKey"
     from "transaction" tx
     join "account" account on account."account_key" = tx."account_key"
     left join "transaction_type" transaction_type on transaction_type."transaction_type_key" = tx."transaction_type_key"
     where tx."appuser_key" = ? and tx."tenant_key" in (${placeholders})
       and tx."deleted_at" is null and tx."hidden" = false
       and tx."transaction_date" >= ? and tx."transaction_date" < ?
       and ${notExpiredTransactionSql('tx')}
       and coalesce(transaction_type."name", '') not in (?, ?)
       and account."tenant_key" = tx."tenant_key" and account."account_owner_appuser_key" = ?
       and account."deleted_at" is null
     order by tx."tenant_key"`,
    [appuserKey, ...tenantKeys, range.start, range.end, ...TRANSFER_TYPES, appuserKey],
  );
  return rows.map((row) => row.tenantKey);
}
