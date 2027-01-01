import { chargeReviews } from '@wondermoney/shared/recurring-review'
import type { TFunction } from 'i18next'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, RefreshControl, ScrollView, StyleSheet, View, type ViewInstance } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { paddedPageColumn, pageColumn } from '@/components/ui/content-column'
import { DateBlock } from '@/components/ui/date-block'
import { EntityMark } from '@/components/ui/entity-mark'
import { useFigureRow } from '@/components/ui/figure-row'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormRow, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { IconButton } from '@/components/ui/icon-button'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { List, ListRow } from '@/components/ui/list-row'
import { Notice } from '@/components/ui/notice'
import { PageHeader } from '@/components/ui/page-header'
import { ProgressBar } from '@/components/ui/progress-bar'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { ScrollIntoViewContext, useMessageInView, useRefusal, useScrollIntoView } from '@/components/ui/scroll-into-view'
import { EmptyState, Section } from '@/components/ui/section'
import { Sheet } from '@/components/ui/sheet'
import { Text, type TextProps } from '@/components/ui/text'
import { useTimedDismissal } from '@/features/net-worth/use-timed-dismissal'
import { formatTransactionDate, transactionDateEnd, transactionDisplayDate } from '@/lib/dates/transaction-date'
import { translateCategoryName } from '@/lib/formatters/category-name'
import { formatNumberInput, parseNumberInput } from '@/lib/formatters/decimal-input'
import { midPhrase } from '@/lib/formatters/mid-phrase'
import { formatMoneyForDisplay } from '@/lib/formatters/money-display'
import { formatRelativeTime } from '@/lib/formatters/relative-time'
import { useChangedSinceOpening, useDiscardOnClose, useReportDirty } from '@/lib/navigation/discard-guard'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { useInspection, useInspectionViewport, type InspectionViewport } from '@/lib/telemetry/use-inspection'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'
import { FailureState, LoadingState } from '@/features/accounts/screen-states'
import { formatNumber } from '@/lib/formatters/number-format'

import type { RecurringDetectionResult, RecurringMetadataInput } from './recurring-contract'
import { dayKey } from './recurring-calendar'
import { RecurringMonthCalendar } from './recurring-month-calendar'
import type { RecurringMutation } from './use-recurring-mutations'
import type { RecurringAgendaGroup } from './recurring-calendar'
import type { RecurringRowViewModel, RecurringSummaryViewModel } from './recurring-view-model'

export type RecurringViewState =
  | { status: 'loading' | 'error' | 'invalid-response' | 'access-transition' | 'no-account' }
  | {
    status: 'loaded' | 'refresh-error'
    rows: readonly RecurringRowViewModel[]
    reviewAccounts?: Parameters<typeof chargeReviews>[1]
    summary: RecurringSummaryViewModel | null
    refreshing: boolean
    itemsLoading?: boolean
    itemsUnavailable?: boolean
    summaryLoading?: boolean
    summaryUnavailable?: boolean
    agenda?: readonly RecurringAgendaGroup[]
    agendaMonth?: string
    agendaLoading?: boolean
    agendaUnavailable?: boolean
  }
export type RecurringActionResult = 'success' | 'unknown' | 'demo' | 'read-only' | 'account-read-only' | 'mfa' | 'cancelled' | 'network' | 'invalid' | 'access' | 'category' | 'error'
/** Why a change did not happen. An unknown result has its own notice, with Refresh. */
type RecurringRefusal = Exclude<RecurringActionResult, 'success' | 'unknown'>
const refusalOf = (outcome: RecurringActionResult | undefined): RecurringRefusal | null => (outcome === undefined || outcome === 'success' || outcome === 'unknown' ? null : outcome)
export type RecurringScanResult = RecurringActionResult | { status: 'success'; counts: RecurringDetectionResult }
type CategoryOption = Readonly<{ id: number; isSystemCategory?: boolean; name: string }>
type Props = Readonly<{
  openReview?: boolean
  state: RecurringViewState
  /** Kept for callers; the section tabs carry navigation back to Accounts. */
  onBack: () => void
  onRefresh: () => void | Promise<void>
  onAddAccount?: () => void
  categories?: readonly CategoryOption[]
  categoriesUnavailable?: boolean
  demoReadOnly?: boolean
  /** The list, without the controls that scan, confirm, edit or add: for someone who can only view the household. */
  readOnly?: boolean
  /** The accounts shared with this person as view only: their payments are listed without any action. */
  readOnlyAccounts?: ReadonlySet<number>
  pending?: RecurringMutation | null
  scanNeedsRefresh?: boolean
  onScan?: () => Promise<RecurringScanResult>
  onConfirm?: (id: number) => Promise<RecurringActionResult>
  onDismiss?: (id: number) => Promise<RecurringActionResult>
  onRestore?: (id: number) => Promise<RecurringActionResult>
  onUpdate?: (id: number, metadata: RecurringMetadataInput) => Promise<RecurringActionResult>
  /** Something in the open editor differs from the payment it opened with. */
  onEditorDirtyChange?: (dirty: boolean) => void
  onAgendaMonthChange?: (month: string) => void
}>

const NO_ACCOUNTS: ReadonlySet<number> = new Set()
const CADENCE_PER_MONTH: Record<string, number> = { weekly: 52 / 12, biweekly: 26 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 }
const isCurrency = (value: string | null | undefined): value is string => typeof value === 'string' && /^[A-Z]{3}$/.test(value)

/**
 * Web's Bills & subscriptions (`accounts/recurring/recurring-client.tsx`) at phone width: the
 * estimated monthly total, what it is made of and the categories it falls in; then what needs
 * review, the next payments by date, the month's calendar and every recurring payment. "Scan
 * again" is the title row's one glyph.
 */
