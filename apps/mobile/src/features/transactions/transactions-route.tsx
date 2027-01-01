import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { mapCategories } from '@/features/categories/categories-view-model'
import { useCategories } from '@/features/categories/use-categories'
import { effectiveMemberFilter, type AccountAttributionDto, type SpentByValue } from '@/features/household/member-attribution'
import { useHouseholdJoins } from '@/features/household/household-joins'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { useAiHiddenPreference } from '@/features/preferences/use-ai-hidden'
import { RuleApplyOffer } from '@/features/rules/rule-apply-offer'
import { RuleEditorSheet } from '@/features/rules/rule-editor-sheet'
import { RuleSuggestionPrompt } from '@/features/rules/rule-suggestion-prompt'
import type { RuleDto, RuleSuggestionDto } from '@/features/rules/rules-contract'
import { seedRuleFromSuggestion, seedRuleFromTransaction, type RuleEditorForm } from '@/features/rules/rules-view-model'
import { effectiveTagFilter, toTagsState, useCreateTagForPicker, useSetTransactionTags, useTags } from '@/features/tags/use-tags'
import { ApiError, isUnsentWrite } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { useConfirmedFeature } from '@/lib/server/use-instance'
import { canWriteAccount, readOnlyAccountKeys } from '@/features/accounts/account-access'
import { parseAccountId } from '@/features/accounts/accounts-contract'
import { useAccounts } from '@/features/accounts/use-accounts'
import { useOpeningBalance } from '@/features/accounts/use-opening-balance'
import { FundFromGoalScreen } from '@/features/goals/fund-from-goal-screen'
import { SplitWithGroupScreen } from '@/features/expense-groups/split-with-group-screen'
import { useGroupAccess } from '@/features/expense-groups/use-group-access'
import { useTranslation } from 'react-i18next'

import { PairedEntryUndecided } from './paired-entry-choice'
import { classifyReimbursementFailure } from './reimbursements-view-model'
import { TransactionMatchScreen } from './transaction-match-screen'
import { TransactionReimbursementScreen } from './transaction-reimbursement-screen'
import { transactionFilterParams, transferPreviewEndpoint, type TransactionFilters, type TransactionSplitLineRequest, type TransferEditDraft } from './transactions-contract'
import { firstParam, focusParam, initialFilters, reportSource, REVIEW_FILTERS, transactionHref, type TransactionsRouteParams } from './transactions-link'
import type { TransactionsReportSource } from './transactions-report-panel'
import { type BulkDeleteOutcome, type BulkScope, type DeleteOneResult, type EditAmountResult, TransactionsScreen, type ReviewResult, type TransactionsFreshness, type TransactionsViewState, type TransferEditResult, type UnlinkReimbursementResult } from './transactions-screen'
import { mapTransactions, type TransactionViewModel } from './transactions-view-model'
import { hasRealTransaction } from './real-transactions'
import { transferRefusalOf } from './transfer-refusal'
import { useAnswerBankWait } from './use-answer-bank-wait'
import { useEditTransactionAmount } from './use-edit-transaction-amount'
import { useEditTransactionAttribution } from './use-edit-transaction-attribution'
import { useEditTransactionTransfer } from './use-edit-transaction-transfer'
import { skippedBankSyncedIds, useDeleteTransactions } from './use-delete-transactions'
import { useTransferAmount } from './use-transfer-amount'
import { useReturnVisit } from '@/features/net-worth/return-visit-provider'
import { useTransactionGone } from './use-transaction-gone'
import { useTransactionBulkActions, type TransactionBulkAction, type TransactionBulkSelection } from './use-mark-reviewed'
import { usePairedEntryQuestion } from './use-paired-entry-question'
import { useUnlinkReimbursement } from './use-transaction-reimbursements'
import { useRemoveTransactionSplits, useSetTransactionSplits } from './use-transaction-splits'
import { useTransactionTypeNames } from './use-transaction-types'
import { useTransactions } from './use-transactions'
import { useTransactionsLead } from './use-transactions-lead'
import { useTransferDestinations } from './use-transfer-destinations'

