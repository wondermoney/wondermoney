import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View, type DimensionValue } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { DateBlock } from '@/components/ui/date-block'
import { EntityMark } from '@/components/ui/entity-mark'
import { FxStatusLabel } from '@/components/ui/fx-status-label'
import type { IconName } from '@/components/ui/icon'
import { List, ListRow } from '@/components/ui/list-row'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import { InstallmentBadge } from '@/features/installments/installment-badge'
import { hasRealTransaction } from '@/features/transactions/real-transactions'
import { transactionMark } from '@/features/transactions/transaction-mark'
import type { TransactionDto, TransactionReviewSummaryDto } from '@/features/transactions/transactions-contract'
import type { AmountsCompleteness } from '@/lib/api/completeness'
import { resolveFxState } from '@/lib/api/fx-status'
import { transactionDisplayDate } from '@/lib/dates/transaction-date'
import { translateCategoryName } from '@/lib/formatters/category-name'
import { useFormatMoney, useMoneyLabel } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import {
  calendarDay,
  formatMonthName,
  formatPercentagePoints,
  formatSavingsRate,
  isCurrentCashflowMonth,
  type CashflowView,
  type SavingsSummary,
} from './home-model'
import { RowsSkeleton, SectionEmpty, SectionError, type SectionState } from './home-sections'
import { peakDay, timelineScale, type TimelineDay, type UpcomingPayment } from './home-timeline'

type Navigate = (href: string) => void

const percent = (share: number): DimensionValue => `${share * 100}%`

// ── The timeline (web CashflowTimeline) ───────────────────────────────────

const PLOT_HEIGHT = 168
/** Room above the plot for the today tag, and under it for a figure below the longest bar. */
const PLOT_TOP = 32
const PLOT_BOTTOM = 24
const LEAST_BAR = 3
/** Columns two figures on the same side need between them. */
const LABEL_GAP = 9
/** Under this many columns from an end, a figure runs inwards instead of past the edge. */
const EDGE = 5

/**
 * Money in above the line and money out below it, day by day, with today marked: solid is done,
 * dashed is still to pay. Only the largest of each kind carries its figure; a screen reader gets
 * every day that has one.
 */