export function RecurringScreen({ state, openReview = false, onRefresh, onAddAccount, categories = [], categoriesUnavailable = false, demoReadOnly = false, readOnly = false, readOnlyAccounts = NO_ACCOUNTS, pending = null, scanNeedsRefresh = false, onScan, onConfirm, onDismiss, onRestore, onUpdate, onEditorDirtyChange, onAgendaMonthChange }: Props) {
  const { hidden } = usePrivacyMode()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [dismissRow, setDismissRow] = useState<RecurringRowViewModel | null>(null)
  const [editRow, setEditRow] = useState<RecurringRowViewModel | null>(null)
  /** A refused action and the payment it was for, or the scan: the message shows by the button that was pressed. */
  const [refusal, setRefusal, refusalTurn] = useRefusal<Readonly<{ at: number | 'scan'; reason: RecurringRefusal }>>()
  const [scanConfirm, setScanConfirm] = useState(false)
  const [scanResult, setScanResult] = useState<RecurringDetectionResult | null>(null)
  const [scanSubmitting, setScanSubmitting] = useState(false)
  const scanLock = useRef(false)
  // The timeline's "after now" is fixed per mount, as web's server reference time.
  const [now] = useState(() => Date.now())
  const today = dayKey(new Date(now))
  const [selectedDay, setSelectedDay] = useState(today)
  const viewport = useInspectionViewport()
  const { ref: scrollRef } = viewport.scroll
  const area = useScrollIntoView(scrollRef)
  const reviewY = useRef(0)
  const openedReview = useRef(false)
  const refuse = (at: number | 'scan', outcome: RecurringActionResult) => {
    const reason = refusalOf(outcome)
    setRefusal(reason && { at, reason })
  }
  const run = async (id: number, action: ((id: number) => Promise<RecurringActionResult>) | undefined) => {
    if (!action) return
    setRefusal(null)
    refuse(id, await action(id))
  }

  const title = t('recurring.title')
  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <LoadingState label={t('recurring.loading')} />
  if (!('rows' in state)) {
    if (state.status === 'no-account') {
      return (
        <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
          <ScrollView contentContainerStyle={styles.content}>
            <View style={styles.page}>
              <PageHeader title={title} />
              <EmptyState
                action={onAddAccount && !readOnly ? <Button icon="plus" label={t('accountsOverview.addAccount')} onPress={onAddAccount} /> : undefined}
                message={t('recurring.noAccount.message')}
                title={t('recurring.noAccount.title')}
              />
            </View>
          </ScrollView>
        </SafeAreaView>
      )
    }
    const key = state.status === 'invalid-response' ? 'invalid' : 'error'
    return <FailureState message={t(`recurring.${key}.message`)} onRetry={onRefresh} title={t(`recurring.${key}.title`)} />
  }

  const summary = state.summary
  // Web's recurring page words this with Intl.RelativeTimeFormat (numeric: 'auto').
  const checked = formatRelativeTime(summary?.lastDetectedAt, t, { style: 'calendar' })
  const checkedLine = checked ? t('recurring.lastChecked', { time: checked }) : t('recurring.neverChecked')
  const writesDisabled = demoReadOnly || pending !== null || scanNeedsRefresh
  const scanBusy = pending?.kind === 'detect'
  const scanDisabled = demoReadOnly || pending !== null || scanNeedsRefresh || state.refreshing
  const scanLabel = scanBusy ? t('recurring.scan.scanning') : t('recurring.scan.action')
  const rows = state.rows
  const reviewRows = rows.filter((row) => row.status === 'candidate' && row.needsReview)
    .sort((a, b) => b.occurrenceCount - a.occurrenceCount || a.name.localeCompare(b.name))
  const includedRows = rows.filter((row) => row.includedInSummary)
  const historyRows = rows.filter((row) => !(row.status === 'candidate' && row.needsReview))
  const activeCurrencyTotals = summary?.currencyTotals.filter((total) => total.count > 0) ?? []
  const summaryCurrencies = activeCurrencyTotals.map((total) => total.currency).filter(isCurrency)
  const hasUnknownCurrency = activeCurrencyTotals.some((total) => !isCurrency(total.currency))
  const itemCurrencies = [...new Set(rows.map((row) => row.currency).filter(isCurrency))]
  const canRetryRead = scanNeedsRefresh || state.status === 'refresh-error' || state.itemsUnavailable || state.summaryUnavailable || state.agendaUnavailable
  const showsSummary = summary !== null && (rows.length > 0 || state.itemsUnavailable)
  const sharedCurrency = hasUnknownCurrency ? null : summaryCurrencies.length === 1 ? summaryCurrencies[0]! : itemCurrencies.length === 1 ? itemCurrencies[0]! : null
  const currencyOf = (row: RecurringRowViewModel) => (isCurrency(row.currency) ? row.currency : sharedCurrency)
  const agenda = state.agendaMonth ? (
    <Section title={t('recurring.calendar')} variant="open">
      <RecurringMonthCalendar
        groups={state.agenda ?? []}
        loading={state.agendaLoading ?? false}
        locale={locale}
        month={state.agendaMonth}
        onMonthChange={(month) => onAgendaMonthChange?.(month)}
        onSelectDay={setSelectedDay}
        onToday={() => { setSelectedDay(today); onAgendaMonthChange?.(today.slice(0, 7)) }}
        selectedDay={selectedDay}
        today={today}
        unavailable={state.agendaUnavailable ?? false}
      />
    </Section>
  ) : null

  const refusalNotice = refusal ? <RefusalNotice key={refusalTurn} reason={refusal.reason} /> : null
  const scanRefusal = refusal?.at === 'scan' ? refusalNotice : null
  const canChange = (row: RecurringRowViewModel) => !readOnly && !(row.accountKey && readOnlyAccounts.has(row.accountKey.accountKey))
  const rowActions = (row: RecurringRowViewModel) => {
    if (!canChange(row)) return undefined
    const actions: React.ReactNode[] = []
    if (row.status === 'candidate') {
      actions.push(<Button accessibilityLabel={t('recurring.confirmMerchant', { merchant: row.name })} disabled={writesDisabled} key="confirm" label={t('recurring.confirm')} onPress={() => void run(row.id, onConfirm)} size="sm" testID="recurring-confirm" />)
      actions.push(<Button accessibilityLabel={t('recurring.notRecurringMerchant', { merchant: row.name })} disabled={writesDisabled} key="dismiss" label={t('recurring.notRecurring')} onPress={() => setDismissRow(row)} size="sm" testID="recurring-dismiss" variant="outline" />)
    } else if (row.status === 'confirmed') {
      actions.push(<Button accessibilityLabel={t('recurring.markNotRecurringMerchant', { merchant: row.name })} disabled={writesDisabled} key="dismiss" label={t('recurring.markNotRecurring')} onPress={() => setDismissRow(row)} size="sm" variant="ghost" />)
    } else if (row.status === 'dismissed') {
      actions.push(<Button accessibilityLabel={t('recurring.restoreMerchant', { merchant: row.name })} disabled={writesDisabled} key="restore" label={t('recurring.restore')} onPress={() => void run(row.id, onRestore)} size="sm" variant="outline" />)
    }
    actions.push(<Button accessibilityHint={row.name} accessibilityLabel={t('recurring.edit')} disabled={writesDisabled} key="edit" label={t('recurring.edit')} onPress={() => setEditRow(row)} size="sm" testID="recurring-edit" variant="ghost" />)
    // A quiet button's words start where the row's do.
    return (
      <>
        <View style={[styles.rowActions, row.status === 'confirmed' && styles.quietActions]}>{actions}</View>
        {refusal?.at === row.id ? <View style={styles.rowRefusal}>{refusalNotice}</View> : null}
      </>
    )
  }

  return <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
    <ScrollIntoViewContext value={area.scrollIntoView}>
      <ScrollView
        contentContainerStyle={styles.content}
        {...viewport.scroll}
        onLayout={(event) => { area.onLayout(event); viewport.scroll.onLayout() }}
        onScroll={(event) => { area.onScroll(event); viewport.scroll.onScroll() }}
        refreshControl={<RefreshControl onRefresh={() => void onRefresh()} refreshing={state.refreshing} tintColor={palette.primary} />}
      >
        <View style={styles.page}>
          <View style={styles.lead}>
            <PageHeader
              action={rows.length > 0 && !readOnly ? (
                <IconButton
                  accessibilityLabel={scanLabel}
                  disabled={scanDisabled}
                  icon="refresh-cw"
                  loading={scanBusy}
                  onPress={() => setScanConfirm(true)}
                  style={styles.overflow}
                />
              ) : undefined}
              provenance={state.summaryLoading ? undefined : checkedLine}
              title={title}
            />

            {canRetryRead || demoReadOnly || scanResult || (scanRefusal && rows.length > 0) ? (
              <View style={styles.notices}>
                {state.status === 'refresh-error' ? <Notice message={t('recurring.stale')} /> : null}
                {demoReadOnly ? <Notice message={t('recurring.demoReadOnly')} /> : null}
                {scanNeedsRefresh ? <Notice message={t('recurring.scan.unknown')} tone="warning" /> : null}
                {state.itemsUnavailable ? <Notice message={t('recurring.itemsUnavailable')} /> : null}
                {state.summaryUnavailable ? <Notice message={t('recurring.summaryUnavailable')} /> : null}
                {canRetryRead ? <Button label={t(scanNeedsRefresh ? 'common.refresh' : 'common.retry')} loading={state.refreshing} onPress={onRefresh} size="sm" variant="outline" /> : null}
                {scanResult ? <View accessibilityLiveRegion="polite" accessible style={[styles.quiet, { borderColor: palette.border }]}><Text variant="meta">{t('recurring.scan.result', scanResult)}</Text></View> : null}
                {rows.length > 0 ? scanRefusal : null}
              </View>
            ) : null}

            {state.summaryLoading ? <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('recurring.summaryLoading')}</Text> : null}
            {showsSummary ? (
              <RecurringLead
                currency={sharedCurrency}
                locale={locale}
                onReview={reviewRows.length > 0 ? () => scrollRef.current?.scrollTo({ y: reviewY.current, animated: true }) : undefined}
                summary={summary}
              >
                {includedRows.length > 0 ? <CategoryImpact currencyOf={currencyOf} locale={locale} rows={includedRows} /> : null}
              </RecurringLead>
            ) : null}
          </View>

          {rows.length === 0 ? (
            <>
              {agenda}
              {state.itemsLoading ? (
                <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('recurring.itemsLoading')}</Text>
              ) : state.itemsUnavailable ? null : <EmptyState
                action={readOnly ? undefined : <Button disabled={scanDisabled} icon="refresh-cw" label={scanBusy ? scanLabel : t('recurring.detectRecurring')} loading={scanBusy} onPress={() => setScanConfirm(true)} />}
                message={t(summary?.lastDetectedAt ? 'recurring.emptyScannedDescription' : 'recurring.emptyDescription')}
                title={t('recurring.emptyTitle')}
              />}
              {scanRefusal}
            </>
          ) : (
            <>
              {reviewRows.length > 0 ? (
                <View onLayout={(event) => {
                  reviewY.current = event.nativeEvent.layout.y
                  if (openReview && !openedReview.current && !state.summaryLoading) {
                    openedReview.current = true
                    scrollRef.current?.scrollTo({ y: reviewY.current, animated: false })
                  }
                }}>
                  <Section aside={formatNumber(reviewRows.length, locale)} title={t('recurring.needsReviewTitle')} variant="open">
                    <List>
                      {reviewRows.map((row, index) => {
                        const fallback = row.amount ?? row.averageAmount ?? row.lastAmount
                        const currency = currencyOf(row)
                        const usually = fallback === null
                          ? t('recurring.cadenceBasedEstimate')
                          : t('recurring.usuallyPerCharge', { amount: money(fallback, currency, locale, hidden) })
                        return (
                          <ListRow
                            actions={rowActions(row)}
                            density="comfortable"
                            figure={<RecurringAmount currency={currency} locale={locale} row={row} />}
                            leading={<RecurringMark row={row} />}
                            figureMeta={<Text tone="muted" variant="label">{t('recurring.paymentsSeen', { count: row.occurrenceCount })}</Text>}
                            key={row.id}
                            meta={[describe(row, t, locale), usually]}
                            separated={index > 0}
                            title={row.name}
                          />
                        )
                      })}
                    </List>
                  </Section>
                </View>
              ) : null}

              {!hidden && state.status === 'loaded' && state.reviewAccounts
                ? chargeReviews(rows, state.reviewAccounts).reduceRight<React.ReactNode>((next, review) => (
                  <ChargeReview viewport={viewport} key={review.change.id} review={review} locale={locale}>{next}</ChargeReview>
                ), null)
                : null}

              <Section title={t('recurring.upcoming')} variant="open">
                <Upcoming currencyOf={currencyOf} locale={locale} now={now} rows={includedRows} />
              </Section>

              {agenda}

              {historyRows.length > 0 ? (
                <Section title={t('recurring.allRecurringPayments')} variant="open">
                  <List>
                    {historyRows.map((row, index) => (
                      <ListRow
                        actions={rowActions(row)}
                        badge={row.status === 'confirmed' ? undefined : <StatusBadge row={row} />}
                        density="comfortable"
                        figure={<RecurringAmount currency={currencyOf(row)} locale={locale} row={row} />}
                        figureMeta={<Text tone="muted" variant="label">{cadenceLabel(row, t)}</Text>}
                        key={row.id}
                        leading={<RecurringMark row={row} />}
                        meta={[
                          [typeLabel(row, t), row.categoryName ? translateCategoryName(row.categoryName, t, row.categoryIsSystem) : t('recurring.uncategorized')].join(', '),
                          row.status === 'unknown' ? t('recurring.status.unknown') : null,
                        ]}
                        separated={index > 0}
                        title={row.name}
                      >
                        <View style={styles.facts}>
                          <Fact label={t('recurring.nextExpected')} value={formatDate(row.nextExpectedAt, locale)} />
                          <Fact label={t('recurring.lastPaid')} value={formatDate(row.lastSeenAt, locale)} />
                        </View>
                      </ListRow>
                    ))}
                  </List>
                </Section>
              ) : null}
            </>
          )}
        </View>
      </ScrollView>
    </ScrollIntoViewContext>
    {/* Opened by someone who could change the payment, these stay open: the refused save says why. */}
    {dismissRow ? <ConfirmDismiss onCancel={() => setDismissRow(null)} onConfirm={async () => { setRefusal(null); const outcome = await onDismiss?.(dismissRow.id); if (outcome === 'success') setDismissRow(null); return refusalOf(outcome) }} pending={pending?.kind === 'dismiss' && pending.id === dismissRow.id} row={dismissRow} /> : null}
    <MetadataEditor categories={categories} categoriesUnavailable={categoriesUnavailable} onCancel={() => setEditRow(null)} onDirtyChange={onEditorDirtyChange} onSave={async (metadata) => { if (!editRow) return null; setRefusal(null); const outcome = await onUpdate?.(editRow.id, metadata); if (outcome === 'success') setEditRow(null); return refusalOf(outcome) }} pending={pending?.kind === 'update' && pending.id === editRow?.id} row={editRow} />
    <ConfirmScan onCancel={() => setScanConfirm(false)} onConfirm={async () => { if (!onScan || scanLock.current) return; scanLock.current = true; setScanSubmitting(true); setRefusal(null); setScanResult(null); try { const outcome = await onScan(); setScanConfirm(false); if (typeof outcome === 'object') setScanResult(outcome.counts); else refuse('scan', outcome) } finally { scanLock.current = false; setScanSubmitting(false) } }} open={scanConfirm} pending={scanSubmitting || scanBusy} />
  </SafeAreaView>
}

