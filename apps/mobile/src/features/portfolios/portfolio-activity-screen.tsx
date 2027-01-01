import { numberToPlainDecimal } from '@wondermoney/shared/decimal'
import { tradeDisplayDate } from '@wondermoney/shared/trade-date'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, RefreshControl, StyleSheet, Text, View } from 'react-native'

import { BackControl } from '@/components/ui/back-control'
import { pageColumn } from '@/components/ui/content-column'
import { assetMark, EntityMark } from '@/components/ui/entity-mark'
import { Button } from '@/components/ui/button'
import { DateBlock } from '@/components/ui/date-block'
import { DateField } from '@/components/ui/date-field'
import { signedNumberKeyboard } from '@/components/ui/expression-keyboard'
import { FormGroup, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Notice } from '@/components/ui/notice'
import { ListGroupHeading, ListRow } from '@/components/ui/list-row'
import { PageHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useRefusal } from '@/components/ui/scroll-into-view'
import { OptionSheet } from '@/components/ui/sheet'
import { Text as UiText } from '@/components/ui/text'
import { usePalette } from '@/theme/use-palette'
import { mayHaveBeenSaved } from '@/lib/api/errors'
import { formatNumberInput, toWireDecimalInput } from '@/lib/formatters/decimal-input'
import { useFormatMoney, useFormatQuantity } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'

import { activeRowFilterCount, NO_ROW_FILTERS, PortfolioActivityToolbar, type PortfolioActivityFilterChoices, type PortfolioActivityRowFilters } from './portfolio-activity-toolbar'
import type { PortfolioActivityRow } from './portfolio-activity-view-model'
import { type Palette, PortfolioFailure, PortfolioLoading, ScreenAction } from './portfolio-screen-parts'
import { isPricedFromZero, isSavingsCertificateSymbol, type PortfolioActivityFilters, type PortfolioTransactionEditDraft } from './portfolios-contract'
import { RedemptionAmountRow, useOverRedeemedMessage, useRedemptionAmount } from './redemption-amount'
import { formatTradeDate, tradeCalendarDay } from './trade-date'
import { classifyDeletePortfolioTransactionFailure, type DeletePortfolioTransactionFailure } from './use-delete-portfolio-transaction'
import { classifyEditPortfolioTransactionFailure, type EditPortfolioTransactionFailure } from './use-edit-portfolio-transaction'
import { useHeldCertificates } from './use-held-certificates'
import { usePortfolioCurrencies } from './use-portfolio-currencies'

/** A trade in its own portfolio. */
export type PortfolioTradeRef = Readonly<{ portfolioId: number; transactionId: number }>

/** Where the loaded rows stand in the whole list: the API's count (null from one that does not page) and whether more can load. */
export type PortfolioActivityPaging = Readonly<{ total: number | null; hasMore: boolean; loadingMore: boolean; loadMoreError: boolean }>

export type PortfolioActivityViewState =
  | { status: 'access-transition' | 'error' | 'invalid-request' | 'invalid-response' | 'loading' | 'not-found' | 'rate-limited' }
  | { status: 'loaded' | 'refresh-error' | 'rate-limited-cached'; rows: readonly PortfolioActivityRow[]; refreshing?: boolean; paging?: PortfolioActivityPaging }

export { activityCalendarFilters } from './portfolio-activity-toolbar'

export function formatPortfolioActivityTimestamp(value: string | null, locale: string, unavailable: string): string {
  if (value === null) return unavailable
  return formatTradeDate(value, locale, { withTime: true })
}

