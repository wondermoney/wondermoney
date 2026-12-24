import { type EntityManager, raw } from '@mikro-orm/core';

import { Transaction } from '@entity/Transaction';

import { liveGroupSettlementSql, liveSplitLineSql } from './expense-group-sql';

/** Whether the transaction plays a live role as a shared expense or settlement. */
export function hasExpenseGroupRoleSql(transactionKeySql: string): string {
  return `(exists (
    select 1 from "transaction_split" split
    where split.transaction_key = ${transactionKeySql}
      and split.expense_group_member_key is not null and ${liveSplitLineSql('split')}
  ) or exists (
    select 1 from "expense_group_settlement" settlement
    where settlement.transaction_key = ${transactionKeySql} and ${liveGroupSettlementSql('settlement')}
  ))`;
}

/**
 * Which of `transactionKeys` play a part in an expense group: shared in one (split by person) or
 * linked to a settlement. Such a transaction cannot also be a reimbursement link, and the other
 * way round, so no amount is taken off a transaction twice (`expense-group-sql.ts`).
 *
 * Reads with every filter off: the caller has already checked the member may see the
 * transactions, and a hidden or private role must still refuse.
 */
export async function transactionsInExpenseGroups(em: EntityManager, transactionKeys: number[]): Promise<Set<number>> {
  if (transactionKeys.length === 0) return new Set();
  const grouped = await em.find(Transaction, {
    [raw((alias) => hasExpenseGroupRoleSql(`"${alias}"."transaction_key"`))]: true,
    transactionKey: { $in: transactionKeys },
  }, { fields: ['transactionKey'], filters: false });
  return new Set(grouped.map(({ transactionKey }) => transactionKey));
}
