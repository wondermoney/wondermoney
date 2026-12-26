import { useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import type { Href } from 'expo-router'

import { Amount } from '@/components/ui/amount'
import { BackControl } from '@/components/ui/back-control'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { paddedPageColumn, pageColumn } from '@/components/ui/content-column'
import { EntityMark } from '@/components/ui/entity-mark'
import { FLOATING_ACTION_SIZE, FloatingActionButton } from '@/components/ui/floating-action-button'
import type { IconName } from '@/components/ui/icon'
import { LeadProgress } from '@/components/ui/lead-progress'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { List, ListRow } from '@/components/ui/list-row'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { ObjectHeader, PageHeader } from '@/components/ui/page-header'
import { PreviewLabel } from '@/components/ui/preview-label'
import { ProgressBar } from '@/components/ui/progress-bar'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Divider } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens, type Palette } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { LoanOverviewDto } from './loans-contract'
import { loansProgress, type LoanViewModel } from './loans-view-model'

export type LoansViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; loans: readonly LoanViewModel[]; refreshing?: boolean }
  | { status: 'refresh-error'; loans: readonly LoanViewModel[]; refreshing?: boolean }

/**
 * Web's Loans page (`loans/loans-client.tsx`) at phone width: what is still owed, what leaves each
 * month and how much of what was borrowed is repaid; then each loan as a row with its balance,
 * how far along it is and its next payment. Adding a loan is the floating "+".
 */