export function PortfolioActivityScreen({ state, aggregate, filters, onBack, onApplyFilters, onRefresh, onLoadMore, rowFilters = NO_ROW_FILTERS, onRowFiltersChange, filterChoices, onLogout, onDeleteTransaction, onEditTransaction, onAddTransaction, portfolioId = null, portfolioOptions = [] }: {
  state: PortfolioActivityViewState
  aggregate: boolean
  filters: PortfolioActivityFilters
  onBack: () => void
  /** `all` is the explicit "All dates" choice; with no dates the route opens on the last 60 days. */
  onApplyFilters: (filters: PortfolioActivityFilters, options?: { all?: boolean }) => void
  onRefresh: () => void | Promise<unknown>
  /** Reads the next page while `state.paging.hasMore`. */
  onLoadMore?: () => void | Promise<unknown>
  /** Every activity filter is applied by the API, before paging. */
  rowFilters?: PortfolioActivityRowFilters
  onRowFiltersChange?: (filters: PortfolioActivityRowFilters) => void
  /** Every asset and portfolio the filters offer, beyond those on the loaded rows. */
  filterChoices?: PortfolioActivityFilterChoices
  onLogout: () => void | Promise<void>
  /** Both name the trade's own portfolio: the aggregate page mixes several. Absent for someone who can only read. */
  onDeleteTransaction?: (trade: PortfolioTradeRef) => Promise<void>
  onEditTransaction?: (trade: PortfolioTradeRef, draft: PortfolioTransactionEditDraft) => Promise<void>
  /** Whose trades these are; null on the aggregate page, where each row says. */
  portfolioId?: number | null
  /** Opens the add flow; on the aggregate page it is given the portfolio picked from `portfolioOptions`. */
  onAddTransaction?: (portfolioId?: number) => void
  portfolioOptions?: readonly { value: number; label: string }[]
}) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [picking, setPicking] = useState(false)
  const setRowFilters = (next: PortfolioActivityRowFilters) => onRowFiltersChange?.(next)
  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <PortfolioLoading label={t('portfolioActivity.loading')} palette={palette} onBack={aggregate ? undefined : onBack} backLabel={t('portfolioActivity.back')} />
  if (state.status === 'rate-limited') return <RateLimited onBack={onBack} onRetry={onRefresh} palette={palette} />
  if (state.status === 'error' || state.status === 'invalid-request' || state.status === 'invalid-response' || state.status === 'not-found') {
    const key = state.status === 'invalid-request' ? 'invalidRequest' : state.status === 'invalid-response' ? 'invalidResponse' : state.status === 'not-found' ? 'notFound' : 'error'
    return <PortfolioFailure title={t(`portfolioActivity.${key}.title`)} message={t(`portfolioActivity.${key}.message`)} retryLabel={t('common.retry')} signOutLabel={t('common.signOut')} backLabel={t('portfolioActivity.back')} onRetry={onRefresh} onSignOut={onLogout} onBack={onBack} canRetry={state.status === 'error' || state.status === 'invalid-response'} palette={palette} />
  }
  if (!('rows' in state)) return null
  const canAdd = onAddTransaction !== undefined && (!aggregate || portfolioOptions.length > 0)
  const add = () => {
    if (!onAddTransaction) return
    if (!aggregate) onAddTransaction()
    else if (portfolioOptions.length === 1) onAddTransaction(portfolioOptions[0]!.value)
    else setPicking(true)
  }
  const visibleRows = state.rows
  const groups = groupByMonth(visibleRows, locale)
  const filtered = activeRowFilterCount(rowFilters) > 0
  // The choices name every asset ever traded, whatever the dates: trades exist, only not in these.
  const onOtherDates = !filtered && Boolean(filters.fromDate || filters.toDate) && (filterChoices?.tickers?.length ?? 0) > 0
  const paging = state.paging
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <FormScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={Boolean(state.refreshing)} onRefresh={() => void onRefresh()} tintColor={palette.primary} />}>
        <View style={styles.page}>
          {/* The aggregate page is a section tab (Overview | Transactions), as web: no back link. */}
          {!aggregate ? <BackControl fallback="/portfolio" onPress={onBack} label={t('portfolioActivity.back')} /> : null}
          <PageHeader
            primaryAction={canAdd ? <Button icon="plus" label={t('portfolioActivity.addTransaction')} onPress={add} testID="portfolio-activity-add" /> : null}
            title={aggregate ? t('portfolioActivity.aggregateTitle') : t('portfolioActivity.portfolioTitle')}
          />
          <PortfolioActivityToolbar aggregate={aggregate} choices={filterChoices} filters={filters} onApply={onApplyFilters} onRowFiltersChange={setRowFilters} rowFilters={rowFilters} rows={state.rows} />
          {state.status === 'rate-limited-cached' ? <RateLimitBanner onRetry={onRefresh} palette={palette} /> : null}
          {state.status === 'refresh-error' ? <Notice message={t('portfolioActivity.stale')} /> : null}
          {visibleRows.length === 0 ? (
            <View style={styles.empty}>
              <UiText variant="bodyStrong">{t(onOtherDates ? 'portfolioActivity.otherDatesTitle' : 'portfolioActivity.emptyTitle')}</UiText>
              <UiText tone="muted" variant="meta">{t(filtered ? 'portfolioActivity.emptyFiltered' : onOtherDates ? 'portfolioActivity.otherDates' : 'portfolioActivity.empty')}</UiText>
              {onOtherDates ? <View style={styles.emptyAction}><Button label={t('portfolioActivity.showAllDates')} onPress={() => onApplyFilters({}, { all: true })} size="sm" testID="portfolio-activity-all-dates" variant="outline" /></View> : null}
              {filtered ? <View style={styles.emptyAction}><Button label={t('transactions.clearFilters')} onPress={() => setRowFilters({ type: null, ticker: null, portfolio: null })} size="sm" variant="outline" /></View> : null}
            </View>
          ) : (
            <View style={styles.list}>
              {groups.map((group, index) => (
                <View key={group.key}>
                  <ListGroupHeading first={index === 0} title={group.title} variant="heading" />
                  {group.rows.map((row, rowIndex) => <ActivityRow key={row.id} portfolioId={portfolioId ?? row.portfolioId} row={row} locale={locale} palette={palette} dayStart={rowIndex === 0 || dayOf(group.rows[rowIndex - 1]!) !== dayOf(row)} aggregate={aggregate} separated={rowIndex > 0} onDelete={onDeleteTransaction} onEdit={onEditTransaction} />)}
                </View>
              ))}
            </View>
          )}
          {paging?.total != null ? <UiText tone="muted" variant="meta">{t('portfolioActivity.shownOfTotal', { loaded: state.rows.length, total: paging.total })}</UiText> : null}
          {paging?.loadMoreError ? <UiText accessibilityRole="alert" tone="destructive" variant="meta">{t('portfolioActivity.loadMoreError')}</UiText> : null}
          {paging?.hasMore && onLoadMore ? (
            <Button disabled={paging.loadingMore} label={paging.loadingMore ? t('portfolioActivity.loadingMore') : t('portfolioActivity.loadMore')} onPress={() => { void onLoadMore() }} style={styles.loadMore} testID="portfolio-activity-load-more" variant="secondary" />
          ) : null}
        </View>
      </FormScrollView>
      <OptionSheet mode="menu" onClose={() => setPicking(false)} onSelect={(id) => onAddTransaction?.(id)} options={portfolioOptions} title={t('portfolios.selectPortfolio')} visible={picking} />
    </SafeAreaView>
  )
}