/** One row, hidden ones included, with no date or filter: whether there is any transaction at all. */
const ANY_TRANSACTION: TransactionFilters = { includeHidden: true, limit: 1 }

/** Whether two filters ask the server for the same rows. */
const sameFilters = (left: TransactionFilters, right: TransactionFilters) => (
  JSON.stringify(transactionFilterParams(left)) === JSON.stringify(transactionFilterParams(right))
)

function classifyResult(error: unknown, blockAccess: (state: 'mfa-required') => void): ReviewResult {
  if (!(error instanceof ApiError)) return 'error'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'account-read-only') return 'account-read-only'
  if (error.code === 'cancelled') return 'cancelled'
  if (isUnsentWrite(error)) return 'error'
  if (error.code === 'network') return 'network'
  if (error.code === 'mfa-required') { blockAccess('mfa-required'); return 'mfa' }
  // Nothing was changed: transfers are being matched.
  if (error.code === 'http' && error.serverCode === 'transfer_matching_busy') return 'busy'
  // The transaction is shared in an expense group, whose shares are its split.
  if (error.code === 'http' && error.serverCode === 'transfer_match_review') return 'ambiguous'
  if (error.code === 'http' && error.serverCode === 'transaction_in_expense_group') return 'in-group'
  // The bank changed its date since the row was loaded, or it is still yesterday for the server.
  if (error.code === 'http' && error.serverCode === 'transaction_date_too_far') return 'date-too-far'
  if (error.code === 'http' && error.serverCode === 'transaction_date_in_future') return 'date-in-future'
  // It was matched, or its account lost its bank, since the row was loaded.
  if (error.code === 'http' && error.serverCode === 'transaction_not_waiting') return 'not-waiting'
  return transferRefusalOf(error) ?? 'error'
}

/** Why an edit of one transaction was refused, where trying again cannot help. */
function classifyEdit(error: unknown, blockAccess: (state: 'mfa-required') => void): EditAmountResult {
  if (error instanceof ApiError && error.code === 'http') {
    switch (error.serverCode) {
      case 'transaction_amount_above_original':
        if (error.max !== undefined && error.currency !== undefined) return { max: error.max, currency: error.currency }
        break
      case 'transaction_has_loan_repayment': return 'loan-repayment'
      case 'transaction_linked_in_own_currency': return 'linked'
      // Converted to its account's currency, matched with the bank's, or deleted since the row was loaded.
      case 'transaction_currency_mismatch':
      case 'transaction_date_not_editable':
      case 'not_found': return 'changed'
    }
  }
  return classifyResult(error, blockAccess)
}

/** Why a split was not saved: the row was given another amount, or linked to a loan, since it was loaded. */
function classifySplit(error: unknown, blockAccess: (state: 'mfa-required') => void): ReviewResult {
  const code = error instanceof ApiError && error.code === 'http' ? error.serverCode : undefined
  if (code === 'split_invalid') return 'split-invalid'
  if (code === 'transaction_has_loan_repayment') return 'split-loan-repayment'
  return classifyResult(error, blockAccess)
}