function CashflowTimeline({ days, currency, locale }: { days: readonly TimelineDay[]; currency: string; locale: string }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const formatMoney = useFormatMoney()
  const moneyLabel = useMoneyLabel()
  const whole = { locale, currency, minimumFractionDigits: 0, maximumFractionDigits: 0 }

  const { zero, unit } = timelineScale(days)
  const zeroAt = zero * PLOT_HEIGHT
  const height = (value: number) => Math.max(LEAST_BAR, value * unit * PLOT_HEIGHT)
  const todayIndex = days.findIndex((day) => day.isToday)

  const inPeak = peakDay(days, 'moneyIn')
  const outPeak = peakDay(days, 'moneyOut')
  const duePeak = peakDay(days, 'due')
  const labels = [
    { index: inPeak, side: 'moneyIn' as const, sign: '+' },
    { index: outPeak, side: 'moneyOut' as const, sign: '-' },
    { index: outPeak >= 0 && duePeak - outPeak < LABEL_GAP ? -1 : duePeak, side: 'due' as const, sign: '-' },
  ].filter(({ index }) => index >= 0)

  const dayName = (date: Date) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }).format(date)
  const spoken = days.flatMap((day) => {
    const parts = [
      day.moneyIn > 0 ? t('home.timeline.dayIn', { amount: moneyLabel(day.moneyIn, whole) }) : null,
      day.moneyOut > 0 ? t('home.timeline.dayOut', { amount: moneyLabel(day.moneyOut, whole) }) : null,
      day.due > 0 ? t('home.timeline.dayDue', { amount: moneyLabel(day.due, whole) }) : null,
    ].filter(Boolean)
    return parts.length > 0 ? [`${dayName(day.date)}: ${parts.join(', ')}`] : []
  })
  const columnStart = (index: number) => percent(index / days.length)
  const columnEnd = (index: number) => percent(1 - (index + 1) / days.length)
  const todayCentre = (todayIndex + 0.5) / days.length
  const tagSide = todayCentre < 0.15 ? { left: 0 } : todayCentre > 0.85 ? { right: 0 } : null
  const tag = (
    <View style={[styles.tag, { backgroundColor: palette.foreground }]}>
      <Text maxFontSizeMultiplier={1.3} numberOfLines={1} tone="onFill" variant="label">{t('home.timeline.today', { day: days[todayIndex]?.date.getDate() })}</Text>
    </View>
  )

  return (
    <View
      accessibilityLabel={`${t('home.timeline.listLabel')}. ${spoken.join('. ')}`}
      accessibilityRole="image"
      accessible
      style={styles.timeline}
      testID="home-timeline-plot"
    >
      <View style={styles.plot}>
        <View style={styles.columns}>
          {days.map((day) => (
            <View key={day.date.getTime()} style={styles.column}>
              {day.moneyIn > 0 ? (
                <View style={[styles.barUp, { backgroundColor: palette.successText, bottom: PLOT_HEIGHT - zeroAt, height: height(day.moneyIn) }]} />
              ) : null}
              {day.moneyOut > 0 ? (
                <View style={[styles.barDown, { backgroundColor: palette.chart1, top: zeroAt, height: height(day.moneyOut) }]} />
              ) : null}
              {day.due > 0 ? (
                <View style={[styles.barDown, styles.dashed, { borderColor: palette.chart1, top: zeroAt + day.moneyOut * unit * PLOT_HEIGHT, height: height(day.due) }]} />
              ) : null}
            </View>
          ))}
        </View>
        <View style={[styles.zero, { backgroundColor: palette.foreground, top: zeroAt - 1 }]} />
        {days.map((day, index) => index > 0 && day.date.getDate() === 1 ? (
          <View key={day.date.getTime()} style={[styles.month, { borderLeftColor: palette.foreground, bottom: PLOT_HEIGHT - zeroAt, left: columnStart(index) }]}>
            <Text maxFontSizeMultiplier={1.3} numberOfLines={1} style={styles.monthName} tone="muted" variant="label">{formatMonthName(day.date, locale)}</Text>
          </View>
        ) : null)}
        <View style={[styles.todayLine, { backgroundColor: palette.foreground, left: percent(todayCentre) }]} />
        {tagSide
          ? <View style={[styles.tagEnd, tagSide]}>{tag}</View>
          : <View style={[styles.tagCentre, { left: percent(todayCentre) }]}>{tag}</View>}
        {labels.map(({ index, side, sign }) => {
          const above = side === 'moneyIn'
          const before = index <= todayIndex
          const day = days[index]!
          const depth = (above ? day.moneyIn : day.moneyOut + day.due) * unit * PLOT_HEIGHT
          // Money in is written beside its bar, on the side away from today; money out under it.
          const across = above
            ? before && index >= EDGE ? { right: percent(1 - index / days.length), marginRight: 4 } : { left: percent((index + 1) / days.length), marginLeft: 4 }
            : index > days.length - EDGE
              ? { right: 0 }
              : before && index >= EDGE ? { right: columnEnd(index), marginRight: index === todayIndex ? 8 : 0 } : { left: columnStart(index) }
          return (
            <View key={side} style={[styles.figure, across, { top: above ? zeroAt - depth : zeroAt + depth + 4 }]}>
              <Text maxFontSizeMultiplier={1.3} numberOfLines={1} tone={above ? 'success' : 'muted'} variant="amountSmall">{sign}{formatMoney(day[side], whole)}</Text>
            </View>
          )
        })}
      </View>
    </View>
  )
}

