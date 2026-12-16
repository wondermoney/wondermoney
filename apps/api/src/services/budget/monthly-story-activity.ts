import type { EntityManager } from '@mikro-orm/postgresql';

import { type InstantRange, LISBON_TIME_ZONE } from '@service/budget/aggregation-periods';
import { calendarDateRange } from '@service/transaction/transaction-date-range';
import { transactionScopeSql } from '@service/transaction/transaction-scope';

/**
 * The households among `tenantKeys` in which this person's story has something to tell for the
 * story's month, read the way the story reads it (`MikroOrmTenantAggregationRepository.loadTransactions`
 * and `classifyTransactions`): a transaction they can see in that household (`transaction-scope.ts`:
 * theirs or another member's, on an account they see, closed since or not), not hidden, deleted,
 * expired or a transfer, on a day of `range` in Lisbon. The monthly story goes only where there is
 * such a household: someone whose month had nothing, or only transfers, gets no email rather than
 * one saying there was nothing.
 *
 * Only households the person is an active member of count: raw SQL bypasses the tenant filter, and
 * the visibility rule alone would let them see another household's shared accounts. No row leaves
 * this query, only household keys.
 */
export async function householdsWithStoryActivity(em: EntityManager, appuserKey: number, tenantKeys: readonly number[], range: InstantRange): Promise<number[]> {
  if (tenantKeys.length === 0) return [];
  const days = calendarDateRange(range, LISBON_TIME_ZONE);
  const checks = tenantKeys.map((tenantKey) => {
    const scope = transactionScopeSql('tx', {
      dateRange: days,
      includeHidden: false,
      includeNonSpending: true,
      includeTransfers: false,
      statuses: 'not-expired',
      tenantKey,
      viewerAppuserKey: appuserKey,
    });
    return {
      params: [tenantKey, appuserKey, tenantKey, ...scope.params],
      sql: `select ?::int as "tenantKey"
       where exists (select 1 from "appuser_tenant" membership
         where membership."appuser_key" = ? and membership."tenant_key" = ?
           and membership."record_active" = true and membership."deleted_at" is null)
         and exists (select 1 from "transaction" tx where ${scope.sql})`,
    };
  });
  const rows = await em.getConnection().execute<{ tenantKey: number }[]>(
    `select "tenantKey" from (${checks.map((check) => check.sql).join(' union all ')}) active order by "tenantKey"`,
    checks.flatMap((check) => check.params),
  );
  return rows.map((row) => row.tenantKey);
}
