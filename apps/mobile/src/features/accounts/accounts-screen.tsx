import { memo, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { FLOATING_ACTION_SIZE, FloatingActionButton } from '@/components/ui/floating-action-button'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { Badge } from '@/components/ui/badge'
import { accountMark, EntityMark } from '@/components/ui/entity-mark'
import { describeFxState, FxStatusLabel } from '@/components/ui/fx-status-label'
import { IconButton } from '@/components/ui/icon-button'
import { LeadStat, LeadStats, LeadStatsSkeleton } from '@/components/ui/lead-stats'
import { List, ListRow } from '@/components/ui/list-row'
import { attributionMark, attributionName, NO_HOUSEHOLD_MEMBERS, type HouseholdMembersModel, type MemberFilter } from '@/features/household/member-attribution'
import { MemberFilterButton } from '@/features/household/member-filter-control'
import { MemberBadge } from '@/features/household/member-badge'
import { Notice } from '@/components/ui/notice'
import { PageHeader } from '@/components/ui/page-header'
import { PreviewLabel } from '@/components/ui/preview-label'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { EmptyState, Section } from '@/components/ui/section'
import { OptionSheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { type AccountsCompleteness, UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import { labelValue } from '@/lib/formatters/label-value'
import type { AmountsCompleteness } from '@/lib/api/completeness'
import { useFormatMoney, useMoneyLabel } from '@/lib/formatters/money-display'
import { formatRelativeTime } from '@/lib/formatters/relative-time'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'
import { ACCOUNTS_TIMEFRAMES, type AccountsTimeframe } from '@/features/account-insights/accounts-timeframe'
import { BalanceGrowthChart } from '@/features/account-insights/balance-growth-chart'
import type { BalancePoint } from '@/features/account-insights/balance-growth'
import { CategorySpendingList } from '@/features/account-insights/category-spending-list'
import type { CategoryRow } from '@/features/account-insights/insights-view-model'
import type { CashflowDto } from '@/features/account-insights/insights-contract'
import type { MetricsSectionState } from '@/features/account-insights/metrics-stats'
import { cashflowScale } from '@/features/net-worth/home-model'
import { MonthBars } from '@/features/net-worth/month-bars'
import { LatestTransactionRow } from '@/features/transactions/latest-transaction-row'
import type { TransactionViewModel } from '@/features/transactions/transactions-view-model'

import { NoAccountOptionList } from './no-account-options'
import { canWriteAccount } from './account-access'
import { aggregateFreshness } from './account-freshness'
import { FirstTransactionsActions } from './first-transactions-actions'
import { BalancesProvenance } from './balances-provenance'
import type { AccountSummaryViewModel } from './accounts-view-model'
import { FailureState, LoadingState, SectionMessage } from './screen-states'
import { sampleAmount } from './use-sample-money'

export type SectionState<T> = { status: 'loading' } | { status: 'error' } | { status: 'loaded'; data: T }

/** Period-scoped figures, each loaded on its own so one failing never hides the accounts. */
export type AccountsInsights = Readonly<{
  timeframe: AccountsTimeframe
  metrics: MetricsSectionState
  categories: SectionState<readonly CategoryRow[]>
  /** Category spending left out for want of an exchange rate, when the API says so. */
  categoriesCompleteness?: AmountsCompleteness
  /** The period's spending over every category, which each category's share is of; absent from an older API. */
  categoriesTotal?: number
  balance: SectionState<readonly BalancePoint[]>
  /** The accounts the balance line left out for want of an exchange rate. */
  balanceCompleteness?: AccountsCompleteness
  transactions: SectionState<readonly TransactionViewModel[]>
  /** What was left each month, in the currency its own response names. */
  cashflow: SectionState<Readonly<{ months: readonly CashflowDto[]; currency: string | null }>>
}>

export type AccountsData = {
  accounts: readonly AccountSummaryViewModel[]
  /** Viewer's currency code from `GET /v1/account`; absent on older servers. */
  currencyCode?: string
  /** Viewer-currency total from `GET /v1/account`, matching today's point on the balance chart. */
  totalBalance?: number | null
  /** Accounts left out of `totalBalance`, when the API reports them. */
  completeness?: AccountsCompleteness
  insights?: AccountsInsights
}

export type AccountsViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; data: AccountsData; refreshing?: boolean }
  | { status: 'refresh-error'; data: AccountsData; refreshing?: boolean }

export type AccountsScreenProps = {
  state: AccountsViewState
  onRefresh: () => void | Promise<void>
  onLogout: () => void | Promise<void>
  onSelectAccount: (accountId: number) => void
  /** Manual ("Unlinked") account. */
  onCreateAccount: () => void
  /** Bank connection ("Linked") account. Without it, "Add account" goes straight to manual. */
  onConnectBank?: () => void
  onCreateTransaction?: () => void
  onEditAccount?: (accountId: number) => void
  onViewTransactions: () => void
  onTimeframeChange?: (timeframe: AccountsTimeframe) => void
  /** Import a bank statement; listed behind the title row's overflow menu. */
  onImportTransactions?: () => void
  /** Saves this member's account order. Absent, the reorder control is hidden. */
  onReorderAccounts?: (accountIds: number[]) => void | Promise<void>
  /** The household; with more than one member each account row says whose it is (or Shared). */
  members?: HouseholdMembersModel
  /** Whose spending the categories show; the rest of the screen is the household's. */
  memberFilter?: Readonly<{ value: MemberFilter; onChange: (value: MemberFilter) => void }>
  /** The day the current month is drawn against. */
  today?: Date
}

const LAST_TRANSACTIONS = 8

/** The change beside the total names the period it is over. */
const CHANGE_LABELS = {
  '1M': 'accountsOverview.change1m',
  '3M': 'accountsOverview.change3m',
  '6M': 'accountsOverview.change6m',
  YTD: 'accountsOverview.changeYtd',
  '1Y': 'accountsOverview.change1y',
} as const

/** A year of bars is the most the column can hold. */
const MONTHS_SHOWN = 12

/**
 * Web's Accounts overview (`app/[locale]/(full-layout)/accounts/accounts-client.tsx`) at phone
 * width: the total, how many accounts it covers, how fresh it is and how it moved, money in, out
 * and saved, the balance over the period, then Balances, What was left, Last transactions and
 * Spending by category. The floating "+" holds web's Add account and Add transaction.
 */
export function AccountsScreen({
  state,
  onRefresh,
  onLogout,
  onSelectAccount,
  onCreateAccount,
  onConnectBank,
  onCreateTransaction,
  onEditAccount,
  onViewTransactions,
  onTimeframeChange,
  onImportTransactions,
  onReorderAccounts,
  members = NO_HOUSEHOLD_MEMBERS,
  memberFilter,
  today = new Date(),
}: AccountsScreenProps) {
  const moneyLabel = useMoneyLabel()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const selectAccount = useCallback((accountId: number) => onSelectAccount(accountId), [onSelectAccount])
  const [periodOpen, setPeriodOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [menuAccount, setMenuAccount] = useState<AccountSummaryViewModel | null>(null)
  // Reorder mode: the list is local until a move is saved, and a refused save puts it back.
  const [reorderOpen, setReorderOpen] = useState(false)
  const [order, setOrder] = useState<number[] | null>(null)
  const [reorderFailed, setReorderFailed] = useState(false)
  // The spinner belongs to the gesture: background refetches (an invalidation,
  // a period change) must not pin it, and on iOS a RefreshControl mounted with
  // `refreshing` already true sticks and pushes the title down.
  const [pulling, setPulling] = useState(false)
  const pullToRefresh = useCallback(async () => {
    setPulling(true)
    try {
      await onRefresh()
    } finally {
      setPulling(false)
    }
  }, [onRefresh])

  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <LoadingState label={t('accounts.loading')} />
  if (state.status === 'error' || state.status === 'invalid-response') {
    const invalid = state.status === 'invalid-response'
    return (
      <FailureState
        message={t(invalid ? 'accounts.invalidMessage' : 'accounts.errorMessage')}
        onLogout={onLogout}
        onRetry={onRefresh}
        title={t(invalid ? 'accounts.invalidTitle' : 'accounts.errorTitle')}
      />
    )
  }

  const { accounts, insights } = state.data
  const hasAccounts = accounts.length > 0
  // Transactions go only into accounts the person may change (web's `hasEditableAccounts`).
  const hasWritableAccounts = accounts.some(canWriteAccount)
  // The total is in the currency the accounts response names (the viewer's own); an older API
  // that names none gets the plain figure, never the first account's currency, which may be a
  // member's who keeps another.
  const currency = state.data.currencyCode ?? null
  const timeframe = insights?.timeframe ?? 'YTD'
  // Reorder mode: the saved order, then any account created since it was opened.
  const reorderKeys = reorderOpen ? (order ?? accounts.map((account) => account.accountId)) : null
  const displayAccounts = reorderKeys
    ? reorderKeys.flatMap((accountId) => accounts.find((account) => account.accountId === accountId) ?? [])
    : accounts
  const moveAccount = async (from: number, to: number) => {
    if (!reorderKeys || to < 0 || to >= reorderKeys.length || from === to) return
    const next = [...reorderKeys]
    const [moved] = next.splice(from, 1)
    if (!moved) return
    next.splice(to, 0, moved)
    const previous = reorderKeys
    setOrder(next)
    setReorderFailed(false)
    try {
      await onReorderAccounts?.(next)
    } catch {
      setOrder(previous)
      setReorderFailed(true)
    }
  }
  // The floating "+" holds both add actions (account and transaction). With
  // no accounts, or no transaction route, it is Add account itself.
  const canAddTransaction = hasAccounts && Boolean(onCreateTransaction)
  const add = () => (canAddTransaction ? setAddOpen(true) : onCreateAccount())
  // Secondary actions sit behind the title row's overflow glyph.
  const moreActions = [
    ...(onConnectBank ? [{ value: 'linked' as const, label: t('accountsOverview.linkedAccount'), meta: t('accountsOverview.linkedDescription') }] : []),
    ...(onImportTransactions && hasAccounts ? [{ value: 'import' as const, label: t('accountsOverview.importTransactions') }] : []),
  ]

  const header = (
    <PageHeader
      action={(
        <View style={styles.headerActions}>
          {/* The period the change, the flows and the lists cover. */}
          {hasAccounts && insights && onTimeframeChange ? (
            <IconButton
              accessibilityLabel={`${t('accountsOverview.period')}, ${t(`accountsOverview.timeframes.${timeframe}`)}`}
              icon="calendar"
              onPress={() => setPeriodOpen(true)}
              testID="accounts-period"
            />
          ) : null}
          {moreActions.length > 0 ? <IconButton accessibilityLabel={t('common.moreActions')} icon="more-vertical" onPress={() => setMoreOpen(true)} testID="accounts-more" /> : null}
        </View>
      )}
      title={t('navigation.accounts')}
    />
  )

  const sheets = (
    <>
      {onTimeframeChange ? (
        <OptionSheet
          onClose={() => setPeriodOpen(false)}
          onSelect={onTimeframeChange}
          options={ACCOUNTS_TIMEFRAMES.map((value) => ({ value, label: t(`accountsOverview.timeframes.${value}`) }))}
          title={t('accountsOverview.period')}
          value={timeframe}
          visible={periodOpen}
        />
      ) : null}
      {canAddTransaction ? (
        <OptionSheet
          mode="menu"
          onClose={() => setAddOpen(false)}
          onSelect={(value) => {
            if (value === 'transaction') onCreateTransaction?.()
            else onCreateAccount()
          }}
          options={[
            { value: 'account' as const, label: t('accountsOverview.addAccount'), meta: t('accountsOverview.unlinkedDescription') },
            { value: 'transaction' as const, label: t('accountsOverview.addTransaction') },
          ]}
          title={t('accountsOverview.add')}
          visible={addOpen}
        />
      ) : null}
      {moreActions.length > 0 ? (
        <OptionSheet
          mode="menu"
          onClose={() => setMoreOpen(false)}
          onSelect={(value) => {
            if (value === 'linked') onConnectBank?.()
            else onImportTransactions?.()
          }}
          options={moreActions}
          title={t('common.moreActions')}
          visible={moreOpen}
        />
      ) : null}
      {onEditAccount ? (
        <OptionSheet
          mode="menu"
          onClose={() => setMenuAccount(null)}
          onSelect={(value) => {
            if (!menuAccount) return
            if (value === 'details') onSelectAccount(menuAccount.accountId)
            else onEditAccount(menuAccount.accountId)
          }}
          options={[
            { value: 'details', label: t('accountsOverview.accountDetails') },
            // An account the caller can only view (#95) can't be edited or deleted.
            ...(canWriteAccount(menuAccount) ? [
              { value: 'edit', label: t('accountsOverview.edit') },
              { value: 'delete', label: t('accountsOverview.delete'), destructive: true },
            ] : []),
          ]}
          title={menuAccount?.accountName ?? t('accounts.unnamed')}
          visible={menuAccount !== null}
        />
      ) : null}
    </>
  )

  const fab = (
    <FloatingActionButton
      aboveTabBar
      accessibilityLabel={canAddTransaction ? t('accountsOverview.add') : t('accountsOverview.addAccount')}
      onPress={add}
      testID="accounts-add"
    />
  )

  const stale = state.status === 'refresh-error'
    ? <Notice action={<Button label={t('common.retry')} onPress={onRefresh} size="sm" variant="outline" />} message={t('accounts.stale')} />
    : null

  if (!hasAccounts) {
    return (
      <View style={styles.safeArea}>
        <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
          <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl onRefresh={() => void pullToRefresh()} refreshing={pulling} tintColor={palette.primary} />}>
            <View style={styles.page}>
              {header}
              {stale}
              {!members.readOnly ? <NoAccountOptionList options={[
                { key: 'manual', icon: 'pencil', label: t('home.noAccounts.manual'), hint: t('home.noAccounts.manualHint'), onPress: onCreateAccount },
                ...(onImportTransactions ? [{ key: 'import', icon: 'file-text' as const, label: t('home.noAccounts.import'), hint: t('home.noAccounts.importHint'), onPress: onImportTransactions }] : []),
              ]} /> : null}
              <EmptyState preview={<AccountPreview currency={currency ?? 'EUR'} locale={locale} />} title={t('accounts.empty')} />
            </View>
          </ScrollView>
          {sheets}
        </SafeAreaView>
        {fab}
      </View>
    )
  }

  // Viewer-currency total from the API (matching the balance chart's point for today), falling
  // back to the legacy sum only when an older server omitted it.
  const totalBalance = state.data.totalBalance !== undefined
    ? state.data.totalBalance
    : accounts.reduce<number | null>(
        (sum, account) => (sum === null || account.convertedBalance === null ? null : sum + account.convertedBalance),
        0,
      )
  const totalCompleteness = state.data.completeness
  const totalFooter = totalCompleteness && totalCompleteness.isComplete === false
    ? <UnconvertedAmountsNote completeness={totalCompleteness} scope="total" testID="accounts-total-unconverted" />
    : totalBalance === null
      ? <Text tone="muted" variant="label">{t('accountsOverview.totalIncomplete')}</Text>
      : undefined
  const metrics = insights?.metrics
  const flows = metrics?.status === 'loaded' ? metrics.summary : null
  const flowsCurrency = metrics?.status === 'loaded' ? metrics.currencyCode ?? metrics.completeness?.currencyCode ?? currency : null
  const saved = flows ? flows.inflowCurrent - flows.outflowCurrent : null
  // Unknown while some of the period's money could not be converted; "All time" has nothing to compare with.
  const change = metrics?.status === 'loaded' && metrics.completeness?.isComplete !== false && timeframe !== 'ALL' && totalBalance !== null && saved
    ? { value: saved, label: t(CHANGE_LABELS[timeframe]) }
    : null

  const freshness = aggregateFreshness(accounts)

  return (
    <View style={styles.safeArea}>
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl onRefresh={() => void pullToRefresh()} refreshing={pulling} tintColor={palette.primary} />}>
        <View style={styles.page}>
          <View style={styles.lead}>
            {header}
            {stale}
            <View style={styles.leadFigure} testID="accounts-total-balance">
              <HeadlineFigure
                accessibilityLabel={`${t('accountsOverview.totalBalance')}, ${totalBalance === null ? t('accountsOverview.totalIncomplete') : moneyLabel(totalBalance, { locale, currency })}`}
                currency={currency}
                locale={locale}
                value={totalBalance}
              />
              <Text tone="muted" variant="meta">{t('accountsOverview.count', { count: accounts.length })}</Text>
              <BalancesProvenance freshness={freshness} variant="meta" />
              {change ? (
                <View style={styles.change} testID="accounts-change">
                  <Amount currency={flowsCurrency} delta locale={locale} size="amountBase" value={change.value} />
                  <Text tone="muted" variant="meta">{change.label}</Text>
                </View>
              ) : null}
              {totalFooter}
            </View>
            {metrics?.status === 'loading' ? <LeadStatsSkeleton label={t('accountsOverview.inflow')} testID="accounts-metrics" /> : null}
            {flows ? (
              <LeadStats testID="accounts-metrics">
                <LeadStat currency={flowsCurrency} label={t('accountsOverview.inflow')} locale={locale} value={flows.inflowCurrent} />
                <LeadStat currency={flowsCurrency} label={t('accountsOverview.outflow')} locale={locale} value={flows.outflowCurrent} />
                <LeadStat currency={flowsCurrency} label={t('accountsOverview.saved')} locale={locale} value={saved} />
              </LeadStats>
            ) : null}
            {metrics?.status === 'loaded' ? <UnconvertedAmountsNote completeness={metrics.completeness} testID="account-metrics-unconverted" /> : null}
            {insights ? <SectionBody state={insights.balance} render={(points) => <BalanceGrowthChart completeness={insights.balanceCompleteness} currency={insights.balanceCompleteness?.currencyCode ?? currency} locale={locale} points={points} testID="accounts-balance-chart" />} /> : null}
          </View>

          <Section
            action={onReorderAccounts && accounts.length > 1 ? (
              <Button
                label={reorderOpen ? t('accountsOverview.done') : t('accountsOverview.reorder')}
                onPress={() => {
                  setReorderOpen((open) => !open)
                  setOrder(null)
                  setReorderFailed(false)
                }}
                size="sm"
                variant="link"
              />
            ) : undefined}
            title={t('accountsOverview.balances')}
            variant="open"
          >
            <View>
              {reorderFailed ? <Notice message={t('accountsOverview.reorderError')} /> : null}
              <List>
                {displayAccounts.map((account, index) => (
                  <AccountRow
                    account={account}
                    key={account.accountId}
                    locale={locale}
                    members={members}
                    onMore={reorderOpen || !onEditAccount ? undefined : setMenuAccount}
                    onSelect={reorderOpen ? undefined : selectAccount}
                    reorder={reorderOpen ? {
                      canMoveDown: index < displayAccounts.length - 1,
                      canMoveUp: index > 0,
                      onMoveDown: () => void moveAccount(index, index + 1),
                      onMoveUp: () => void moveAccount(index, index - 1),
                    } : undefined}
                    separated={index > 0}
                  />
                ))}
              </List>
            </View>
          </Section>

          {insights ? (
            <Section
              aside={insights.cashflow.status === 'loaded' && monthsShown(insights.cashflow.data.months).length > 1
                ? t('home.cashflow.lastMonths', { count: monthsShown(insights.cashflow.data.months).length })
                : undefined}
              title={t('home.cashflow.title')}
              variant="open"
            >
              <SectionBody
                render={({ months, currency: cashflowCurrency }) => months.length > 0
                  ? <MonthBars currency={cashflowCurrency} locale={locale} scale={cashflowScale(monthsShown(months))} testID="accounts-months" today={today} />
                  : <Text tone="muted" variant="meta">{t('accountsOverview.emptyChart')}</Text>}
                state={insights.cashflow}
              />
            </Section>
          ) : null}

          {insights ? (
            <Section
              action={<Button label={t('home.latest.all')} onPress={onViewTransactions} size="sm" variant="link" />}
              title={t('accountsOverview.lastTransactions')}
              variant="open"
            >
              <SectionBody
                render={(rows) => rows.length === 0 ? (
                  <View style={styles.emptyBlock}>
                    <Text style={styles.center} tone="muted" variant="meta">{t('accountsOverview.emptyTransactions')}</Text>
                    <FirstTransactionsActions onAdd={hasWritableAccounts ? onCreateTransaction : undefined} onImport={hasWritableAccounts ? onImportTransactions : undefined} />
                  </View>
                ) : (
                  <List divided>
                    {rows.slice(0, LAST_TRANSACTIONS).map((row) => <LatestTransactionRow key={row.id} locale={locale} row={row} />)}
                  </List>
                )}
                state={insights.transactions}
              />
            </Section>
          ) : (
            <Button label={t('accounts.viewTransactions')} onPress={onViewTransactions} variant="link" />
          )}

          {insights ? (
            <Section
              action={memberFilter ? <MemberFilterButton model={members} onChange={memberFilter.onChange} value={memberFilter.value} /> : undefined}
              title={t('accountsOverview.spendingByCategory')}
              variant="open"
            >
              <SectionBody state={insights.categories} render={(rows) => <CategorySpendingList completeness={insights.categoriesCompleteness} currency={currency} locale={locale} rows={rows} total={insights.categoriesTotal} />} />
            </Section>
          ) : null}
        </View>
      </ScrollView>
      {sheets}
    </SafeAreaView>
    {fab}
    </View>
  )
}

/** The newest `MONTHS_SHOWN` months, whatever order the API sends them in. */
function monthsShown(months: readonly CashflowDto[]): readonly CashflowDto[] {
  return [...months].sort((a, b) => a.date.localeCompare(b.date)).slice(-MONTHS_SHOWN)
}

function SectionBody<T>({ state, render }: { state: SectionState<T>; render: (data: T) => React.ReactNode }) {
  if (state.status === 'loading') return <SectionMessage loading />
  if (state.status === 'error') return <SectionMessage />
  return <>{render(state.data)}</>
}

/**
 * Web's `AccountsList` row: name (with a lock when private), shared-by,
 * institution and sync freshness muted beneath; the balance in the reader's
 * currency on the right with the account's own currency under it when they
 * differ, and the "…" menu. Memoized so a period change doesn't re-format
 * every row.
 */
const AccountRow = memo(function AccountRow({ account, separated, locale, members, onSelect, onMore, reorder }: {
  account: AccountSummaryViewModel
  separated: boolean
  locale: string
  members: HouseholdMembersModel
  onSelect?: (accountId: number) => void
  onMore?: (account: AccountSummaryViewModel) => void
  reorder?: {
    canMoveDown: boolean
    canMoveUp: boolean
    onMoveDown: () => void
    onMoveUp: () => void
  }
}) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const name = account.accountName ?? t('accounts.unnamed')
  const differs = account.originalCurrencyCode !== account.primaryCurrencyCode
  // A connection up to date says nothing here: the total above is dated, and so is the account's own page.
  const synced = account.source === 'open_banking' && (account.syncStaleness ?? 'fresh') !== 'fresh' ? formatRelativeTime(account.lastSyncedAt ?? account.refreshedAt, t) : null
  const updated = synced ? t('accounts.updated', { date: synced }) : null
  const shared = !account.isOwnedByViewer && account.ownerFirstName ? t('accountsOverview.sharedBy', { name: account.ownerFirstName }) : null
  const metaLine = [shared, account.institutionDisplayName, updated].filter(Boolean).join(' · ')
  const memberMark = attributionMark(account.attribution, members)
  const money = (value: number, currency: string) => formatMoney(value, { locale, currency })
  const fx = account.fx ?? { status: 'exact' as const }
  const fxCopy = describeFxState(fx, t, locale)
  // With no exchange rate there is no balance in the owner's currency: the row leads with the
  // account's own, once, marked "Not converted".
  const unconverted = fx.status === 'missing' && account.originalBalance !== null
  const primary = unconverted && account.originalBalance !== null
    ? money(account.originalBalance, account.originalCurrencyCode)
    : account.convertedBalance !== null ? money(account.convertedBalance, account.primaryCurrencyCode) : t('accounts.balanceUnavailable')
  const original = differs && !unconverted && account.originalBalance !== null ? money(account.originalBalance, account.originalCurrencyCode) : null
  const available = account.convertedAvailableBalance != null && account.convertedBalance !== null && account.convertedAvailableBalance !== account.convertedBalance
    ? money(account.convertedAvailableBalance, account.primaryCurrencyCode)
    : null
  const viewOnly = !canWriteAccount(account)
  const accessibilityLabel = [
    name,
    account.isPrivate ? t('accountsOverview.private') : null,
    viewOnly ? t('accountsOverview.viewOnly') : null,
    memberMark ? attributionName(memberMark, t) : null,
    shared,
    account.institutionDisplayName,
    primary,
    original,
    available ? labelValue(t('accountsOverview.available'), available, locale) : null,
    fxCopy ? `${fxCopy.label}. ${fxCopy.hint}` : null,
    updated,
  ].filter(Boolean).join(', ')

  return (
    <ListRow
      accessibilityLabel={accessibilityLabel}
      badge={account.isPrivate || viewOnly || memberMark ? (
        <View style={styles.badges}>
          {account.isPrivate ? <Badge label={t('accountsOverview.private')} tone="outline" /> : null}
          {viewOnly ? <Badge label={t('accountsOverview.viewOnly')} testID="account-view-only" tone="outline" /> : null}
          <MemberBadge mark={memberMark} testID="account-member-badge" />
        </View>
      ) : undefined}
      density="comfortable"
      figure={unconverted
        ? <Amount currency={account.originalCurrencyCode} locale={locale} size="amountBase" value={account.originalBalance} />
        : <Amount currency={account.primaryCurrencyCode} locale={locale} size="amountBase" value={account.convertedBalance} />}
      leading={<EntityMark {...accountMark({ logoUrl: account.institutionLogoUrl, institutionName: account.institutionDisplayName, type: account.accountType })} testID="account-mark" />}
      figureMeta={original || available ? (
        <View style={styles.figureMeta}>
          {original ? <Text align="right" tone="muted" variant="amountSmall">{original}</Text> : null}
          {available ? <Text align="right" tone="muted" variant="label">{labelValue(t('accountsOverview.available'), available, locale)}</Text> : null}
        </View>
      ) : null}
      meta={[metaLine || null]}
      moreAccessibilityLabel={t('accountsOverview.actionsFor', { name })}
      onMorePress={onMore ? () => onMore(account) : undefined}
      onPress={onSelect ? () => onSelect(account.accountId) : undefined}
      separated={separated}
      testID="account-row"
      title={name}
    >
      {fxCopy ? <FxStatusLabel locale={locale} state={fx} testID="account-fx-status" /> : null}
      {reorder ? (
        <View style={styles.reorder}>
          <IconButton
            accessibilityLabel={t('accountsOverview.moveUp', { name })}
            disabled={!reorder.canMoveUp}
            icon="chevron-up"
            onPress={reorder.onMoveUp}
            testID="account-move-up"
          />
          <IconButton
            accessibilityLabel={t('accountsOverview.moveDown', { name })}
            disabled={!reorder.canMoveDown}
            icon="chevron-down"
            onPress={reorder.onMoveDown}
            testID="account-move-down"
          />
        </View>
      ) : null}
    </ListRow>
  )
})

