import { currencyDecimals } from '@wondermoney/shared/budget-recurrence'
import { type ReactNode, useRef, useState } from 'react'
import { RefreshControl, StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'

import { Amount } from '@/components/ui/amount'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { DateBlock } from '@/components/ui/date-block'
import { EntityMark } from '@/components/ui/entity-mark'
import { FormGroup, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView, type FormScrollViewRef } from '@/components/ui/form-scroll-view'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { IconButton } from '@/components/ui/icon-button'
import { LeadProgress } from '@/components/ui/lead-progress'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { ListRow } from '@/components/ui/list-row'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useRefusal } from '@/components/ui/scroll-into-view'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { confirmAction } from '@/features/manual-assets/asset-archive'
import { formatTransactionDate, transactionDisplayDate } from '@/lib/dates/transaction-date'
import { parseExactNumberInput } from '@/lib/formatters/decimal-input'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { LoanProjectionViewModel, LoanRepaymentViewModel, LoanViewModel } from './loans-view-model'
import { Alert, Failure, formatDate, Header, Loading } from './loans-screen'
import { LoanRepaymentWorkflow, type CandidateState } from './loan-repayment-workflow'
import type { FrozenRepaymentWrite } from './loan-repayment-allocation'
import { classifyLoanWriteFailure, type LoanWriteFailure } from './use-loan-metadata-mutation'
import type { RepaymentWriteFailure } from './use-loan-repayment-mutation'

type HistoryState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'loaded'; repayments: readonly LoanRepaymentViewModel[] }
  | { status: 'refresh-error'; repayments: readonly LoanRepaymentViewModel[] }

export type ProjectionState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded' | 'refresh-error'; projection: LoanProjectionViewModel }

export type LoanDetailViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'not-found' }
  | { status: 'invalid-id' }
  | { status: 'access-transition' }
  | { status: 'loaded'; loan: LoanViewModel; history: HistoryState; projection?: ProjectionState; refreshing?: boolean }
  | { status: 'refresh-error'; loan: LoanViewModel; history: HistoryState; projection?: ProjectionState; refreshing?: boolean }

type Preview = { extra: number; onPreview: (amount: number) => void }

type RepaymentWorkflowProps = { candidates: CandidateState; pending: boolean; refreshing: boolean; refreshRequired: boolean; onDirtyChange?: (dirty: boolean) => void; onWrite: (write: FrozenRepaymentWrite) => Promise<RepaymentWriteFailure | 'success'>; onRefreshCandidates: () => void | Promise<void>; onResolveUnknown: () => Promise<boolean> }

/** The line for a loan that could not be reopened; the edit form's lines speak of a form. */
const reopenFailureKey = (failure: LoanWriteFailure) => {
  if (failure === 'demo' || failure === 'read-only' || failure === 'access' || failure === 'mfa') return `loanEdit.failures.${failure}`
  return failure === 'network-ambiguous' || failure === 'invalid-response' ? 'loanDetail.reopen.unknown' : 'loanDetail.reopen.failed'
}

/**
 * Web's loan detail (`loans/[loanId]/loan-detail-client.tsx`) at phone width, in the calm
 * structure: "← Loans"; the loan's mark, name and provider with Edit loan as the title row's one
 * glyph; what is owed as the main figure, its terms and how much is repaid under it; Link
 * repayment as the one control, or Reopen loan on a closed or paid-off one, which takes none; then Repayments and Loan assumptions as open sections. Linking (web's
 * drawer) sits under Repayments here.
 */
