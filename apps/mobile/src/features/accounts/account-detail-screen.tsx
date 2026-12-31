import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, ScrollView, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { BackBar, BackControl } from '@/components/ui/back-control'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { DateBlock } from '@/components/ui/date-block'
import { accountMark, EntityMark, type EntityMarkSource } from '@/components/ui/entity-mark'
import { describeFxState, FxStatusLabel } from '@/components/ui/fx-status-label'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { IconButton } from '@/components/ui/icon-button'
import { List, ListRow } from '@/components/ui/list-row'
import { Notice } from '@/components/ui/notice'
import { ObjectHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Section } from '@/components/ui/section'
import { OptionSheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import type { AccountsCompleteness } from '@/components/ui/unconverted-amounts-note'
import { formatTransactionDate, transactionDisplayDate } from '@/lib/dates/transaction-date'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { useCardViewport } from '@/lib/telemetry/use-card-viewport'
import { useInspectionViewport } from '@/lib/telemetry/use-inspection'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'
import { projectionAfter, type BalancePoint } from '@/features/account-insights/balance-growth'
import { BalanceGrowthChart } from '@/features/account-insights/balance-growth-chart'
import { MetricsStats, type MetricsSectionState } from '@/features/account-insights/metrics-stats'
import type { RecentTransactionsSectionState } from '@/features/transactions/recent-transactions-section'
import type { RecentTransactionRow } from '@/features/transactions/recent-transactions-view-model'
import { InstallmentPlansSection, type InstallmentPlansSectionState } from '@/features/installments/installment-plans-section'

import { canWriteAccount } from './account-access'
import { accountFreshness } from './account-freshness'
import { type AccountDetailViewModel, balanceAsOfDate, bankUnavailableSinceDate } from './account-detail-view-model'
import { CreditCardStatementSection, type CreditCardStatementState } from './credit-card-statement-section'
import { EmptyAccountActions } from './empty-account-actions'
import { ExpectedBalance, type ExpectedBalanceEntry } from './expected-balance'
import { FirstTransactionsActions } from './first-transactions-actions'
import { drawnForecast, ForecastLine, ForecastUpcoming, type AccountForecastState } from './forecast-card'
import type { AccountRecalculationState } from './use-account-recalculation'
import type { SectionState } from './accounts-screen'
import { freshnessStatus } from './balances-provenance'
import { FailureState, LoadingState, SectionMessage } from './screen-states'

export type AccountDetailData = AccountDetailViewModel & {
  /** Inflow / outflow / savings for the API's default period, as web's account page shows. */
  metrics?: MetricsSectionState
  balance?: SectionState<readonly BalancePoint[]>
  /** The currency the API summed the balance line in, the viewer's. Another member's shared account can have another owner's. */
  balanceCurrencyCode?: string
  /** The line's last refresh failed: a newer forecast has nothing to continue. */
  balanceStale?: boolean
  /** Set when no exchange rate converts the account, which the balance line then leaves out. */
  balanceCompleteness?: AccountsCompleteness
  /** The projected low point and the recurring payments still to come. */
  forecast?: AccountForecastState
  /** The current credit-card statement, when the account is a card. */
  creditCardStatement?: CreditCardStatementState
  /** The card's installment plans, their remaining commitment and detected suggestions. */
  installmentPlans?: InstallmentPlansSectionState
}
export type AccountDetailViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'not-found' }
  | { status: 'invalid-id' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; data: AccountDetailData }
  | { status: 'refresh-error'; data: AccountDetailData }

export type AccountDetailScreenProps = {
  measureEmptyActions?: boolean
  state: AccountDetailViewState
  recentTransactions: RecentTransactionsSectionState
  onBack: () => void
  onRetry: () => void | Promise<void>
  onRetryRecent: () => void | Promise<void>
  onRetryStatements?: () => void | Promise<void>
  onLogout: () => void | Promise<void>
  onViewTransactions: () => void
  /** Opens one of the entries the expected balance counts. */
  onOpenExpectedEntry?: (entry: ExpectedBalanceEntry) => void
  onCreateTransaction?: () => void
  onImportTransactions?: () => void
  pdfAvailable?: boolean
  /** "Connect your bank instead", offered beside the first transactions of an empty manual account. */
  onConnectBank?: () => void
  /** The member may manage the connection serving a joint account even with a read share. */
  onReviewBankConnection?: () => void
  /**
   * True while an investment portfolio is linked to the account, or until that is known: such an
   * account has started, and is not offered its first transactions.
   */
  holdsPortfolio?: boolean
  /**
   * Opens the account's edit screen. On an account the caller can only view (`myAccess: 'read'`)
   * it is offered as "Sharing" instead, and every other change on this screen is left out.
   */
  onEdit: () => void
  /** "Recalculate balances" in the overflow menu, after a confirmation; its progress and result show below the header. */
  onRecalculate?: () => void
  recalculation?: AccountRecalculationState
  onDismissRecalculation?: () => void
  /** Installment plans on a card: open one, add one, or accept a detected suggestion. */
  onOpenInstallmentPlan?: (planId: number) => void
  onCreateInstallmentPlan?: () => void
  onAcceptInstallmentSuggestion?: (suggestionKey: string) => void
}

