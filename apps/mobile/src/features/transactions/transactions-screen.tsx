import type { TFunction } from 'i18next'
import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import type { ListRenderItemInfo } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { BackControl } from '@/components/ui/back-control'
import { Badge } from '@/components/ui/badge'
import { Button as UiButton } from '@/components/ui/button'
import { paddedPageColumn } from '@/components/ui/content-column'
import { DateField } from '@/components/ui/date-field'
import { DateBlock } from '@/components/ui/date-block'
import { EntityMark } from '@/components/ui/entity-mark'
import { expressionKeyboard } from '@/components/ui/expression-keyboard'
import { renderFormScrollView } from '@/components/ui/form-scroll-view'
import { describeFxState, FxStatusLabel } from '@/components/ui/fx-status-label'
import { Icon } from '@/components/ui/icon'
import { IconButton } from '@/components/ui/icon-button'
import { ListGroupHeading, ListRow } from '@/components/ui/list-row'
import { PageHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Divider } from '@/components/ui/section'
import { OptionSheet, Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { FirstTransactionsActions } from '@/features/accounts/first-transactions-actions'
import type { CategoryViewModel } from '@/features/categories/categories-view-model'
import { displayCategoryName } from '@/features/categories/categories-view-model'
import {
  attributionMark,
  attributionName,
  NO_HOUSEHOLD_MEMBERS,
  parseSpentByToken,
  spentByOptions,
  spentByToken,
  type AccountAttributionDto,
  type HouseholdMembersModel,
  type SpentByValue,
} from '@/features/household/member-attribution'
import { MemberBadge } from '@/features/household/member-badge'
import { MerchantAvatar } from '@/features/merchants/merchant-avatar'
import { TagChips } from '@/features/tags/tag-chip'
import { TagPickerSheet, type CreateTagOutcome, type TagsState } from '@/features/tags/tag-picker-sheet'
import { InstallmentBadge, useInstallmentLabel } from '@/features/installments/installment-badge'
import { formatTransactionDate, localCalendarDay, localDayRange, rangeBoundDay, transactionDisplayDate } from '@/lib/dates/transaction-date'
import { translateCategoryName } from '@/lib/formatters/category-name'
import { amountExpressionResult, formatNumberInput, parseAmountInput } from '@/lib/formatters/decimal-input'
import { formatMoneyForDisplay, PRIVACY_MASK } from '@/lib/formatters/money-display'
import { formatRelativeTime } from '@/lib/formatters/relative-time'
import { useDiscardBefore, useReportDirty } from '@/lib/navigation/discard-guard'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { themeTokens, type Palette } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { canSplitWithGroup, groupShareOf } from '@/features/expense-groups/expense-groups-view-model'
import { formatNumber } from '@/lib/formatters/number-format'
import { roundDownToCurrency } from '@wondermoney/shared/budget-recurrence'

import { FormNotice, TextField } from './form-field'
import { OpeningBalanceDetails, type SaveOpeningBalance } from './opening-balance-details'
import { bankDayOf, dateDraftRefusal, editableDayOf, OWN_DATE_LIMIT_DAYS } from './own-date'
import { RangeAndFilters } from './range-and-filters'
import type { LinkedTransactionDto, ReimbursementLinkDto } from './reimbursements-contract'
import { canMarkAsReimbursement, isReducedReimbursementLink, linkedSide, linkedTitle, reimbursementBadge, reimbursementLinkAmount, reimbursementRoleOf, unlinkDescriptionKey, type ReimbursementFailure } from './reimbursements-view-model'
import { TransactionAttachmentsSection } from './transaction-attachments-section'
import { TransactionDateField } from './transaction-date-field'
import { countSheetFilters, TransactionFiltersSheet } from './transaction-filters-sheet'
import { TransactionSplitScreen } from './transaction-split-screen'
import { transactionTitle, transferDestinationName } from './transaction-title'
import { TransferEntrySheet } from './transfer-entry-sheet'
import { isTransferRefusal, transferRefusalOf, type TransferRefusal } from './transfer-refusal'
import { BULK_TRANSACTION_LIMIT, signedAmountEdit, type TransactionFilters, type TransactionSplitLineRequest, type TransferDestinationType, type TransferEditDraft, type TransferPreview } from './transactions-contract'
import { DEFAULT_RANGE_DAYS, formatMonth, formatRange, formatShortDate, monthKey, presetFor, presetRange, RANGE_PRESETS, type RangePreset } from './transactions-date-range'
import { REVIEW_FILTERS } from './transactions-link'
import { ReviewCategoryPicker } from './review-category-picker'
import { FirstSpendingInsight } from './first-spending-insight'
import { TransactionsLead } from './transactions-lead'
import { TransactionsReportPanel, type TransactionsReportSource } from './transactions-report-panel'
import { canSplitTransaction, splitCategoryCount } from './transactions-split-view-model'
import type { TransactionViewModel } from './transactions-view-model'
import { useEditedRow, withKeptRow, type EditedRow } from './use-edited-row'
import type { TransactionsLeadData } from './use-transactions-lead'

export type ReviewResult = 'success' | 'demo' | 'read-only' | 'account-read-only' | 'mfa' | 'cancelled' | 'network' | 'in-group' | 'date-too-far' | 'date-in-future' | 'not-waiting' | 'ambiguous' | 'busy' | 'loan-repayment' | 'linked' | 'changed' | 'split-invalid' | 'split-loan-repayment' | TransferRefusal | 'error'
/** What an edit of a transaction came to; for an amount above the original one, the most it can be. Dismissed: a question was cancelled and nothing was saved. */
export type EditAmountResult = ReviewResult | 'dismissed' | Readonly<{ max: number; currency: string }>
export type TransactionCategoryState =
  | { status: 'loading' | 'error' }
  | { status: 'loaded'; categories: readonly CategoryViewModel[] }
/**
 * What a bulk action covers: the selected loaded rows, or `'matching'` — every row the list's
 * server filters match, which the route sends as the list's filter ("select all matching").
 */
export type BulkScope = readonly number[] | 'matching'
/** What a bulk delete came to: how many rows went, and the bank rows it skipped (to offer hiding them). */
export type BulkDeleteOutcome = Readonly<{ result: ReviewResult | 'dismissed'; deletedCount?: number; skippedIds?: readonly number[] }>
/** A single delete; `bank-synced` when the bank sent the row, which is never deleted. */
export type DeleteOneResult = ReviewResult | 'bank-synced' | 'dismissed'
/** `dismissed`: asked whether to keep the entry added with a transfer, the person chose neither. */
export type TransferEditResult = ReviewResult | 'dismissed'
/** Removing one reimbursement link: done, or why not (`transactions.reimbursement.errors.*`). */
export type UnlinkReimbursementResult = 'success' | ReimbursementFailure
type FrozenBulkAction =
  | Readonly<{ type: 'review'; transactionIds: BulkScope; count: number }>
  | Readonly<{ type: 'category'; transactionIds: BulkScope; count: number; category: CategoryViewModel }>
  | Readonly<{ type: 'hidden'; transactionIds: BulkScope; count: number; hidden: boolean }>
  | Readonly<{ type: 'delete'; transactionIds: BulkScope; count: number; synced: readonly number[] | null }>
  | Readonly<{ type: 'tag'; transactionIds: BulkScope; count: number }>
const LARGE_BULK_THRESHOLD = 10
/** The loans a transaction pays, each once. */
const loansOf = ({ repayment }: TransactionViewModel): readonly number[] => [...new Set(repayment?.loanKeys)]
/** How long typing pauses before the merchant text is sent as a filter. */
const MERCHANT_SEARCH_DELAY_MS = 350
export type TransactionsViewState =
  | { status: 'loading' }
  | { status: 'error' | 'invalid-response' | 'not-found' | 'invalid-account' | 'access-transition' }
  | { status: 'loaded' | 'refresh-error'; transactions: readonly TransactionViewModel[]; refreshing: boolean }

/** What an outgoing transfer can be marked as going to. Each list is the household's own. */
export type TransferDestinationOptions = Readonly<{
  accounts: readonly Readonly<{ key: number; name: string }>[]
  portfolios: readonly Readonly<{ key: number; name: string }>[]
  goals: readonly Readonly<{ key: number; name: string }>[]
}>

/** How fresh the balances behind the list are (web `AccountsFreshness`). */
export type TransactionsFreshness = Readonly<{ kind: 'updated'; at: string } | { kind: 'stale' }> | null

type Props = Readonly<{
  state: TransactionsViewState
  filters: TransactionFilters
  /** Every row matching the server filters, as the API counts it; `null` when it did not say. */
  total?: number | null
  /** Whether the server has rows beyond the loaded pages. */
  hasMore?: boolean
  /** Every account the ledger can filter by (the all-accounts ledger). */
  accountChoices?: readonly Readonly<{ id: number; name: string | null }>[]
  /** Every transaction type (`TransactionType.name`) the ledger can filter by. */
  typeChoices?: readonly string[]
  /** Loads the server's next page; the footer offers it while `hasMore`. */
  onLoadMore?: () => void
  loadingMore?: boolean
  accountCount?: number
  /**
   * Whether the ledger holds any transaction at all, whatever the filters and dates. Only then is
   * an empty list "nothing recorded yet"; otherwise the filters matched nothing. Omitted, an
   * empty list reads as nothing recorded.
   */
  hasAnyTransactions?: boolean
  accountName?: string | null
  /** One account's ledger (`/accounts/[id]/transactions`): a back link, the account under the title, no lead figures. */
  perAccount?: boolean
  /** Set when a report's figure opened the ledger: the back link names Reports, and the rows' origin is shown. */
  reportSource?: TransactionsReportSource | null
  /** The figures above the all-accounts ledger. Omitted, the lead is not drawn. */
  lead?: TransactionsLeadData
  freshness?: TransactionsFreshness
  onBack: () => void
  onCreate?: () => void
  onImport?: () => void
  onScanReceipt?: () => void
  onFiltersChange: (filters: TransactionFilters) => void
  onRefresh: () => void | Promise<void>
  onMarkReviewed: (transactionId: number) => Promise<ReviewResult>
  categories?: TransactionCategoryState
  pending?: boolean
  onBulkReview?: (transactionIds: BulkScope) => Promise<ReviewResult>
  onAssignCategory?: (transactionIds: BulkScope, categoryId: number) => Promise<ReviewResult>
  onSetHidden?: (transactionIds: BulkScope, hidden: boolean) => Promise<ReviewResult>
  /** Add or remove one household tag on the selection. Omitted, "Tag" is not offered. */
  onBulkTag?: (transactionIds: BulkScope, tagId: number, mode: 'add' | 'remove') => Promise<ReviewResult>
  /** Delete the selection (bank rows are skipped). Omitted, "Delete" is not offered. */
  onBulkDelete?: (transactionIds: BulkScope) => Promise<BulkDeleteOutcome>
  /** Delete one row from its menu. Omitted, the action is not offered. */
  onDeleteOne?: (transactionId: number) => Promise<DeleteOneResult>
  onEditAmount?: (transactionId: number, updatedAmount: string | undefined, description?: string, transactionDate?: string | null, settlementCurrency?: string) => Promise<EditAmountResult>
  /** Tells the route whether a row being edited has changes. */
  onEditDirtyChange?: (dirty: boolean) => void
  /** Tells the route which row is on the page only for its unsaved changes: the list no longer has it. */
  onKeptRowChange?: (transactionId: number | null) => void
  /** That row was deleted, or the person may no longer see it. */
  keptRowGone?: boolean
  /** The household's tags, for the filter and the picker. Omitted or failed, both stay hidden. */
  tags?: TagsState
  /** Replace a transaction's tags. Omitted, rows show their tags read-only. */
  onSetTags?: (transactionId: number, tagIds: readonly number[]) => Promise<ReviewResult>
  onCreateTag?: (name: string) => Promise<CreateTagOutcome>
  /** Mark a row as a transfer (or not). Omitted, the actions are not offered. */
  onPreviewTransfer?: (id: number, key: number) => Promise<TransferPreview>
  onSetTransfer?: (draft: TransferEditDraft) => Promise<TransferEditResult>
  transferDestinations?: TransferDestinationOptions
  /** Pre-fill a new rule from a row ("always do this"). Omitted, the action is not offered. */
  onCreateRule?: (transaction: TransactionViewModel) => void
  /** Replace a transaction's split lines. Omitted, the Split action is not offered. */
  onSaveSplit?: (transactionId: number, lines: readonly TransactionSplitLineRequest[]) => Promise<ReviewResult>
  /** Remove a transaction's split. Omitted, the editor hides Remove split. */
  onRemoveSplit?: (transactionId: number) => Promise<ReviewResult>
  /** Open the installment plan a row belongs to. Omitted, the action is not offered. */
  onOpenInstallmentPlan?: (transaction: TransactionViewModel) => void
  /** Opens the loan a transaction pays, or the list when it pays several. */
  onOpenLoan?: (loanKeys: readonly number[]) => void
  /** Compare an entry with the bank's transaction, or choose one. Omitted, the action is not offered. */
  onMatchBank?: (transaction: TransactionViewModel) => void
  /** Say whether the bank's balance already has an entry that waits for the bank. Omitted, the action is not offered. */
  onAnswerBankWait?: (transactionId: number, included: boolean) => Promise<ReviewResult>
  /** Open "Mark as reimbursement" for an incoming row. Omitted, the action is not offered. */
  onMarkReimbursement?: (transaction: TransactionViewModel) => void
  /**
   * Open "Split with group" (or, for a row already shared in a group, its shares). Omitted (a
   * household viewer), the action is not offered; a shared row still shows its shares.
   */
  onSplitWithGroup?: (transaction: TransactionViewModel) => void
  /** Remove one reimbursement link from a row's detail. Omitted, links show without Unlink. */
  onUnlinkReimbursement?: (transactionId: number, transactionReimbursementKey: number) => Promise<UnlinkReimbursementResult>
  /**
   * Show the other side of a link that is not among the loaded rows (another account, another
   * date). A loaded one is opened in place. Omitted, only loaded rows open.
   */
  onOpenTransaction?: (transaction: LinkedTransactionDto) => void
  /** A row to open expanded when the list first shows (a link followed from another ledger). */
  focusTransactionId?: number | null
  /**
   * The accounts the caller can only view (#95), by key. Their rows open and show their details
   * but offer no change: no review, edit, tags, split, reimbursement, transfer, delete or
   * selection. An account not in the set stays writable (the server enforces it anyway).
   */
  readOnlyAccountIds?: ReadonlySet<number>
  /** The household's members: with more than one, rows carry whose they are and the list filters by member. */
  members?: HouseholdMembersModel
  /** Each account's own attribution, by account key, to name "Account default" in "Spent by". */
  accountAttributions?: ReadonlyMap<number, AccountAttributionDto>
  /** Set a row's "Spent by" (null: back to its account's default). Omitted, it is not offered. */
  onSetSpentBy?: (transactionId: number, value: SpentByValue) => Promise<ReviewResult>
  /** Corrects what a manual account opened on. Omitted, an opening balance is only shown. */
  onSaveOpeningBalance?: SaveOpeningBalance
}>

const NO_READ_ONLY_ACCOUNTS: ReadonlySet<number> = new Set()

export function TransactionsScreen(props: Props) {
  const { filters } = props
  // The merchant text is left out: remounting while someone types would drop the keyboard.
  const serverScope = `${filters.uncategorized ?? false}|${filters.fromDate ?? ''}|${filters.toDate ?? ''}|${filters.timeZone ?? ''}|${filters.needsReview ?? false}|${filters.includeHidden ?? false}|${(filters.tagIds ?? []).join(',')}|${(filters.memberKeys ?? []).join(',')}|${(filters.accountIds ?? []).join(',')}|${(filters.categoryIds ?? []).join(',')}|${(filters.transactionTypes ?? []).join(',')}|${(filters.merchantIds ?? []).join(',')}|${filters.memberCurrency ?? ''}|${filters.direction ?? ''}|${(filters.statuses ?? []).join(',')}|${filters.excludeTransfers ?? false}|${filters.excludeNonSpending ?? false}|${filters.limit ?? 100}`
  // The filters are drawn beside the keyed content, not in it: every choice remounts that content,
  // and the sheet has to stay as it is, open and scrolled, while someone ticks several.
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [scopeLocked, setScopeLocked] = useState(false)
  const [merchantDraft, setMerchantDraft] = useState(filters.merchantSearch ?? '')
  const merchantFilter = filters.merchantSearch ?? ''
  const { onFiltersChange, onKeptRowChange, state } = props
  // Beside the keyed content as well: what was typed in a row outlasts the list it was opened in.
  const edit = useEditedRow('transactions' in state ? state.transactions : null, `${serverScope}|${merchantFilter}`)
  useReportDirty(edit.dirty, props.onEditDirtyChange)
  // While a list is read it is not known whether it has the row.
  const keptId = 'transactions' in state ? edit.kept?.id ?? null : null
  useEffect(() => onKeptRowChange?.(keptId), [keptId, onKeptRowChange])
  // A search this field did not send (a link, "Exit review") replaces what is in it.
  const [merchant, setMerchant] = useState({ applied: merchantFilter, sent: merchantFilter })
  if (merchant.applied !== merchantFilter) {
    setMerchant({ applied: merchantFilter, sent: merchantFilter })
    if (merchant.sent !== merchantFilter) setMerchantDraft(merchantFilter)
  }
  const searchMerchant = useEffectEvent((next: string) => {
    setMerchant((current) => ({ ...current, sent: next }))
    onFiltersChange({ ...filters, merchantSearch: next || undefined })
  })
  // The merchant text is sent once typing pauses.
  useEffect(() => {
    const next = merchantDraft.trim()
    if (next === merchantFilter) return
    const timer = setTimeout(() => searchMerchant(next), MERCHANT_SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [merchantDraft, merchantFilter])
  const activeCount = countSheetFilters(filters, props)
  const clearFilters = () => {
    setMerchantDraft('')
    if (activeCount === 0) return
    onFiltersChange({ fromDate: filters.fromDate, toDate: filters.toDate, timeZone: filters.timeZone, limit: filters.limit })
  }
  return (
    <>
      <TransactionsContent
        key={serverScope}
        {...props}
        advancedFilterCount={activeCount}
        onClearFilters={clearFilters}
        edit={edit}
        onOpenFilters={() => setFiltersOpen(true)}
        onScopeLockedChange={setScopeLocked}
      />
      <TransactionFiltersSheet
        accountChoices={props.accountChoices}
        activeCount={activeCount}
        categories={props.categories}
        disabled={scopeLocked}
        filters={filters}
        members={props.members}
        merchantDraft={merchantDraft}
        onClear={clearFilters}
        onClose={() => setFiltersOpen(false)}
        onFiltersChange={onFiltersChange}
        onMerchantDraftChange={setMerchantDraft}
        perAccount={props.perAccount}
        tags={props.tags}
        typeChoices={props.typeChoices}
        visible={filtersOpen}
      />
    </>
  )
}

type EditingBundle = Readonly<{
  transactionId: number
  dirty: boolean
  amountDraft: string
  /** The draft is not a number (blank only keeps Save disabled). */
  amountInvalid: boolean
  amountReadable: boolean
  descriptionDraft: string
  dateDraft: string | null
  amountSubmitting: boolean
  onAmountChange: (value: string) => void
  onDescriptionChange: (value: string) => void
  onDateChange: (value: string | null) => void
  onCancel: () => void
  onSave: (transaction: TransactionViewModel) => void
}>

function TransactionsContent({
  state,
  filters,
  total = null,
  hasMore,
  onLoadMore,
  loadingMore = false,
  accountCount,
  hasAnyTransactions,
  accountName,
  perAccount = false,
  reportSource = null,
  lead,
  freshness = null,
  onBack,
  accountChoices,
  onCreate,
  onImport,
  onScanReceipt,
  onFiltersChange,
  onRefresh,
  onMarkReviewed,
  categories = { status: 'loading' },
  pending = false,
  onBulkReview,
  onAssignCategory,
  onSetHidden,
  onBulkTag,
  onBulkDelete,
  onDeleteOne,
  onEditAmount,
  keptRowGone = false,
  tags = { status: 'loading' },
  onSetTags,
  onCreateTag,
  onSetTransfer,
  onPreviewTransfer,
  transferDestinations = { accounts: [], portfolios: [], goals: [] },
  onCreateRule,
  onOpenInstallmentPlan,
  onOpenLoan,
  onSaveSplit,
  onRemoveSplit,
  onMatchBank,
  onAnswerBankWait,
  onMarkReimbursement,
  onSplitWithGroup,
  onUnlinkReimbursement,
  onOpenTransaction,
  focusTransactionId = null,
  readOnlyAccountIds = NO_READ_ONLY_ACCOUNTS,
  members = NO_HOUSEHOLD_MEMBERS,
  accountAttributions,
  onSetSpentBy,
  onSaveOpeningBalance,
  advancedFilterCount,
  edit,
  onClearFilters,
  onOpenFilters,
  onScopeLockedChange,
}: Props & Readonly<{
  edit: EditedRow
  /** How many filters in the sheet are doing something. The date range has its own control. */
  advancedFilterCount: number
  onClearFilters: () => void
  onOpenFilters: () => void
  /** Whether a change to the selection is running or waits to be confirmed: the filters hold still. */
  onScopeLockedChange: (locked: boolean) => void
}>) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const { hidden: amountsHidden } = usePrivacyMode()
  const { id: editingAmountId, row: editedRow, dirty: editDirty, submitting: amountSubmitting, setSubmitting: setAmountSubmitting, start: startEdit, close: closeEdit } = edit
  const { amount: amountDraft, description: descriptionDraft, date: dateDraft } = edit.draft
  const [expandedId, setExpandedId] = useState<number | null>(editDirty ? editingAmountId : focusTransactionId)
  const listRef = useRef<FlatList<TransactionViewModel>>(null)
  const [unlinkingKey, setUnlinkingKey] = useState<number | null>(null)
  const [unlinkError, setUnlinkError] = useState<Readonly<{ transactionId: number; message: string }> | null>(null)
  const [reviewingId, setReviewingId] = useState<number | null>(null)
  const [reviewResult, setReviewResult] = useState<ReviewResult | null>(null)
  /** Why the last change to one row was refused. Shown on that row: the top of the list may be far away. */
  const [rowRefusal, setRowRefusal] = useState<Readonly<{ transactionId: number; result: Exclude<EditAmountResult, 'dismissed'> }> | null>(null)
  // The merchant is a server filter, sent once typing pauses, and does not remount this list.
  const merchantFilter = filters.merchantSearch ?? ''
  const period = presetFor(filters)
  const spendingReview = filters.uncategorized === true
  const exitReview = () => onFiltersChange(presetRange(DEFAULT_RANGE_DAYS))
  const [rangeOpen, setRangeOpen] = useState(false)
  // A custom range is whole local days, so it reopens on the local days its bounds fall on; a
  // link's own range reopens on the days of the calendar it was counted in.
  const [customFromDraft, setCustomFromDraft] = useState<string | null>(period === 'custom' && filters.fromDate && filters.toDate ? rangeBoundDay(filters.fromDate, filters.timeZone) : null)
  const [customToDraft, setCustomToDraft] = useState<string | null>(period === 'custom' && filters.fromDate && filters.toDate ? rangeBoundDay(filters.toDate, filters.timeZone) : null)
  const [customRangeError, setCustomRangeError] = useState<string | null>(null)
  // Row checkboxes only appear once someone asks to select: a box on every row
  // was a second control per transaction that most visits never use.
  const [selecting, setSelecting] = useState(false)
  const [actionsOpen, setActionsOpen] = useState(false)
  const [categoryReviewId, setCategoryReviewId] = useState<number | null>(null)
  const [rowMenuId, setRowMenuId] = useState<number | null>(null)
  const [visibleCount, setVisibleCount] = useState(50)
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(new Set())
  const [pickerOpen, setPickerOpen] = useState(false)
  const [tagEditId, setTagEditId] = useState<number | null>(null)
  const [tagSaving, setTagSaving] = useState(false)
  const [tagNotice, setTagNotice] = useState<string | null>(null)
  const [destinationId, setDestinationId] = useState<number | null>(null)
  const [entry, setEntry] = useState<{ draft: TransferEditDraft; preview: TransferPreview | { kind: 'note' } } | null>(null)
  const [transferPending, setTransferPending] = useState(false)
  const [spentById, setSpentById] = useState<number | null>(null)
  const [spentByPending, setSpentByPending] = useState(false)
  const [splitId, setSplitId] = useState<number | null>(null)
  const [splitSaving, setSplitSaving] = useState(false)
  const [splitError, setSplitError] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<FrozenBulkAction | null>(null)
  const [submittedAction, setSubmittedAction] = useState<FrozenBulkAction | null>(null)
  // The selection is every row the server filters match, not only the loaded ones.
  const [allMatching, setAllMatching] = useState(false)
  const [bulkTagOpen, setBulkTagOpen] = useState(false)
  // What the last bulk delete did, with the bank rows it skipped (offered for hiding).
  const [deleteNotice, setDeleteNotice] = useState<Readonly<{ deleted: number; skippedIds: readonly number[] }> | null>(null)
  const [deleteRowId, setDeleteRowId] = useState<number | null>(null)
  const [deleteRowPending, setDeleteRowPending] = useState(false)
  const [deleteRowError, setDeleteRowError] = useState<string | null>(null)
  const mutationPending = pending || submittedAction !== null || transferPending || spentByPending
  const scopeLocked = mutationPending || confirmation !== null
  useEffect(() => { onScopeLockedChange(scopeLocked) }, [onScopeLockedChange, scopeLocked])
  const loaded = useMemo(() => 'transactions' in state ? state.transactions : [], [state])
  // A new merchant search is a new set of rows: what was selected or shown of the last one goes.
  const [searchedMerchant, setSearchedMerchant] = useState(merchantFilter)
  if (searchedMerchant !== merchantFilter) {
    setSearchedMerchant(merchantFilter)
    setSelectedIds(new Set())
    setAllMatching(false)
    setVisibleCount(50)
  }
  const categoryChoices = useMemo(() => categories.status === 'loaded'
    ? categories.categories.flatMap((category) => [category, ...category.children])
    : [], [categories])

  // Stable per-row callbacks: kept referentially identical across renders so
  // TransactionRow (React.memo) only re-renders the rows whose own props changed.
  const toggleExpand = useCallback((id: number) => {
    setExpandedId((current) => (current === id ? null : id))
  }, [])
  const toggleSelect = useCallback((id: number) => {
    setAllMatching(false)
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }, [])
  const discardBefore = useDiscardBefore({ dirty: editDirty, busy: amountSubmitting })
  const startEditAmount = useCallback((item: TransactionViewModel) => {
    // Its details were hidden meanwhile: what was typed is still there.
    if (editingAmountId === item.id) { setExpandedId(item.id); return }
    void discardBefore(() => {
      setExpandedId(item.id)
      setRowRefusal(null)
      startEdit(item, {
        amount: item.settlementAmount !== null && item.chargedCurrency === null ? formatNumberInput(item.settlementAmount, locale) : '',
        description: item.description ?? '',
        date: editableDayOf(item),
      })
    })
  }, [discardBefore, editingAmountId, locale, startEdit])
  const cancelEditAmount = useCallback(() => {
    setRowRefusal(null)
    closeEdit()
  }, [closeEdit])
  const markReviewed = useCallback((id: number) => {
    void (async () => {
      setReviewingId(id)
      setRowRefusal(null)
      const result = await onMarkReviewed(id)
      setRowRefusal(result === 'success' ? null : { transactionId: id, result })
      setReviewingId(null)
    })()
  }, [onMarkReviewed])
  // Read in the app's language ("-1.234,56" in pt and es) and sent as a dot decimal.
  const amountWire = parseAmountInput(amountDraft, locale, editedRow ? editedCurrency(editedRow) : undefined)
  const saveEditAmount = useCallback((item: TransactionViewModel) => {
    const savedDay = editableDayOf(item)
    const amountMissing = (item.settlementAmount === null || item.chargedCurrency !== null) && amountDraft.trim() === ''
    if (!onEditAmount || (!amountMissing && amountWire === null) || (savedDay !== null && !dateDraft) || dateDraftRefusal(item, dateDraft)) return
    // The editor shows the size alone: what was typed takes the row's direction, and "-50" over an expense of 50 is no change.
    const edited = amountWire === null || Number(amountWire) === item.settlementAmount ? undefined : signedAmountEdit(amountWire, item.uneditedAmount)
    const changedEdit = edited !== undefined && Number(edited) !== item.storedAmount ? edited : undefined
    // What the account was charged takes the purchase's direction too.
    const charged = amountWire === null || Number(amountWire) === 0 ? undefined : signedAmountEdit(amountWire, item.uneditedAmount)
    const changedAmount = item.chargedCurrency === null ? changedEdit : charged
    const amountCurrency = changedAmount === undefined || item.settlementCurrency === item.balanceCurrency ? undefined : item.chargedCurrency ?? item.settlementCurrency ?? undefined
    const description = descriptionDraft.trim()
    const changedDescription = description !== (item.description ?? '').trim() ? description : undefined
    // The bank's own day is no date of the person's: the row follows the bank again.
    const changedDate = savedDay === null || !dateDraft || dateDraft === savedDay ? undefined : dateDraft === bankDayOf(item) ? null : dateDraft
    if (changedAmount === undefined && changedDescription === undefined && changedDate === undefined) {
      cancelEditAmount()
      return
    }
    void (async () => {
      setAmountSubmitting(true)
      setRowRefusal(null)
      const result = amountCurrency
        ? await onEditAmount(item.id, changedAmount, changedDescription, changedDate, amountCurrency)
        : changedDate !== undefined
        ? await onEditAmount(item.id, changedAmount, changedDescription, changedDate)
        : await onEditAmount(item.id, changedAmount, changedDescription)
      setRowRefusal(result === 'success' || result === 'dismissed' ? null : { transactionId: item.id, result })
      setAmountSubmitting(false)
      if (result === 'success') closeEdit()
    })()
  }, [onEditAmount, amountWire, amountDraft, cancelEditAmount, closeEdit, descriptionDraft, dateDraft, setAmountSubmitting])
  const answerBankWait = useCallback((id: number, included: boolean) => {
    if (!onAnswerBankWait) return
    void (async () => {
      setRowRefusal(null)
      const result = await onAnswerBankWait(id, included)
      setRowRefusal(result === 'success' ? null : { transactionId: id, result })
    })()
  }, [onAnswerBankWait])
  const openRowMenu = useCallback((id: number) => setRowMenuId(id), [])
  const openTagEditor = useCallback((id: number) => { setTagNotice(null); setTagEditId(id) }, [])
  const openSpentBy = useCallback((id: number) => setSpentById(id), [])

  const backLink = perAccount ? <BackControl destination={accountName ?? undefined} disabled={mutationPending} fallback="/accounts" onPress={onBack} />
    : reportSource ? <BackControl disabled={mutationPending} fallback="/reports" onPress={onBack} /> : null

  if (state.status === 'access-transition') return null
  // A transaction with unsaved changes stays in view while another list is read, or cannot be.
  const waiting = !('transactions' in state)
  const keepsPage = edit.kept !== null && (state.status === 'loading' || state.status === 'error' || state.status === 'invalid-response')
  if (state.status === 'loading' && !keepsPage) return <Loading palette={palette} label={t('transactions.loading')} backLink={backLink} />
  if (waiting && !keepsPage) {
    const key = state.status === 'invalid-response' ? 'invalid'
      : state.status === 'not-found' ? 'notFound'
        : state.status === 'invalid-account' ? 'invalidAccount' : 'error'
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
        <View style={styles.failure}>
          {spendingReview ? <UiButton label={t('transactions.insight.showAll')} variant="link" onPress={exitReview} /> : null}
          {perAccount || state.status === 'not-found' || state.status === 'invalid-account' ? <BackControl fallback="/accounts" onPress={onBack} /> : backLink}
          <Text accessibilityRole="header" variant="section">{t(`transactions.${key}.title`)}</Text>
          <Text tone="muted" variant="meta">{t(`transactions.${key}.message`)}</Text>
          {state.status === 'error' || state.status === 'invalid-response'
            ? <UiButton label={t('common.retry')} onPress={onRefresh} variant="outline" /> : null}
        </View>
      </SafeAreaView>
    )
  }

  // A row the caller may change: a stored transaction on an account they can edit.
  const isWritable = (row: TransactionViewModel) => isSelectable(row) && !readOnlyAccountIds.has(row.accountId)
  const bulkAvailable = Boolean(onBulkReview || onAssignCategory || onSetHidden || onBulkTag || onBulkDelete) && loaded.some(isWritable)
  const resultMessage = reviewResult && reviewResult !== 'success'
    ? t(`transactions.reviewResult.${reviewResult}`) : null
  const filtered = loaded
  const editedIndex = editDirty ? filtered.findIndex((row) => row.id === editingAmountId) : -1
  const visible = filtered.slice(0, Math.max(visibleCount, editedIndex + 1))
  const drawn = withKeptRow(visible, edit.kept)
  const requestLimit = filters.limit ?? 100
  // Synthetic opening-balance rows ride along with the first page, so 100
  // requested rows can arrive as 101. Count only persisted rows against the
  // limit when the server did not say whether more exist.
  const serverHasMore = hasMore ?? loaded.filter((row) => !row.synthetic).length >= requestLimit
  // Counted as web counts: the server's `total` and the rows on the page, the
  // opening balances of accounts with no transaction included (web lists them as rows too). The
  // one below an account's oldest transaction is on the page but not in `total`, so `total` is
  // also the count once every row is loaded.
  const countLine = total !== null && total > loaded.length
    ? t('transactions.resultShowing', { shown: loaded.length, total })
    : t('transactions.resultCount', { count: total ?? loaded.length })
  const loadedIds = new Set(loaded.filter(isWritable).map((row) => row.id))
  const selected = [...selectedIds].filter((id) => loadedIds.has(id)).sort((left, right) => left - right)
  const selectedRows = loaded.filter((row) => selectedIds.has(row.id))
  // "Select all N matching" acts on the server's filters, which are every filter in force.
  const everyLoadedSelected = loadedIds.size > 0 && [...loadedIds].every((id) => selectedIds.has(id))
  // Every matching row would also reach rows of an account the caller can only view, unless the
  // ledger is one account's (whose own rows are writable, or nothing is selectable at all).
  const matchingAvailable = everyLoadedSelected && total !== null && total > loadedIds.size
    && (perAccount || readOnlyAccountIds.size === 0)
  const matchingSelected = allMatching && matchingAvailable
  const scope: BulkScope = matchingSelected ? 'matching' : selected
  const scopeCount = matchingSelected && total !== null ? total : selected.length
  const allSelectedVisible = matchingSelected || (selectedRows.length > 0 && selectedRows.every((row) => !row.hidden))
  const allSelectedHidden = matchingSelected ? filters.includeHidden === true : selectedRows.length > 0 && selectedRows.every((row) => row.hidden)
  const selectedSynced = selectedRows.filter((row) => row.bankSynced).map((row) => row.id)
  const completeAction = async (submitted: FrozenBulkAction, action: () => Promise<ReviewResult | 'dismissed'>) => {
    setReviewResult(null)
    setSubmittedAction(submitted)
    try {
      const result = await action()
      if (result === 'dismissed') return
      setReviewResult(result)
      if (result === 'success') {
        setSelectedIds(new Set())
        setAllMatching(false)
        setPickerOpen(false)
        setBulkTagOpen(false)
        setConfirmation(null)
      }
    } finally {
      setSubmittedAction(null)
    }
  }
  const frozenScope = (): BulkScope => (scope === 'matching' ? 'matching' : [...scope])
  const reviewSelected = async () => {
    if (!onBulkReview) return
    const frozen: FrozenBulkAction = { type: 'review', transactionIds: frozenScope(), count: scopeCount }
    if (frozen.count >= LARGE_BULK_THRESHOLD) {
      setConfirmation(frozen)
      return
    }
    await completeAction(frozen, () => onBulkReview(frozen.transactionIds))
  }
  const assignCategory = async (category: CategoryViewModel) => {
    if (!onAssignCategory) return
    const frozen: FrozenBulkAction = { type: 'category', transactionIds: frozenScope(), count: scopeCount, category }
    if (frozen.count >= LARGE_BULK_THRESHOLD) {
      setConfirmation(frozen)
      return
    }
    await completeAction(frozen, () => onAssignCategory(frozen.transactionIds, category.id))
  }
  const setHiddenSelected = async (hidden: boolean) => {
    if (!onSetHidden) return
    const frozen: FrozenBulkAction = { type: 'hidden', transactionIds: frozenScope(), count: scopeCount, hidden }
    if (frozen.count >= LARGE_BULK_THRESHOLD) {
      setConfirmation(frozen)
      return
    }
    await completeAction(frozen, () => onSetHidden(frozen.transactionIds, hidden))
  }
  const tagSelected = async (value: string) => {
    setBulkTagOpen(false)
    if (!onBulkTag) return
    const [mode, key] = value.split(':')
    const tagId = Number(key)
    const frozen: FrozenBulkAction = { type: 'tag', transactionIds: frozenScope(), count: scopeCount }
    await completeAction(frozen, () => onBulkTag(frozen.transactionIds, tagId, mode === 'remove' ? 'remove' : 'add'))
  }
  // A delete always asks first, with the count and the bank rows it will skip.
  const deleteSelected = () => {
    if (!onBulkDelete) return
    setConfirmation({ type: 'delete', transactionIds: frozenScope(), count: scopeCount, synced: matchingSelected ? null : [...selectedSynced] })
  }
  const hideIds = async (ids: readonly number[]) => {
    if (!onSetHidden || ids.length === 0) return
    const frozen: FrozenBulkAction = { type: 'hidden', transactionIds: [...ids], count: ids.length, hidden: true }
    await completeAction(frozen, () => onSetHidden(frozen.transactionIds, true))
    setDeleteNotice(null)
  }
  const runDelete = async (frozen: Extract<FrozenBulkAction, { type: 'delete' }>) => {
    if (!onBulkDelete) return
    setDeleteNotice(null)
    await completeAction(frozen, async () => {
      const outcome = await onBulkDelete(frozen.transactionIds)
      if (outcome.result === 'success') setDeleteNotice({ deleted: outcome.deletedCount ?? 0, skippedIds: outcome.skippedIds ?? [] })
      return outcome.result
    })
  }
  const confirmBulkAction = async () => {
    if (!confirmation) return
    if (confirmation.type === 'delete') {
      await runDelete(confirmation)
      return
    }
    if (confirmation.type === 'tag') return
    if (confirmation.type === 'review') {
      if (onBulkReview) await completeAction(confirmation, () => onBulkReview(confirmation.transactionIds))
      return
    }
    if (confirmation.type === 'hidden') {
      if (onSetHidden) await completeAction(confirmation, () => onSetHidden(confirmation.transactionIds, confirmation.hidden))
      return
    }
    if (onAssignCategory) await completeAction(confirmation, () => onAssignCategory(confirmation.transactionIds, confirmation.category.id))
  }
  const choosePeriod = (next: RangePreset | 'all') => {
    setRangeOpen(false)
    if (scopeLocked || next === period) return
    if (next === 'all') {
      const withoutDates = { ...filters }
      delete withoutDates.fromDate
      delete withoutDates.toDate
      delete withoutDates.timeZone
      onFiltersChange(withoutDates)
      return
    }
    // A picked range is on the device's calendar, no longer a link's.
    onFiltersChange({ ...filters, ...presetRange(next), timeZone: undefined })
  }
  const applyCustomRange = () => {
    try {
      const range = localDayRange(customFromDraft ?? '', customToDraft ?? '')
      setCustomRangeError(null)
      setRangeOpen(false)
      onFiltersChange({ ...filters, fromDate: range.fromDate, toDate: range.toDate, timeZone: undefined })
    } catch (error) {
      setCustomRangeError(error instanceof Error ? error.message : t('transactions.customRangeInvalid'))
    }
  }
  const tagEditRow = tagEditId === null ? null : loaded.find((row) => row.id === tagEditId) ?? null
  const saveTags = async (tagIds: readonly number[]) => {
    if (!onSetTags || tagEditRow === null) return
    setTagSaving(true)
    setTagNotice(null)
    try {
      const result = await onSetTags(tagEditRow.id, tagIds)
      if (result === 'success') setTagEditId(null)
      else setTagNotice(t(`transactions.reviewResult.${result}`))
    } finally {
      setTagSaving(false)
    }
  }

  const runTransferEdit = async (draft: TransferEditDraft) => {
    if (!onSetTransfer) return
    setTransferPending(true)
    setRowRefusal(null)
    try {
      const result = await onSetTransfer(draft)
      // The question about the added entry was cancelled: the sheet with the amount stays as it was left.
      if (result === 'dismissed') return result
      setRowRefusal(result === 'success' ? null : { transactionId: draft.transactionId, result })
      // The sheet says why the destination was refused, and keeps the amount typed.
      if (entry && isTransferRefusal(result)) return result
      setEntry(null)
      setDestinationId(null)
      return result
    } finally {
      setTransferPending(false)
    }
  }
  const destinationRow = destinationId === null ? null : loaded.find((row) => row.id === destinationId) ?? null
  const destinationValue = (type: TransferDestinationType, key: number) => `${type}:${key}`
  const destinationGroups = destinationRow ? [
    { options: [{ value: 'none', label: t('transactions.transfer.noDestination') }] },
    ...([
      ['account', transferDestinations.accounts.filter((account) => account.key !== destinationRow.accountId)],
      ['portfolio', transferDestinations.portfolios],
      ['goal', transferDestinations.goals],
    ] as const).filter(([, options]) => options.length > 0).map(([type, options]) => ({
      label: t(`transactions.transfer.destinationGroups.${type}`),
      options: options.map((option) => ({ value: destinationValue(type, option.key), label: option.name })),
    })),
  ] : []
  // Saved as soon as it is chosen, which closes the list: cancelling the question brings it back.
  const saveDestination = async (draft: TransferEditDraft) => {
    if (await runTransferEdit(draft) === 'dismissed') setDestinationId(draft.transactionId)
  }
  const chooseDestination = (value: string) => {
    if (!destinationRow) return
    const [type, key] = value.split(':')
    const destination = value === 'none' ? null : { type: type as TransferDestinationType, key: Number(key) }
    const draft: TransferEditDraft = { transactionId: destinationRow.id, direction: 'debit', transfer: true, destination }
    if (!destination || !onPreviewTransfer) {
      void saveDestination(draft)
      return
    }
    setDestinationId(null)
    setRowRefusal(null)
    if (destination.type !== 'account') {
      setEntry({ draft, preview: { kind: 'note' } })
      return
    }
    setTransferPending(true)
    void onPreviewTransfer(destinationRow.id, destination.key).then((preview) => {
      if (preview.kind === 'unavailable') return saveDestination(draft)
      setEntry({ draft, preview })
    }).catch((error: unknown) => {
      const refusal = transferRefusalOf(error)
      Alert.alert(t(refusal ? `transactions.reviewResult.${refusal}` : 'transactions.transfer.previewError'))
    }).finally(() => setTransferPending(false))
  }

  // "Spent by": a member, Shared, or back to the account's default. Read-only viewers aren't offered it.
  const canSetSpentBy = Boolean(onSetSpentBy) && members.multiMember && !members.readOnly
  const spentByRow = spentById === null ? null : loaded.find((row) => row.id === spentById) ?? null
  const chooseSpentBy = (token: string) => {
    if (!onSetSpentBy || !spentByRow) return
    const transactionId = spentByRow.id
    void (async () => {
      setSpentByPending(true)
      setRowRefusal(null)
      try {
        const result = await onSetSpentBy(transactionId, parseSpentByToken(token))
        setRowRefusal(result === 'success' ? null : { transactionId, result })
        if (result === 'success') setSpentById(null)
      } finally {
        setSpentByPending(false)
      }
    })()
  }

  const splitRow = splitId === null ? null : loaded.find((row) => row.id === splitId) ?? null
  const openSplit = (id: number) => { setSplitError(null); setSplitId(id) }
  const saveSplit = async (lines: readonly TransactionSplitLineRequest[]) => {
    if (!onSaveSplit || splitId === null) return
    setSplitSaving(true)
    setSplitError(null)
    try {
      const result = await onSaveSplit(splitId, lines)
      if (result === 'success') setSplitId(null)
      else setSplitError(t(`transactions.reviewResult.${result}`))
    } finally {
      setSplitSaving(false)
    }
  }
  const removeSplit = async () => {
    if (!onRemoveSplit || splitId === null) return
    setSplitSaving(true)
    setSplitError(null)
    try {
      const result = await onRemoveSplit(splitId)
      if (result === 'success') setSplitId(null)
      else setSplitError(t(`transactions.reviewResult.${result}`))
    } finally {
      setSplitSaving(false)
    }
  }

  // A link's other side: opened in place when it is loaded, otherwise handed to the route, which
  // opens it in its own ledger.
  const openLinked = (linked: LinkedTransactionDto) => {
    const target = loaded.find((row) => row.id === linked.transactionKey)
    if (!target) { onOpenTransaction?.(linked); return }
    const index = withKeptRow(filtered, edit.kept).indexOf(target)
    setVisibleCount((count) => Math.max(count, index + 1))
    setExpandedId(target.id)
    // After the list has re-rendered with the row in it.
    setTimeout(() => listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0 }), 0)
  }
  const confirmUnlink = (transaction: TransactionViewModel, link: ReimbursementLinkDto) => {
    if (!onUnlinkReimbursement) return
    const name = linkedTitle(linkedSide(link, transaction.id)) ?? t('transactions.unnamed')
    Alert.alert(
      t('transactions.reimbursement.unlinkTitle'),
      t(unlinkDescriptionKey(link), { amount: formatMoneyForDisplay(reimbursementLinkAmount(link), { locale, currency: link.currencyCode }, amountsHidden), name }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('transactions.reimbursement.unlink'),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setUnlinkError(null)
              setUnlinkingKey(link.transactionReimbursementKey)
              try {
                const result = await onUnlinkReimbursement(transaction.id, link.transactionReimbursementKey)
                if (result !== 'success') setUnlinkError({ transactionId: transaction.id, message: t(`transactions.reimbursement.errors.${result}`) })
              } finally {
                setUnlinkingKey(null)
              }
            })()
          },
        },
      ],
    )
  }

  const editingBundle: EditingBundle | null = editingAmountId === null ? null : {
    transactionId: editingAmountId,
    dirty: editDirty,
    amountDraft,
    amountInvalid: amountDraft.trim() !== '' && amountWire === null,
    amountReadable: amountWire !== null,
    descriptionDraft,
    dateDraft,
    amountSubmitting,
    onAmountChange: (amount) => edit.change({ amount }),
    onDescriptionChange: (description) => edit.change({ description }),
    onDateChange: (date) => edit.change({ date }),
    onCancel: () => void discardBefore(cancelEditAmount),
    onSave: saveEditAmount,
  }

  const canEditAmount = Boolean(onEditAmount)
  const refusalOf = (item: TransactionViewModel): string | null => {
    if (rowRefusal?.transactionId !== item.id) return null
    const { result } = rowRefusal
    if (typeof result === 'object') return t('transactions.reviewResult.above-original', {
      // Rounded up, it would be refused again.
      amount: formatMoneyForDisplay(roundDownToCurrency(result.max, result.currency), { locale, currency: result.currency }, amountsHidden),
    })
    if (result === 'loan-repayment' && item.repayment?.loanNameHidden) return t('transactions.reviewResult.loan-repayment-other')
    // Of several loans one can be another member's, and which one refused is not said.
    if (result === 'loan-repayment' && loansOf(item).length > 1) return t('transactions.reviewResult.loan-repayment-several')
    return t(`transactions.reviewResult.${result}`, { days: OWN_DATE_LIMIT_DAYS })
  }
  const canEditTags = Boolean(onSetTags && onCreateTag && (tags.status === 'loaded' || (tags.status === 'error' && tags.onRetry)))
  const renderRow = ({ item, index }: ListRenderItemInfo<TransactionViewModel>) => (
    <TransactionRow
      item={item}
      kept={item.id !== edit.kept?.id ? null : waiting ? 'waiting' : keptRowGone ? 'gone' : 'missing'}
      isFirst={index === 0}
      monthStart={index === 0 || monthKey(drawn[index - 1].date) !== monthKey(item.date)}
      dayStart={index === 0 || localCalendarDay(drawn[index - 1].date) !== localCalendarDay(item.date)}
      showAccount={!perAccount}
      expanded={expandedId === item.id}
      readOnly={readOnlyAccountIds.has(item.accountId)}
      selecting={selecting}
      selected={selectedIds.has(item.id)}
      scopeLocked={scopeLocked}
      mutationPending={mutationPending}
      reviewing={reviewingId === item.id}
      editing={editingBundle && editingBundle.transactionId === item.id ? editingBundle : null}
      canEditAmount={canEditAmount}
      canEditTags={canEditTags}
      onEditTags={openTagEditor}
      onToggleExpand={toggleExpand}
      onToggleSelect={toggleSelect}
      onMarkReviewed={markReviewed}
      onStartEditAmount={startEditAmount}
      onOpenMenu={openRowMenu}
      onChooseCategory={spendingReview && onAssignCategory && !members.readOnly ? setCategoryReviewId : undefined}
      onCreateRule={onCreateRule}
      onOpenInstallmentPlan={onOpenInstallmentPlan}
      onSplit={openSplit}
      canSplit={Boolean(onSaveSplit) && categories.status === 'loaded'}
      onMatchBank={onMatchBank}
      onAnswerBankWait={onAnswerBankWait ? answerBankWait : undefined}
      onMarkReimbursement={onMarkReimbursement}
      onSplitWithGroup={onSplitWithGroup}
      onUnlinkReimbursement={onUnlinkReimbursement ? confirmUnlink : undefined}
      onOpenLinked={openLinked}
      unlinkPending={unlinkingKey !== null}
      refusal={refusalOf(item)}
      onOpenLoan={rowRefusal?.transactionId === item.id && rowRefusal.result === 'loan-repayment' && !item.repayment?.loanNameHidden ? onOpenLoan : undefined}
      unlinkError={unlinkError?.transactionId === item.id ? unlinkError.message : null}
      members={members}
      onSpentBy={canSetSpentBy ? openSpentBy : undefined}
      onSaveOpeningBalance={onSaveOpeningBalance}
      palette={palette}
      locale={locale}
    />
  )

  const clearSelection = () => { setSelectedIds(new Set()); setAllMatching(false); setPickerOpen(false); setBulkTagOpen(false); setConfirmation(null) }
  const selectAllLoaded = () => { setSelectedIds(new Set(loadedIds)); setAllMatching(false) }
  const bulkTagGroups = tags.status === 'loaded' ? [
    { label: t('transactions.bulk.addTag'), options: tags.tags.map((tag) => ({ value: `add:${tag.tagKey}`, label: tag.name })) },
    { label: t('transactions.bulk.removeTag'), options: tags.tags.filter((tag) => matchingSelected || selectedRows.some((row) => row.tags.some((carried) => carried.tagKey === tag.tagKey))).map((tag) => ({ value: `remove:${tag.tagKey}`, label: tag.name })) },
  ].filter((group) => group.options.length > 0) : []
  const deleteRow = deleteRowId === null ? null : loaded.find((row) => row.id === deleteRowId) ?? null
  const openDeleteRow = (id: number) => { setDeleteRowError(null); setDeleteRowId(id) }
  const confirmDeleteRow = async () => {
    if (!onDeleteOne || deleteRow === null) return
    setDeleteRowPending(true)
    setDeleteRowError(null)
    try {
      const result = await onDeleteOne(deleteRow.id)
      if (result === 'success') {
        if (editingAmountId === deleteRow.id) cancelEditAmount()
        setDeleteRowId(null)
      } else if (result === 'dismissed') return
      else setDeleteRowError(result === 'bank-synced' ? t('transactions.bulk.deleteOnlySynced', { count: 1 }) : t(`transactions.reviewResult.${result}`))
    } finally {
      setDeleteRowPending(false)
    }
  }
  const hideDeleteRow = async () => {
    if (!onSetHidden || deleteRow === null) return
    setDeleteRowPending(true)
    try {
      const result = await onSetHidden([deleteRow.id], true)
      if (result === 'success') setDeleteRowId(null)
      else setDeleteRowError(t(`transactions.reviewResult.${result}`))
    } finally {
      setDeleteRowPending(false)
    }
  }
  const secondaryActions = [
    ...(onImport ? [{ value: 'import' as const, label: t('transactionImport.action') }] : []),
    ...(onScanReceipt ? [{ value: 'scan' as const, label: t('transactionOcr.action') }] : []),
  ]
  const runSecondary = (value: 'import' | 'scan') => { if (value === 'import') onImport?.(); else onScanReceipt?.() }
  const showCreate = Boolean(onCreate) && !selecting

  const menuRow = rowMenuId === null ? null : loaded.find((row) => row.id === rowMenuId) ?? null
  const reviewRow = spendingReview ? loaded.find((row) => row.id === categoryReviewId && !row.isSplit && isWritable(row)) : undefined
  const menuEditable = menuRow ? isWritable(menuRow) : false
  type RowAction = 'details' | 'review' | 'edit' | 'tags' | 'spentBy' | 'transfer' | 'notTransfer' | 'destination' | 'select' | 'delete'
  const canRetype = Boolean(onSetTransfer) && menuRow !== null && menuEditable && menuRow.direction !== 'unknown' && !mutationPending
  const rowActions: { value: RowAction; label: string }[] = menuRow ? [
    { value: 'details', label: expandedId === menuRow.id ? t('transactions.hideDetails') : t('transactions.showDetails') },
    ...(menuEditable && !menuRow.reviewed && !mutationPending ? [{ value: 'review' as const, label: t('transactions.markReviewed') }] : []),
    ...(menuEditable && canEditAmount && !mutationPending ? [{ value: 'edit' as const, label: t(editableDayOf(menuRow) !== null ? 'transactions.editTransaction' : 'transactions.editAmount') }] : []),
    ...(menuEditable && canEditTags && !mutationPending ? [{ value: 'tags' as const, label: t('tags.edit') }] : []),
    ...(menuEditable && canSetSpentBy && !mutationPending ? [{ value: 'spentBy' as const, label: t('memberAttribution.spentByAction') }] : []),
    ...(canRetype && !menuRow.isTransfer ? [{ value: 'transfer' as const, label: t('transactions.transfer.mark') }] : []),
    ...(canRetype && menuRow.isTransfer && menuRow.direction === 'debit' ? [{ value: 'destination' as const, label: t('transactions.transfer.chooseDestination') }] : []),
    ...(canRetype && menuRow.isTransfer ? [{ value: 'notTransfer' as const, label: t('transactions.transfer.unmark') }] : []),
    ...(!spendingReview && menuEditable && bulkAvailable && !scopeLocked ? [{ value: 'select' as const, label: t('transactions.select') }] : []),
    ...(menuEditable && onDeleteOne && !mutationPending ? [{ value: 'delete' as const, label: t('transactions.bulk.deleteOne') }] : []),
  ] : []
  const runRowAction = (action: RowAction) => {
    if (!menuRow) return
    if (action === 'details') toggleExpand(menuRow.id)
    else if (action === 'review') markReviewed(menuRow.id)
    else if (action === 'edit') startEditAmount(menuRow)
    else if (action === 'tags') openTagEditor(menuRow.id)
    else if (action === 'spentBy') openSpentBy(menuRow.id)
    // Money going out is asked where it went (or nowhere in particular) in the same step.
    else if (action === 'transfer' && menuRow.direction === 'debit') setDestinationId(menuRow.id)
    else if (action === 'transfer') void runTransferEdit({ transactionId: menuRow.id, direction: 'credit', transfer: true })
    else if (action === 'destination') setDestinationId(menuRow.id)
    else if (action === 'notTransfer' && menuRow.direction !== 'unknown') void runTransferEdit({ transactionId: menuRow.id, direction: menuRow.direction, transfer: false })
    else if (action === 'delete') openDeleteRow(menuRow.id)
    else { setSelecting(true); setAllMatching(false); setSelectedIds((current) => new Set(current).add(menuRow.id)) }
  }

  const freshnessLine = freshness === null ? undefined
    : freshness.kind === 'stale' ? t('transactions.balancesStale')
      : t('transactions.balancesUpdated', { time: formatRelativeTime(freshness.at, t) ?? '' })
  const rangeLabel = formatRange(filters, locale) ?? t('transactions.allDates')
  const filtersLabel = t('transactions.moreFilters', { count: advancedFilterCount })

  const header = (
    <View style={styles.headerGroup}>
      <View style={styles.titleBlock}>
        {backLink}
        <PageHeader
          primaryAction={showCreate && onCreate ? <UiButton icon="plus" label={t('transactionCreate.action')} onPress={onCreate} testID="transactions-create" /> : null}
          action={secondaryActions.length > 0 ? (
            <IconButton accessibilityLabel={t('transactions.importOrScan')} icon="more-horizontal" onPress={() => setActionsOpen(true)} />
          ) : undefined}
          title={t('transactions.title')}
        />
      </View>
      <OptionSheet
        mode="menu"
        onClose={() => setActionsOpen(false)}
        onSelect={runSecondary}
        options={secondaryActions}
        title={t('transactions.importOrScan')}
        visible={actionsOpen}
      />

      {reportSource && filters.excludeNonSpending && !waiting ? (
        <TransactionsReportPanel
          accountChoices={accountChoices}
          categories={categories}
          disabled={scopeLocked || selecting}
          filters={filters}
          locale={locale}
          members={members}
          onFiltersChange={onFiltersChange}
          onShowAll={exitReview}
          source={reportSource}
          tags={tags}
        />
      ) : null}

      {lead && !perAccount && !waiting ? (
        <TransactionsLead
          data={lead}
          locale={locale}
          onReview={() => onFiltersChange(REVIEW_FILTERS)}
          reviewDisabled={scopeLocked}
          viewTotal={total ?? loaded.length}
        />
      ) : null}

      {lead && !perAccount && hasAnyTransactions && state.status === 'loaded' && !spendingReview && !selecting && !scopeLocked &&
        period === DEFAULT_RANGE_DAYS && advancedFilterCount === 0 && !filters.excludeNonSpending && !focusTransactionId ? (
          <FirstSpendingInsight writable={!!accountCount && !!onCreate && !!onAssignCategory && !members.readOnly} onReview={onFiltersChange} />
        ) : null}

      <View style={styles.ledgerControls}>
        {spendingReview ? (
          <View>
            <Text accessibilityRole="header" variant="metaStrong">{t('transactions.insight.review')}</Text>
            <Text variant="meta" tone="muted">{rangeLabel}</Text>
            <UiButton variant="link" disabled={scopeLocked || selecting} label={t('transactions.insight.showAll')} onPress={exitReview} />
          </View>
        ) : <RangeAndFilters
          disabled={scopeLocked}
          fill
          filterCount={advancedFilterCount}
          filtersLabel={filtersLabel}
          onOpenFilters={onOpenFilters}
          onOpenRange={() => setRangeOpen(true)}
          rangeLabel={rangeLabel}
        />}
        {state.status === 'refresh-error' ? (
          <View accessibilityRole="alert" style={[styles.notice, { borderColor: palette.border }]}>
            <Text variant="meta">{t('transactions.stale')}</Text>
            <UiButton label={t('common.retry')} onPress={onRefresh} size="sm" variant="outline" />
          </View>
        ) : null}
        {waiting && state.status !== 'loading' ? (
          <View accessibilityRole="alert" style={[styles.notice, { borderColor: palette.border }]}>
            <Text variant="metaStrong">{t(`transactions.${state.status === 'invalid-response' ? 'invalid' : 'error'}.title`)}</Text>
            <Text variant="meta">{t(`transactions.${state.status === 'invalid-response' ? 'invalid' : 'error'}.message`)}</Text>
            <UiButton label={t('common.retry')} onPress={onRefresh} size="sm" variant="outline" />
          </View>
        ) : null}
        {resultMessage ? <Text accessibilityRole="alert" style={[styles.notice, { borderColor: palette.border }]} variant="meta">{resultMessage}</Text> : null}
        {deleteNotice ? (
          <View accessibilityRole="alert" style={[styles.notice, { borderColor: palette.border }]}>
            <Text variant="meta">{t('transactions.bulk.deleted', { count: deleteNotice.deleted })}</Text>
            {deleteNotice.skippedIds.length > 0 ? (
              <>
                <Text variant="meta">{t('transactions.bulk.skipped', { count: deleteNotice.skippedIds.length })}</Text>
                {onSetHidden ? <UiButton disabled={mutationPending} label={t('transactions.bulk.hideSkipped')} onPress={() => void hideIds(deleteNotice.skippedIds)} size="sm" variant="outline" /> : null}
              </>
            ) : null}
            <UiButton label={t('transactions.close')} onPress={() => setDeleteNotice(null)} size="sm" variant="ghost" />
          </View>
        ) : null}
      </View>

      <Sheet
        closeLabel={t('transactions.close')}
        onClose={() => setRangeOpen(false)}
        title={t('transactions.dateRange')}
        visible={rangeOpen}
      >
        <View accessibilityLabel={t('transactions.dateRange')} accessibilityRole="radiogroup">
          {([...RANGE_PRESETS, 'all'] as const).map((value, index) => {
            const checked = period === value
            const label = value === 'all' ? t('transactions.allDates') : t(`transactions.last${value}Days`)
            return (
              <Pressable
                accessibilityLabel={label}
                accessibilityRole="radio"
                accessibilityState={{ checked, disabled: scopeLocked }}
                disabled={scopeLocked}
                key={String(value)}
                onPress={() => choosePeriod(value)}
                style={({ pressed }) => [styles.option, index > 0 && { borderTopWidth: 1, borderTopColor: palette.border }, pressed && { backgroundColor: palette.muted }]}
              >
                <Text style={styles.flex} tone={checked ? 'primary' : 'default'} variant={checked ? 'bodyStrong' : 'body'}>{label}</Text>
                {checked ? <Icon color={palette.primary} name="check" size={16} /> : null}
              </Pressable>
            )
          })}
        </View>
        <Divider />
        <View style={styles.sheetSection}>
          <Text accessibilityRole="header" variant="metaStrong">{t('transactions.customRange')}</Text>
          <View style={styles.dateRow}>
            <View style={styles.dateCell}><DateField disabled={scopeLocked} label={t('transactions.customRangeFrom')} maximumDate={customToDraft ?? undefined} onChange={setCustomFromDraft} value={customFromDraft} /></View>
            <View style={styles.dateCell}><DateField disabled={scopeLocked} label={t('transactions.customRangeTo')} minimumDate={customFromDraft ?? undefined} onChange={setCustomToDraft} value={customToDraft} /></View>
          </View>
          {customRangeError ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{customRangeError}</Text> : null}
          <UiButton block disabled={scopeLocked || !customFromDraft || !customToDraft} label={t('transactions.customRangeApply')} onPress={applyCustomRange} />
        </View>
      </Sheet>

      <OptionSheet
        mode="menu"
        onClose={() => setRowMenuId(null)}
        onSelect={runRowAction}
        options={rowActions}
        title={menuRow ? (transactionTitle(menuRow, t) ?? t('transactions.unnamed')) : ''}
        visible={menuRow !== null}
      />

      {entry ? <TransferEntrySheet
        draft={entry.draft}
        preview={entry.preview}
        pending={transferPending}
        refusal={rowRefusal?.transactionId === entry.draft.transactionId && isTransferRefusal(rowRefusal.result) ? t(`transactions.reviewResult.${rowRefusal.result}`) : null}
        onClose={() => { if (!transferPending) setEntry(null) }}
        onSubmit={(draft) => void runTransferEdit(draft)}
      /> : null}
      <OptionSheet
        groups={destinationGroups}
        onClose={() => { if (!transferPending) setDestinationId(null) }}
        onSelect={chooseDestination}
        testID="transfer-destination-sheet"
        title={t('transactions.transfer.destinationTitle')}
        value={destinationRow?.transferDestination ? destinationValue(destinationRow.transferDestination.type, destinationRow.transferDestination.key) : destinationRow?.isTransfer ? 'none' : null}
        visible={destinationRow !== null}
      />

      <OptionSheet
        onClose={() => { if (!spentByPending) setSpentById(null) }}
        onSelect={chooseSpentBy}
        options={spentByRow ? spentByOptions(members, accountAttributions?.get(spentByRow.accountId), t) : []}
        testID="spent-by-sheet"
        title={t('memberAttribution.spentBy')}
        value={spentByRow ? spentByToken(spentByRow.attribution) : null}
        visible={spentByRow !== null && canSetSpentBy && isWritable(spentByRow)}
      />

      {tagEditRow && onCreateTag ? (
        <TagPickerSheet
          initial={tagEditRow.tags.map((tag) => tag.tagKey)}
          notice={tagNotice}
          onClose={() => { if (!tagSaving) setTagEditId(null) }}
          onCreate={onCreateTag}
          onSave={(tagIds) => void saveTags(tagIds)}
          pending={tagSaving}
          saveLabel={t('tags.save')}
          tags={tags}
          title={t('tags.editFor', { name: transactionTitle(tagEditRow, t) ?? t('transactions.unnamed') })}
        />
      ) : null}
    </View>
  )

  const showMoreLocal = visible.length < filtered.length
  // Every page can be reached: each press loads the server's next one.
  const loadMoreServer = !waiting && !showMoreLocal && serverHasMore && onLoadMore !== undefined
  // "Nothing recorded yet" only when there is nothing at all, as on web: a filter or a date range
  // that matches nothing (rows older than the 60 days shown, say) keeps the filters and says so,
  // and so does a filter set on a ledger whose only rows are opening balances.
  const narrowed = spendingReview || advancedFilterCount > 0 || (period !== DEFAULT_RANGE_DAYS && period !== 'all')
  const emptyKind = accountCount === 0 ? 'noAccount' : loaded.length === 0 && hasAnyTransactions !== true && !narrowed ? 'domain' : 'filtered'
  // Only the date range left to widen: the hint says so, and there is no filter to clear.
  const emptyMessage = emptyKind === 'filtered' && advancedFilterCount === 0 ? 'transactions.empty.filtered.dateRangeMessage' : `transactions.empty.${emptyKind}.message`
  const emptyList = (
    <View style={styles.empty}>
      <Text accessibilityRole="header" variant="bodyStrong">{t(`transactions.empty.${emptyKind}.title`)}</Text>
      {!spendingReview ? <Text tone="muted" variant="meta">{t(emptyMessage)}</Text> : null}
      {/* Nothing recorded yet: the first transactions, added or from a statement. */}
      {emptyKind === 'domain' ? <FirstTransactionsActions onAdd={onCreate} onImport={onImport} /> : null}
      {emptyKind === 'filtered' && advancedFilterCount > 0 ? <UiButton label={t('transactions.clearFilters')} onPress={onClearFilters} size="sm" variant="outline" /> : null}
    </View>
  )
  const footer = (
    <View style={[styles.footerGroup, drawn.length > 0 && { borderTopWidth: 1, borderTopColor: palette.border }]}>
      {edit.kept && filtered.length === 0 && !waiting ? emptyList : null}
      {waiting ? null : <Text tone="muted" variant="label">{countLine}</Text>}
      {state.status === 'loading' ? <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('transactions.loading')}</Text> : null}
      {showMoreLocal ? <UiButton disabled={scopeLocked} label={t('transactions.showMore', { count: filtered.length - visible.length })} onPress={() => setVisibleCount((count) => count + 50)} size="sm" variant="outline" /> : null}
      {loadMoreServer ? <UiButton disabled={scopeLocked || loadingMore} label={t('transactions.loadMore')} onPress={onLoadMore} size="sm" variant="outline" /> : null}
      {!perAccount && freshnessLine ? <Text tone="muted" variant="label">{freshnessLine}</Text> : null}
    </View>
  )
  // Selection starts from a row's "…" menu (web has no toolbar toggle at phone
  // width), so the bar shows for the whole of selection mode and carries Done.
  const bulkOpen = selecting
  const noneSelected = selected.length === 0

  return (
    <View style={styles.safe}>
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FlatList
        ref={listRef}
        // The row being edited holds text fields: they stay above the keyboard, as on a form.
        renderScrollComponent={renderFormScrollView}
        data={drawn}
        // Rows have no fixed height: a jump to a row not yet measured lands near it, then on it.
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          listRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: false })
          setTimeout(() => listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0 }), 50)
        }}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderRow}
        initialNumToRender={50}
        contentContainerStyle={styles.content}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        refreshControl={<RefreshControl refreshing={'refreshing' in state && state.refreshing} onRefresh={() => void onRefresh()} tintColor={palette.primary} />}
        ListEmptyComponent={drawn.length === 0 ? emptyList : undefined}
      />

      {reviewRow && onAssignCategory && !members.readOnly ? (
        <ReviewCategoryPicker
          key={reviewRow.id}
          description={transactionTitle(reviewRow, t) ?? t('transactions.unnamed')}
          categories={categoryChoices}
          status={categories.status}
          onApply={(id) => onAssignCategory([reviewRow.id], id)}
          onClose={() => setCategoryReviewId(null)}
        />
      ) : null}

      {bulkOpen ? (
        // Web's TransactionReviewControl: a bar pinned under the list while rows are selected.
        <View accessibilityRole="toolbar" accessibilityLabel={t('transactions.bulkActions')} style={[styles.bulkBar, { borderTopColor: palette.border, backgroundColor: palette.popover }, themeTokens.shadow.overlay]}>
          <View style={styles.sectionHead}>
            <Text accessibilityRole="header" variant="metaStrong">{matchingSelected ? t('transactions.bulk.allMatchingSelected', { count: scopeCount }) : t('transactions.selectedCount', { count: selected.length })}</Text>
            <Text tone="muted" variant="label">{matchingSelected ? t('transactions.bulk.matchingScope') : t('transactions.selectionScope')}</Text>
          </View>
          {!everyLoadedSelected && loadedIds.size > 1 ? <UiButton disabled={scopeLocked} label={t('transactions.bulk.selectLoaded', { count: loadedIds.size })} onPress={selectAllLoaded} size="sm" variant="ghost" /> : null}
          {matchingAvailable && !matchingSelected && total !== null ? (
            total > BULK_TRANSACTION_LIMIT
              ? <Text tone="muted" variant="label">{t('transactions.bulk.tooManyMatching', { max: BULK_TRANSACTION_LIMIT })}</Text>
              : <UiButton disabled={scopeLocked} label={t('transactions.bulk.selectAllMatching', { count: total })} onPress={() => setAllMatching(true)} size="sm" variant="outline" />
          ) : null}
          <UiButton block disabled={scopeLocked || noneSelected || !onBulkReview} label={mutationPending ? t('transactions.updating') : t('transactions.reviewSelected')} onPress={reviewSelected} />
          <View style={styles.bulkSecondary}>
            <UiButton disabled={scopeLocked || noneSelected || !onAssignCategory} label={t('transactions.chooseCategory')} onPress={() => setPickerOpen((open) => !open)} size="sm" variant="secondary" />
            {allSelectedVisible ? <UiButton disabled={scopeLocked || !onSetHidden} label={t('transactions.hideSelected')} onPress={() => void setHiddenSelected(true)} size="sm" variant="secondary" /> : null}
            {allSelectedHidden ? <UiButton disabled={scopeLocked || !onSetHidden} label={t('transactions.unhideSelected')} onPress={() => void setHiddenSelected(false)} size="sm" variant="secondary" /> : null}
            {onBulkTag && bulkTagGroups.length > 0 ? <UiButton disabled={scopeLocked || noneSelected} label={t('transactions.bulk.tag')} onPress={() => setBulkTagOpen(true)} size="sm" variant="secondary" /> : null}
            {onBulkDelete ? <UiButton disabled={scopeLocked || noneSelected} label={t('transactions.bulk.delete')} onPress={deleteSelected} size="sm" variant="secondary" /> : null}
            {noneSelected ? null : <UiButton disabled={scopeLocked} label={t('transactions.clearSelection')} onPress={clearSelection} size="sm" variant="ghost" />}
            <UiButton disabled={scopeLocked} label={t('common.done')} onPress={() => { clearSelection(); setSelecting(false) }} size="sm" variant="ghost" />
          </View>
          {pickerOpen ? (
            <ScrollView accessibilityRole="menu" accessibilityLabel={t('transactions.categoryPicker')} keyboardShouldPersistTaps="handled" style={styles.picker}>
              <Text accessibilityRole="header" variant="metaStrong">{t('transactions.assignCategory')}</Text>
              {categories.status === 'loading' ? <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('transactions.categoriesLoading')}</Text> : null}
              {categories.status === 'error' ? <Text accessibilityRole="alert" tone="muted" variant="meta">{t('transactions.categoriesError')}</Text> : null}
              {categories.status === 'loaded' ? categoryChoices.map((category, index) => (
                <Pressable
                  key={category.id}
                  accessibilityRole="menuitem"
                  accessibilityLabel={t('transactions.assignCategoryNamed', { category: category.name })}
                  disabled={scopeLocked}
                  onPress={() => void assignCategory(category)}
                  style={({ pressed }) => [styles.categoryChoice, index > 0 && { borderTopWidth: 1, borderTopColor: palette.border }, pressed && { backgroundColor: palette.muted }, scopeLocked && styles.dimmed]}
                >
                  <EntityMark icon={{ name: category.icon, bgColor: category.color }} size="sm" />
                  <Text variant="meta">{category.name}</Text>
                </Pressable>
              )) : null}
            </ScrollView>
          ) : null}
          {confirmation?.type === 'delete' ? (
            <DeleteConfirmation
              confirmation={confirmation}
              pending={mutationPending}
              palette={palette}
              onCancel={() => setConfirmation(null)}
              onConfirm={() => void confirmBulkAction()}
              onHideSynced={onSetHidden && confirmation.synced && confirmation.synced.length > 0 ? () => { const ids = confirmation.synced ?? []; setConfirmation(null); void hideIds(ids) } : undefined}
            />
          ) : confirmation ? (
            <View accessible accessibilityRole="alert" style={[styles.confirmation, { borderTopColor: palette.border }]}>
              <Text accessibilityRole="header" variant="metaStrong">{t(confirmation.type === 'category' ? 'transactions.confirmCategoryTitle' : confirmation.type === 'hidden' ? (confirmation.hidden ? 'transactions.confirmHideTitle' : 'transactions.confirmUnhideTitle') : 'transactions.confirmReviewTitle')}</Text>
              <Text variant="meta">{confirmation.type === 'category'
                ? t('transactions.confirmCategoryMessage', { count: confirmation.count, category: confirmation.category.name })
                : confirmation.type === 'hidden'
                  ? t(confirmation.hidden ? 'transactions.confirmHideMessage' : 'transactions.confirmUnhideMessage', { count: confirmation.count })
                  : t('transactions.confirmReviewMessage', { count: confirmation.count })}</Text>
              <View style={styles.inlineActions}>
                <UiButton disabled={mutationPending} label={t('transactions.cancel')} onPress={() => setConfirmation(null)} variant="secondary" />
                <UiButton disabled={mutationPending} label={mutationPending ? t('transactions.updating') : t(confirmation.type === 'category' ? 'transactions.confirmCategory' : confirmation.type === 'hidden' ? (confirmation.hidden ? 'transactions.confirmHide' : 'transactions.confirmUnhide') : 'transactions.confirmReview')} onPress={confirmBulkAction} />
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
    </SafeAreaView>
    <OptionSheet
      groups={bulkTagGroups}
      mode="menu"
      onClose={() => setBulkTagOpen(false)}
      onSelect={(value: string) => void tagSelected(value)}
      title={t('transactions.bulk.tagTitle', { count: scopeCount })}
      visible={bulkTagOpen}
    />
    {deleteRow ? (
      <Sheet
        closeLabel={t('transactions.close')}
        footer={(
          <View style={styles.inlineActions}>
            <UiButton disabled={deleteRowPending} label={t('transactions.cancel')} onPress={() => setDeleteRowId(null)} variant="secondary" />
            {deleteRow.bankSynced
              ? (onSetHidden && !deleteRow.hidden ? <UiButton disabled={deleteRowPending} label={t('transactions.bulk.hideInstead', { count: 1 })} onPress={() => void hideDeleteRow()} /> : null)
              : <UiButton disabled={deleteRowPending} label={deleteRowPending ? t('transactions.updating') : t('transactions.bulk.confirmDelete', { count: 1 })} onPress={() => void confirmDeleteRow()} variant="destructive" />}
          </View>
        )}
        onClose={() => { if (!deleteRowPending) setDeleteRowId(null) }}
        title={deleteRow.bankSynced ? t('transactions.bulk.onlySyncedTitle', { count: 1 }) : t('transactions.bulk.deleteTitle', { count: 1 })}
        visible
      >
        <View style={styles.sheetSection}>
          <Text variant="meta">{transactionTitle(deleteRow, t) ?? t('transactions.unnamed')}</Text>
          <Text tone="muted" variant="meta">{deleteRow.bankSynced ? t('transactions.bulk.deleteOnlySynced', { count: 1 }) : t('transactions.bulk.deleteMessage')}</Text>
          {deleteRowError ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{deleteRowError}</Text> : null}
        </View>
      </Sheet>
    ) : null}
    {splitRow ? (
      <TransactionSplitScreen
        categories={categoryChoices}
        error={splitError}
        locale={locale}
        onClose={() => { if (!splitSaving) setSplitId(null) }}
        onRemove={onRemoveSplit ? removeSplit : undefined}
        onSave={saveSplit}
        pending={splitSaving}
        transaction={splitRow}
      />
    ) : null}
    </View>
  )
}

/**
 * The bulk delete's confirmation: the count, and why rows the bank sent are skipped (the next
 * sync would send them again), with hiding offered for them. With every matching row selected the
 * bank rows among them are not known, so it says they are skipped without counting them.
 */
function DeleteConfirmation({ confirmation, pending, palette, onCancel, onConfirm, onHideSynced }: Readonly<{
  confirmation: Extract<FrozenBulkAction, { type: 'delete' }>
  pending: boolean
  palette: Palette
  onCancel: () => void
  onConfirm: () => void
  onHideSynced?: () => void
}>) {
  const { t } = useTranslation()
  const syncedCount = confirmation.synced?.length ?? null
  const deletable = syncedCount === null ? confirmation.count : confirmation.count - syncedCount
  const onlySynced = syncedCount !== null && syncedCount > 0 && deletable === 0
  return (
    <View accessible accessibilityRole="alert" style={[styles.confirmation, { borderTopColor: palette.border }]}>
      <Text accessibilityRole="header" variant="metaStrong">{onlySynced ? t('transactions.bulk.onlySyncedTitle', { count: confirmation.count }) : t('transactions.bulk.deleteTitle', { count: deletable })}</Text>
      <Text variant="meta">{onlySynced ? t('transactions.bulk.deleteOnlySynced', { count: confirmation.count }) : t('transactions.bulk.deleteMessage')}</Text>
      {!onlySynced && syncedCount !== null && syncedCount > 0 ? <Text variant="meta">{t('transactions.bulk.syncedNote', { count: syncedCount })}</Text> : null}
      {syncedCount === null ? <Text variant="meta">{t('transactions.bulk.matchingSyncedNote')}</Text> : null}
      <View style={styles.inlineActions}>
        <UiButton disabled={pending} label={t('transactions.cancel')} onPress={onCancel} variant="secondary" />
        {onHideSynced && syncedCount !== null && syncedCount > 0 ? <UiButton disabled={pending} label={t('transactions.bulk.hideInstead', { count: syncedCount })} onPress={onHideSynced} variant="outline" /> : null}
        {onlySynced ? null : <UiButton disabled={pending} label={pending ? t('transactions.updating') : t('transactions.bulk.confirmDelete', { count: deletable })} onPress={onConfirm} variant="destructive" />}
      </View>
    </View>
  )
}

/** The currency an edited amount is typed in: the account's when it asks what the account was charged. */
const editedCurrency = (item: TransactionViewModel) => item.chargedCurrency ?? item.settlementCurrency

const isSelectable = (transaction: TransactionViewModel) => !transaction.synthetic && Number.isSafeInteger(transaction.id) && transaction.id > 0

type TransactionRowProps = Readonly<{
  item: TransactionViewModel
  /**
   * On the page only for its unsaved changes, as last seen: the list no longer has it (`missing`),
   * it was deleted (`gone`), or the list is not there to tell. Only its editor is offered.
   */
  kept: 'missing' | 'gone' | 'waiting' | null
  isFirst: boolean
  /** Opens a month: the row carries web's month line ("October 2025") above it. */
  monthStart: boolean
  /** Opens a day: the row carries the date, the day's other rows leave its place empty. */
  dayStart: boolean
  /** Off on one account's own list, where the back link names it. */
  showAccount: boolean
  expanded: boolean
  /** The row's account is one the caller can only view: details only, no change. */
  readOnly: boolean
  selecting: boolean
  selected: boolean
  scopeLocked: boolean
  mutationPending: boolean
  reviewing: boolean
  editing: EditingBundle | null
  canEditAmount: boolean
  canEditTags: boolean
  onEditTags: (id: number) => void
  onToggleExpand: (id: number) => void
  onToggleSelect: (id: number) => void
  onMarkReviewed: (id: number) => void
  onStartEditAmount: (item: TransactionViewModel) => void
  onOpenMenu: (id: number) => void
  onChooseCategory?: (id: number) => void
  onCreateRule?: (item: TransactionViewModel) => void
  onOpenInstallmentPlan?: (item: TransactionViewModel) => void
  /** Opens the full-screen split editor for this row. */
  onSplit?: (id: number) => void
  /** Whether the Split action is offered at all (the route provides a handler). */
  canSplit: boolean
  /** Compares an entry with the bank's transaction; offered only on `bankMatchable` rows. */
  onMatchBank?: (item: TransactionViewModel) => void
  /** Says whether the bank's balance already has the entry; offered only on `bankWaitAnswerable` rows. */
  onAnswerBankWait?: (id: number, included: boolean) => void
  /** Opens "Mark as reimbursement"; offered only on ordinary money in. */
  onMarkReimbursement?: (item: TransactionViewModel) => void
  /** Opens "Split with group", or a shared row's shares. */
  onSplitWithGroup?: (item: TransactionViewModel) => void
  /** Asks to remove one link (the screen confirms first). Omitted, links show without Unlink. */
  onUnlinkReimbursement?: (item: TransactionViewModel, link: ReimbursementLinkDto) => void
  onOpenLinked: (linked: LinkedTransactionDto) => void
  unlinkPending: boolean
  /** Why the last change to this row was refused. */
  refusal: string | null
  /** Only on a row refused for the loan it pays, when the reader can open it. */
  onOpenLoan?: (loanKeys: readonly number[]) => void
  /** Why the last unlink on this row failed. */
  unlinkError: string | null
  /** The household; with more than one member the row says whose it is. */
  members: HouseholdMembersModel
  /** Opens "Spent by" for this row. Omitted, it is not offered. */
  onSpentBy?: (id: number) => void
  onSaveOpeningBalance?: SaveOpeningBalance
  palette: Palette
  locale: string
}>

/**
 * Web's phone ledger row (`MobileTransactionsList`, ledger layout): the day once, the category's
 * icon, the name and amount with the "…" menu after them, then muted lines for the account and the
 * category, and "Needs review" in warning text. Tapping the row opens its details in place.
 *
 * Memoized so an unrelated state change elsewhere on the screen doesn't make
 * every visible row re-run its date/currency formatting.
 */
const TransactionRow = memo(function TransactionRow({
  item,
  kept,
  isFirst,
  monthStart,
  dayStart,
  showAccount,
  expanded,
  readOnly,
  selecting,
  selected,
  scopeLocked,
  mutationPending,
  reviewing,
  editing,
  canEditAmount,
  canEditTags,
  onEditTags,
  onToggleExpand,
  onToggleSelect,
  onMarkReviewed,
  onStartEditAmount,
  onOpenMenu,
  onChooseCategory,
  onCreateRule,
  onOpenInstallmentPlan,
  onSplit,
  canSplit,
  onMatchBank,
  onAnswerBankWait,
  onMarkReimbursement,
  onSplitWithGroup,
  onUnlinkReimbursement,
  onOpenLinked,
  unlinkPending,
  refusal,
  onOpenLoan,
  unlinkError,
  members,
  onSpentBy,
  onSaveOpeningBalance,
  palette,
  locale,
}: TransactionRowProps) {
  const { hidden: amountsHidden } = usePrivacyMode()
  const { t } = useTranslation()
  const installmentLabel = useInstallmentLabel()
  // With no exchange rate there is no amount in the user's currency: the row shows its original one.
  const shownValue = item.fx.status === 'missing' ? item.fx.amount : item.amount
  const shownCurrency = item.fx.status === 'missing' ? item.fx.currency : item.currency
  const amount = formatAvailableMoney(shownValue, shownCurrency, locale, t, amountsHidden)
  // An opening balance is what was there, not money in: no plus, no colour, no direction.
  const isMoneyIn = !item.synthetic && shownValue !== null && shownValue > 0
  const signedAmount = isMoneyIn ? `+${amount}` : amount
  const fxCopy = describeFxState(item.fx, t, locale)
  const direction = item.synthetic ? null : t(`transactions.${item.direction === 'unknown' ? 'amount' : item.direction}`)
  const fullDate = formatTransactionDate(item.date, locale)
  // The quiet "= 15,55" under the amount while the draft is an expression.
  const amountExpressionHint = editing
    ? (() => {
        const result = amountExpressionResult(editing.amountDraft, locale, editedCurrency(item))
        return result === null ? null : `= ${formatNumberInput(result, locale)}`
      })()
    : null
  const title = item.synthetic ? t('recentTransactions.initialBalance') : transactionTitle(item, t) ?? t('transactions.unnamed')
  const account = item.accountName ?? t('transactions.accountUnavailable')
  const stored = isSelectable(item)
  const editable = stored && !readOnly && !kept
  const selectable = selecting && editable
  const dateEditable = editableDayOf(item) !== null
  const dateRefusal = editing ? dateDraftRefusal(item, editing.dateDraft) : null
  // A row shared in an expense group: its split is the group's, one line per person.
  const groupShare = groupShareOf(item)
  // A split row shows its count in place of the one category, as web's ledger does.
  const splitLabel = groupShare
    ? t('expenseGroups.split.sharedIn')
    : item.isSplit ? t('transactions.split.summary', { count: splitCategoryCount(item.splits) }) : null
  const installment = item.installment ? installmentLabel(item.installment) : null
  const categoryLabel = item.category ? translateCategoryName(item.category, t, item.categoryIsSystem) : null
  const matchLabel = item.matchSuggestion ? t('transactions.match.badge') : null
  const bankWait = bankWaitCopy(item)
  const bankWaitMark = bankWait?.mark ? t(bankWait.mark) : null
  const badgeKind = reimbursementBadge(item)
  const badgeLabel = badgeKind ? t(`transactions.reimbursement.badges.${badgeKind}`) : null
  const hasExpiredLink = item.reimbursements.some((link) => link.expired)
  const hasReducedLink = item.reimbursements.some(isReducedReimbursementLink)
  const role = reimbursementRoleOf(item)
  const memberMark = attributionMark(item.attribution, members)
  const memberName = memberMark ? attributionName(memberMark, t) : null
  const figure = shownValue !== null && shownCurrency !== null
    ? <Amount currency={shownCurrency} delta={isMoneyIn} locale={locale} size="amountBase" value={shownValue} />
    : <Text variant="amountBase">{amount}</Text>

  return (
    // Months are separated by space and a strong heading; rows within a month by hairlines.
    <View style={[!monthStart && { borderTopWidth: 1, borderTopColor: palette.border }, item.hidden && styles.hiddenRow]}>
      {monthStart ? <ListGroupHeading first={isFirst} title={formatMonth(item.date, locale)} variant="heading" /> : null}
      <ListRow
        accessibilityLabel={[title, installment, account, signedAmount, direction, fullDate, splitLabel, matchLabel, bankWaitMark, badgeLabel, memberName ? `${t('memberAttribution.spentBy')}: ${memberName}` : null, fxCopy ? `${fxCopy.label}. ${fxCopy.hint}` : null].filter(Boolean).join(', ')}
        badge={(
          <>
            <InstallmentBadge installment={item.installment} />
            {badgeLabel ? <Badge label={badgeLabel} testID="transaction-reimbursement-badge" tone="outline" /> : null}
          </>
        )}
        density="comfortable"
        figure={figure}
        leading={selectable ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={t('transactions.selectTransaction', { name: title })}
            accessibilityState={{ checked: selected, disabled: scopeLocked }}
            disabled={scopeLocked}
            hitSlop={12}
            onPress={() => onToggleSelect(item.id)}
            style={({ pressed }) => [styles.checkbox, { borderColor: selected ? palette.primary : palette.input, backgroundColor: selected ? palette.primary : 'transparent' }, (pressed || scopeLocked) && styles.dimmed]}
          >
            {selected ? <Icon color={palette.primaryForeground} name="check" size={14} weight="bold" /> : null}
          </Pressable>
        ) : (
          <View style={styles.dated}>
            {/* The row's own label reads the date. */}
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.day}>
              {dayStart ? <DateBlock date={transactionDisplayDate(item.date)} testID="transaction-day" /> : null}
            </View>
            <EntityMark {...(item.mark ?? { glyph: 'tag' })} testID="transaction-mark" />
          </View>
        )}
        moreAccessibilityLabel={t('transactions.rowActions', { name: title })}
        onMorePress={item.synthetic || kept ? undefined : () => onOpenMenu(item.id)}
        // While selecting, the row is the checkbox's larger target; it never
        // opens details then, and a locked selection ignores it.
        onPress={() => { if (!selecting) onToggleExpand(item.id); else if (selectable && !scopeLocked) onToggleSelect(item.id) }}
        // With no "…" button, its width stays free so the amounts keep one right edge.
        style={item.synthetic || kept ? styles.withoutMenu : undefined}
        title={title}
        wholeWords
      >
        {showAccount || memberMark ? (
          <View style={styles.accountLine}>
            <MemberBadge mark={memberMark} testID="transaction-member-badge" />
            {showAccount ? <Text numberOfLines={1} style={styles.shrink} tone="muted" variant="meta">{account}</Text> : null}
          </View>
        ) : null}
        {splitLabel ?? categoryLabel ? <Text numberOfLines={1} tone="muted" variant="meta">{splitLabel ?? categoryLabel}</Text> : null}
        {matchLabel || bankWaitMark || !item.reviewed || item.hidden || fxCopy ? (
          <View style={styles.statusLine}>
            {/* Here and not beside the title, where it would leave a few letters of the merchant's name. */}
            {matchLabel ? <Text style={styles.statusText} testID="transaction-match" tone="warning" variant="meta">{matchLabel}</Text> : null}
            {!item.reviewed ? <Text style={styles.statusText} tone="warning" variant="meta">{t('transactions.needsReview')}</Text> : null}
            {bankWaitMark ? <Text style={styles.statusText} testID="transaction-bank-wait" tone="muted" variant="meta">{bankWaitMark}</Text> : null}
            {item.hidden ? <Text style={styles.statusText} tone="muted" variant="meta">{t('transactions.hidden')}</Text> : null}
            <FxStatusLabel locale={locale} state={item.fx} testID="transaction-fx-status" />
          </View>
        ) : null}
        <TagChips tags={item.tags} />
      </ListRow>
      {kept === 'missing' || kept === 'gone' ? <FormNotice>{t(`transactions.keptEdit.${kept}`)}</FormNotice> : null}
      {onChooseCategory && editable && !item.isSplit ? (
        <UiButton label={t('transactions.chooseCategory')} accessibilityLabel={t('transactions.insight.edit', { description: title })} variant="link" disabled={mutationPending} onPress={() => onChooseCategory(item.id)} />
      ) : null}
      {expanded && item.synthetic ? (
        <View style={[styles.details, { backgroundColor: palette.muted }]}>
          <OpeningBalanceDetails item={item} locale={locale} onSave={item.openingBalanceEditable && !readOnly ? onSaveOpeningBalance : undefined} />
        </View>
      ) : null}
      {expanded && !item.synthetic ? (
        <View style={[styles.details, { backgroundColor: palette.muted }]}>
          {item.merchantAvatar ? (
            <View style={styles.merchant}>
              <MerchantAvatar {...item.merchantAvatar} testID="transaction-merchant-avatar" />
              <Text style={styles.flex} variant="metaStrong">{item.merchantAvatar.name}</Text>
            </View>
          ) : null}
          <Detail label={t('transactions.rawDescription')} value={item.rawDescription ?? t('transactions.unavailable')} />
          <Detail label={t('transactions.settlement')} value={formatAvailableMoney(item.settlementAmount, item.settlementCurrency, locale, t, amountsHidden)} data />
          {/* An entry the bank's balance does not have is in no running balance; its state says why. */}
          {kept || (bankWait && item.bankWait !== 'in_balance') ? null : (
            <>
              <Detail label={t('transactions.balanceAfter')} value={formatAvailableMoney(item.balance, item.balanceCurrency, locale, t, amountsHidden)} data />
              <Detail label={t('transactions.convertedBalanceAfter')} value={formatAvailableMoney(item.convertedBalance, item.convertedBalanceCurrency, locale, t, amountsHidden)} data />
            </>
          )}
          {bankWait ? (
            <View style={styles.detail} testID="transaction-bank-wait-state">
              {bankWait.state ? <Text variant="metaStrong">{t(bankWait.state)}</Text> : null}
              {bankWait.notes ? <Text tone="muted" variant="meta">{bankWait.notes.map((note) => t(note)).join(' ')}</Text> : null}
            </View>
          ) : null}
          {memberName ? <Detail label={t('memberAttribution.spentBy')} value={memberName} /> : null}
          {item.isTransfer ? <Detail label={t('transactions.transfer.label')} value={transferDetail(item, t)} /> : null}
          {!item.isTransfer && !item.categoryCountsAsSpending ? <Detail label={t('transactions.transfer.spendingLabel')} value={t('transactions.transfer.notSpending')} /> : null}
          {item.installment ? <Detail label={t('installments.transactionDetail')} value={installment ?? ''} /> : null}
          {item.recurring ? <Detail label={t('transactions.recurring')} value={`${item.recurring.displayName} · ${t(`transactions.recurringType.${item.recurring.type}`)}`} /> : null}
          {groupShare ? (
            <View style={styles.detail} testID="transaction-group-shares">
              <Text tone="muted" variant="label">{t('expenseGroups.split.shares')}</Text>
              <View style={styles.splitLines}>
                {groupShare.shares.map((line) => (
                  <View key={line.memberKey} style={styles.splitLine}>
                    <View style={styles.flex}>
                      <Text variant="meta">{line.name}</Text>
                      {!line.isHouseholdMember ? <Text tone="muted" variant="label">{t('expenseGroups.outsideHousehold')}</Text> : null}
                    </View>
                    <Amount currency={item.settlementCurrency} locale={locale} size="amountSmall" value={line.amount} />
                  </View>
                ))}
              </View>
            </View>
          ) : item.isSplit ? (
            <View style={styles.detail}>
              <Text tone="muted" variant="label">{t('transactions.split.lines')}</Text>
              <View style={styles.splitLines}>
                {item.splits.map((line) => (
                  <View key={line.transactionSplitKey} style={styles.splitLine}>
                    <View style={styles.flex}>
                      <Text variant="meta">{line.category ? displayCategoryName(line.category, t) : t('transactions.split.uncategorized')}</Text>
                      {line.notes ? <Text tone="muted" variant="label">{line.notes}</Text> : null}
                    </View>
                    <Amount
                      currency={line.appuserAmount != null ? item.currency : item.settlementCurrency}
                      locale={locale}
                      size="amountSmall"
                      value={line.appuserAmount ?? line.amount}
                    />
                  </View>
                ))}
              </View>
            </View>
          ) : null}
          {item.reimbursements.length > 0 ? (
            <View style={styles.detail} testID="transaction-reimbursements">
              <Text tone="muted" variant="label">{hasExpiredLink || hasReducedLink ? t('transactions.reimbursement.links') : role === 'expense' ? t('transactions.reimbursement.reimbursedBy') : t('transactions.reimbursement.reimburses')}</Text>
              <View style={styles.splitLines}>
                {item.reimbursements.map((link) => {
                  const other = linkedSide(link, item.id)
                  const name = linkedTitle(other) ?? t('transactions.unnamed')
                  const when = other.transactionDate ? formatShortDate(other.transactionDate, locale) : null
                  const status = link.expired ? t('transactions.reimbursement.expiredLink') : isReducedReimbursementLink(link) ? t('transactions.reimbursement.reducedLink') : null
                  const meta = [when, other.accountName, status].filter(Boolean).join(' · ')
                  const description = (
                    <View style={styles.flex}>
                      <Text style={link.expired ? undefined : styles.underlined} variant="meta">{name}</Text>
                      {meta ? <Text tone="muted" variant="label">{meta}</Text> : null}
                    </View>
                  )
                  return (
                    <View key={link.transactionReimbursementKey} style={styles.splitLine}>
                      {link.expired ? description : (
                        <Pressable
                          accessibilityLabel={t('transactions.reimbursement.open', { name })}
                          accessibilityRole="link"
                          hitSlop={8}
                          onPress={() => onOpenLinked(other)}
                          style={({ pressed }) => [styles.linkTarget, pressed && styles.dimmed]}
                        >
                          {description}
                          <Icon color={palette.mutedForeground} name="chevron-right" size={14} />
                        </Pressable>
                      )}
                      <Amount currency={link.currencyCode} locale={locale} size="amountSmall" value={reimbursementLinkAmount(link)} />
                      {editable && onUnlinkReimbursement ? (
                        <UiButton
                          accessibilityLabel={t('transactions.reimbursement.unlinkNamed', { name })}
                          disabled={mutationPending || unlinkPending}
                          label={t('transactions.reimbursement.unlink')}
                          onPress={() => onUnlinkReimbursement(item, link)}
                          size="sm"
                          variant="ghost"
                        />
                      ) : null}
                    </View>
                  )
                })}
              </View>
              {hasExpiredLink && editable && onUnlinkReimbursement ? (
                <Text tone="muted" variant="label">{t('transactions.reimbursement.expiredHint')}</Text>
              ) : null}
              {unlinkError ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{unlinkError}</Text> : null}
            </View>
          ) : null}
          {item.tags.length > 0 ? (
            <View style={styles.detail}>
              <Text tone="muted" variant="label">{t('tags.title')}</Text>
              <TagChips max={50} tags={item.tags} />
            </View>
          ) : null}
          {item.repayment ? <Detail label={t('transactions.repayment')} value={t(item.repayment.paused ? 'transactions.repaymentPausedValue' : 'transactions.repaymentValue', {
            name: item.repayment.loanNameHidden ? t('transactions.repaymentUnnamed') : item.repayment.loanName,
            // With no exchange rate the whole payment is only known in its own currency, as on the row.
            amount: item.repayment.paused && item.fx.status === 'missing'
              ? formatAvailableMoney(shownValue === null ? null : Math.abs(shownValue), shownCurrency, locale, t, amountsHidden)
              : formatAvailableMoney(item.repayment.spendingAmount, item.currency, locale, t, amountsHidden),
          })} /> : null}
          {stored && !kept ? <TransactionAttachmentsSection readOnly={readOnly} transactionId={item.id} /> : null}
          {(editable || editing?.dirty) && canEditAmount && editing ? (
            <View style={styles.amountEdit}>
              {dateEditable ? (
                <TransactionDateField
                  bankDay={bankDayOf(item)}
                  disabled={editing.amountSubmitting}
                  locale={locale}
                  onChange={editing.onDateChange}
                  refusal={dateRefusal}
                  value={editing.dateDraft}
                />
              ) : null}
              <TextField
                editable={!editing.amountSubmitting}
                hint={amountExpressionHint ?? (item.chargedCurrency ? t('transactionCreate.chargedAmountHint') : null)}
                {...expressionKeyboard}
                label={item.chargedCurrency ? t('transactionCreate.chargedAmount', { currency: item.chargedCurrency }) : t('transactions.editAmountInput')}
                invalid={editing.amountInvalid}
                onBlur={() => {
                  const result = amountExpressionResult(editing.amountDraft, locale, editedCurrency(item))
                  if (result !== null) editing.onAmountChange(formatNumberInput(result, locale))
                }}
                onChangeText={editing.onAmountChange}
                testID="transaction-edit-amount"
                value={editing.amountDraft}
              />
              {editing.amountInvalid ? <FormNotice tone="destructive">{t('transactions.editAmountInvalid')}</FormNotice> : null}
              <TextField
                editable={!editing.amountSubmitting}
                label={t('transactions.editDescriptionInput')}
                maxLength={255}
                multiline
                onChangeText={editing.onDescriptionChange}
                placeholder={t('transactions.descriptionPlaceholder')}
                value={editing.descriptionDraft}
              />
              {refusal && kept !== 'gone' ? <FormNotice tone="destructive">{refusal}</FormNotice> : null}
              {onOpenLoan && item.repayment ? (
                <UiButton icon="receipt-text" label={t('transactions.openLoan', { count: loansOf(item).length })} onPress={() => onOpenLoan(loansOf(item))} size="sm" variant="secondary" />
              ) : null}
              <View style={styles.inlineActions}>
                <UiButton disabled={editing.amountSubmitting} label={t('transactions.cancel')} onPress={editing.onCancel} variant="secondary" />
                <UiButton disabled={kept === 'gone' || editing.amountSubmitting || (!editing.amountReadable && ((item.settlementAmount !== null && item.chargedCurrency === null) || editing.amountDraft.trim() !== '')) || (dateEditable && !editing.dateDraft) || dateRefusal !== null} label={editing.amountSubmitting ? t('transactions.updating') : t(dateEditable || editing.descriptionDraft.trim() !== (item.description ?? '').trim() ? 'transactions.saveChanges' : 'transactions.saveAmount')} onPress={() => editing.onSave(item)} />
              </View>
            </View>
          ) : (
            <View style={styles.inlineActions}>
              {editable && onMatchBank && item.bankMatchable ? (
                <UiButton
                  disabled={mutationPending}
                  icon="link"
                  label={t(item.matchSuggestion ? 'transactions.match.compare' : 'transactions.match.action')}
                  onPress={() => onMatchBank(item)}
                  size="sm"
                  variant={item.matchSuggestion ? undefined : 'secondary'}
                />
              ) : null}
              {editable && onAnswerBankWait && bankWait && item.bankWaitAnswerable ? (
                <UiButton
                  disabled={mutationPending}
                  label={t(item.bankWait === 'in_balance' ? 'transactions.bankWait.notInBalance' : 'transactions.bankWait.inBalance')}
                  onPress={() => onAnswerBankWait(item.id, item.bankWait !== 'in_balance')}
                  size="sm"
                  variant="secondary"
                />
              ) : null}
              {editable && !item.reviewed ? (
                <UiButton
                  disabled={mutationPending || reviewing}
                  label={reviewing ? t('transactions.markingReviewed') : t('transactions.markReviewed')}
                  onPress={() => onMarkReviewed(item.id)}
                  size="sm"
                />
              ) : null}
              {editable && canEditAmount ? (
                <UiButton disabled={mutationPending} icon="pencil" label={t(dateEditable ? 'transactions.editTransaction' : 'transactions.editAmount')} onPress={() => onStartEditAmount(item)} size="sm" variant="secondary" />
              ) : null}
              {editable && canEditTags ? (
                <UiButton disabled={mutationPending} icon="tag" label={t('tags.edit')} onPress={() => onEditTags(item.id)} size="sm" variant="secondary" />
              ) : null}
              {editable && onSpentBy ? (
                <UiButton disabled={mutationPending} icon="users" label={t('memberAttribution.spentBy')} onPress={() => onSpentBy(item.id)} size="sm" variant="secondary" />
              ) : null}
              {stored && item.installment && onOpenInstallmentPlan ? (
                <UiButton disabled={mutationPending} icon="calendar" label={t('installments.viewPlan')} onPress={() => onOpenInstallmentPlan(item)} size="sm" variant="secondary" />
              ) : null}
              {editable && onCreateRule ? (
                <UiButton disabled={mutationPending} icon="sliders-horizontal" label={t('rules.createFromTransaction')} onPress={() => onCreateRule(item)} size="sm" variant="secondary" />
              ) : null}
              {/* A shared row's split is the group's: it is edited from "Edit shares", never here. */}
              {editable && canSplit && onSplit && !groupShare && canSplitTransaction(item) ? (
                <UiButton disabled={mutationPending} icon="split" label={item.isSplit ? t('transactions.split.edit') : t('transactions.split.action')} onPress={() => onSplit(item.id)} size="sm" variant="secondary" />
              ) : null}
              {editable && onMarkReimbursement && !groupShare && canMarkAsReimbursement(item) ? (
                <UiButton disabled={mutationPending} icon="link" label={t('transactions.reimbursement.action')} onPress={() => onMarkReimbursement(item)} size="sm" variant="secondary" />
              ) : null}
              {editable && onSplitWithGroup && (groupShare || canSplitWithGroup(item)) ? (
                <UiButton disabled={mutationPending} icon="users" label={groupShare ? t('expenseGroups.split.editShares') : t('expenseGroups.split.action')} onPress={() => onSplitWithGroup(item)} size="sm" variant="secondary" />
              ) : null}
            </View>
          )}
        </View>
      ) : null}
      {refusal && !editing ? <View style={styles.refusal}><FormNotice tone="destructive">{refusal}</FormNotice></View> : null}
    </View>
  )
})