/**
 * Web's empty-state preview: the shape of the page with sample accounts, labelled as a preview,
 * their amounts at a believable size in the person's currency.
 */
function AccountPreview({ currency, locale }: { currency: string; locale: string }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const rows = [
    { name: t('accounts.previewMain'), institution: t('accounts.previewBank'), balance: 3280.5 },
    { name: t('accounts.previewSavings'), institution: t('accounts.previewSavingsBank'), balance: 8150 },
    { name: t('accounts.previewCard'), institution: t('accounts.previewCardBank'), balance: -1000.5 },
  ]
  return (
    <View accessibilityLabel={t('accounts.preview')} style={[styles.preview, { borderColor: palette.border }]}>
      <View style={styles.previewHead}>
        <PreviewLabel />
        <Text tone="muted" variant="label">{t('accounts.previewBalance')}</Text>
        <Amount currency={currency} locale={locale} size="stat" value={sampleAmount(10430, currency)} />
      </View>
      <List divided>
        {rows.map((row) => (
          <ListRow figure={<Amount currency={currency} locale={locale} value={sampleAmount(row.balance, currency)} />} key={row.name} leading={<EntityMark {...accountMark({ institutionName: row.institution })} />} meta={[row.institution]} title={row.name} />
        ))}
      </List>
    </View>
  )
}

const styles = StyleSheet.create({
  badges: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: FLOATING_ACTION_SIZE + themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.spacing[10] },
  headerActions: { flexDirection: 'row', alignItems: 'center', marginRight: -11 },
  lead: { gap: themeTokens.spacing[6] },
  leadFigure: { gap: themeTokens.spacing[2] },
  change: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: themeTokens.spacing[2] },
  figureMeta: { alignItems: 'flex-end' },
  reorder: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[1], marginTop: themeTokens.spacing[1] },
  emptyBlock: { alignItems: 'center', gap: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[6] },
  center: { textAlign: 'center' },
  preview: { borderWidth: 1, borderRadius: themeTokens.radius.lg, paddingHorizontal: themeTokens.spacing[4] },
  previewHead: { gap: themeTokens.spacing[1], paddingVertical: themeTokens.spacing[4] },
})