const LAST_TRANSACTIONS = 5

/**
 * Web's account page (`accounts/[accountId]/account-client.tsx`) at phone
 * width, in the calm structure: "← Accounts", the account's mark and name
 * with its institution beneath and one overflow glyph (edit, import), the
 * balance with its freshness under it and the expected balance when entries wait
 * for the bank, what came in, went out and was left this month, the balance line
 * with what the forecast expects after today and its low point, then the payments to come and Last transactions as
 * open sections. Adding a transaction is a title action.
 */
export function AccountDetailScreen(props: AccountDetailScreenProps) {
  const { state } = props
  // A member who can only view the account (#95) gets no way to change it or its transactions.
  const writable = state.status !== 'loaded' && state.status !== 'refresh-error' ? true : canWriteAccount(state.data)
  return writable ? <AccountDetailContent {...props} writable /> : (
    <AccountDetailContent
      {...props}
      onAcceptInstallmentSuggestion={undefined}
      onCreateInstallmentPlan={undefined}
      onConnectBank={undefined}
      onCreateTransaction={undefined}
      onImportTransactions={undefined}
      onRecalculate={undefined}
      writable={false}
    />
  )
}

function AccountDetailContent({ measureEmptyActions, state, recentTransactions, onBack, onRetry, onRetryRecent, onRetryStatements, onLogout, onViewTransactions, onOpenExpectedEntry, onCreateTransaction, onImportTransactions, onConnectBank, onReviewBankConnection, pdfAvailable, holdsPortfolio, onEdit, onRecalculate, recalculation, onDismissRecalculation, onOpenInstallmentPlan, onCreateInstallmentPlan, onAcceptInstallmentSuggestion, writable }: AccountDetailScreenProps & { writable: boolean }) {
  const formatMoney = useFormatMoney()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const back = <BackControl fallback="/accounts" onPress={onBack} />
  const inspection = useInspectionViewport()
  const [moreOpen, setMoreOpen] = useState(false)
  const viewport = useCardViewport({ nested: true, display: state.status === 'loaded' ? state.data.accountId : null })

  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <LoadingState header={<View style={styles.back}>{back}</View>} label={t('accountDetail.loading')} />
  if (state.status === 'error' || state.status === 'not-found' || state.status === 'invalid-id' || state.status === 'invalid-response') {
    const key = state.status === 'not-found' ? 'notFound' : state.status === 'invalid-id' ? 'invalidId' : state.status === 'invalid-response' ? 'invalidResponse' : 'error'
    const retryable = state.status === 'error' || state.status === 'invalid-response'
    return (
      <FailureState
        header={<View style={styles.back}>{back}</View>}
        message={t(`accountDetail.${key}.message`)}
        onLogout={onLogout}
        onRetry={retryable ? onRetry : undefined}
        title={t(`accountDetail.${key}.title`)}
      />
    )
  }

  const data = state.data
  const emptyManualAccount = data.source === 'manual'
    && recentTransactions.status === 'loaded'
    && recentTransactions.rows.every((row) => row.kind === 'synthetic-initial-balance')
  // The balance chart already explains what will appear after the first transaction.
  const awaitingFirstTransaction = emptyManualAccount
    && data.balance?.status === 'loaded' && data.balance.data.length < 2
  const metrics = awaitingFirstTransaction && data.metrics?.status === 'loaded' && data.metrics.summary === null
    ? null
    : data.metrics
  const name = data.accountName ?? t('accounts.unnamed')
  const fx = data.fx ?? { status: 'exact' as const }
  const fxCopy = describeFxState(fx, t, locale)
  // With no exchange rate there is no balance in the owner's currency: lead with the account's own.
  const multiCurrency = data.originalCurrencyCode !== data.primaryCurrencyCode && fx.status !== 'missing'
  // Web leads with the balance in the reader's currency when the account is in another one.
  const primaryValue = multiCurrency ? data.convertedBalance : data.originalBalance
  const primaryCurrency = multiCurrency ? data.primaryCurrencyCode : data.originalCurrencyCode
  const primaryText = primaryValue === null
    ? t('accounts.balanceUnavailable')
    : formatMoney(primaryValue, { locale, currency: primaryCurrency })
  const chartCurrency = data.balanceCurrencyCode ?? data.primaryCurrencyCode
  const mark = accountMark({ logoUrl: data.institutionLogoUrl, institutionName: data.institutionDisplayName, type: data.accountType })
  const shared = !data.isOwnedByViewer && data.ownerFirstName ? t('accountsOverview.sharedBy', { name: data.ownerFirstName }) : null
  // The bank sent no balance, so it was derived from the transactions: say when the bank last gave one.
  const asOf = primaryValue === null ? null : balanceAsOfDate(data, locale)
  // The bank no longer gives access to this account: said here, on the account, not only on its connection.
  const goneSince = data.source === 'open_banking' ? bankUnavailableSinceDate(data, locale) : null
  const review = state.status === 'loaded' && !data.closed ? onReviewBankConnection : undefined
  const balanceNote = primaryValue === null
    ? <Text tone="muted" variant="label">{t('accounts.balanceUnavailable')}</Text>
    : fxCopy ? <FxStatusLabel locale={locale} state={fx} testID="account-balance-fx-status" /> : null

  const moreActions = [
    writable ? { value: 'edit' as const, label: t('accountDetail.edit') } : { value: 'edit' as const, label: t('accountDetail.sharing') },
    ...(onImportTransactions ? [{ value: 'import' as const, label: t('accountsOverview.importTransactions') }] : []),
    ...(onRecalculate ? [{ value: 'recalculate' as const, label: t('accountRecalculate.action') }] : []),
  ]

  const confirmRecalculate = () => {
    if (!onRecalculate || recalculation?.phase === 'running') return
    Alert.alert(t('accountRecalculate.confirmTitle'), t('accountRecalculate.confirmMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('accountRecalculate.confirm'), onPress: onRecalculate },
    ])
  }

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <BackBar fallback="/accounts" onPress={onBack} />
      <ScrollView
        {...inspection.scroll}
        contentContainerStyle={styles.content}
        onLayout={(event) => {
          viewport.onLayout(event)
          inspection.scroll.onLayout()
        }}
        onScroll={(event) => {
          if (emptyManualAccount) viewport.onScroll(event)
          inspection.scroll.onScroll()
        }}
      >
        <View style={styles.page}>
          <View style={styles.lead} onLayout={viewport.onContainerLayout}>
            <ObjectHeader
              primaryAction={onCreateTransaction ? <Button icon="plus" label={t('accountsOverview.addTransaction')} onPress={onCreateTransaction} testID="account-add-transaction" /> : null}
              action={moreActions.length > 1 || !writable ? (
                <IconButton accessibilityLabel={t('common.moreActions')} icon="more-horizontal" onPress={() => setMoreOpen(true)} />
              ) : (
                <IconButton accessibilityLabel={t('accountDetail.edit')} icon="pencil" onPress={onEdit} />
              )}
              badge={data.isPrivate || shared || !writable ? (
                <View style={styles.badges}>
                  {data.isPrivate ? <Badge label={t('accountsOverview.private')} tone="outline" /> : null}
                  {writable ? null : <Badge label={t('accountsOverview.viewOnly')} testID="account-view-only" tone="outline" />}
                  {shared ? <Text tone="muted" variant="label">{shared}</Text> : null}
                </View>
              ) : undefined}
              descriptor={data.institutionDisplayName ?? undefined}
              leading={<EntityMark {...mark} testID="account-detail-mark" />}
              title={name}
            />

            {recalculation && recalculation.phase !== 'idle' ? (
              <RecalculationNotice locale={locale} onDismiss={onDismissRecalculation} state={recalculation} />
            ) : null}

            {state.status === 'refresh-error' ? (
              <Notice action={<Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />} message={t('accountDetail.stale')} />
            ) : null}

            <View style={styles.balance}>
              <HeadlineFigure
                accessibilityLabel={[`${t('accountsOverview.accountBalance')}, ${primaryText}`, fxCopy ? `${fxCopy.label}. ${fxCopy.hint}` : null].filter(Boolean).join(', ')}
                currency={primaryCurrency}
                footer={balanceNote || asOf || goneSince ? (
                  <>
                    {goneSince ? (
                      <View testID="account-bank-unavailable">
                        <Text tone="warning" variant="label">{t('accountDetail.bankUnavailable', { date: goneSince })}</Text>
                        {review ? (
                          <Button label={t('accountDetail.reviewBankConnections')} onPress={review} variant="link" />
                        ) : (
                          <Text tone="warning" variant="label">{t('accountDetail.bankUnavailableHelp')}</Text>
                        )}
                      </View>
                    ) : null}
                    {balanceNote}
                    {asOf ? <Text testID="account-balance-as-of" tone="muted" variant="label">{t('accountsOverview.balanceAsOf', { date: asOf })}</Text> : null}
                  </>
                ) : undefined}
                label={t('accountsOverview.accountBalance')}
                labelBelow
                locale={locale}
                secondary={multiCurrency ? { value: data.originalBalance, currency: data.originalCurrencyCode } : null}
                status={data.source === 'open_banking' ? freshnessStatus(accountFreshness(data), t) : undefined}
                testID="account-balance"
                value={primaryValue}
              />
              {data.expectedBalance ? (
                <ExpectedBalance
                  bankBalance={data.originalBalance}
                  currency={data.originalCurrencyCode}
                  expected={data.expectedBalance}
                  locale={locale}
                  onOpenEntry={onOpenExpectedEntry}
                  ownerCurrency={multiCurrency ? data.primaryCurrencyCode : undefined}
                />
              ) : null}
            </View>
            {writable && emptyManualAccount && !data.closed && !holdsPortfolio ? (
              <EmptyAccountActions key={data.accountId} onLayout={viewport.onCardLayout} visible={!!measureEmptyActions && !moreOpen && viewport.inView} onAdd={onCreateTransaction} onConnectBank={onConnectBank} onImport={onImportTransactions} pdfAvailable={pdfAvailable} />
            ) : null}
            {metrics ? <MetricsStats currency={data.primaryCurrencyCode} locale={locale} state={metrics} testID="account-metrics" /> : null}
            {data.balance ? (
              data.balance.status === 'loaded'
                ? <BalanceGrowthChart completeness={data.balanceCompleteness} currency={chartCurrency} locale={locale} points={data.balance.data} projection={projectionAfter(data.balance.data, data.balanceStale ? null : drawnForecast(data.forecast), chartCurrency)} testID="account-balance-chart" />
                : <SectionMessage loading={data.balance.status === 'loading'} />
            ) : null}
            {data.forecast ? <ForecastLine viewport={inspection} days={30} hideUnavailable={awaitingFirstTransaction} locale={locale} state={data.forecast} /> : null}
          </View>

          {data.creditCardStatement ? (
            <CreditCardStatementSection ownCard={data.isOwnedByViewer} accountId={data.accountId} currency={data.originalCurrencyCode} locale={locale} onRetry={onRetryStatements} state={data.creditCardStatement} />
          ) : null}

          {data.installmentPlans && onOpenInstallmentPlan ? (
            <InstallmentPlansSection
              locale={locale}
              onAcceptSuggestion={onAcceptInstallmentSuggestion}
              onCreatePlan={onCreateInstallmentPlan}
              onOpenPlan={onOpenInstallmentPlan}
              state={data.installmentPlans}
            />
          ) : null}

          {data.forecast ? <ForecastUpcoming locale={locale} state={data.forecast} /> : null}

          <Section
            action={<Button label={t('accountsOverview.viewAll')} onPress={onViewTransactions} size="sm" variant="link" />}
            title={t('accountsOverview.lastTransactions')}
            variant="open"
          >
            <RecentRows accountMark={mark} locale={locale} manual={data.source === 'manual'} onCreateTransaction={onCreateTransaction} onImportTransactions={onImportTransactions} onRetry={onRetryRecent} state={recentTransactions} />
          </Section>
        </View>
      </ScrollView>
      <OptionSheet
        mode="menu"
        onClose={() => setMoreOpen(false)}
        onSelect={(value) => {
          if (value === 'edit') onEdit()
          else if (value === 'recalculate') confirmRecalculate()
          else onImportTransactions?.()
        }}
        options={moreActions}
        title={name}
        visible={moreOpen}
      />
    </SafeAreaView>
  )
}

