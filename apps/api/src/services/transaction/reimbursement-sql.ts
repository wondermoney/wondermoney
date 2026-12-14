import { groupTakenOffOfSql, groupTakenOffRowsSql } from '@service/expense-group/expense-group-sql';

import { accountAudienceSql } from '../account/account-visibility-sql';

import { notExpiredTransactionSql } from './transaction-status';
import { notTransferSql } from './transaction-type-sql';

/**
 * The SQL side of reimbursement links (`TransactionReimbursement`): which links count, and how
 * much of a transaction they take off spending or income. The arithmetic itself is applied by
 * `category-lines.ts` (and its SQL twin there), so every total by category reads it in one place.
 *
 * Kept free of entity and service imports: `Transaction.reimbursedAmount` (a lazy formula) is
 * built from {@link reimbursedAmountOfSql}.
 *
 * ## Which links count
 *
 * A link counts while it is live and both of its transactions are live (not deleted, not EXPIRED)
 * on live accounts, settled in the same currency, and seen by the same members: both on shared
 * accounts, or both on private accounts seen by exactly the same people (owner and shares,
 * `accountAudienceSql`). Linking checks all of this; reading
 * checks it again, so a link whose side was deleted, expired or moved behind a private account
 * afterwards stops counting on both sides at once. Both transactions must still have their
 * original directions and neither can be a transfer.
 *
 * A smaller settlement apportions that side's capacity across its counting links in proportion
 * to their saved amounts. Each link applies the smaller of its two allowances to both sides.
 * The allowances are computed in four-decimal units, with the cumulative share assigning the
 * rounding remainder in link order. This uses all the capacity of a single constrained side
 * without moving saved allocations or exceeding a limit on either side.
 *
 * ## Expense groups
 *
 * The "reimbursed amount" these helpers hand to the totals also holds what expense groups take off
 * a transaction (`expense-group/expense-group-sql.ts`): the shares of people outside the household
 * and the settlements linked to it. Totals read both as one amount, so they stay in step.
 */

/** The filter is SQL supplied by a caller, with the reimbursement table aliased as `link`. */
function countingLinksSql(filter: string): string {
  const expense = '-coalesce(link_expense.edited_settlement_amount, link_expense.settlement_amount, 0)';
  const refund = 'coalesce(link_refund.edited_settlement_amount, link_refund.settlement_amount, 0)';
  return `select link.transaction_reimbursement_key, link.expense_transaction_key, link.reimbursement_transaction_key, link.amount,
    ${expense} as expense_capacity, ${refund} as refund_capacity
    from "transaction_reimbursement" link
    join "transaction" link_expense on link_expense.transaction_key = link.expense_transaction_key
    join "account" link_expense_account on link_expense_account.account_key = link_expense.account_key
    join "transaction" link_refund on link_refund.transaction_key = link.reimbursement_transaction_key
    join "account" link_refund_account on link_refund_account.account_key = link_refund.account_key
    where (${filter}) and link.deleted_at is null
      and link_expense.deleted_at is null and link_refund.deleted_at is null
      and link_expense_account.deleted_at is null and link_refund_account.deleted_at is null
      and link_expense.tenant_key = link.tenant_key and link_refund.tenant_key = link.tenant_key
      and link_expense.settlement_currency_key = link_refund.settlement_currency_key
      and ${accountAudienceSql('link_expense_account')} = ${accountAudienceSql('link_refund_account')}
      and ${notExpiredTransactionSql('link_expense')} and ${notExpiredTransactionSql('link_refund')}
      and link_expense.transfer_counterpart_key is null and link_refund.transfer_counterpart_key is null
      and ${notTransferSql('link_expense')} and ${notTransferSql('link_refund')}
      and ${expense} > 0 and ${refund} > 0`;
}

const TRANSACTION_COLUMN = { expense: 'expense_transaction_key', refund: 'reimbursement_transaction_key' } as const;
type Side = keyof typeof TRANSACTION_COLUMN;

function allowanceSql(side: Side): string {
  const { capacity, through, total } = {
    capacity: `saved.${side}_capacity`,
    through: `saved.${side}_through`,
    total: `saved.${side}_total`,
  };
  // Integer division gives the exact cumulative share in units of 0.0001. Differencing
  // adjacent shares assigns the remainder without exceeding the side's settlement amount.
  return `case when ${capacity} >= ${total} then saved.amount
    else (div(${through} * ${capacity} * 10000, ${total})
      - div((${through} - saved.amount) * ${capacity} * 10000, ${total})) * 0.0001 end`;
}