export function LoanDetailScreen({ state, tools, preview, onBack, onEdit, onRefresh, onRetryProjection = onRefresh, reopening = false, onReopen, repaymentWorkflow }: { state: LoanDetailViewState; tools?: ReactNode; preview?: Preview; onBack: () => void; onEdit?: () => void; onRefresh: () => void | Promise<void>; onRetryProjection?: () => void | Promise<void>; reopening?: boolean; onReopen?: () => Promise<void>; repaymentWorkflow?: RepaymentWorkflowProps }) {
  const formatMoney = useFormatMoney()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const scroll = useRef<FormScrollViewRef>(null)
  const workflowY = useRef(0)
  const [reopenFailure, setReopenFailure, reopenTurn] = useRefusal<LoanWriteFailure>()
  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <Loading label={t('loanDetail.loading')} />
  if (state.status === 'error' || state.status === 'invalid-response' || state.status === 'not-found' || state.status === 'invalid-id') {
    const key = state.status === 'invalid-response' ? 'invalid' : state.status === 'not-found' ? 'notFound' : state.status === 'invalid-id' ? 'invalidId' : 'error'
    return <Failure title={t(`loanDetail.${key}Title`)} message={t(`loanDetail.${key}Message`)} onRetry={state.status === 'invalid-id' ? undefined : onRefresh} onBack={onBack} fallback="/loans" backLabel={t('loanDetail.back')} />
  }
  const { loan } = state
  const money = (value: number) => formatMoney(value, { locale, currency: loan.currencyCode })
  const percent = (value: number, digits = 0) => formatNumber(value / 100, locale, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits })
  const remaining = loan.remainingTerm
  const closed = loan.status === 'CLOSED' || loan.status === 'PAID_OFF'
  const reopen = async () => {
    // Asked first: no screen can close the loan again, and its debt counts in net worth from now on.
    if (!onReopen || !(await confirmAction(t('loanDetail.reopen.title'), t('loanDetail.reopen.message'), t('common.cancel'), t('loanDetail.reopen.action'), false))) return
    setReopenFailure(null)
    try {
      await onReopen()
    } catch (error) {
      setReopenFailure(classifyLoanWriteFailure(error))
    }
  }
  const refresh = async () => {
    setReopenFailure(null)
    await onRefresh()
  }
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <FormScrollView ref={scroll} contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={Boolean(state.refreshing)} onRefresh={() => void refresh()} tintColor={palette.primary} />}>
        <View style={styles.page}>
          <View style={styles.header}>
            <Header
              title={loan.name}
              descriptor={loan.providerName ?? t('loanDetail.providerUnavailable')}
              badge={loan.status !== 'ACTIVE' ? <Badge label={t(`loans.status.${loan.status}`)} tone="muted" /> : undefined}
              fallback="/loans"
              backLabel={t('loanDetail.back')}
              onBack={onBack}
              leading={<EntityMark glyph="receipt-text" />}
              // The only secondary action, so its own glyph rather than a one-item menu.
              action={onEdit ? <IconButton accessibilityLabel={t('loanDetail.editLoan')} icon="pencil" onPress={onEdit} style={styles.overflow} /> : undefined}
              figure={(
                <View style={styles.figure}>
                  <HeadlineFigure
                    currency={loan.currencyCode}
                    label={t('loans.outstanding')}
                    labelBelow
                    locale={locale}
                    status={loan.nextPaymentDate ? { label: `${t('loans.nextPayment')} ${formatDate(loan.nextPaymentDate, locale)}` } : undefined}
                    value={loan.outstanding}
                  />
                  <LeadStats>
                    <LeadStat label={t('loanDetail.regularPayment')}>
                      <Amount currency={loan.currencyCode} locale={locale} size="amountLarge" value={loan.regularPayment} />
                      {loan.regularPayment !== null ? <Text tone="muted" variant="label">{t(`loans.frequency.${loan.paymentFrequency}`)}</Text> : null}
                    </LeadStat>
                    <LeadStat label={t('loanDetail.annualRate')}>
                      <Text variant="amountLarge">{loan.annualRatePercent !== null ? percent(loan.annualRatePercent, 2) : '—'}</Text>
                      {loan.annualRatePercent !== null ? <Text tone="muted" variant="label">{t(`loanDetail.rateType.${loan.rateType}`)}</Text> : null}
                    </LeadStat>
                    <LeadStat label={t(remaining?.basis === 'estimate' ? 'loanDetail.remainingTerm' : 'loanDetail.remainingTermContract')} text={remaining ? t('loanDetail.monthCount', { count: remaining.months }) : '—'} />
                  </LeadStats>
                  {loan.payoffBeyondContractMonths !== null ? <Text accessibilityRole="alert" testID="loan-payoff-beyond-contract" tone="warning" variant="label">{t('loanDetail.payoffBeyondContract', { count: loan.payoffBeyondContractMonths })}</Text> : null}
                  {loan.paymentBelowInterest ? <Text accessibilityRole="alert" testID="loan-payment-below-interest" tone="warning" variant="label">{t('loanDetail.paymentBelowInterest')}</Text> : null}
                  <LeadProgress start={t('loanDetail.progressValue', { value: percent(loan.progressPercentage, 2), basis: t(`loanDetail.progressBasis.${loan.progressBasis}`) })} testID="loan-progress" value={loan.meterPercentage} />
                </View>
              )}
            />
            {state.status === 'refresh-error' ? <Alert label={t('loanDetail.stale')} /> : null}
            {closed && reopenFailure ? (
              <Notice
                key={reopenTurn}
                scrollIntoView
                tone="destructive"
                message={t(reopenFailureKey(reopenFailure))}
                action={reopenFailure === 'network-ambiguous' || reopenFailure === 'invalid-response' ? <Button label={t('loanEdit.refreshAuthoritative')} loading={state.refreshing} onPress={refresh} size="sm" variant="outline" /> : undefined}
              />
            ) : null}
            {closed && onReopen ? (
              <View style={styles.actions}>
                <Button icon="rotate-ccw" label={t('loanDetail.reopen.action')} loading={reopening} onPress={reopen} />
              </View>
            ) : repaymentWorkflow ? (
              <View style={styles.actions}>
                <Button icon="link" label={t('loanDetail.linkRepayment')} onPress={() => scroll.current?.scrollTo({ y: workflowY.current, animated: true })} />
              </View>
            ) : null}
          </View>

          {state.projection ? <PayoffSection preview={preview} state={state.projection} currency={loan.currencyCode} locale={locale} onRetry={onRetryProjection} refreshing={state.refreshing} /> : null}

          {tools}

          <RepaymentHistory state={state.history} currency={loan.currencyCode} locale={locale} />

          {repaymentWorkflow ? (
            <View onLayout={(event) => { workflowY.current = event.nativeEvent.layout.y }}>
              <LoanRepaymentWorkflow loan={loan} candidates={repaymentWorkflow.candidates} repayments={'repayments' in state.history ? state.history.repayments : []} pending={repaymentWorkflow.pending} refreshing={repaymentWorkflow.refreshing} refreshRequired={repaymentWorkflow.refreshRequired} onDirtyChange={repaymentWorkflow.onDirtyChange} onWrite={repaymentWorkflow.onWrite} onRefreshCandidates={repaymentWorkflow.onRefreshCandidates} onResolveUnknown={repaymentWorkflow.onResolveUnknown} />
            </View>
          ) : null}

          <Section title={t('loanDetail.assumptions')} variant="open">
            <View>
              <DetailRow first label={t('loanDetail.lender')} value={loan.providerName ?? t('loanDetail.providerUnavailable')} />
              <DetailRow label={t('loanDetail.loanType')} value={t(`loans.type.${loan.type}`)} />
              <DetailRow label={t('loanDetail.statusLabel')} value={t(`loans.status.${loan.status}`)} />
              <DetailRow label={t('loanDetail.description')} value={loan.notes ?? '—'} />
              {loan.securedAssetName !== null ? <DetailRow label={t('loanForm.securedAsset')} value={loan.securedAssetName} /> : null}
              {/* Mobile-only terms web keeps in its edit drawer, listed after web's four. */}
              <DetailRow label={t('loanDetail.openingBalance')} value={money(loan.openingBalance)} figure />
              {loan.originalPrincipal !== null ? <DetailRow label={t('loanDetail.originalPrincipal')} value={money(loan.originalPrincipal)} figure /> : null}
              {loan.termMonths !== null ? <DetailRow label={t('loanDetail.term')} value={t('loanDetail.monthCount', { count: loan.termMonths })} /> : null}
              <DetailRow label={t('loanDetail.openingDate')} value={formatDate(loan.openingBalanceDate, locale)} />
              {loan.nextPaymentDate ? <DetailRow label={t('loanDetail.nextPayment')} value={formatDate(loan.nextPaymentDate, locale)} /> : null}
              {loan.paymentDay ? <DetailRow label={t('loanDetail.paymentDay')} value={String(loan.paymentDay)} /> : null}
              {loan.maturityDate ? <DetailRow label={t('loanDetail.maturity')} value={formatDate(loan.maturityDate, locale)} /> : null}
            </View>
          </Section>
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