/**
 * What an entry on a bank-connected account says about the bank's balance (`BankWait`): the quiet
 * mark on its row, and the state and note in its details. An entry still to come says only from when
 * it counts, and one no expected balance counts, hidden or with no rate, does not say that it does.
 * What to do about one the bank did not send is said only to who can answer.
 */
function bankWaitCopy({ bankWait, bankWaitAnswerable, chargedCurrency, hidden }: TransactionViewModel): Readonly<{ mark?: string; notes?: readonly string[]; state?: string }> | null {
  const counts = !hidden && chargedCurrency === null
  switch (bankWait) {
    case 'waiting': return { mark: 'transactions.bankWait.waiting', state: 'transactions.bankWait.waiting', ...(counts ? { notes: ['transactions.bankWait.waitingNote'] } : {}) }
    case 'not_sent': return {
      mark: 'transactions.bankWait.notSent',
      notes: ['transactions.bankWait.notSentNote', ...(bankWaitAnswerable ? ['transactions.bankWait.notSentAnswerNote'] : [])],
      state: 'transactions.bankWait.notSent',
    }
    case 'upcoming': return counts ? { notes: ['transactions.bankWait.upcomingNote'] } : {}
    case 'in_balance': return { state: 'transactions.bankWait.inBalance' }
    default: return null
  }
}

