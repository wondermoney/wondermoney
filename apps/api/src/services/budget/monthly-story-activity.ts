import type { EntityManager } from '@mikro-orm/postgresql';

import type { InstantRange } from '@service/budget/aggregation-periods';
import { notExpiredTransactionSql } from '@service/transaction/transaction-status';

/**
 * The households among `tenantKeys` that had any activity in the story's month: at least one
 * account that is not deleted, holding at least one transaction of that household, not deleted and
 * not expired, dated inside `range`. The monthly story goes only to people with such a household; an
 * empty or idle one gets no email that month.
 *
 * Raw SQL bypasses the tenant filter, so the household is named explicitly on both the account and
 * the transaction: another household's rows can neither make one of these active nor hide it.
 * Account privacy does not matter here: the answer is only whether the household was active, and no
 * row leaves this query.
 */
export async function householdsWithActivity(em: EntityManager, tenantKeys: readonly number[], range: InstantRange): Promise<number[]> {
  if (tenantKeys.length === 0) return [];
  const placeholders = tenantKeys.map(() => '?').join(', ');
  const rows = await em.getConnection().execute<{ tenantKey: number }[]>(
    `select distinct account."tenant_key" as "tenantKey"
     from "account" account
     where account."tenant_key" in (${placeholders})
       and account."deleted_at" is null
       and exists (
         select 1 from "transaction" tx
         where tx."account_key" = account."account_key"
           and tx."tenant_key" = account."tenant_key"
           and tx."deleted_at" is null
           and tx."transaction_date" >= ? and tx."transaction_date" < ?
           and ${notExpiredTransactionSql('tx')}
       )
     order by account."tenant_key"`,
    [...tenantKeys, range.start, range.end],
  );
  return rows.map((row) => row.tenantKey);
}