/** Web `LoanAssumptionsCard` row: muted label left, value right, hairline under (`py-2.5 text-sm`). */
function DetailRow({ label, value, figure = false, first = false }: { label: string; value: string; figure?: boolean; first?: boolean }) {
  const palette = usePalette()
  return (
    <View accessible accessibilityLabel={`${label}, ${value}`} style={[styles.detailRow, { borderBottomColor: palette.border }, first && styles.firstRow]}>
      <Text style={styles.detailLabel} tone="muted" variant="meta">{label}</Text>
      <Text style={styles.detailValue} variant={figure ? 'amount' : 'meta'}>{value}</Text>
    </View>
  )
}

/** Web `LoanPayoffSection` at phone width: the projected payoff, and what an extra payment saves. Savings rows show only with a saving. */
function PayoffSection({ state, preview, currency, locale, onRetry, refreshing }: { state: ProjectionState; preview?: Preview; currency: string; locale: string; onRetry: () => void | Promise<void>; refreshing?: boolean }) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const money = (value: number) => formatMoney(value, { locale, currency })
  const [draft, setDraft] = useState('')
  const amount = draft.trim() === '' ? 0 : parseExactNumberInput(draft, locale, currencyDecimals(currency))
  const valid = amount !== null && amount >= 0
  const retry = <Button label={t('common.retry')} loading={refreshing} onPress={onRetry} size="sm" variant="outline" />
  return (
    <Section title={t('loanDetail.payoff')} variant="open">
      {preview ? (
        <>
          <FormGroup>
            <FormTextRow
              error={valid ? null : t('loanTools.adjustment.invalidAmount')}
              hint={t('loanTools.extraHelper')}
              keyboardType="decimal-pad"
              label={t('loanTools.extraLabel')}
              onChangeText={setDraft}
              placeholder={currency}
              value={draft}
            />
          </FormGroup>
          <Button
            disabled={!valid || amount === preview.extra}
            label={t('common.preview')}
            onPress={() => { if (valid) preview.onPreview(amount) }}
            size="sm"
            variant="secondary"
          />
        </>
      ) : null}
      {state.status === 'loading' ? (
        <Text accessible accessibilityLabel={t('loanDetail.payoffLoading')} accessibilityRole="progressbar" tone="muted" variant="meta">{t('loanDetail.payoffLoading')}</Text>
      ) : state.status === 'error' ? (
        <Notice action={retry} message={t('loanDetail.payoffUnavailable')} />
      ) : (
        <View>
          {state.status === 'refresh-error' ? <Notice action={retry} message={t('loanDetail.payoffStale')} /> : null}
          {preview && preview.extra > 0 ? <DetailRow first label={t('loanTools.extraLabel')} value={money(preview.extra)} figure /> : null}
          <DetailRow first label={t('loanDetail.payoffDate')} value={state.projection.paysOff && state.projection.payoffDate ? formatDate(state.projection.payoffDate, locale) : t('loanDetail.never')} />
          {state.projection.monthsSaved > 0 ? <DetailRow label={t('loanDetail.monthsSaved')} value={t('loanDetail.monthCount', { count: state.projection.monthsSaved })} /> : null}
          {state.projection.interestSaved > 0 ? <DetailRow label={t('loanDetail.interestSaved')} value={money(state.projection.interestSaved)} figure /> : null}
        </View>
      )}
    </Section>
  )
}