function formatAvailableMoney(
  value: number | null,
  currency: string | null,
  locale: string,
  t: (key: string) => string,
  amountsHidden: boolean,
): string {
  if (value === null && currency === null) return t('transactions.amountAndCurrencyUnavailable')
  if (value === null) return t('transactions.amountUnavailable')
  if (currency === null) {
    const number = amountsHidden ? PRIVACY_MASK : formatNumber(value, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    return `${number} · ${t('transactions.currencyUnavailable')}`
  }
  return formatMoneyForDisplay(value, { locale, currency }, amountsHidden)
}

/** "To <name>" for an outgoing transfer with a destination; otherwise that it is left out of totals. */
function transferDetail(item: TransactionViewModel, t: TFunction): string {
  const destination = item.transferDestination
  if (!destination) return t('transactions.transfer.excluded')
  return t('transactions.transfer.to', { name: transferDestinationName(destination, t) })
}

function Detail({ label, value, data = false }: { label: string; value: string; data?: boolean }) {
  return (
    <View style={styles.detail}>
      <Text tone="muted" variant="label">{label}</Text>
      <Text variant={data ? 'amount' : 'meta'}>{value}</Text>
    </View>
  )
}

function Loading({ palette, label, backLink }: { palette: Palette; label: string; backLink: React.ReactNode }) {
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <View style={styles.loading}>
        {backLink}
        <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.loadingBars}>
          {[160, 358, 240, 320, 320].map((width, index) => <View key={index} style={[styles.skeleton, { width, backgroundColor: palette.muted }, index === 1 && styles.skeletonButton]} />)}
        </View>
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8], ...paddedPageColumn },
  headerGroup: { width: '100%', gap: themeTokens.spacing[4], paddingBottom: themeTokens.spacing[2] },
  titleBlock: { gap: themeTokens.spacing[3] },
  // The glyph's 44pt target overhangs the title row so the drawn glyph sits on the gutter.
  ledgerControls: { gap: themeTokens.spacing[3] },
  notice: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[3], gap: themeTokens.spacing[2] },
  footerGroup: { width: '100%', alignItems: 'flex-start', gap: themeTokens.spacing[3], paddingTop: themeTokens.spacing[3] },
  option: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[2] },
  sheetSection: { gap: themeTokens.spacing[3] },
  sectionHead: { gap: themeTokens.spacing[1] },
  dateRow: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[3] },
  dateCell: { flexGrow: 1, flexBasis: 140 },
  dated: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  day: { width: 36 },
  // The list row's "…" button and the gap before it.
  withoutMenu: { paddingRight: 32 + themeTokens.spacing[3] },
  accountLine: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  shrink: { flexShrink: 1 },
  merchant: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  hiddenRow: { opacity: 0.5 },
  statusLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: themeTokens.spacing[2], rowGap: themeTokens.spacing[1] },
  statusText: { fontWeight: '500' },
  checkbox: { width: 20, height: 20, borderWidth: 1, borderRadius: themeTokens.radius.sm, alignItems: 'center', justifyContent: 'center' },
  details: { padding: themeTokens.spacing[4], borderRadius: themeTokens.radius.lg, marginBottom: themeTokens.spacing[3], gap: themeTokens.spacing[3] },
  detail: { gap: 2 },
  splitLines: { gap: themeTokens.spacing[2] },
  splitLine: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  linkTarget: { flex: 1, minHeight: themeTokens.touchTarget.minimum - themeTokens.spacing[4], flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  underlined: { textDecorationLine: 'underline' },
  refusal: { paddingVertical: themeTokens.spacing[3] },
  amountEdit: { width: '100%', gap: themeTokens.spacing[3] },
  inlineActions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  empty: { width: '100%', alignItems: 'flex-start', paddingVertical: themeTokens.spacing[6], gap: themeTokens.spacing[2] },
  bulkBar: { borderTopWidth: 1, padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[3], maxHeight: '60%' },
  bulkSecondary: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  picker: { maxHeight: 240 },
  categoryChoice: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[1] },
  confirmation: { width: '100%', borderTopWidth: 1, paddingTop: themeTokens.spacing[3], gap: themeTokens.spacing[3] },
  dimmed: { opacity: 0.5 },
  failure: { flex: 1, maxWidth: 480, width: '100%', alignSelf: 'center', alignItems: 'flex-start', padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[3] },
  loading: { flex: 1, padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[6] },
  loadingBars: { gap: themeTokens.spacing[4] },
  skeleton: { height: 24, maxWidth: '100%', borderRadius: themeTokens.radius.sm },
  skeletonButton: { height: themeTokens.size.control, borderRadius: themeTokens.radius.md },
})