const typeLabel = (row: RecurringRowViewModel, t: TFunction) => t(`recurring.type.${row.type}`)
/** What it is and how often it comes: "Bill, monthly". */
const describe = (row: RecurringRowViewModel, t: TFunction, locale: string) => `${typeLabel(row, t)}, ${midPhrase(cadenceLabel(row, t), locale)}`
const cadenceLabel = (row: RecurringRowViewModel, t: TFunction) => t(`recurring.cadence.${row.cadence}`)

function money(value: number, currency: string | null, locale: string, hidden: boolean) {
  return formatMoneyForDisplay(value, { locale, currency: isCurrency(currency) ? currency : null }, hidden)
}

function formatRange(min: number, max: number, currency: string | null, locale: string, hidden: boolean) {
  const low = Math.min(min, max)
  const high = Math.max(min, max)
  return low === high ? money(low, currency, locale, hidden) : `${money(low, currency, locale, hidden)}–${money(high, currency, locale, hidden)}`
}

/** A recurring date as the transaction it comes from is shown: a date-only booking on its own date. */
function formatDate(value: string | null, locale: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return '—'
  return formatTransactionDate(value, locale)
}

/** Web's `RecurringAmountDisplay`: the fixed amount, the min–max range, or the average / last charge. */
function amountRange(row: RecurringRowViewModel): Readonly<{ min: number; max: number }> | null {
  const single = (value: number | null) => (value === null ? null : { min: value, max: value })
  const type = row.amountType === 'unknown'
    ? (row.amountMin !== null || row.amountMax !== null ? 'variable' : row.amount !== null ? 'fixed' : null)
    : row.amountType
  if (type === 'fixed') return single(row.amount ?? row.averageAmount ?? row.lastAmount)
  if (row.amountMin !== null && row.amountMax !== null) return { min: row.amountMin, max: row.amountMax }
  return single(row.averageAmount ?? row.lastAmount)
}