/** Web `LoanRepaymentsTable` at phone width: one row per repayment, its split beneath. */
function RepaymentHistory({ state, currency, locale }: { state: HistoryState; currency: string; locale: string }) {
  const { t } = useTranslation()
  return (
    <Section title={t('loanDetail.repaymentsTitle')} variant="open">
      <Text tone="muted" variant="meta">{t('loanDetail.repaymentsHelper')}</Text>
      {state.status === 'loading' ? <Text accessible accessibilityLabel={t('loanDetail.repaymentsLoading')} accessibilityRole="progressbar" tone="muted" variant="meta">{t('loanDetail.repaymentsLoading')}</Text>
        : state.status === 'error' || state.status === 'invalid-response' ? <Alert label={t(state.status === 'invalid-response' ? 'loanDetail.repaymentsInvalid' : 'loanDetail.repaymentsError')} />
          : (
            <>
              {state.status === 'refresh-error' ? <Alert label={t('loanDetail.repaymentsStale')} /> : null}
              {state.repayments.length === 0 ? (
                <View style={styles.emptyHistory}>
                  <Text variant="metaStrong">{t('loanDetail.repaymentsEmptyTitle')}</Text>
                  <Text tone="muted" variant="meta">{t('loanDetail.repaymentsEmptyMessage')}</Text>
                </View>
              ) : (
                <View>
                  {state.repayments.map((repayment, index) => <RepaymentRow key={repayment.id} repayment={repayment} currency={currency} locale={locale} separated={index > 0} />)}
                  <Text style={styles.totalNote} tone="muted" variant="label">{t('loanDetail.totalNote')}</Text>
                </View>
              )}
            </>
          )}
    </Section>
  )
}