function RecalculationNotice({ state, locale, onDismiss }: { state: Exclude<AccountRecalculationState, { phase: 'idle' }>; locale: string; onDismiss?: () => void }) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const dismiss = onDismiss ? <Button label={t('accountRecalculate.dismiss')} onPress={onDismiss} size="sm" variant="outline" /> : undefined
  if (state.phase === 'running') return <Notice message={t('accountRecalculate.running')} testID="account-recalculation" />
  if (state.phase === 'background') return <Notice action={dismiss} message={t('accountRecalculate.background')} testID="account-recalculation" />
  if (state.phase === 'error') return <Notice action={dismiss} message={t(`accountRecalculate.failures.${state.reason}`)} testID="account-recalculation" tone="destructive" />
  const { result } = state
  if (result.rowsChanged === 0) return <Notice action={dismiss} message={t('accountRecalculate.alreadyCorrect')} testID="account-recalculation" />
  const change = result.balanceBefore !== null && result.balanceAfter !== null
    ? t('accountRecalculate.balanceChange', {
        before: formatMoney(result.balanceBefore, { locale, currency: result.currency }),
        after: formatMoney(result.balanceAfter, { locale, currency: result.currency }),
      })
    : undefined
  return <Notice action={dismiss} message={change} testID="account-recalculation" title={t('accountRecalculate.done', { count: result.rowsChanged })} />
}