export function LoansScreen({ state, overview = null, onOpenLoan, onRefresh, onCreateLoan }: {
  state: LoansViewState
  /** The API's totals; `null` while unavailable, in which case no total is shown. */
  overview?: LoanOverviewDto | null
  onOpenLoan: (loanId: number) => void
  onRefresh: () => void | Promise<void>
  /** Kept for the route's signature; the Loans page is top level and has no back link. */
  onBack?: () => void
  onCreateLoan: () => void
}) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <Loading label={t('loans.loading')} />
  if (state.status === 'error' || state.status === 'invalid-response') {
    return <Failure title={t(state.status === 'invalid-response' ? 'loans.invalidTitle' : 'loans.errorTitle')} message={t(state.status === 'invalid-response' ? 'loans.invalidMessage' : 'loans.errorMessage')} onRetry={onRefresh} />
  }
  const empty = state.loans.length === 0
  return (
    <View style={styles.safeArea}>
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={[styles.content, !empty && styles.contentUnderButton]} refreshControl={<RefreshControl refreshing={Boolean(state.refreshing)} onRefresh={() => void onRefresh()} tintColor={palette.primary} />}>
        <View style={styles.page}>
          {state.status === 'refresh-error' ? <Alert label={t('loans.stale')} palette={palette} /> : null}
          {empty ? (
            <View style={styles.empty}>
              <View style={styles.emptyCopy}>
                <Text accessibilityRole="header" variant="section">{t('loans.emptyTitle')}</Text>
                <Text tone="muted" variant="meta">{t('loans.emptyMessage')}</Text>
              </View>
              <LoanPreview locale={locale} currency={overview ? overview.currency ?? 'EUR' : null} />
              <Button icon="plus" label={t('loans.add')} onPress={onCreateLoan} style={styles.hug} />
            </View>
          ) : (
            <>
              <View style={styles.lead}>
                <PageHeader title={t('loans.title')} />
                {overview ? <LoansLead loans={state.loans} overview={overview} locale={locale} /> : null}
              </View>
              <List>
                {state.loans.map((loan, index) => <LoanRow key={loan.id} loan={loan} locale={locale} onPress={() => onOpenLoan(loan.id)} separated={index > 0} />)}
              </List>
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
    {/* The empty state's own "Add loan" is the one add there. */}
    {!empty ? <FloatingActionButton accessibilityLabel={t('loans.add')} onPress={onCreateLoan} testID="loans-add" /> : null}
    </View>
  )
}

/** Web's `LoansLead`: the API's totals, in the one currency its response names. */
function LoansLead({ overview, loans, locale }: { overview: LoanOverviewDto; loans: readonly LoanViewModel[]; locale: string }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const currency = overview.currency ?? null
  const progress = loansProgress(loans, currency)
  const unconverted = overview.unconvertedLoanCount ?? 0
  return (
    <View style={styles.summary} testID="loans-summary">
      <View style={styles.figure}>
        <HeadlineFigure currency={currency} locale={locale} value={overview.totalOutstandingAmount ?? overview.totalOutstandingDebt} />
        <Text tone="muted" variant="meta">{t('loans.summary.outstandingDebt')}</Text>
        {/* A partial total never reads as a whole one. */}
        {unconverted > 0 ? <Text tone="muted" variant="meta">{t('loans.summary.unconverted', { count: unconverted })}</Text> : null}
      </View>
      <LeadStats>
        <LeadStat currency={currency} label={t('loans.summary.monthlyRepayments')} locale={locale} value={overview.monthlyRepaymentTotal} />
        <LeadStat currency={currency} label={t('loans.summary.interestFees')} locale={locale} value={overview.interestFeesThisMonth} />
        {overview.repaymentsNeedingReviewCount > 0 ? (
          <LeadStat label={t('loans.summary.needReview')}><Text variant="amountLarge">{String(overview.repaymentsNeedingReviewCount)}</Text></LeadStat>
        ) : null}
      </LeadStats>
      {progress && currency ? (
        <LeadProgress
          end={t('loans.summary.repaidOf', { repaid: formatMoney(progress.repaid, { locale, currency }), borrowed: formatMoney(progress.borrowed, { locale, currency }) })}
          start={t('loans.progressRepaid', { value: Math.round(progress.percent) })}
          testID="loans-progress"
          value={progress.percent}
        />
      ) : null}
    </View>
  )
}

const TYPE_GLYPHS: Partial<Record<LoanViewModel['type'], IconName>> = {
  AUTO_LOAN: 'car',
  MORTGAGE: 'home',
  PERSONAL_LOAN: 'user-round',
  STUDENT_LOAN: 'graduation-cap',
}

/** One loan as web's phone row: what is owed, how much is repaid and what is paid next. */
function LoanRow({ loan, locale, onPress, separated }: { loan: LoanViewModel; locale: string; onPress: () => void; separated: boolean }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const money = (value: number) => formatMoney(value, { locale, currency: loan.currencyCode })
  const type = t(`loans.type.${loan.type}`)
  const status = loan.status === 'ACTIVE' ? null : t(`loans.status.${loan.status}`)
  const repaid = t('loans.progressRepaid', { value: Math.round(loan.meterPercentage) })
  const next = loan.nextPaymentDate ? `${t('loans.nextPayment')} ${formatDate(loan.nextPaymentDate, locale)}` : null
  const payment = next && loan.regularPayment !== null ? money(loan.regularPayment) : null
  return (
    <ListRow
      accessibilityLabel={[loan.name, type, status, `${t('loans.outstanding')}, ${money(loan.outstanding)}, ${loan.currencyCode}`, repaid, next, payment].filter(Boolean).join(', ')}
      badge={status ? <Badge label={status} tone="muted" /> : undefined}
      density="comfortable"
      figure={<Amount currency={loan.currencyCode} locale={locale} size="amountBase" value={loan.outstanding} />}
      leading={<EntityMark glyph={TYPE_GLYPHS[loan.type] ?? 'landmark'} />}
      meta={[type]}
      onPress={onPress}
      separated={separated}
      title={loan.name}
    >
      <View style={styles.rowExtra}>
        <LoanProgress value={loan.meterPercentage} label={repaid} />
        {next ? (
          <View style={styles.nextPayment}>
            <Text style={styles.shrink} tone="muted" variant="meta">{next}</Text>
            {payment ? <Text variant="amount">{payment}</Text> : null}
          </View>
        ) : null}
      </View>
    </ListRow>
  )
}

/** Web `LoanProgressIndicator`: an 8pt bar with "N% repaid" beside it. */
export function LoanProgress({ value, label, testID }: { value: number; label: string; testID?: string }) {
  const width = Math.max(0, Math.min(100, value))
  return (
    <View style={styles.progress}>
      <ProgressBar testID={testID} track="border" style={styles.track} value={width} />
      <Text style={styles.progressLabel} tone="muted" variant="label">{label}</Text>
    </View>
  )
}

/**
 * Web's empty-state preview: a sample loan on a background step (No-Nesting rule). `currency`
 * null: the overview, which names the person's currency, has not arrived.
 */
function LoanPreview({ locale, currency }: { locale: string; currency: string | null }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <View style={[styles.preview, { backgroundColor: palette.muted }]}>
      <View style={styles.previewHeading}>
        <PreviewLabel />
        <Text tone="muted" variant="meta">{t('loans.previewSubtitle')}</Text>
      </View>
      <Divider />
      <View style={styles.previewTop}>
        <View>
          <Text variant="metaStrong">{t('loans.type.MORTGAGE')}</Text>
          <Text tone="muted" variant="meta">{t('loans.previewProvider')}</Text>
        </View>
        <Text tone="muted" variant="meta">{t('loans.status.ACTIVE')}</Text>
      </View>
      <View style={styles.previewMetrics}>
        <View style={[styles.previewMetric, { backgroundColor: palette.background }]}>
          <Text tone="muted" variant="meta">{t('loans.outstanding')}</Text>
          <Amount currency={currency} locale={locale} value={currency === null ? null : 0} />
        </View>
        <View style={[styles.previewMetric, { backgroundColor: palette.background }]}>
          <Text tone="muted" variant="meta">{t('loans.remainingTerm')}</Text>
          <Text variant="amount">{t('loans.previewTermValue')}</Text>
        </View>
      </View>
    </View>
  )
}