function RepaymentRow({ repayment, currency, locale, separated }: { repayment: LoanRepaymentViewModel; currency: string; locale: string; separated: boolean }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const money = (value: number) => formatMoney(value, { locale, currency })
  const transactionName = repayment.transaction.merchantName ?? repayment.transaction.description
  // Only when the bank posted it on another day: the row already opens with the payment's.
  const posted = repayment.transaction.date ? formatTransactionDate(repayment.transaction.date, locale) : null
  const transactionDate = posted === formatDate(repayment.paymentDate, locale) ? null : posted
  return (
    <ListRow
      badge={repayment.needsReview ? <Text tone="warning" variant="label">{t('loanDetail.needsReview')}</Text> : undefined}
      figure={<Amount currency={currency} locale={locale} size="amount" value={repayment.total} />}
      leading={<DateBlock date={transactionDisplayDate(`${repayment.paymentDate.slice(0, 10)}T00:00:00.000Z`)} withYear />}
      meta={[repayment.notes]}
      separated={separated}
      title={transactionName ?? formatDate(repayment.paymentDate, locale)}
    >
      <View style={styles.allocations}>
        <Allocation label={t('loanDetail.principal')} value={money(repayment.principal)} />
        <Allocation label={t('loanDetail.interest')} value={money(repayment.interest)} />
        <Allocation label={t('loanDetail.fee')} value={money(repayment.fee)} />
      </View>
      {transactionDate ? <Text tone="muted" variant="label">{t('loanDetail.transactionDate', { date: transactionDate })}</Text> : null}
    </ListRow>
  )
}

function Allocation({ label, value }: { label: string; value: string }) {
  return (
    <View accessible accessibilityLabel={`${label}, ${value}`} style={styles.allocation}>
      <Text tone="muted" variant="label">{label}</Text>
      <Text variant="amountSmall">{value}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  header: { gap: themeTokens.spacing[6] },
  figure: { paddingTop: themeTokens.spacing[4], gap: themeTokens.spacing[6] },
  overflow: { marginRight: -11, marginVertical: -6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  detailRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3], borderBottomWidth: 1 },
  firstRow: {},
  detailLabel: { flexShrink: 0, maxWidth: '50%' },
  detailValue: { flexShrink: 1, textAlign: 'right' },
  emptyHistory: { gap: themeTokens.spacing[1] },
  totalNote: { paddingTop: themeTokens.spacing[3] },
  allocations: { flexDirection: 'row', gap: themeTokens.spacing[3], paddingTop: themeTokens.spacing[2] },
  allocation: { flex: 1, gap: 2 },
})