export function TransactionsRoute({ perAccount = false }: { perAccount?: boolean }) {
  const params = useLocalSearchParams<TransactionsRouteParams>()
  const accountId = perAccount ? parseAccountId(params.accountId) : null
  // Home's "Review now" opens the ledger already narrowed to the review inbox, with no date
  // range: an unreviewed row from last year must not be hidden by the list's 60-day default.
  const reviewOnly = !perAccount && firstParam(params.filter) === 'unreviewed'
  // Web opens both ledgers on the last 60 days (`subDays(new Date(), 60)`).
  // A report's figure opens the ledger on exactly the rows it counted.
  const [openedFrom] = useState(() => perAccount || reviewOnly ? null : reportSource(params))
  const [filters, setFilters] = useState<TransactionFilters>(() => openedFrom?.filters ?? initialFilters(params, reviewOnly))
  const members = useHouseholdMembers()
  // The member filter applies to the all-accounts ledger only, and never names someone who left.
  const memberFilter = perAccount ? null : effectiveMemberFilter(filters.memberKeys?.[0] ?? null, members)
  const tagsQuery = useTags()
  // Nor a tag that was deleted: it would match nothing, with no row to untick.
  const knownTags = tagsQuery.isSuccess ? tagsQuery.data?.tags : undefined
  const requestFilters = useMemo<TransactionFilters>(() => ({
    ...filters,
    memberKeys: memberFilter === null ? undefined : [memberFilter],
    tagIds: effectiveTagFilter(filters.tagIds, knownTags),
  }), [filters, knownTags, memberFilter])
  const query = useTransactions(requestFilters, perAccount ? accountId : null)
  // Whether the ledger holds any transaction at all, whatever its filters and dates: an empty list
  // is then a filter matching nothing, not a ledger with nothing recorded (web's first-run check).
  const anyQuery = useTransactions(ANY_TRANSACTION, perAccount ? accountId : null)
  // A failed answer counts as some, as on web: a filter matching nothing never reads as an empty ledger.
  const hasAnyTransactions = anyQuery.data ? hasRealTransaction(anyQuery.data.transactions) : anyQuery.isError ? true : undefined
  const accountsQuery = useAccounts()
  const typeNames = useTransactionTypeNames()
  const accountChoices = useMemo(() => (accountsQuery.data?.accounts ?? []).map((account) => ({ id: account.accountKey, name: account.accountName ?? null })), [accountsQuery.data])
  const accountAttributions = useMemo(() => new Map<number, AccountAttributionDto>((accountsQuery.data?.accounts ?? []).flatMap((account) => (
    account.attribution ? [[account.accountKey, account.attribution] as const] : []
  ))), [accountsQuery.data])
  const lead = useTransactionsLead({ fromDate: filters.fromDate, timeZone: filters.timeZone, toDate: filters.toDate }, !perAccount)
  const categoriesQuery = useCategories()
  const mutation = useTransactionBulkActions()
  const transferAmount = useTransferAmount(query.data?.transactions)
  const deletion = useDeleteTransactions(transferAmount)
  const pairedEntryQuestion = usePairedEntryQuestion()
  const amountMutation = useEditTransactionAmount(pairedEntryQuestion.ask)
  const guard = useDiscardGuard({ busy: amountMutation.isPending })
  const [keptRowId, setKeptRowId] = useState<number | null>(null)
  const keptRow = useTransactionGone(keptRowId)
  const household = useHouseholdJoins()
  const saveOpeningBalance = useOpeningBalance()
  const bankWaitMutation = useAnswerBankWait()
  const transferMutation = useEditTransactionTransfer(transferAmount)
  const attributionMutation = useEditTransactionAttribution()
  const setSplits = useSetTransactionSplits()
  const removeSplits = useRemoveTransactionSplits()
  const unlinkReimbursement = useUnlinkReimbursement()
  const [reimburseId, setReimburseId] = useState<number | null>(null)
  const [fundId, setFundId] = useState<number | null>(null)
  // The row itself, not its key: once matched or kept it can leave the list while the screen closes.
  const [matchRow, setMatchRow] = useState<TransactionViewModel | null>(null)
  const [groupShareId, setGroupShareId] = useState<number | null>(null)
  const groupAccess = useGroupAccess()
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  const [focusTransactionId] = useState(() => focusParam(params))
  const transferDestinations = useTransferDestinations(accountsQuery.data?.accounts)
  const tagsMutation = useSetTransactionTags()
  const createTag = useCreateTagForPicker()
  const { blockAccess, runtime } = useProductRuntime()
  const aiHidden = useAiHiddenPreference()
  // A statement upload needs the server's file storage; without it no import is offered.
  const importAvailable = useConfirmedFeature((features) => features.fileStorage)
  // Reading a receipt needs a vision model on the server.
  const scanAvailable = useConfirmedFeature((features) => features.ai.ocr)
  const { t, i18n } = useTranslation()
  const router = useRouter()
  // "Create rule" from a row: the pre-filled form, then the saved rule's apply offer.
  const [ruleSeed, setRuleSeedState] = useState<RuleEditorForm | null>(null)
  /** The open editor as it is now, for a save that ends after its own editor was closed. */
  const openRuleSeed = useRef<RuleEditorForm | null>(null)
  const setRuleSeed = (seed: RuleEditorForm | null) => { openRuleSeed.current = seed; setRuleSeedState(seed) }
  const [savedRule, setSavedRule] = useState<RuleDto | null>(null)
  // A recategorization that repeats a pattern offers a rule; "Create rule" opens the editor seeded with it.
  const [ruleSuggestion, setRuleSuggestion] = useState<RuleSuggestionDto | null>(null)
  let state: TransactionsViewState
  if (query.isInvalidAccountId) state = { status: 'invalid-account' }
  else if (query.isAccessTransition) state = { status: 'access-transition' }
  // An empty list waits for the answer, so it does not flash "nothing recorded yet".
  else if (query.isLoading || (query.data?.transactions.length === 0 && anyQuery.isLoading)) state = { status: 'loading' }
  else if (query.data) state = { status: query.isRefreshFailure ? 'refresh-error' : 'loaded', transactions: mapTransactions(query.data), refreshing: query.isRefreshing }
  else if (query.isNotFound) state = { status: 'not-found' }
  else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }

  // Only a single-account list names its account. The all-accounts list used to
  // take the first row's account and label the whole ledger with it.
  const accountName = perAccount && accountId !== null
    ? accountsQuery.data?.accounts.find((account) => account.accountKey === accountId)?.accountName
      ?? ('transactions' in state ? state.transactions.find((row) => row.accountId === accountId)?.accountName : null)
      ?? null
    : null

  const accounts = accountsQuery.data?.accounts ?? []
  // Web's AccountsFreshness: the weakest link among the accounts that sync —
  // the oldest refresh, since one stale account means the list is missing its days.
  const refreshed = accounts.map((account) => account.refreshedAt).filter((value): value is string => Boolean(value) && Number.isFinite(Date.parse(value as string)))
  const freshness: TransactionsFreshness = refreshed.length === 0 ? null : { kind: 'updated', at: refreshed.reduce((oldest, value) => Date.parse(value) < Date.parse(oldest) ? value : oldest) }
  // Rows of an account the caller can only view (#95) offer no change; nor does a ledger whose
  // accounts all are, which has nowhere to add or import a transaction.
  const readOnlyAccountIds = readOnlyAccountKeys(accounts)
  const canAddTransactions = perAccount
    ? canWriteAccount(accounts.find((account) => account.accountKey === accountId))
    : accounts.length === 0 || accounts.some(canWriteAccount)

  const returning = useReturnVisit()
  const visit = returning?.visit
  useEffect(() => {
    if (!reviewOnly || !visit) return
    if (filters !== REVIEW_FILTERS || !members.roleConfirmed) visit.cancelWeekly()
    else visit.checkWeeklyRole(members.viewerRole)
  }, [visit, reviewOnly, filters, members.roleConfirmed, members.viewerRole])
  const runAction = async (action: TransactionBulkAction): Promise<ReviewResult> => {
    try {
      const weeklySaved = action.type === 'review' && reviewOnly && filters === REVIEW_FILTERS ? visit?.beginWeeklySave() : undefined
      const outcome = await mutation.mutateAsync(action)
      weeklySaved?.()
      if (action.type === 'review' && reviewOnly && filters.needsReview) returning?.visit.complete()
      if (action.type === 'category' && outcome.ruleSuggestion) setRuleSuggestion(outcome.ruleSuggestion)
      return 'success'
    } catch (error) {
      return classifyResult(error, blockAccess)
    }
  }

  // "Every matching row" is the list's own server filters, and on one account's ledger that account.
  const selectionOf = (scope: BulkScope): TransactionBulkSelection => (scope === 'matching' ? { filter: requestFilters, accountId: perAccount ? accountId : null } : { transactionIds: scope })

  const runBulkDelete = async (scope: BulkScope): Promise<BulkDeleteOutcome> => {
    try {
      const outcome = await deletion.bulk.mutateAsync(selectionOf(scope))
      return { result: 'success', deletedCount: outcome.deletedTransactionIds.length, skippedIds: skippedBankSyncedIds(outcome) }
    } catch (error) {
      if (error instanceof PairedEntryUndecided) return { result: 'dismissed' }
      return { result: classifyResult(error, blockAccess) }
    }
  }

  const runDeleteOne = async (transactionId: number): Promise<DeleteOneResult> => {
    try {
      await deletion.single.mutateAsync(transactionId)
      return 'success'
    } catch (error) {
      if (error instanceof PairedEntryUndecided) return 'dismissed'
      // 409: the bank sent the row, so it can be hidden but not deleted. Any other reason names itself.
      if (error instanceof ApiError && error.code === 'http' && error.status === 409 && error.serverCode !== 'transfer_matching_busy') return 'bank-synced'
      return classifyResult(error, blockAccess)
    }
  }

  const runAmountEdit = async (transactionId: number, updatedAmount: string | undefined, description?: string, transactionDate?: string | null, settlementCurrency?: string): Promise<EditAmountResult> => {
    try {
      await amountMutation.mutateAsync({ transactionId, updatedAmount, description, ...(transactionDate === undefined ? {} : { transactionDate }), ...(settlementCurrency === undefined ? {} : { settlementCurrency }) })
      return 'success'
    } catch (error) {
      if (error instanceof PairedEntryUndecided) return 'dismissed'
      const refusal = classifyEdit(error, blockAccess)
      // Opened again, the row is the current one.
      if (refusal === 'changed') void Promise.all([query.refetch(), keptRow.check()])
      return refusal
    }
  }

  const runSetTransfer = async (draft: TransferEditDraft): Promise<TransferEditResult> => {
    try {
      await transferMutation.mutateAsync(draft)
      return 'success'
    } catch (error) {
      if (error instanceof PairedEntryUndecided) return 'dismissed'
      return classifyResult(error, blockAccess)
    }
  }

  const runSetSpentBy = async (transactionId: number, attributedAppuserKey: SpentByValue): Promise<ReviewResult> => {
    try {
      await attributionMutation.mutateAsync({ transactionId, attributedAppuserKey })
      return 'success'
    } catch (error) {
      return classifyResult(error, blockAccess)
    }
  }

  const runAnswerBankWait = async (transactionId: number, included: boolean): Promise<ReviewResult> => {
    try {
      await bankWaitMutation.mutateAsync({ transactionId, included })
      return 'success'
    } catch (error) {
      return classifyResult(error, blockAccess)
    }
  }

  const runSaveSplit = async (transactionId: number, lines: readonly TransactionSplitLineRequest[]): Promise<ReviewResult> => {
    try {
      await setSplits.mutateAsync({ transactionId, lines })
      return 'success'
    } catch (error) {
      return classifySplit(error, blockAccess)
    }
  }

  const runRemoveSplit = async (transactionId: number): Promise<ReviewResult> => {
    try {
      await removeSplits.mutateAsync(transactionId)
      return 'success'
    } catch (error) {
      return classifyResult(error, blockAccess)
    }
  }

  const runUnlinkReimbursement = async (transactionId: number, transactionReimbursementKey: number): Promise<UnlinkReimbursementResult> => {
    try {
      await unlinkReimbursement.mutateAsync({ transactionId, transactionReimbursementKey })
      return 'success'
    } catch (error) {
      return classifyReimbursementFailure(error)
    }
  }

  const runSetTags = async (transactionId: number, tagIds: readonly number[]): Promise<ReviewResult> => {
    try {
      await tagsMutation.mutateAsync({ transactionId, tagIds })
      return 'success'
    } catch (error) {
      return classifyResult(error, blockAccess)
    }
  }

  const categoryState = categoriesQuery.data
    ? { status: 'loaded' as const, categories: mapCategories(categoriesQuery.data, t, i18n.resolvedLanguage ?? i18n.language) }
    : categoriesQuery.isLoading
      ? { status: 'loading' as const }
      : { status: 'error' as const }

  // Read from the list each render, so the screen follows the row as its links change.
  const reimburseRow = reimburseId === null || !('transactions' in state) ? null : state.transactions.find((row) => row.id === reimburseId) ?? null
  const fundRow = fundId === null || !('transactions' in state) ? null : state.transactions.find((row) => row.id === fundId) ?? null
  const groupShareRow = groupShareId === null || !('transactions' in state) ? null : state.transactions.find((row) => row.id === groupShareId) ?? null

  const ruleCategories = categoryState.status === 'loaded'
    ? categoryState.categories.flatMap((category) => [category, ...category.children]).map((category) => ({ id: category.id, name: category.name }))
    : []

  const merchants = (requestFilters.merchantIds ?? []).flatMap((id) => {
    const merchant = query.data?.transactions.find((row) => row.transactionMerchantKey?.transactionMerchantKey === id)?.transactionMerchantKey
    return merchant ? [{ id, name: merchant.name }] : []
  })
  const source: TransactionsReportSource | null = openedFrom && {
    report: openedFrom.report,
    asCounted: sameFilters(requestFilters, openedFrom.filters),
    totalAmount: query.data?.totalAmount ?? null,
    completeness: query.data?.completeness ?? null,
    merchants,
  }
  const goBack = () => {
    if (openedFrom) {
      // The report is still there underneath, as it was left; a link opened on its own has none.
      if (router.canGoBack()) router.back()
      else router.replace('/reports' as Href)
    } else router.replace(perAccount && accountId ? `/accounts/${accountId}` : '/accounts')
  }

  return <>
  <TransactionsScreen
    state={state}
    filters={requestFilters}
    total={query.data?.total ?? null}
    hasMore={query.data?.hasMore}
    onLoadMore={() => { void query.fetchNextPage() }}
    accountChoices={perAccount ? undefined : accountChoices}
    typeChoices={typeNames}
    loadingMore={query.isFetchingNextPage}
    categories={categoryState}
    accountCount={accountsQuery.data?.accounts.length}
    hasAnyTransactions={hasAnyTransactions}
    pending={mutation.isPending || deletion.bulk.isPending || deletion.single.isPending || amountMutation.isPending || transferMutation.isPending || attributionMutation.isPending || bankWaitMutation.isPending || setSplits.isPending || removeSplits.isPending || unlinkReimbursement.isPending}
    accountName={accountName}
    perAccount={perAccount}
    lead={perAccount ? undefined : lead}
    freshness={perAccount ? null : freshness}
    reportSource={source}
    onBack={() => void guard.leave(goBack)}
    onCreate={!canAddTransactions ? undefined : () => router.push({ pathname: '/accounts/transactions/create', ...(accountId ? { params: { accountId: String(accountId) } } : {}) } as Href)}
    onImport={!canAddTransactions || !importAvailable ? undefined : () => router.push({ pathname: '/accounts/transactions/import', ...(accountId ? { params: { accountId: String(accountId) } } : {}) } as Href)}
    onScanReceipt={aiHidden || !scanAvailable || !canAddTransactions ? undefined : () => router.push('/accounts/transactions/scan' as Href)}
    onFiltersChange={setFilters}
    onRefresh={async () => { await Promise.all([query.refetch(), anyQuery.refetch(), keptRow.check(), refetchAccess()]) }}
    onMarkReviewed={(transactionId) => runAction({ type: 'review', transactionIds: [transactionId] })}
    onBulkReview={(scope) => runAction({ type: 'review', ...selectionOf(scope) })}
    onAssignCategory={(scope, categoryId) => runAction({ type: 'category', categoryId, ...selectionOf(scope) })}
    onSetHidden={(scope, hidden) => runAction({ type: hidden ? 'hidden' : 'unhidden', ...selectionOf(scope) })}
    onBulkTag={(scope, tagId, mode) => runAction({ type: mode === 'add' ? 'addTag' : 'removeTag', tagId, ...selectionOf(scope) })}
    onBulkDelete={runBulkDelete}
    onDeleteOne={runDeleteOne}
    onEditAmount={runAmountEdit}
    onEditDirtyChange={guard.setDirty}
    onKeptRowChange={setKeptRowId}
    keptRowGone={keptRow.gone}
    household={household}
    tags={toTagsState(tagsQuery)}
    onSetTags={runSetTags}
    onCreateTag={createTag}
    onSetTransfer={runSetTransfer}
    onPreviewTransfer={runtime ? (id, key) => runtime.apiClient.read(transferPreviewEndpoint(id, key)) : undefined}
    transferDestinations={transferDestinations}
    onOpenInstallmentPlan={(row) => {
      if (!row.installment) return
      router.push({ pathname: '/accounts/[accountId]/installments/[planId]', params: { accountId: String(row.accountId), planId: String(row.installment.installmentPlanKey) } })
    }}
    onOpenLoan={(loanKeys) => router.push(loanKeys.length === 1 ? { pathname: '/loans/[loanId]', params: { loanId: String(loanKeys[0]) } } : '/loans')}
    onCreateRule={access !== 'allowed' ? undefined : (row) => setRuleSeed(seedRuleFromTransaction({ merchant: row.merchant, description: row.description, categoryId: row.categoryId }))}
    onSaveSplit={runSaveSplit}
    onRemoveSplit={runRemoveSplit}
    onMatchBank={setMatchRow}
    onAnswerBankWait={runAnswerBankWait}
    onMarkReimbursement={(row) => setReimburseId(row.id)}
    onFundFromGoal={access !== 'allowed' ? undefined : (row) => setFundId(row.id)}
    onSplitWithGroup={groupAccess.canWrite ? (row) => setGroupShareId(row.id) : undefined}
    onUnlinkReimbursement={runUnlinkReimbursement}
    onOpenTransaction={(linked) => router.push(transactionHref(linked))}
    focusTransactionId={focusTransactionId}
    readOnlyAccountIds={readOnlyAccountIds}
    members={members}
    canWrite={access === 'allowed'}
    accountAttributions={accountAttributions}
    onSaveOpeningBalance={saveOpeningBalance}
    onSetSpentBy={members.multiMember && access === 'allowed' ? runSetSpentBy : undefined}
  />
  {reimburseRow ? (
    <TransactionReimbursementScreen
      locale={i18n.resolvedLanguage ?? i18n.language ?? 'en'}
      onClose={() => setReimburseId(null)}
      transaction={reimburseRow}
    />
  ) : null}
  {fundRow ? (
    <FundFromGoalScreen
      locale={i18n.resolvedLanguage ?? i18n.language ?? 'en'}
      onClose={() => setFundId(null)}
      onOpenGoals={() => { setFundId(null); router.push('/goals') }}
      transaction={fundRow}
    />
  ) : null}
  {matchRow ? (
    <TransactionMatchScreen
      locale={i18n.resolvedLanguage ?? i18n.language ?? 'en'}
      onClose={() => setMatchRow(null)}
      transaction={matchRow}
    />
  ) : null}
  {groupShareRow ? (
    <SplitWithGroupScreen
      canWrite={groupAccess.canWrite}
      locale={i18n.resolvedLanguage ?? i18n.language ?? 'en'}
      onClose={() => setGroupShareId(null)}
      transaction={groupShareRow}
    />
  ) : null}
  {pairedEntryQuestion.sheet}
  <RuleEditorSheet
    onClose={() => setRuleSeed(null)}
    onSaved={(rule) => {
      // `ruleSeed` is the editor that sent the save: another one opened since stays as it is.
      if (openRuleSeed.current !== null && openRuleSeed.current !== ruleSeed) return
      setRuleSeed(null)
      if (rule.active) setSavedRule(rule)
    }}
    rule={null}
    seed={ruleSeed}
    visible={ruleSeed !== null}
  />
  {savedRule ? <RuleApplyOffer key={savedRule.ruleKey} onClose={() => setSavedRule(null)} rule={savedRule} /> : null}
  {ruleSuggestion && ruleSeed === null ? (
    <RuleSuggestionPrompt
      key={ruleSuggestion.fingerprint}
      categoryName={ruleCategories.find((category) => category.id === ruleSuggestion.category.categoryKey)?.name}
      onClose={() => setRuleSuggestion(null)}
      onCreate={(suggestion) => { setRuleSuggestion(null); setRuleSeed(seedRuleFromSuggestion(suggestion, i18n.resolvedLanguage ?? i18n.language)) }}
      suggestion={ruleSuggestion}
    />
  ) : null}
  </>
}