/** What the timeline's marks mean. */
function TimelineKey({ withDue }: { withDue: boolean }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const entry = (label: string, swatch: object) => (
    <View style={styles.keyEntry}>
      <View style={[styles.swatch, swatch]} />
      <Text variant="label">{label}</Text>
    </View>
  )
  return (
    <View style={styles.key}>
      {entry(t('home.timeline.in'), { backgroundColor: palette.successText })}
      {entry(t('home.timeline.out'), { backgroundColor: palette.chart1 })}
      {withDue ? entry(t('home.timeline.due'), { borderColor: palette.chart1, borderStyle: 'dashed', borderWidth: 1 }) : null}
    </View>
  )
}

// ── Coming up (web UpcomingSection) ───────────────────────────────────────

const UPCOMING_SHOWN = 6

const PAYMENT_ICON: Readonly<Record<UpcomingPayment['kind'], IconName>> = {
  bill: 'receipt-text',
  card: 'credit-card',
  installment: 'credit-card',
  loan: 'landmark',
}

export type UpcomingState = Readonly<{
  payments: readonly UpcomingPayment[]
  busy: boolean
  /** A source did not load, so the list may be missing payments. */
  failed: boolean
}>

/** The next payments, soonest first: the day, what it is and how much. */
function UpcomingSection({ state, locale, onNavigate }: { state: UpcomingState; locale: string; onNavigate: Navigate }) {
  const { t } = useTranslation()
  const moneyLabel = useMoneyLabel()
  const [showAll, setShowAll] = useState(false)
  const { payments, busy, failed } = state
  const more = payments.length - UPCOMING_SHOWN
  const title = t('home.timeline.next')
  return (
    <Section testID="home-upcoming" title={title} variant="open">
      {busy ? <RowsSkeleton label={title} rows={3} /> : payments.length === 0 ? (
        failed ? null : <Text tone="muted" variant="meta">{t('home.timeline.nextEmpty')}</Text>
      ) : (
        <List divided>
          {(showAll ? payments : payments.slice(0, UPCOMING_SHOWN)).map((payment) => {
            const kind = t(`home.timeline.kind.${payment.kind}`)
            const name = payment.name || t('home.timeline.kind.card')
            const date = calendarDay(payment.day)
            const late = payment.overdue ? t('home.timeline.overdue') : null
            const amount = payment.amount === null || payment.currency === null
              ? t('home.timeline.amountUnknown')
              : moneyLabel(payment.amount, { locale, currency: payment.currency })
            return (
              <ListRow
                key={payment.key}
                accessibilityLabel={[name, kind, new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }).format(date), late, amount].filter(Boolean).join(', ')}
                density="comfortable"
                figure={payment.amount === null
                  ? <Text tone="muted" variant="label">{t('home.timeline.amountUnknown')}</Text>
                  : <Amount currency={payment.currency} locale={locale} size="amountBase" value={payment.amount} />}
                leading={(
                  <View style={styles.lead}>
                    <DateBlock date={date} tone={payment.overdue ? 'overdue' : 'default'} />
                    <EntityMark glyph={PAYMENT_ICON[payment.kind]} />
                  </View>
                )}
                onPress={() => onNavigate(payment.href)}
                title={name}
              >
                <Text numberOfLines={1} tone="muted" variant="meta">
                  {kind}
                  {late ? <Text tone="destructive" variant="meta">, {late}</Text> : null}
                </Text>
              </ListRow>
            )
          })}
        </List>
      )}
      {failed ? <Text tone="muted" variant="meta">{t('home.timeline.nextPartial')}</Text> : null}
      <View style={styles.upcomingLinks}>
        {!busy && more > 0 ? (
          <Button label={showAll ? t('home.timeline.showLess') : t('home.timeline.showMore', { count: more })} onPress={() => setShowAll((shown) => !shown)} variant="link" />
        ) : null}
        <Button label={t('home.timeline.allBills')} onPress={() => onNavigate('/accounts/recurring')} variant="link" />
      </View>
    </Section>
  )
}

// ── Up to today (web LatestTransactionsSection's list) ────────────────────