export function formatDate(value: string, locale: string): string {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00Z`) : new Date(value)
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(parsed)
}

/**
 * Back on its own row, the title below it. `descriptor` is the object's own data (a loan's
 * provider), never a sentence explaining the screen. `leading` is the object's mark and `action`
 * the title row's one glyph.
 */
export function Header({ title, descriptor, fallback, backLabel, onBack, badge, figure, leading, action }: { title: string; descriptor?: string; fallback: Href; backLabel: string; onBack: () => void; badge?: React.ReactNode; figure?: React.ReactNode; leading?: React.ReactNode; action?: React.ReactNode }) {
  return <View style={styles.header}><BackControl fallback={fallback} label={backLabel} onPress={onBack} />{descriptor || figure || badge || leading ? <ObjectHeader action={action} badge={badge} descriptor={descriptor} figure={figure} leading={leading} title={title} /> : <PageHeader action={action} title={title} />}</View>
}

export function Alert({ label }: { label: string; palette?: Palette }) {
  const palette = usePalette()
  return (
    <View accessible accessibilityLabel={label} accessibilityRole="alert" style={[styles.alert, { borderColor: palette.border, backgroundColor: palette.card }]}>
      <Text variant="meta">{label}</Text>
    </View>
  )
}

export function Loading({ label }: { label: string; palette?: Palette }) {
  const palette = usePalette()
  return <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}><View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.loading}>{[160, 320, 320].map((width, index) => <View key={index} style={[styles.skeleton, { width, maxWidth: '100%', backgroundColor: palette.muted }]} />)}</View></SafeAreaView>
}

export function Failure({ title, message, onRetry, onBack, fallback, backLabel }: { title: string; message: string; onRetry?: () => void | Promise<void>; onBack?: () => void; fallback?: Href; backLabel?: string; palette?: Palette }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          {fallback && onBack ? <BackControl fallback={fallback} label={backLabel} onPress={onBack} /> : null}
          <Card density="standalone">
            <View style={styles.emptyCopy}>
              <Text accessibilityRole="header" variant="section">{title}</Text>
              <Text tone="muted" variant="meta">{message}</Text>
              {onRetry ? <Button label={t('common.retry')} onPress={onRetry} style={styles.hug} /> : null}
            </View>
          </Card>
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  contentUnderButton: { paddingBottom: FLOATING_ACTION_SIZE + themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.spacing[10] },
  header: { gap: themeTokens.spacing[4] },
  lead: { gap: themeTokens.spacing[4] },
  summary: { gap: themeTokens.spacing[5] },
  figure: { gap: themeTokens.spacing[1] },
  nextPayment: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  shrink: { flexShrink: 1 },
  hug: { alignSelf: 'flex-start' },
  rowExtra: { gap: themeTokens.spacing[2], paddingTop: themeTokens.spacing[2] },
  progress: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  track: { flex: 1, height: 8, borderRadius: themeTokens.radius.sm, overflow: 'hidden' },
  progressLabel: { minWidth: 64, textAlign: 'right' },
  empty: { gap: themeTokens.spacing[4] },
  emptyCopy: { gap: themeTokens.spacing[2] },
  preview: { borderRadius: themeTokens.radius.lg, padding: themeTokens.spacing[4], gap: themeTokens.spacing[3] },
  previewHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: themeTokens.spacing[3] },
  previewTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: themeTokens.spacing[3] },
  previewMetrics: { flexDirection: 'row', gap: themeTokens.spacing[3] },
  previewMetric: { flex: 1, gap: themeTokens.spacing[1], borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[3] },
  alert: { borderWidth: 1, borderRadius: themeTokens.radius.lg, padding: themeTokens.spacing[3] },
  loading: { flex: 1, ...paddedPageColumn, padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[4] },
  skeleton: { height: 64, borderRadius: themeTokens.radius.lg },
})