/** An amount, or the two ends it falls between when the charge varies. */
function AmountRange({ min, max, currency, locale, size }: { min: number; max: number; currency: string | null; locale: string; size: 'amount' | 'amountBase' | 'amountLarge' }) {
  const { hidden } = usePrivacyMode()
  return min === max
    ? <Amount currency={isCurrency(currency) ? currency : null} locale={locale} size={size} value={min} />
    : <Text align="right" variant={size}>{formatRange(min, max, currency, locale, hidden)}</Text>
}

function RecurringAmount({ row, currency, locale }: { row: RecurringRowViewModel; currency: string | null; locale: string }) {
  const range = amountRange(row)
  return range ? <AmountRange {...range} currency={currency} locale={locale} size="amountBase" /> : <Text align="right" tone="muted" variant="amountBase">—</Text>
}

/** Web's `RecurringStatusBadge`: neutral for confirmed and detected, amber for needs review. */
function StatusBadge({ row }: { row: RecurringRowViewModel }) {
  const { t } = useTranslation()
  if (row.status === 'unknown') return null
  const key = row.status === 'candidate' ? (row.needsReview ? 'needsReview' : 'detected') : row.status
  const tone: BadgeTone = key === 'needsReview' ? 'warning' : key === 'confirmed' ? 'secondary' : 'muted'
  return <Badge label={t(`recurring.badge.${key}`)} tone={tone} />
}

