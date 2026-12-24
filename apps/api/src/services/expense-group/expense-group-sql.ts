import { fundedSettlementAmountSql } from '../transaction/funded-settlement';
import { proportionalAllowanceSql } from '../transaction/proportional-allowance-sql';
import { notExpiredTransactionSql } from '../transaction/transaction-status';
import { notTransferSql } from '../transaction/transaction-type-sql';

/**
 * The SQL side of expense groups in the household's totals: how much of a transaction is not the
 * household's own money in or out, because it belongs to someone outside the household.
 *
 * Kept free of entity and service imports, like `transaction/reimbursement-sql.ts`, which adds
 * these amounts to what it takes off a transaction (`Transaction.reimbursedAmount` and
 * `reimbursedAmountsSql`), so every total that is net of reimbursements is net of these too, and
 * `category-lines.ts` shares out what is left over the household's own lines.
 *
 * Two things are taken off, both positive and in the transaction's settlement currency:
 *
 * - **Shares of people outside the household.** A shared expense is split by person
 *   (`TransactionSplit.expenseGroupMemberKey`). A line of a member with no `appuser_key` is money
 *   the household is owed, not spending, so the transaction counts that much less; the category
 *   lines leave the line out ({@link outsideShareLineSql}). A line of a member of the household
 *   counts as usual. A 60 dinner shared by three, one of them you, counts 20.
 * - **Linked settlements.** A friend paying back 20 into the household's account is not income,
 *   and the household paying a friend back is not spending: a settlement linked to the
 *   transaction takes its applied amount off. This amount is also what changes the group's
 *   balances. All links backed by one transaction share its current amount in proportion to
 *   the saved links, including across groups.
 *
 * The service keeps a transaction in one of these roles at a time (shared expense, settlement,
 * reimbursement), so nothing is taken off twice; the totals' `max(|amount| - taken off, 0)` floor
 * holds even if it were.
 */

/**
 * SQL: the split line aliased `line` is live. A share only is while its group stands: one left in a
 * deleted group reads as not there, so its transaction is whole again.
 */
export function liveSplitLineSql(line: string): string {
  return `(${line}.deleted_at is null and (${line}.expense_group_member_key is null or exists (select 1 from "expense_group_member" line_member
    join "expense_group" line_group on line_group.expense_group_key = line_member.expense_group_key
    where line_member.expense_group_member_key = ${line}.expense_group_member_key and line_group.deleted_at is null)))`;
}

/** SQL: the settlement aliased `settlement` is live: not removed, and its group stands. */
export function liveGroupSettlementSql(settlement: string): string {
  return `(${settlement}.deleted_at is null and exists (select 1 from "expense_group" settlement_group
    where settlement_group.expense_group_key = ${settlement}.expense_group_key and settlement_group.deleted_at is null))`;
}

/** SQL: the split line aliased `line` is the share of someone outside the household. */
export function outsideShareLineSql(line: string): string {
  return `(${line}.expense_group_member_key is not null and exists (select 1 from "expense_group_member" share_member
    where share_member.expense_group_member_key = ${line}.expense_group_member_key and share_member.appuser_key is null))`;
}

/** Applied offsets for all links on the transactions included by the caller's SQL filter. */
export function appliedGroupSettlementsSql(filter: string): string {
  const amount = fundedSettlementAmountSql('settled');
  const allowance = proportionalAllowanceSql('saved.amount', 'saved.capacity', 'saved.total', 'saved.through');
  return `select saved.expense_group_settlement_key, saved.transaction_key, ${allowance} as amount
    from (select link.expense_group_settlement_key, link.transaction_key, link.amount, abs(${amount}) as capacity,
      sum(link.amount) over (partition by link.transaction_key) as total,
      sum(link.amount) over (partition by link.transaction_key order by link.expense_group_settlement_key) as through
      from "expense_group_settlement" link
      join "transaction" settled on settled.transaction_key = link.transaction_key and settled.tenant_key = link.tenant_key
      join "expense_group_member" payer on payer.expense_group_member_key = link.from_member_key
      join "expense_group_member" recipient on recipient.expense_group_member_key = link.to_member_key
      where (${filter}) and ${liveGroupSettlementSql('link')} and settled.deleted_at is null
        and settled.settlement_currency_key = link.currency_key
        and settled.transfer_counterpart_key is null and ${notTransferSql('settled')} and ${notExpiredTransactionSql('settled')}
        and ((payer.appuser_key is null and recipient.appuser_key is not null and ${amount} > 0)
          or (payer.appuser_key is not null and recipient.appuser_key is null and ${amount} < 0))) saved`;
}

/**
 * SQL: what expense groups take off the transaction whose key is `transactionKeySql`, positive, in
 * its settlement currency; 0 when nothing.
 */
export function groupTakenOffOfSql(transactionKeySql: string): string {
  return `(coalesce((select sum(abs(outside_line.amount)) from "transaction_split" outside_line
      where outside_line.transaction_key = ${transactionKeySql} and ${liveSplitLineSql('outside_line')} and ${outsideShareLineSql('outside_line')}), 0)
    + coalesce((select sum(applied.amount) from (${appliedGroupSettlementsSql(`link.transaction_key = ${transactionKeySql}`)}) applied), 0))`;
}

/**
 * The household's group amounts as rows of `transaction_key` and `amount` (positive, in the
 * transaction's settlement currency), several per transaction possibly: for `union all` into a
 * per-transaction sum. `tenantKey` is inlined, validated as an integer.
 */
export function groupTakenOffRowsSql(tenantKey: number): string {
  if (!Number.isSafeInteger(tenantKey)) throw new TypeError('tenantKey must be an integer');
  return `select outside_line.transaction_key, abs(outside_line.amount) as amount
      from "transaction_split" outside_line
      where outside_line.tenant_key = ${tenantKey} and ${liveSplitLineSql('outside_line')} and ${outsideShareLineSql('outside_line')}
      union all
      select applied.transaction_key, applied.amount
      from (${appliedGroupSettlementsSql(`link.tenant_key = ${tenantKey}`)}) applied`;
}