/** Group by the same device calendar used for the row dates. */
function groupByMonth(rows: readonly PortfolioActivityRow[], locale: string) {
  const groups = new Map<number, { key: number; title: string; rows: PortfolioActivityRow[] }>()
  const monthFormat = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' })
  for (const row of rows) {
    const date = row.timestamp ? tradeDisplayDate(row.timestamp) : null
    const hasDate = date !== null && Number.isFinite(date.getTime())
    const key = hasDate ? date.getFullYear() * 12 + date.getMonth() : -Infinity
    let group = groups.get(key)
    if (!group) {
      group = { key, title: hasDate ? monthFormat.format(date) : '—', rows: [] }
      groups.set(key, group)
    }
    group.rows.push(row)
  }
  return [...groups.values()].sort((a, b) => b.key - a.key)
}

/** The row's calendar day on this device: its date stands beside the first row of each. */
export const dayOf = (row: PortfolioActivityRow) => (row.timestamp ? tradeCalendarDay(row.timestamp) : null)

/**
 * One trade with its "…" menu, on every page that lists trades. On a holding's page (`inHolding`)
 * each row is about the same asset, so it is named by what was done and carries the year.
 */
export function ActivityRow({ portfolioId, row, locale, palette, dayStart, aggregate = false, inHolding = false, separated, onDelete, onEdit }: { portfolioId: number | null; row: PortfolioActivityRow; locale: string; palette: Palette; /** The first row of its day, which shows the date. */ dayStart: boolean; aggregate?: boolean; inHolding?: boolean; separated: boolean; onDelete?: (trade: PortfolioTradeRef) => Promise<void>; onEdit?: (trade: PortfolioTradeRef, draft: PortfolioTransactionEditDraft) => Promise<void> }) {
  const formatMoney = useFormatMoney()
  const formatQuantity = useFormatQuantity()
  const { t } = useTranslation()
  const [menuOpen, setMenuOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [failure, setFailure, turn] = useRefusal<DeletePortfolioTransactionFailure>()
  // As it was when its form was opened: an untouched field is none the person changed, whatever the list has by now.
  // The save is the one it was opened with, so that losing the right to write doesn't take the form away.
  const [editing, setEditing] = useState<{ row: PortfolioActivityRow; onSave: (draft: PortfolioTransactionEditDraft) => Promise<void> } | null>(null)
  const timestamp = formatPortfolioActivityTimestamp(row.timestamp, locale, t('portfolioActivity.unavailable'))
  const type = row.itemType === 'STOCK_SPLIT' ? t('portfolioActivity.stockSplit') : (row.type ? t(`portfolioActivity.types.${row.type}`, { defaultValue: row.typeLabel ?? row.type }) : t('portfolioActivity.unknownType'))
  const amount = row.amount === null ? null : row.currency ? formatMoney(row.amount, { locale, currency: row.currency }) : formatMoney(row.amount, { locale, currency: null, minimumFractionDigits: 0, maximumFractionDigits: 8 })
  const quantity = row.quantity === null ? null : formatQuantity(row.quantity, { locale })
  const completeRatio = row.split !== null && row.split.numerator !== null && row.split.denominator !== null && row.split.ratio !== null
  const ratio = completeRatio ? t('portfolioActivity.splitRatio', { numerator: row.split!.numerator, denominator: row.split!.denominator }) : null
  const ratioDetails = row.itemType === 'STOCK_SPLIT' ? ratio ?? t('portfolioActivity.splitRatioUnavailable') : null
  const identity = row.cashCurrency ? t('portfolioActivity.cash', { currency: row.cashCurrency }) : [row.ticker, row.name].filter(Boolean).join(' · ') || t('portfolioActivity.assetUnavailable')
  const day = row.timestamp ? formatTradeDate(row.timestamp, locale) : t('portfolioActivity.unavailable')
  const label = inHolding ? [type, day, amount].filter(Boolean).join(', ') : [type, identity, timestamp, quantity ? t('portfolioActivity.quantityValue', { value: quantity }) : null, amount, row.currency && !amount ? row.currency : null, row.portfolioName, ratioDetails, row.itemType === 'STOCK_SPLIT' ? t('portfolioActivity.splitReadOnly') : null].filter(Boolean).join(', ')
  const trade = row.itemType === 'TRANSACTION' && row.transactionKey !== null && portfolioId !== null ? { portfolioId, transactionId: row.transactionKey } : null
  const canDelete = onDelete !== undefined && trade !== null
  const canEdit = onEdit !== undefined && trade !== null

  const deleteTransaction = () => {
    if (!canDelete || deleting) return
    Alert.alert(
      t('portfolioActivity.deleteConfirmTitle'),
      t('portfolioActivity.deleteConfirmMessage', { name: identity }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('portfolioActivity.delete'), style: 'destructive', onPress: () => {
          setDeleting(true)
          setFailure(null)
          void onDelete!(trade!)
            .catch((error: unknown) => { setFailure(classifyDeletePortfolioTransactionFailure(error)) })
            .finally(() => setDeleting(false))
        } },
      ],
      { cancelable: true },
    )
  }

  const title = inHolding ? type : row.cashCurrency ?? row.ticker ?? identity
  const menuTitle = inHolding ? `${type}, ${day}` : title
  // Edit and delete sit behind the row's "…", as on the account ledger.
  const menu = [
    ...(canEdit && !editing && !deleting ? [{ value: 'edit' as const, label: t('portfolioActivity.edit') }] : []),
    ...(canDelete && !editing && !deleting ? [{ value: 'delete' as const, label: t('portfolioActivity.delete'), destructive: true }] : []),
  ]
  const runMenu = (value: 'edit' | 'delete') => {
    if (value === 'delete') deleteTransaction()
    else if (onEdit && trade) setEditing({ row, onSave: (draft) => onEdit(trade, draft) })
  }
  return (
    <View style={[styles.row, separated && { borderTopWidth: 1, borderTopColor: palette.border }]}>
      {/* The day, the asset and what was done beneath it; the settlement amount right with the
          quantity under it. The portfolio is named only where rows of several are mixed. */}
      <ListRow
        testID="portfolio-activity-row"
        accessibilityLabel={label}
        onMorePress={menu.length > 0 ? () => setMenuOpen(true) : undefined}
        moreAccessibilityLabel={t('transactions.rowActions', { name: menuTitle })}
        leading={(
          <View style={styles.dated}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={inHolding ? styles.dayWithYear : styles.day}>
              {dayStart && row.timestamp ? <DateBlock date={tradeDisplayDate(row.timestamp)} withYear={inHolding} /> : null}
            </View>
            {inHolding ? null : <EntityMark {...(row.cashCurrency ? { glyph: 'coins' as const } : assetMark(row.ticker, row.logoUrl))} />}
          </View>
        )}
        title={title}
        meta={inHolding ? undefined : [type, aggregate ? row.portfolioName : null]}
        figure={amount ? <UiText align="right" variant="amount">{amount}</UiText> : row.currency ? <UiText align="right" tone="muted" variant="amount">{row.currency}</UiText> : undefined}
        figureMeta={quantity ? <UiText align="right" tone="muted" variant="amountSmall">{t('portfolioActivity.quantityValue', { value: quantity })}</UiText> : undefined}
      >
        {row.itemType === 'STOCK_SPLIT' ? <UiText tone="muted" variant="metaStrong">{ratioDetails} · {t('portfolioActivity.splitReadOnly')}</UiText> : null}
      </ListRow>
      {failure ? <Notice key={turn} scrollIntoView message={t(`portfolioActivity.deleteFailures.${failure}`)} tone="destructive" /> : null}
      {editing ? <ActivityEditForm locale={locale} portfolioId={portfolioId} onClose={() => setEditing(null)} onSave={editing.onSave} row={editing.row} /> : null}
      {deleting ? <UiText tone="muted" variant="meta">{t('portfolioActivity.deleting')}</UiText> : null}
      <OptionSheet mode="menu" onClose={() => setMenuOpen(false)} onSelect={runMenu} options={menu} title={menuTitle} visible={menuOpen} />
    </View>
  )
}