/**
 * The review inbox at a glance, above the latest transactions: how many rows are waiting, what they
 * add up to, and the way in. With nothing waiting it is not there.
 */
function ReviewStatusRow({ review, locale, onNavigate }: { review: TransactionReviewSummaryDto; locale: string; onNavigate: Navigate }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const formatMoney = useFormatMoney()
  if (review.count === 0) return null
  return (
    <View style={[styles.review, { borderBottomColor: palette.border }]}>
      <Text style={styles.flex} tone="muted" variant="meta">
        {t('home.latest.reviewSummary', { amount: formatMoney(review.totalAbs, { currency: review.currency, locale }), count: review.count })}
      </Text>
      <Button label={t('home.latest.reviewNow')} onPress={() => onNavigate('/accounts/transactions?filter=unreviewed')} variant="secondary" />
    </View>
  )
}

/** The day, the category's mark, who it was with and the amount; money in is green with its plus. */
function LatestRow({ transaction, locale }: { transaction: TransactionDto; locale: string }) {
  const { t } = useTranslation()
  const category = transaction.appuserTransactionCategories[0]
  const fx = resolveFxState({
    fxStatus: transaction.fxStatus,
    fxRateDate: transaction.fxRateDate,
    converted: transaction.appuserSettlementAmount,
    original: transaction.editedSettlementAmount ?? transaction.settlementAmount,
    fromCurrency: transaction.settlementCurrencyKey?.code,
    isTransaction: true,
    toCurrency: transaction.appuserCurrencyKey?.code,
  })
  // With no exchange rate the row shows its original amount, marked "Not converted".
  const amount = fx.status === 'missing' ? fx.amount : transaction.appuserSettlementAmount ?? null
  const currency = fx.status === 'missing' ? fx.currency : transaction.appuserCurrencyKey?.code
  return (
    <ListRow
      badge={transaction.installment ? <InstallmentBadge installment={transaction.installment} /> : undefined}
      density="comfortable"
      figure={<Amount currency={currency} delta={amount !== null && amount !== undefined && amount > 0} locale={locale} size="amountBase" value={amount} />}
      leading={(
        <View style={styles.lead}>
          <DateBlock date={transactionDisplayDate(transaction.transactionDate)} />
          <EntityMark
            {...transactionMark({
              synthetic: transaction.transactionKey < 0,
              type: transaction.transactionTypeKey?.name,
              category: category ? { name: category.icon, bgColor: category.bgColor, textColor: category.textColor } : null,
              institutionLogoUrl: transaction.accountKey.accountFinancialInstitutionKey?.logoUrl,
            })}
            testID="home-transaction-mark"
          />
        </View>
      )}
      title={transaction.transactionMerchantKey?.name.trim() || transaction.description || '—'}
    >
      <View style={styles.category}>
        <Text numberOfLines={1} tone="muted" variant="meta">{category ? translateCategoryName(category.name, t) : t('home.latest.uncategorised')}</Text>
        <FxStatusLabel locale={locale} state={fx} testID="home-transaction-fx-status" />
      </View>
    </ListRow>
  )
}

// ── Cash flow (web LatestTransactionsSection) ─────────────────────────────

export type LatestView = Readonly<{ review: TransactionReviewSummaryDto | null; transactions: readonly TransactionDto[] }>

/** The drawing's days. `currency` null: a server that gives no daily rows, so nothing is drawn. */
export type TimelineView = Readonly<{ days: readonly TimelineDay[]; currency: string | null; completeness?: AmountsCompleteness }>

/**
 * Money by day: what moved and what comes next on one line, then the latest transactions and the
 * next payments. One section of the home, so it moves and hides as one. With a member's filter
 * `upcoming` is null and it only looks back: bills and loans are the household's.
 */