function RecentRows({ state, locale, manual, onRetry, onCreateTransaction, onImportTransactions, accountMark: openingMark }: { state: RecentTransactionsSectionState; locale: string; manual: boolean; onRetry: () => void | Promise<void>; onCreateTransaction?: () => void; onImportTransactions?: () => void; accountMark: EntityMarkSource }) {
  const { t } = useTranslation()
  if (state.status === 'loading') return <SectionMessage loading />
  if (state.status === 'error' || state.status === 'invalid-response') {
    return (
      <Notice
        action={<Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />}
        message={t(state.status === 'invalid-response' ? 'recentTransactions.invalidResponse' : 'recentTransactions.error')}
      />
    )
  }
  if (state.rows.length === 0) {
    return manual ? (
      <View style={styles.rows}>
        <Text tone="muted" variant="meta">{t('accountsOverview.emptyTransactions')}</Text>
      </View>
    ) : (
      <View style={styles.empty}>
        <Text style={styles.center} tone="muted" variant="meta">{t('accountsOverview.emptyTransactions')}</Text>
        <FirstTransactionsActions onAdd={onCreateTransaction} onImport={onImportTransactions} />
      </View>
    )
  }
  return (
    <View style={styles.rows}>
      {state.stale ? <Text accessibilityRole="alert" tone="muted" variant="label">{t('recentTransactions.stale')}</Text> : null}
      <List>
        {state.rows.slice(0, LAST_TRANSACTIONS).map((row, index) => <RecentRow accountMark={openingMark} index={index} key={index} locale={locale} previous={state.rows[index - 1]} row={row} />)}
      </List>
    </View>
  )
}