type TradeAmounts = Pick<PortfolioTransactionEditDraft, 'amountReceived' | 'originalCurrencyId' | 'originalUnitPrice' | 'quantity' | 'settlementCurrencyId' | 'unitPrice'>
type SavedTrade = Readonly<{
  /**
   * What was traded and at what price. The API works the total and the exchange rate out of these,
   * so one sent alone would be combined with what someone else has made of the others.
   */
  amounts: TradeAmounts
  date: string
  notes: string
}>

const figure = (value: number | string | null | undefined) => (value == null ? null : Number(value))
/** `received` is left out where the server does not know it. */
const sameAmounts = (one: TradeAmounts, other: TradeAmounts, received: boolean) => (
  (['originalCurrencyId', 'originalUnitPrice', 'quantity', 'settlementCurrencyId', 'unitPrice', ...(received ? ['amountReceived' as const] : [])] as const).every((key) => figure(one[key]) === figure(other[key]))
)

/** The original price and its currency, as they were: neither can be changed here. */
const originalPrice = ({ originalCurrencyKey, originalUnitPrice }: PortfolioActivityRow): TradeAmounts => {
  if (originalUnitPrice === undefined) return {}
  return originalCurrencyKey && originalUnitPrice
    ? { originalCurrencyId: originalCurrencyKey, originalUnitPrice: numberToPlainDecimal(originalUnitPrice) }
    : { originalCurrencyId: null, originalUnitPrice: null }
}