/** Web's `RecurringTile`: the payment's category, or what kind of payment it is when it has none. */
function RecurringMark({ row }: { row: RecurringRowViewModel }) {
  return row.categoryMark ? <EntityMark icon={row.categoryMark} /> : <EntityMark glyph={row.type === 'bill' ? 'receipt-text' : 'repeat'} />
}

function ChargeReview({ review, locale, children, viewport }: {
  viewport: InspectionViewport
  review: ReturnType<typeof chargeReviews<RecurringRowViewModel>>[number]
  locale: string
  children: React.ReactNode
}) {
  const { item: row, accountName, change } = review
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { loaded, dismissed, dismiss } = useTimedDismissal(`charge-change.${change.id}`, Number.MAX_SAFE_INTEGER)
  const { offer, request, onShow, close, dismiss: trackDismissal } = useInspection('recurring_change', viewport, loaded && !dismissed)
  if (!loaded) return null
  if (dismissed) return children

  const payments = (
    <View style={styles.notices}>
      {([['latestCharge', change.latest], ['previousCharge', change.previous]] as const).map(([label, payment]) => (
        <View key={label} style={styles.charge}>
          <View>
            <Text variant="body">{t(`recurring.${label}`)}</Text>
            <Text tone="muted" variant="amountSmall">{formatDate(payment.date, locale)}</Text>
          </View>
          <Amount value={payment.amount} currency={change.currency} locale={locale} size="amount" />
        </View>
      ))}
    </View>
  )
  return (
    <Section title={t('recurring.chargeChanged')} variant="ruled">
      <View style={styles.lead}>
        <View style={styles.dated}>
          <RecurringMark row={row} />
          <Text style={styles.shrink} variant="bodyStrong">{row.name}</Text>
        </View>
        {payments}
        <View ref={offer} style={styles.chargeActions}>
          <Button label={t('recurring.viewSeries')} variant="link" onPress={() => { request(); setOpen(true) }} />
          <Button label={t('recurring.dismissChange')} variant="ghost" onPress={() => { trackDismissal(); dismiss() }} />
        </View>
      </View>
      <Sheet closeLabel={t('common.close')} title={row.name} visible={open} onShow={onShow} onClose={() => { close(); setOpen(false) }}>
        <View style={styles.lead}>
          <Text tone="muted" variant="meta">{[accountName, typeLabel(row, t), cadenceLabel(row, t)].filter(Boolean).join(' · ')}</Text>
          {payments}
          <View style={styles.charge}>
            <Text variant="body">{t('recurring.expectedCharge')}</Text>
            <RecurringAmount row={row} currency={row.currency} locale={locale} />
          </View>
          <View style={styles.charge}>
            <Text variant="body">{t('recurring.nextExpected')}</Text>
            <Text variant="amount">{formatDate(row.nextExpectedAt, locale)}</Text>
          </View>
        </View>
      </Sheet>
    </Section>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Text tone="muted" variant="label">{label}</Text>
      <Text variant="label">{value}</Text>
    </View>
  )
}

/**
 * Web's `RecurringLead`: what bills and subscriptions cost a month (a range when the charges
 * vary), what that is made of, and the categories it falls in (`children`). Charges in several
 * currencies, or with none, have no honest sum: each currency gets its own figure instead. The
 * review count scrolls to the queue.
 */
function RecurringLead({ summary, currency, locale, onReview, children }: { summary: RecurringSummaryViewModel; currency: string | null; locale: string; onReview?: () => void; children?: React.ReactNode }) {
  const { hidden } = usePrivacyMode()
  const { t } = useTranslation()
  const currencies = summary.currencyTotals.filter((total) => total.count > 0)
  const separate = currencies.length > 1 || currencies.some((total) => !isCurrency(total.currency))
  const none = currencies.length === 0 && summary.monthlyMaxTotal === 0
  const range = (min: number, max: number, code: string | null) => <AmountRange currency={code} locale={locale} max={max} min={min} size="amountLarge" />
  const review = summary.needsReviewCount > 0 ? (
    <LeadStat label={t('recurring.needsReviewTitle')}>
      <Pressable
        accessibilityLabel={`${t('recurring.reviewActionLabel')}, ${summary.needsReviewCount}`}
        accessibilityRole="button"
        disabled={!onReview}
        hitSlop={{ top: 24, bottom: 8, left: 8, right: 24 }}
        onPress={onReview}
      >
        <Text style={onReview ? styles.underline : undefined} tone="warning" variant="amountLarge">{formatNumber(summary.needsReviewCount, locale)}</Text>
      </Pressable>
    </LeadStat>
  ) : null
  return (
    <View style={styles.summary} testID="recurring-summary">
      <View style={styles.figure}>
        {separate ? null : !none && summary.monthlyMinTotal === summary.monthlyMaxTotal ? (
          <HeadlineFigure currency={currency} locale={locale} value={summary.monthlyMaxTotal} />
        ) : (
          // Two figures where the other pages have one, so each is smaller.
          <Text adjustsFontSizeToFit minimumFontScale={0.5} numberOfLines={1} tone={none ? 'muted' : 'default'} variant="figure">
            {none ? '—' : formatRange(summary.monthlyMinTotal, summary.monthlyMaxTotal, currency, locale, hidden)}
          </Text>
        )}
        <Text tone="muted" variant="meta">{t('recurring.monthlyEstimate')}</Text>
        <Text tone="muted" variant="label">{t('recurring.estimateHint')}</Text>
      </View>
      <LeadStats>
        {separate ? currencies.map((total) => (
          <LeadStat key={total.currency} label={isCurrency(total.currency) ? total.currency : t('recurring.currencyUnavailable')}>
            {isCurrency(total.currency) || total.count === 1 ? range(total.monthlyMinTotal, total.monthlyMaxTotal, total.currency) : <Text tone="muted" variant="amountLarge">—</Text>}
          </LeadStat>
        )) : (
          <>
            <LeadStat label={t('recurring.subscriptions')}>{range(summary.subscriptionMinTotal, summary.subscriptionMaxTotal, currency)}</LeadStat>
            <LeadStat label={t('recurring.bills')}>{range(summary.billMinTotal, summary.billMaxTotal, currency)}</LeadStat>
          </>
        )}
        {review}
      </LeadStats>
      {children}
    </View>
  )
}

