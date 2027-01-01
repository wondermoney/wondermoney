import type { Query, QueryClient, QueryKey } from '@tanstack/react-query'

import { isAvailableToAssignQueryForEpoch, isGoalProgressQueryForEpoch } from '@/features/goals/query-keys'
import { isInsightsQueryForEpoch } from '@/features/insights/query-keys'
import { isManualAssetQueryOfEpoch } from '@/features/manual-assets/query-keys'
import { isTagFilteredReportQueryForEpoch } from '@/features/reports/query-keys'

/**
 * What changed about one or many transactions. Name every write to a transaction with one of
 * these and `refreshAfterTransactionChange` refreshes the screens it can move, and no others.
 */
export type TransactionChange =
  /** Only marked as reviewed. */
  | 'reviewed'
  /** A note, or the name of someone it is shared with: what a row shows, not what it counts. */
  | 'labels'
  /** Tags: what a row shows, and what a report filtered by tag counts. */
  | 'tags'
  /** What the row is called. Bills, installment plans and repayments are found by it. */
  | 'description'
  /** Money moved to another category. The API pairs transfers again after it, so a type can change too. */
  | 'category'
  /** Marked as a transfer, or back. */
  | 'type'
  /** Split over categories, or put together again. The API pairs transfers again after it, as after a category. */
  | 'split'
  /** Linked to the refund or the expense it belongs to, or unlinked. */
  | 'reimbursement'
  /** "Spent by": the money moved between members. */
  | 'attribution'
  /** Hidden or shown again. The booked balance still counts the row; the available one leaves out a hidden pending row. */
  | 'visibility'
  /** Shared in an expense group, or the money behind a settlement, or no longer. */
  | 'group-share'
  /** Linked to a loan as a repayment, the link edited, or removed. */
  | 'loan-repayment'
  /**
   * Entries count, or no longer count, in the bank's balance: a person said so, or their bank was
   * disconnected. They join or leave the running balances; what the account holds today stays.
   */
  | 'bank-balance'
  /** Rows added or imported, or an account's rows rebuilt. */
  | 'added'
  /** Rows deleted, or an amount or a date changed. */
  | 'money'
  /** An account deleted, and its rows with it. The merchants used on no other account leave the merchant lists. */
  | 'account-deleted'
  /** Their account became a joint one or stopped, so its money moved between a member and Shared. */
  | 'account-owner'
  /** An account was split between members, or no longer: each one's net worth counts their part. */
  | 'account-split'

type Affects = (queryKey: QueryKey, epochId: number) => boolean

/** The rows themselves: every list, the review count, attachments and refund links. */
const rows: Affects = (key, epochId) => key[0] === 'transactions' && key[1] === epochId

/** Reports of spending and income by category, month or budget. */
const SPENDING_REPORTS: ReadonlySet<unknown> = new Set(['cashflow', 'spending-by-category', 'month-comparison', 'sankey', 'budget-vs-actual', 'spending-vs-normal'])
/** Budget reads that hold no spending: their names and their accounts. */
const BUDGET_SETTINGS: ReadonlySet<unknown> = new Set(['inventory', 'accounts'])

/** What was spent and earned: Home's cash flow and categories, the budgets with what their categories still hold, and the reports. */
const spending: Affects = (key, epochId) => (
  (key[0] === 'account-insights' && key[1] === epochId && (key[2] === 'cashflow' || key[2] === 'category-spending'))
  || (key[0] === 'budgets' && key[2] === epochId && !BUDGET_SETTINGS.has(key[1]))
  || (key[0] === 'reports' && key[1] === epochId && SPENDING_REPORTS.has(key[2]))
  || isAvailableToAssignQueryForEpoch(key, epochId)
)

/** The reports counted for some tags only. */
const taggedReports: Affects = isTagFilteredReportQueryForEpoch

/** Home's insights compare the household's spending, whoever spent it. */
const insights: Affects = isInsightsQueryForEpoch

/** Money in and out of the accounts, whatever it was for, and the card statements that add it up. */
const flows: Affects = (key, epochId) => (
  (key[0] === 'account-insights' && key[1] === epochId && (key[2] === 'metrics' || (key[2] === 'account' && key[4] === 'metrics')))
  || (key[0] === 'account' && key[1] === epochId && (key[2] === 'credit-card-summaries' || key[3] === 'credit-card-statements' || key[3] === 'credit-card-statement'))
)

/** One card statement with its rows. */
const statementRows: Affects = (key, epochId) => key[0] === 'account' && key[1] === epochId && key[3] === 'credit-card-statement'