const dayOf = (row: RecentTransactionRow) => row.occurredAt && Number.isFinite(Date.parse(row.occurredAt)) ? transactionDisplayDate(row.occurredAt).toDateString() : null

function RecentRow({ row, previous, locale, index, accountMark: openingMark }: { row: RecentTransactionRow; previous?: RecentTransactionRow; locale: string; index: number; accountMark: EntityMarkSource }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const title = row.kind === 'synthetic-initial-balance'
    ? t('recentTransactions.initialBalance')
    : row.displayName ?? t('recentTransactions.unavailableName')
  const date = row.occurredAt && Number.isFinite(Date.parse(row.occurredAt))
    ? formatTransactionDate(row.occurredAt, locale)
    : t('recentTransactions.unavailableDate')
  // One day block opens each day, as in the transactions list.
  const dayStart = previous === undefined || dayOf(previous) !== dayOf(row)
  const amount = row.amount === null || row.currencyCode === null
    ? t('recentTransactions.unavailableAmount')
    : formatMoney(row.amount, { locale, currency: row.currencyCode })
  return (
    <ListRow
      accessibilityLabel={[title, date, amount].join(', ')}
      figure={<Amount currency={row.currencyCode} locale={locale} value={row.currencyCode === null ? null : row.amount} />}
      // The opening balance is the account itself, so it wears the account's mark.
      leading={(
        <View style={styles.dated}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.day}>
            {dayStart && dayOf(row) ? <DateBlock date={transactionDisplayDate(row.occurredAt!)} /> : null}
          </View>
          <EntityMark {...(row.kind === 'synthetic-initial-balance' ? openingMark : row.mark ?? { glyph: 'tag' })} />
        </View>
      )}
      separated={index > 0}
      title={title}
    />
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  back: { alignItems: 'flex-start' },
  badges: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  lead: { gap: themeTokens.layout.blockGap },
  balance: { gap: themeTokens.spacing[1] },
  dated: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  day: { width: 36 },
  rows: { gap: themeTokens.spacing[2] },
  empty: { alignItems: 'center', gap: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[6] },
  center: { textAlign: 'center' },
})