const UPCOMING_SHOWN = 6

/**
 * Web's `RecurringUpcomingTimeline`: the next payments, soonest first: the day, what it is and how
 * much. A date-only expected date stays until its own day is over on the device's calendar.
 */
function Upcoming({ rows, currencyOf, locale, now }: { rows: readonly RecurringRowViewModel[]; currencyOf: (row: RecurringRowViewModel) => string | null; locale: string; now: number }) {
  const { t } = useTranslation()
  const [showAll, setShowAll] = useState(false)
  const upcoming = rows
    .filter((row) => row.nextExpectedAt && transactionDateEnd(row.nextExpectedAt).getTime() > now)
    .sort((a, b) => transactionDisplayDate(a.nextExpectedAt!).getTime() - transactionDisplayDate(b.nextExpectedAt!).getTime())
  const more = upcoming.length - UPCOMING_SHOWN
  if (upcoming.length === 0) return <Text tone="muted" variant="meta">{t('recurring.upcomingEmpty')}</Text>
  return (
    <View>
      <List testID="recurring-upcoming">
        {(showAll ? upcoming : upcoming.slice(0, UPCOMING_SHOWN)).map((row, index) => (
          <ListRow
            density="comfortable"
            figure={<RecurringAmount currency={currencyOf(row)} locale={locale} row={row} />}
            key={row.id}
            leading={(
              <View style={styles.dated}>
                <DateBlock date={transactionDisplayDate(row.nextExpectedAt!)} />
                <RecurringMark row={row} />
              </View>
            )}
            meta={[describe(row, t, locale)]}
            separated={index > 0}
            title={row.name}
          />
        ))}
      </List>
      {more > 0 ? <Button label={showAll ? t('recurring.showLess') : t('recurring.showMore', { count: more })} onPress={() => setShowAll((shown) => !shown)} style={styles.hug} variant="link" /> : null}
    </View>
  )
}

/** Web's `RecurringCategoryImpact`: each category's monthly-normalised range and its share of the total. */
function CategoryImpact({ rows, currencyOf, locale }: { rows: readonly RecurringRowViewModel[]; currencyOf: (row: RecurringRowViewModel) => string | null; locale: string }) {
  const { t } = useTranslation()
  const groups = new Map<string, { label: string; min: number; max: number; count: number; currency: string | null; mark: RecurringRowViewModel['categoryMark'] }>()
  for (const row of rows) {
    const currency = currencyOf(row)
    const key = `${row.categoryId ?? row.categoryName ?? 'uncategorized'}::${currency ?? 'unknown'}`
    const multiplier = CADENCE_PER_MONTH[row.cadence] ?? 1
    const base = row.amountMin !== null && row.amountMax !== null
      ? { min: Math.min(row.amountMin, row.amountMax), max: Math.max(row.amountMin, row.amountMax) }
      : { min: row.amount ?? row.averageAmount ?? row.lastAmount ?? 0, max: row.amount ?? row.averageAmount ?? row.lastAmount ?? 0 }
    const group = groups.get(key) ?? { label: row.categoryName ? translateCategoryName(row.categoryName, t, row.categoryIsSystem) : t('recurring.uncategorized'), min: 0, max: 0, count: 0, currency, mark: row.categoryMark }
    group.min += base.min * multiplier
    group.max += base.max * multiplier
    group.count += 1
    groups.set(key, group)
  }
  const sorted = [...groups.values()].sort((a, b) => b.min + b.max - (a.min + a.max))
  const totals = new Map<string, number>()
  for (const group of sorted) totals.set(group.currency ?? 'unknown', (totals.get(group.currency ?? 'unknown') ?? 0) + (group.min + group.max) / 2)
  return (
    <View style={styles.impact}>
      <Text accessibilityRole="header" tone="muted" variant="meta">{t('recurring.categoryImpact')}</Text>
      {sorted.map((group) => {
        const total = totals.get(group.currency ?? 'unknown') ?? 0
        const share = total > 0 ? ((group.min + group.max) / 2 / total) * 100 : 0
        const rounded = Math.round(share * 10) / 10
        return (
          <View accessible key={`${group.label}-${group.currency}`} style={styles.impactRow}>
            {group.mark ? <EntityMark icon={group.mark} /> : <EntityMark glyph="tag" />}
            <View style={styles.impactBody}>
              <ImpactLine name={group.label} numberOfLines={1} variant="metaStrong">
                <AmountRange currency={group.currency} locale={locale} max={group.max} min={group.min} size="amount" />
              </ImpactLine>
              <ProgressBar height={6} track="border" value={share} />
              <ImpactLine name={t('recurring.paymentCount', { count: group.count })} tone="muted" variant="label">
                <Text tone="muted" variant="label">{t('recurring.shareOfTotal', { percentage: formatNumber(rounded, locale) })}</Text>
              </ImpactLine>
            </View>
          </View>
        )
      })}
    </View>
  )
}

function ImpactLine({ name, children, ...text }: { name: string; children: React.ReactNode } & Pick<TextProps, 'numberOfLines' | 'tone'> & { variant: 'metaStrong' | 'label' }) {
  const line = useFigureRow(name, text.variant)
  return (
    <View style={[styles.inline, line.row]}>
      <Text {...text} style={line.name}>{name}</Text>
      <View style={line.figure}>{children}</View>
    </View>
  )
}

function RefusalNotice({ reason }: { reason: RecurringRefusal }) {
  const { t } = useTranslation()
  return <Notice scrollIntoView message={t(`recurring.actionResult.${reason}`)} tone="destructive" />
}

function Dialog({ title, message, refusal = null, children }: { title: string; message: string; refusal?: RecurringRefusal | null; children: React.ReactNode }) {
  const palette = usePalette()
  return (
    <View accessibilityViewIsModal style={[styles.scrim, { backgroundColor: palette.scrim }]}>
      <View style={[styles.dialog, { backgroundColor: palette.popover, borderColor: palette.border }, themeTokens.shadow.overlay]}>
        <Text accessibilityRole="header" variant="section">{title}</Text>
        <Text tone="muted" variant="meta">{message}</Text>
        {refusal ? <RefusalNotice reason={refusal} /> : null}
        <View style={styles.dialogActions}>{children}</View>
      </View>
    </View>
  )
}