/** Edits a trade in place, sending only what changed. Of a savings certificate's redemption, the principal and the amount received. */
function ActivityEditForm({ row, portfolioId, locale, onClose, onSave }: { row: PortfolioActivityRow; portfolioId: number | null; locale: string; onClose: () => void; onSave: (draft: PortfolioTransactionEditDraft) => Promise<void> }) {
  const { t } = useTranslation()
  // The API signs a sale's figures; the form, like the write, takes their size.
  const storedQuantity = row.quantity === null ? null : Math.abs(row.quantity)
  const originalDate = row.timestamp !== null ? tradeCalendarDay(row.timestamp) : ''
  const [saving, setSaving] = useState(false)
  const [failure, setFailure, turn] = useRefusal<EditPortfolioTransactionFailure>()
  const [quantityDraft, setQuantityDraft] = useState(() => (storedQuantity !== null ? formatNumberInput(storedQuantity, locale) : ''))
  const storedPrice = row.unitPrice !== null ? formatNumberInput(row.unitPrice, locale) : ''
  const [unitPriceDraft, setUnitPriceDraft] = useState(storedPrice)
  const [dateDraft, setDateDraft] = useState(originalDate)
  const [notesDraft, setNotesDraft] = useState(row.notes ?? '')

  // Read in the app's language ("1.234,56" in pt and es) and sent as dot decimals.
  const quantityWire = toWireDecimalInput(quantityDraft, locale)
  const unitPriceWire = toWireDecimalInput(unitPriceDraft, locale)
  const unreadable = (draft: string, wire: string) => draft.trim() !== '' && !(Number(wire) > 0)
  const quantityInvalid = unreadable(quantityDraft, quantityWire)
  // Any price can be stored, zero and below included. A savings certificate's is always 1, which the API holds a new one to.
  const unitPriceInvalid = unitPriceDraft.trim() !== '' && unitPriceDraft !== storedPrice
    && !(isSavingsCertificateSymbol(row.ticker) ? Number(unitPriceWire) === 1 : Number.isFinite(Number(unitPriceWire)))
  const newQuantity = quantityWire !== '' && (storedQuantity === null || quantityWire !== numberToPlainDecimal(storedQuantity)) ? quantityWire : undefined
  // The API signs a sale's quantity by its type, and any other row's not at all.
  const sign = row.quantity !== null && row.quantity < 0 && row.type !== 'SELL' ? '-' : ''
  const signedQuantity = (size: string | undefined) => (size === undefined ? undefined : `${sign}${size}`)

  const isRedemption = row.type === 'SELL' && isSavingsCertificateSymbol(row.ticker) && storedQuantity !== null
  // One saved at its principal is one whose amount was never given.
  const storedAmount = row.amount === null || Math.abs(row.amount) === storedQuantity ? null : Math.abs(row.amount)
  const currencies = usePortfolioCurrencies({ enabled: isRedemption && row.currency !== 'EUR' })
  const redemption = useRedemptionAmount({
    assetSymbol: row.ticker ?? '',
    enabled: isRedemption,
    locale,
    portfolioId,
    // An emptied principal is one not changed, as any quantity here.
    principal: newQuantity ?? (storedQuantity === null ? '' : numberToPlainDecimal(storedQuantity)),
    recorded: { amount: storedAmount, principal: storedQuantity ?? 0 },
    transactionDate: dateDraft !== '' && dateDraft !== originalDate ? `${dateDraft}T12:00:00.000Z` : row.timestamp,
    transactionId: row.transactionKey ?? undefined,
  })
  // What it already redeemed can be redeemed again.
  const held = useHeldCertificates(isRedemption ? portfolioId : null)
  const heldPrincipal = held.certificates.find(({ symbol }) => symbol === row.ticker)?.principal
  const overRedeemed = useOverRedeemedMessage({ held: heldPrincipal === undefined ? undefined : heldPrincipal + (storedQuantity ?? 0), locale, principal: newQuantity ?? '' })
  const blocked = saving || quantityInvalid || unitPriceInvalid || (isRedemption && (redemption.isFilling || redemption.isInvalid))

  const stored: SavedTrade = {
    amounts: {
      quantity: signedQuantity(storedQuantity === null ? undefined : numberToPlainDecimal(storedQuantity)),
      settlementCurrencyId: row.currencyKey ?? undefined,
      ...(isRedemption
        ? { amountReceived: storedAmount === null ? null : numberToPlainDecimal(storedAmount) }
        : { unitPrice: row.unitPrice === null ? undefined : numberToPlainDecimal(row.unitPrice), ...originalPrice(row) }),
    },
    date: originalDate,
    notes: (row.notes ?? '').trim(),
  }
  // What the server may hold, as far as the form knows: what it opened with, and any save that ended
  // without an answer, which may have arrived. So the same save again is the same request, and a
  // value put back after such a save is sent.
  const [unanswered, setUnanswered] = useState<readonly SavedTrade[]>([])
  const known = [stored, ...unanswered]

  const save = () => {
    if (blocked) return
    const receivesAmount = isRedemption && !redemption.isUnsupported
    const received = receivesAmount && redemption.amount !== ''
    const next: SavedTrade = {
      // An emptied number or date is one not changed.
      amounts: {
        ...stored.amounts,
        ...(quantityWire === '' ? {} : { quantity: signedQuantity(quantityWire) }),
        ...(isRedemption
          ? { amountReceived: !receivesAmount ? undefined : received ? redemption.amount : null }
          : unitPriceWire === '' ? {} : { unitPrice: unitPriceWire }),
        // The amount received is in euros, which an older redemption may not be in.
        ...(received && row.currency !== 'EUR' ? { settlementCurrencyId: currencies.data?.currencies.find(({ code }) => code === 'EUR')?.currencyKey } : {}),
      },
      date: dateDraft || originalDate,
      notes: notesDraft.trim(),
    }
    // Only what the person changed is sent: a save puts back nothing that someone else changed since.
    const changes: PortfolioTransactionEditDraft = {
      ...(known.every(({ amounts }) => sameAmounts(amounts, next.amounts, receivesAmount)) ? {} : next.amounts),
      ...(known.every(({ date }) => date === next.date) ? {} : { transactionDate: next.date }),
      ...(known.every(({ notes }) => notes === next.notes) ? {} : { notes: next.notes }),
    }
    if (Object.keys(changes).length === 0) return onClose()
    setSaving(true)
    setFailure(null)
    void onSave(changes)
      .then(onClose)
      .catch((error: unknown) => {
        if (mayHaveBeenSaved(error)) setUnanswered((before) => [...before, next])
        setFailure(classifyEditPortfolioTransactionFailure(error))
      })
      .finally(() => setSaving(false))
  }

  return (
    <View style={styles.editForm}>
      <FormGroup>
        <FormTextRow key="quantity" editable={!saving} error={quantityInvalid ? t('portfolioTransactionCreate.fieldErrors.quantity') : overRedeemed} keyboardType="decimal-pad" label={t(isRedemption ? 'portfolioRedemption.principal' : 'portfolioActivity.editQuantity')} onChangeText={setQuantityDraft} value={quantityDraft} />
        {isRedemption
          ? <RedemptionAmountRow key="amountReceived" editable={!saving} locale={locale} redemption={redemption} />
          : <FormTextRow key="unitPrice" editable={!saving} error={unitPriceInvalid ? t('portfolioTransactionCreate.fieldErrors.unitPrice') : null} keyboardType={isPricedFromZero(row.type) && (row.unitPrice ?? 0) >= 0 ? 'decimal-pad' : signedNumberKeyboard.keyboardType} label={t('portfolioActivity.editUnitPrice')} onChangeText={setUnitPriceDraft} value={unitPriceDraft} />}
        <DateField key="date" appearance="row" disabled={saving} label={t('portfolioActivity.editDate')} onChange={(value) => setDateDraft(value ?? '')} value={dateDraft || null} />
        <FormTextRow key="notes" editable={!saving} label={t('portfolioActivity.editNotes')} multiline onChangeText={setNotesDraft} value={notesDraft} />
      </FormGroup>
      {failure ? <Notice key={turn} scrollIntoView message={t(`portfolioActivity.editFailures.${failure}`)} tone="destructive" /> : null}
      <View style={styles.actions}>
        <Button label={t('common.cancel')} onPress={onClose} disabled={saving} size="sm" variant="secondary" />
        <Button label={saving ? t('portfolioActivity.savingEdit') : t('portfolioActivity.saveEdit')} onPress={save} disabled={blocked} size="sm" variant="primary" />
      </View>
    </View>
  )
}