function appliedAmountsSql(savedAllocationsSql: string): string {
  return `select saved.transaction_reimbursement_key, saved.expense_transaction_key, saved.reimbursement_transaction_key,
    least(${allowanceSql('expense')}, ${allowanceSql('refund')}) as applied_amount
    from (${savedAllocationsSql}) saved`;
}

/** Applied amounts for selected links, with their two allowances computed from indexed siblings. */
export function appliedReimbursementLinksForSql(filter: string): string {
  const totals = (side: Side) => {
    const column = TRANSACTION_COLUMN[side];
    return `select sum(sibling.amount) as ${side}_total,
      sum(sibling.amount) filter (where sibling.transaction_reimbursement_key <= target.transaction_reimbursement_key) as ${side}_through
      from (${countingLinksSql(`link.${column} = target.${column}`)}) sibling`;
  };
  return appliedAmountsSql(`select target.*, expense_totals.*, refund_totals.*
    from (${countingLinksSql(filter)}) target
    cross join lateral (${totals('expense')}) expense_totals
    cross join lateral (${totals('refund')}) refund_totals`);
}

/**
 * SQL: the reimbursed amount of the transaction whose key is `transactionKeySql`, as a positive
 * amount in its settlement currency: what the counting links on it add up to, on either side
 * (a transaction is an expense or a reimbursement by its sign), plus what expense groups take off
 * it (see "Expense groups" above). 0 when it has none.
 */
export function reimbursedAmountOfSql(transactionKeySql: string): string {
  const links = appliedReimbursementLinksForSql(`link.expense_transaction_key = ${transactionKeySql} or link.reimbursement_transaction_key = ${transactionKeySql}`);
  return `(coalesce((select sum(applied.applied_amount) from (${links}) applied), 0) + ${groupTakenOffOfSql(transactionKeySql)})`;
}

/**
 * The household's reimbursed amounts as a derived table with columns `transaction_key` and
 * `reimbursed_amount` (positive, in the transaction's settlement currency), one row per
 * transaction with a counting link or an amount expense groups take off. For joining in totals
 * that read many rows at once. `tenantKey` is inlined, validated as an integer.
 */
export function reimbursedAmountsSql(tenantKey: number): string {
  if (!Number.isSafeInteger(tenantKey)) throw new TypeError('tenantKey must be an integer');
  const totals = (side: Side) => {
    const partition = `partition by eligible.${TRANSACTION_COLUMN[side]}`;
    return `sum(eligible.amount) over (${partition}) as ${side}_total,
      sum(eligible.amount) over (${partition} order by eligible.transaction_reimbursement_key) as ${side}_through`;
  };
  const links = appliedAmountsSql(`select eligible.*, ${totals('expense')}, ${totals('refund')}
    from (${countingLinksSql(`link.tenant_key = ${tenantKey}`)}) eligible`);
  return `(select side.transaction_key, sum(side.amount) as reimbursed_amount from (
      select endpoint.transaction_key, applied.applied_amount as amount
      from (${links}) applied
      cross join lateral (values (applied.expense_transaction_key), (applied.reimbursement_transaction_key)) endpoint(transaction_key)
      union all
      ${groupTakenOffRowsSql(tenantKey)}
    ) side group by side.transaction_key)`;
}

/**
 * SQL: `amountSql` (the transaction aliased `alias`, in whatever currency the caller totals in)
 * net of its reimbursed amount `reimbursedSql`: scaled by `max(|settlement| - reimbursed, 0) /
 * |settlement|` and rounded half away from zero to 4 decimals, like `netOfReimbursements` in
 * `category-lines.ts`. In the settlement currency this is exactly the amount less the reimbursed
 * amount; in another one it follows the transaction's own conversion. Unchanged when nothing is
 * reimbursed; null when the amount is.
 */
export function netOfReimbursementsSql(alias: string, amountSql: string, reimbursedSql: string): string {
  const settlement = `coalesce(${alias}.edited_settlement_amount, ${alias}.settlement_amount)`;
  return `(case when coalesce(${reimbursedSql}, 0) = 0 or coalesce(${settlement}, 0) = 0 then ${amountSql}
    else round(${amountSql} * greatest(abs(${settlement}) - coalesce(${reimbursedSql}, 0), 0) / abs(${settlement}), 4) end)`;
}