function ConfirmScan({ open, pending, onCancel, onConfirm }: { open: boolean; pending: boolean; onCancel: () => void; onConfirm: () => Promise<void> }) {
  const { t } = useTranslation()
  if (!open) return null
  return (
    <Dialog message={t('recurring.scan.confirmMessage')} title={t('recurring.scan.confirmTitle')}>
      <Button disabled={pending} label={t('recurring.scan.cancel')} onPress={onCancel} variant="secondary" />
      <Button label={pending ? t('recurring.scan.scanning') : t('recurring.scan.confirm')} loading={pending} onPress={onConfirm} />
    </Dialog>
  )
}

/** The dialog and the editor cover the page, so each shows why its own change was refused. */
function ConfirmDismiss({ row, pending, onCancel, onConfirm }: { row: RecurringRowViewModel; pending: boolean; onCancel: () => void; onConfirm: () => Promise<RecurringRefusal | null> }) {
  const { t } = useTranslation()
  const [refusal, setRefusal] = useState<RecurringRefusal | null>(null)
  const confirm = async () => {
    setRefusal(null)
    setRefusal(await onConfirm())
  }
  return (
    <Dialog message={t('recurring.dismissConfirm.message', { name: row.name })} refusal={refusal} title={t('recurring.dismissConfirm.title')}>
      <Button disabled={pending} label={t('recurring.dismissConfirm.keep')} onPress={onCancel} variant="secondary" />
      <Button disabled={pending} label={pending ? t('recurring.dismissing') : t('recurring.dismissConfirm.action')} onPress={confirm} variant="destructive" />
    </Dialog>
  )
}

function MetadataEditor({ row, categories, categoriesUnavailable, pending, onCancel, onDirtyChange, onSave }: { row: RecurringRowViewModel | null; categories: readonly CategoryOption[]; categoriesUnavailable: boolean; pending: boolean; onCancel: () => void; onDirtyChange?: (dirty: boolean) => void; onSave: (metadata: RecurringMetadataInput) => Promise<RecurringRefusal | null> }) {
  const palette = usePalette()
  return row ? <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: palette.background }]}><EditorForm categories={categories} categoriesUnavailable={categoriesUnavailable} key={row.id} onCancel={onCancel} onDirtyChange={onDirtyChange} onSave={onSave} pending={pending} row={row} /></View> : null
}

type Validation = Readonly<{ field: 'name' | 'amount' | 'range'; message: string }>