function RateLimited({ onBack, onRetry, palette }: { onBack: () => void; onRetry: () => void | Promise<unknown>; palette: Palette }) {
  const { t } = useTranslation()
  return <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}><View style={styles.centered}><Text accessibilityRole="header" style={[styles.title, { color: palette.foreground }]}>{t('portfolioActivity.rateLimitTitle')}</Text><Text accessibilityRole="alert" style={[styles.body, { color: palette.mutedForeground }]}>{t('portfolioActivity.rateLimitMessage')}</Text><View style={styles.actions}><BackControl fallback="/portfolio" onPress={onBack} label={t('portfolioActivity.back')} /><ScreenAction label={t('portfolioActivity.tryAgain')} onPress={onRetry} palette={palette} primary /></View></View></SafeAreaView>
}

function RateLimitBanner({ onRetry, palette }: { onRetry: () => void | Promise<unknown>; palette: Palette }) {
  const { t } = useTranslation()
  return <View style={[styles.banner, { borderColor: palette.border, backgroundColor: palette.muted }]}><Text accessibilityRole="alert" style={[styles.body, { color: palette.foreground }]}>{t('portfolioActivity.rateLimitCached')}</Text><ScreenAction label={t('portfolioActivity.tryAgain')} onPress={onRetry} palette={palette} /></View>
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.spacing[6] },
  title: { ...textStyles.title }, body: { ...textStyles.body },
  // The ledger: months under a 18/600 heading with space above, hairlines between rows, no rules.
  list: { width: '100%' },
  row: { gap: themeTokens.spacing[2] },
  dated: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  day: { width: 36 },
  dayWithYear: { width: 60 },
  editForm: { width: '100%', gap: themeTokens.spacing[3], paddingBottom: themeTokens.spacing[3] },
  empty: { width: '100%', gap: themeTokens.spacing[2] },
  emptyAction: { alignItems: 'flex-start' },
  loadMore: { alignSelf: 'flex-start', minHeight: themeTokens.touchTarget.minimum },
  banner: { ...textStyles.meta, width: '100%', borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[4], gap: themeTokens.spacing[3] },
  centered: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', justifyContent: 'center', gap: themeTokens.spacing[4], padding: themeTokens.layout.screenPadding },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