export function TimelineSection({ latest, timeline, upcoming, locale, onNavigate, onRetryLatest, onRetryTimeline }: {
  latest: SectionState<LatestView>
  timeline: SectionState<TimelineView>
  upcoming: UpcomingState | null
  locale: string
  onNavigate: Navigate
  onRetryLatest: () => void
  onRetryTimeline: () => void
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const title = t('home.timeline.title')
  if (latest.status === 'loading') return <Section title={title} variant="open"><RowsSkeleton label={title} rows={6} /></Section>
  if (latest.status === 'error') return <Section title={title} variant="open"><SectionError onRetry={onRetryLatest} /></Section>
  const { review, transactions } = latest.data
  const nothingComing = upcoming === null || (upcoming.payments.length === 0 && !upcoming.busy && !upcoming.failed)
  if (transactions.length === 0 && nothingComing) {
    return (
      <Section title={title} variant="open">
        <SectionEmpty
          action={<Button label={t('home.latest.action')} onPress={() => onNavigate('/accounts')} variant="secondary" />}
          body={t('home.latest.emptyBody')}
          title={t('home.latest.emptyTitle')}
        />
      </Section>
    )
  }
  const view = timeline.status === 'loaded' ? timeline.data : null
  const drawn = view !== null && view.currency !== null && view.days.some((day) => day.moneyIn > 0 || day.moneyOut > 0 || day.due > 0)
  const plot = timeline.status === 'loading'
    ? <View accessibilityLabel={title} accessibilityRole="progressbar" accessible style={[styles.plotSkeleton, { backgroundColor: palette.muted }]} />
    : timeline.status === 'error'
      ? <SectionError onRetry={onRetryTimeline} />
      : drawn && view?.currency
        ? (
          <View>
            <TimelineKey withDue={view.days.some((day) => day.due > 0)} />
            <CashflowTimeline currency={view.currency} days={view.days} locale={locale} />
          </View>
        )
        : null

  return (
    <View style={styles.stack} testID="home-latest-transactions">
      <Section title={title} variant="open">
        {plot}
        <UnconvertedAmountsNote completeness={view?.completeness} testID="home-timeline-unconverted" />
      </Section>
      <Section title={t('home.timeline.untilToday')} variant="open">
        <View>
          {/* An account with only its opening balance has no real transaction, so nothing to review. */}
          {review && hasRealTransaction(transactions) ? <ReviewStatusRow locale={locale} onNavigate={onNavigate} review={review} /> : null}
          {transactions.length > 0 ? (
            <List divided>
              {transactions.map((transaction) => <LatestRow key={transaction.transactionKey} locale={locale} transaction={transaction} />)}
            </List>
          ) : <Text tone="muted" variant="meta">{t('home.latest.emptyBody')}</Text>}
          <View style={styles.links}>
            <Button label={t('home.latest.all')} onPress={() => onNavigate('/accounts/transactions')} variant="link" />
          </View>
        </View>
      </Section>
      {upcoming ? <UpcomingSection locale={locale} onNavigate={onNavigate} state={upcoming} /> : null}
    </View>
  )
}

// ── What was left (web CashflowSection, MonthBars) ────────────────────────

const MONTHS_HEIGHT = 120
/** Room over the tallest bar for its figure. */
const MONTHS_TOP = 24

/**
 * What was left each month, money in less money out, as bars on one zero line: this month solid,
 * the months before it pale. Every bar carries its figure, so nothing rests on colour.
 */
function MonthBars({ view, currency, today, locale }: { view: CashflowView; currency: string; today: Date; locale: string }) {
  const palette = usePalette()
  const formatMoney = useFormatMoney()
  const moneyLabel = useMoneyLabel()
  const whole = { locale, currency, minimumFractionDigits: 0, maximumFractionDigits: 0 }
  // `zero` is the share of the scale that months that ran short take, under the line.
  const zeroAt = MONTHS_HEIGHT * (1 - view.zero / 100)
  return (
    <View style={styles.months}>
      {view.bars.map((bar) => {
        const current = isCurrentCashflowMonth(bar.date, today)
        const month = formatMonthName(new Date(bar.date), locale, { short: true, utc: true })
        const size = (bar.width / 100) * MONTHS_HEIGHT
        const short = bar.amount < 0
        return (
          <View key={bar.date} accessibilityLabel={`${month}, ${moneyLabel(bar.amount, whole)}`} accessible style={styles.monthColumn}>
            <View style={styles.monthPlot}>
              <View
                style={[
                  short ? styles.monthBarDown : styles.monthBarUp,
                  { backgroundColor: palette.primary, height: size, opacity: current ? 1 : 0.25 },
                  short ? { top: MONTHS_TOP + zeroAt } : { bottom: MONTHS_HEIGHT - zeroAt },
                ]}
              />
              <View style={[styles.monthFigure, { bottom: MONTHS_HEIGHT - zeroAt + (short ? 0 : size) + 4 }]}>
                <Text adjustsFontSizeToFit maxFontSizeMultiplier={1.2} minimumFontScale={0.7} numberOfLines={1} style={current ? styles.current : null} tone={current ? 'default' : 'muted'} variant="amountSmall">
                  {formatMoney(bar.amount, whole)}
                </Text>
              </View>
            </View>
            <Text maxFontSizeMultiplier={1.3} numberOfLines={1} style={current ? styles.current : null} tone={current ? 'default' : 'muted'} variant="label">{month}</Text>
          </View>
        )
      })}
    </View>
  )
}

/** This month's income, spending and savings rate, each with its change from the comparison period. */
function MonthSummary({ summary, currency, locale }: { summary: SavingsSummary; currency: string; locale: string }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const comparison = summary.comparison
  const vs = comparison
    ? comparison.samePoint
      ? t('home.cashflow.vsSamePoint')
      : t('home.cashflow.vs', { month: formatMonthName(comparison.month, locale) })
    : null
  const change = (delta: number | null, goodWhenNegative: boolean) =>
    delta === null || vs === null ? null : (
      <View style={styles.change}>
        <Amount currency={currency} delta locale={locale} size="amountSmall" toneValue={goodWhenNegative ? -delta : delta} value={delta} />
        <Text tone="muted" variant="label">{vs}</Text>
      </View>
    )
  const rateDelta = summary.savingsRateDelta
  const row = (label: string, figure: React.ReactNode, delta: React.ReactNode, first = false) => (
    <View style={[styles.summaryRow, first ? null : { borderTopColor: palette.border, borderTopWidth: 1 }]}>
      <Text variant="meta">{label}</Text>
      <View style={styles.summaryFigure}>
        {figure}
        {delta}
      </View>
    </View>
  )
  return (
    <View>
      {row(t('home.cashflow.income'), <Amount currency={currency} locale={locale} size="amountLarge" value={summary.income} />, change(summary.incomeDelta, false), true)}
      {row(t('home.cashflow.spending'), <Amount currency={currency} locale={locale} size="amountLarge" value={summary.spending} />, change(summary.spendingDelta, true))}
      {row(
        t('home.cashflow.savingsRate'),
        <Text variant="amountLarge">{formatSavingsRate(summary.savingsRate, locale)}</Text>,
        rateDelta === null || vs === null ? null : (
          <View style={styles.change}>
            <Text tone={rateDelta > 0 ? 'success' : rateDelta < 0 ? 'destructive' : 'muted'} variant="amountSmall">
              {t('home.cashflow.points', { points: formatPercentagePoints(rateDelta, locale) })}
            </Text>
            <Text tone="muted" variant="label">{vs}</Text>
          </View>
        ),
      )}
      <Text style={styles.formula} tone="muted" variant="label">{t('home.cashflow.formula')}</Text>
    </View>
  )
}

export function CashflowSection({ state, currency, today, locale, onRetry }: {
  state: SectionState<CashflowView>
  currency: string
  today: Date
  locale: string
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const title = t('home.cashflow.title')
  if (state.status === 'loading') return <Section title={title} variant="open"><RowsSkeleton label={title} rows={6} /></Section>
  if (state.status === 'error') return <Section title={title} variant="open"><SectionError onRetry={onRetry} /></Section>
  const { bars, summary, completeness } = state.data
  const completenessNote = <UnconvertedAmountsNote completeness={completeness} testID="home-cashflow-unconverted" />
  if (bars.length === 0) {
    return (
      <Section title={title} variant="open">
        {completenessNote}
        {completeness?.isComplete !== false ? <SectionEmpty body={t('home.cashflow.emptyBody')} title={t('home.cashflow.emptyTitle')} /> : null}
      </Section>
    )
  }
  const month = formatMonthName(today, locale)
  return (
    <View style={styles.stack} testID="home-cashflow">
      <Section aside={bars.length > 1 ? t('home.cashflow.lastMonths', { count: bars.length }) : undefined} title={title} variant="open">
        <MonthBars currency={currency} locale={locale} today={today} view={state.data} />
        {completenessNote}
      </Section>
      {summary ? (
        <Section title={`${month.charAt(0).toLocaleUpperCase(locale)}${month.slice(1)}`} variant="open">
          <MonthSummary currency={currency} locale={locale} summary={summary} />
        </Section>
      ) : null}
    </View>
  )
}

const { radius, spacing } = themeTokens

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  stack: { gap: spacing[8] },
  lead: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[6], marginTop: spacing[2] },
  // The section's own gap already stands above these.
  upcomingLinks: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[6], marginTop: -spacing[2] },

  timeline: { paddingTop: PLOT_TOP + spacing[4], paddingBottom: PLOT_BOTTOM },
  plot: { height: PLOT_HEIGHT },
  plotSkeleton: { height: PLOT_TOP + PLOT_HEIGHT + PLOT_BOTTOM, borderRadius: radius.md },
  columns: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, flexDirection: 'row' },
  column: { flex: 1 },
  barUp: { position: 'absolute', left: 1, right: 1, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  barDown: { position: 'absolute', left: 1, right: 1, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 },
  dashed: { borderWidth: 1, borderStyle: 'dashed' },
  zero: { position: 'absolute', left: 0, right: 0, height: 2 },
  month: { position: 'absolute', borderLeftWidth: 1, paddingLeft: 6 },
  monthName: { textTransform: 'capitalize' },
  todayLine: { position: 'absolute', top: -8, bottom: 0, width: 1 },
  tag: { borderRadius: radius.sm, paddingHorizontal: spacing[2], paddingVertical: 2 },
  tagCentre: { position: 'absolute', top: -PLOT_TOP, width: 160, marginLeft: -80, alignItems: 'center' },
  tagEnd: { position: 'absolute', top: -PLOT_TOP },
  figure: { position: 'absolute' },
  key: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[4], rowGap: spacing[1] },
  keyEntry: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  swatch: { width: 12, height: 12, borderRadius: 3 },

  review: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3], paddingBottom: spacing[4], marginBottom: spacing[2], borderBottomWidth: 1 },
  category: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing[3], rowGap: spacing[1] },

  months: { flexDirection: 'row', gap: spacing[2] },
  monthColumn: { flex: 1, minWidth: 0, alignItems: 'center', gap: spacing[2] },
  monthPlot: { height: MONTHS_TOP + MONTHS_HEIGHT, alignSelf: 'stretch' },
  monthBarUp: { position: 'absolute', left: 0, right: 0, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  monthBarDown: { position: 'absolute', left: 0, right: 0, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 },
  monthFigure: { position: 'absolute', left: -4, right: -4, alignItems: 'center' },
  current: { fontWeight: '600' },

  summaryRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing[4], paddingVertical: spacing[3] },
  summaryFigure: { alignItems: 'flex-end', gap: spacing[1], flexShrink: 1 },
  change: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: spacing[1] },
  formula: { marginTop: spacing[1] },
})