function EditorForm({ row, categories, categoriesUnavailable, pending, onCancel, onDirtyChange, onSave }: { row: RecurringRowViewModel; categories: readonly CategoryOption[]; categoriesUnavailable: boolean; pending: boolean; onCancel: () => void; onDirtyChange?: (dirty: boolean) => void; onSave: (metadata: RecurringMetadataInput) => Promise<RecurringRefusal | null> }) {
  const { t, i18n } = useTranslation()
  // Amounts are read in the app's language ("1.234,56" in pt and es).
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const inputOf = (value: number | null | undefined) => (value === null || value === undefined ? '' : formatNumberInput(value, locale))
  const palette = usePalette()
  const [name, setName] = useState(row.name)
  const [type, setType] = useState(row.type)
  const [cadence, setCadence] = useState(row.cadence)
  const [amountType, setAmountType] = useState(row.amountType)
  const [amount, setAmount] = useState(() => inputOf(row.amount))
  const [min, setMin] = useState(() => inputOf(row.amountMin))
  const [max, setMax] = useState(() => inputOf(row.amountMax))
  const [categoryKey, setCategoryKey] = useState<number | null>(row.categoryId)
  const [validation, setValidation, validationTurn] = useRefusal<Validation>()
  const [refusal, setRefusal, refusalTurn] = useRefusal<RecurringRefusal>()
  const confirms = row.status === 'candidate'
  const changed = useChangedSinceOpening([name, type, cadence, amountType, amount, min, max, categoryKey])
  useReportDirty(changed, onDirtyChange)
  const close = useDiscardOnClose({ dirty: changed, busy: pending, onClose: onCancel })
  const save = async () => {
    setRefusal(null)
    const number = (value: string) => value.trim() === '' ? null : parseNumberInput(value, locale) ?? Number.NaN
    const expectedAmount = amountType === 'fixed' ? number(amount) : null
    const expectedAmountMin = amountType === 'variable' ? number(min) : null
    const expectedAmountMax = amountType === 'variable' ? number(max) : null
    if (!name.trim() || name.length > 255) { setValidation({ field: 'name', message: t('recurring.validation.name') }); return }
    if ([expectedAmount, expectedAmountMin, expectedAmountMax].some((value) => value !== null && (!Number.isFinite(value) || value < 0))) { setValidation({ field: 'amount', message: t('recurring.validation.amount') }); return }
    if (amountType === 'variable' && expectedAmountMin !== null && expectedAmountMax !== null && expectedAmountMin > expectedAmountMax) { setValidation({ field: 'range', message: t('recurring.validation.range') }); return }
    setValidation(null)
    // The row is the snapshot from when the editor opened. Leave other people's
    // changes alone, and keep the amount type and its active amounts together.
    const amountChanged = amountType !== row.amountType || (amountType === 'fixed'
      ? expectedAmount !== row.amount
      : expectedAmountMin !== row.amountMin || expectedAmountMax !== row.amountMax)
    const changes: RecurringMetadataInput = {
      ...(name !== row.name ? { displayName: name } : {}),
      ...(type !== 'unknown' && type !== row.type ? { type } : {}),
      ...(cadence !== 'unknown' && cadence !== row.cadence ? { cadence } : {}),
      ...(categoryKey !== row.categoryId ? { categoryKey } : {}),
      ...(amountType !== 'unknown' && amountChanged ? { amountType, expectedAmount, expectedAmountMin, expectedAmountMax } : {}),
      ...(confirms ? { status: 'confirmed' } : {}),
    }
    if (Object.keys(changes).length === 0) {
      onCancel()
      return
    }
    setRefusal(await onSave(changes))
  }
  const categoryOptions = [{ value: 0, label: t('recurring.editor.noCategory') }, ...categories.map((category) => ({ value: category.id, label: translateCategoryName(category.name, t, category.isSystemCategory) }))]
  const currentCategory = categoryOptions.find((option) => option.value === (categoryKey ?? 0))?.label ?? row.categoryName ?? t('recurring.editor.noCategory')
  const errorFor = (field: Validation['field']) => (validation?.field === field ? validation.message : null)
  const amountRow = (label: string, value: string, onChange: (next: string) => void, field: Validation['field']) => (
    <FieldInView error={errorFor(field)} turn={validationTurn}>
      <FormTextRow editable={!pending} error={errorFor(field)} inputMode="decimal" label={label} onChangeText={onChange} placeholder="0" value={value} />
    </FieldInView>
  )
  // A flow inside the screen: the form bar's ✕ closes it, ✓ saves.
  return <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
    <FormBar
      closeDisabled={pending}
      closeLabel={t('recurring.editor.cancel')}
      onClose={() => void close()}
      onSave={() => void save()}
      saveDisabled={!name.trim()}
      saveLabel={t('recurring.editor.save')}
      saving={pending}
      title={t('recurring.editor.title')}
    />
    <FormScrollView contentContainerStyle={styles.editor}>
      {confirms ? <Text tone="muted" variant="meta">{t('recurring.editor.confirms')}</Text> : null}
      <FormGroup>
        <FieldInView error={errorFor('name')} turn={validationTurn}>
          <FormTextRow editable={!pending} error={errorFor('name')} label={t('recurring.editor.name')} maxLength={255} onChangeText={setName} value={name} />
        </FieldInView>
        <FormSelectRow
          disabled={pending}
          label={t('recurring.editor.type')}
          onChange={(value) => setType(value)}
          options={(['bill', 'subscription'] as const).map((value) => ({ value, label: t(`recurring.type.${value}`) }))}
          placeholder={t('recurring.type.unknown')}
          value={type === 'unknown' ? null : type}
        />
        <FormSelectRow
          disabled={pending}
          label={t('recurring.editor.cadence')}
          onChange={(value) => setCadence(value)}
          options={(['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'] as const).map((value) => ({ value, label: t(`recurring.cadence.${value}`) }))}
          placeholder={t('recurring.cadence.unknown')}
          value={cadence === 'unknown' ? null : cadence}
        />
        <FormSelectRow
          disabled={pending}
          label={t('recurring.editor.amountType')}
          onChange={(value) => setAmountType(value)}
          options={(['fixed', 'variable'] as const).map((value) => ({ value, label: t(`recurring.amountType.${value}`) }))}
          placeholder={t('common.unavailable')}
          value={amountType === 'unknown' ? null : amountType}
        />
      </FormGroup>
      <FormGroup>
        {amountType === 'fixed'
          ? amountRow(t('recurring.editor.expectedAmount'), amount, setAmount, 'amount')
          : [
              <View key="min">{amountRow(t('recurring.editor.minimum'), min, setMin, 'amount')}</View>,
              <View key="max">{amountRow(t('recurring.editor.maximum'), max, setMax, 'range')}</View>,
            ]}
      </FormGroup>
      <FormGroup>
        {categoriesUnavailable ? (
          <FormRow disabled hint={t('recurring.editor.categoriesUnavailable')} label={t('recurring.editor.category')} onPress={() => {}} value={currentCategory} />
        ) : (
          <FormSelectRow
            disabled={pending}
            label={t('recurring.editor.category')}
            onChange={(value) => setCategoryKey(value === 0 ? null : value)}
            options={categoryOptions}
            placeholder={t('recurring.editor.noCategory')}
            value={categoryKey ?? 0}
          />
        )}
      </FormGroup>
      {refusal ? <RefusalNotice key={refusalTurn} reason={refusal} /> : null}
    </FormScrollView>
  </SafeAreaView>
}

/** A field whose error is the only answer to Save: it scrolls into view with it. */
function FieldInView({ error, turn, children }: { error: string | null; turn: number; children: React.ReactNode }) {
  const ref = useMessageInView<ViewInstance>(error, turn)
  return <View ref={ref}>{children}</View>
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  overflow: { marginRight: -11, marginVertical: -6 },
  notices: { gap: themeTokens.spacing[2] },
  quiet: { borderWidth: 1, borderRadius: themeTokens.radius.lg, padding: themeTokens.spacing[4] },
  lead: { gap: themeTokens.spacing[4] },
  summary: { gap: themeTokens.spacing[4] },
  figure: { gap: themeTokens.spacing[1] },
  underline: { textDecorationLine: 'underline' },
  dated: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  hug: { alignSelf: 'flex-start' },
  charge: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[2] },
  chargeActions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  rowActions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2], marginTop: themeTokens.spacing[3] },
  quietActions: { marginTop: themeTokens.spacing[1], marginBottom: -themeTokens.spacing[2], marginLeft: -themeTokens.spacing[3] },
  rowRefusal: { marginTop: themeTokens.spacing[3] },
  facts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: themeTokens.spacing[4], rowGap: themeTokens.spacing[1], marginTop: themeTokens.spacing[2] },
  // With large text the date goes under its label instead of off the screen.
  fact: { flexDirection: 'row', flexWrap: 'wrap', maxWidth: '100%', columnGap: themeTokens.spacing[1] },
  inline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[2] },
  shrink: { flexShrink: 1 },
  impact: { gap: themeTokens.spacing[4], marginTop: themeTokens.spacing[2] },
  impactRow: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  impactBody: { flex: 1, gap: themeTokens.spacing[2] },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 20, justifyContent: 'center', padding: themeTokens.spacing[6] },
  dialog: { width: '100%', maxWidth: 520, alignSelf: 'center', borderWidth: 1, borderRadius: themeTokens.radius.xl, padding: themeTokens.spacing[6], gap: themeTokens.spacing[3] },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: themeTokens.spacing[2], marginTop: themeTokens.spacing[2] },
  editor: { ...paddedPageColumn, padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[6] },
})