/** The bills a payment settles, and the account and budget forecasts built on them. */
const bills: Affects = (key, epochId) => (
  (key[0] === 'recurring' && key[1] === epochId)
  || (key[0] === 'account' && key[1] === epochId && key[3] === 'forecast')
  || (key[0] === 'budgets' && key[1] === 'forecast' && key[2] === epochId)
)

/** Net worth over time. It has a point on every day with a visible row. */
const netWorthHistory: Affects = (key, epochId) => (
  (key[0] === 'net-worth' && key[1] === epochId && key[2] === 'history')
  || (key[0] === 'reports' && key[1] === epochId && key[2] === 'net-worth-history')
)

/** Net worth today and over time. */
const netWorth: Affects = (key, epochId) => (key[0] === 'net-worth' && key[1] === epochId) || netWorthHistory(key, epochId)

/** The accounts with their balances and charts. */
const accounts: Affects = (key, epochId) => (key[0] === 'accounts' || key[0] === 'account' || key[0] === 'account-insights') && key[1] === epochId

/** The accounts list and each account, with the available balance. */
const availableBalances: Affects = (key, epochId) => (key[0] === 'accounts' || (key[0] === 'account' && key.length === 3)) && key[1] === epochId

/** Each account by itself, whose expected balance names the entries it counts. */
const accountDetails: Affects = (key, epochId) => key[0] === 'account' && key[1] === epochId && key.length === 3

/** The balance charts, which follow the running balances. */
const balanceCharts: Affects = (key, epochId) => key[0] === 'account-insights' && key[1] === epochId && (key[2] === 'balance-series' || key[4] === 'balance-series')

/** The goals the account balances fund. */
const goals: Affects = isGoalProgressQueryForEpoch

/** A card's installment plans, and the plans suggested from the descriptions of its visible rows. */
const installments: Affects = (key, epochId) => key[0] === 'installment-plans' && key[1] === epochId

/** The rows offered to link: to a loan as a repayment, or to a group as a settlement. */
const linkChoices: Affects = (key, epochId) => (
  (key[0] === 'loans' && key[1] === 'repayment-candidates' && key[2] === epochId)
  || (key[0] === 'expense-groups' && key[1] === epochId && key[5] === 'suggestions')
)

/** The loans with their repayments. */
const loans: Affects = (key, epochId) => key[0] === 'loans' && key[2] === epochId

/** The assets a loan is secured against: their equity follows what is still owed. */
const securedAssets: Affects = (key, epochId) => isManualAssetQueryOfEpoch(epochId)({ queryKey: key })

/** Who owes whom in the expense groups. */
const groups: Affects = (key, epochId) => key[0] === 'expense-groups' && key[1] === epochId

/** The merchants to pick on a new transaction, and to filter the reports by. */
const merchants: Affects = (key, epochId) => (key[0] === 'transaction-create' || key[0] === 'reports') && key[1] === epochId && key[2] === 'merchants'

// `accounts` holds the card statements and the forecasts too.
const added = [rows, spending, insights, bills, accounts, goals, installments, netWorth, linkChoices]
const money = [...added, loans, securedAssets, groups]
const retyped = [rows, spending, insights, bills, linkChoices, groups]

const AFFECTED: Readonly<Record<TransactionChange, readonly Affects[]>> = {
  reviewed: [rows],
  labels: [rows],
  tags: [rows, taggedReports],
  description: [rows, accountDetails, statementRows, bills, installments, loans, groups],
  category: retyped,
  type: retyped,
  split: [rows, spending, insights, bills, linkChoices],
  reimbursement: [rows, spending, insights, linkChoices],
  attribution: [rows, spending],
  visibility: [rows, spending, insights, flows, availableBalances, netWorthHistory, installments, linkChoices],
  'group-share': [rows, spending, insights, linkChoices, groups],
  'loan-repayment': [rows, spending, insights, netWorth, loans, securedAssets, linkChoices],
  'bank-balance': [rows, accountDetails, balanceCharts, netWorthHistory],
  added,
  money,
  'account-deleted': [...money, merchants],
  'account-owner': [rows, spending, accounts, netWorth],
  'account-split': [availableBalances, netWorth],
}

/**
 * Refreshes what `changes` made out of date, each query once: a screen in view reads again now,
 * any other when it is next opened. Call it once the write is committed. It does not wait for the
 * reads, so a form can close at once.
 */
export function refreshAfterTransactionChange(queryClient: QueryClient, epochId: number, ...changes: readonly TransactionChange[]): void {
  const outOfDate = ({ queryKey }: Query) => changes.some((change) => AFFECTED[change].some((affects) => affects(queryKey, epochId)))
  // React Query lets a first load run on, and its answer, read before the write, would count as current.
  void queryClient.cancelQueries({ predicate: (query) => query.state.data === undefined && outOfDate(query) })
  void queryClient.invalidateQueries({ predicate: outOfDate })
}
