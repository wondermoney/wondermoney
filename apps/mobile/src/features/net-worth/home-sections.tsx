import { daysLeftInBudgetPeriod, type BudgetPeriodDays } from '@wondermoney/shared/budget-period'
import { setupChecklist, type SetupStep } from '@wondermoney/shared/onboarding-goals'
import type { TFunction } from 'i18next'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DateBlock } from '@/components/ui/date-block'
import { EntityMark, portfolioMark, type EntityMarkSource } from '@/components/ui/entity-mark'
import { useFigureRow } from '@/components/ui/figure-row'
import { Icon } from '@/components/ui/icon'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import type { CreditCardSummaryDto } from '@/features/accounts/accounts-contract'
import type { InsightDto } from '@/features/insights/insights-contract'
import type { LoanDto } from '@/features/loans/loans-contract'
import { useFormatMoney, useMoneyLabel } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import {
  calendarDay,
  calendarMonthDays,
  formatMonthName,
  formatShortDate,
  insightCategoryName,
  measureGeometry,
  type BalanceSheet,
  type BalanceSheetGroup,
  type BalanceSheetRow,
  type MonthSummary,
} from './home-model'
import { spendingInsightHref } from './spending-insight-link'

/** A Home section loads, fails and retries on its own, as on web. */
export type SectionState<T> =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; data: T }

type Navigate = (href: string) => void

// ── Shared section states (web RowsSkeleton, DataLoadError, SectionEmpty) ──

export function RowsSkeleton({ rows, label }: { rows: number; label: string }) {
  const palette = usePalette()
  return (
    <View accessible accessibilityLabel={label} accessibilityRole="progressbar">
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={[styles.skeletonRow, { borderBottomColor: palette.border }]}>
          <View style={[styles.skeletonBar, { width: '40%', backgroundColor: palette.muted }]} />
          <View style={[styles.skeletonBar, { width: 80, backgroundColor: palette.muted }]} />
        </View>
      ))}
    </View>
  )
}

export function SectionError({ onRetry, message }: { onRetry: () => void; message?: string }) {
  const { t } = useTranslation()
  return (
    <Card density="standalone">
      <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.errorBody}>
        <Text variant="subheading">{t('home.errorTitle')}</Text>
        <Text tone="muted" variant="meta">{message ?? t('netWorth.errorMessage')}</Text>
      </View>
      <View style={styles.errorAction}>
        <Button icon="refresh-cw" label={t('home.tryAgain')} onPress={onRetry} variant="outline" />
      </View>
    </Card>
  )
}

export function SectionEmpty({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  const palette = usePalette()
  return (
    <View style={[styles.empty, { borderBottomColor: palette.border }]}>
      <Text variant="bodyStrong">{title}</Text>
      <Text tone="muted" variant="meta">{body}</Text>
      {action ? <View style={styles.emptyAction}>{action}</View> : null}
    </View>
  )
}

// ── Setup checklist (web SetupChecklistCard) ──────────────────────────────

export type SetupSteps = Readonly<Partial<Record<SetupStep, boolean>> & { onboardingGoals?: readonly string[] }>

const destinations: Record<SetupStep, string> = {
  account: '/accounts', transactions: '/accounts/transactions', budget: '/budgets',
  portfolio: '/portfolio', goal: '/goals', card: '/accounts',
}

const createPaths = {
  budget: '/budgets/create', portfolio: '/portfolio/create', goal: '/goals/create', card: '/accounts/create?then=card',
}

export function SetupChecklist({ steps, onDismiss, onNavigate, hideStart = false }: { steps: SetupSteps; onDismiss: () => void; onNavigate: Navigate; /** Leaves out the account and transactions steps while the spending card shows them. */ hideStart?: boolean }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [expanded, setExpanded] = useState(false)
  const { steps: keys, choices, next } = setupChecklist(steps.onboardingGoals, steps, hideStart, hideStart)
  const visibleSteps = keys.map((key) => ({
    key,
    href: key !== 'account' && key !== 'transactions' && choices.includes(key) && steps[key] === false ? createPaths[key] : destinations[key],
  }))
  const completed = visibleSteps.filter((step) => steps[step.key]).length
  const total = visibleSteps.length
  const visible = completed < total
  useTrackNudgeShown('setup_checklist', visible)
  if (!visible) return null
  const remaining = total - completed

  const handleDismiss = () => {
    captureAnalyticsEvent('in_app_nudge_interacted', { action: 'dismissed', nudge: 'setup_checklist' })
    onDismiss()
  }

  return (
    <Card testID="home-setup-checklist">
      <View style={styles.setupHead}>
        <View style={styles.setupCopy}>
          <Text variant="metaStrong">{t('home.setup.title')}</Text>
          <Text tone="muted" variant="meta">{t('home.setup.count', { completed, total })}</Text>
          <Text tone="muted" variant="meta">{remaining === 1 ? t('home.setup.nudgeOne') : t('home.setup.nudgeMany')}</Text>
        </View>
        <View style={styles.setupControls}>
          {/* The icon set has no chevron-up yet: the open state turns the chevron over. */}
          <View accessibilityState={{ expanded }} style={expanded ? styles.flipped : null}>
            <Button
              accessibilityLabel={expanded ? t('home.setup.hideSteps') : t('home.setup.viewSteps')}
              icon="chevron-down"
              label={expanded ? t('home.setup.hideSteps') : t('home.setup.viewSteps')}
              onPress={() => setExpanded((current) => !current)}
              size="icon"
              variant="secondary"
            />
          </View>
          <Button icon="x" label={t('home.setup.hideForNow')} onPress={handleDismiss} size="icon" variant="ghost" />
        </View>
      </View>
      <View
        accessibilityLabel={t('home.setup.title')}
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: total, now: completed }}
        style={[styles.progressTrack, { backgroundColor: palette.muted }]}
      >
        <View style={[styles.progressFill, { width: `${(completed / total) * 100}%`, backgroundColor: palette.primary }]} />
      </View>
      {expanded || next ? (
        <View style={[styles.setupSteps, { borderTopColor: palette.border }]}>
          {visibleSteps.map((step) => {
            if (!expanded && step.key !== next) return null
            const done = steps[step.key]
            const label = step.key === 'budget' && choices.includes('budget') && done === false ? t('home.setup.steps.spending') : t(`home.setup.steps.${step.key}`)
            return (
              <Pressable
                key={step.key}
                accessibilityLabel={`${label}, ${done ? t('home.setup.complete') : t('home.setup.incomplete')}`}
                accessibilityRole="link"
                onPress={() => {
                  captureAnalyticsEvent('in_app_nudge_interacted', { action: 'clicked', nudge: 'setup_checklist' })
                  onNavigate(step.href)
                }}
                style={({ pressed }) => [styles.setupStep, pressed && { backgroundColor: palette.muted }]}
              >
                {done ? (
                  <Icon color={palette.successText} name="check" />
                ) : (
                  <View style={[styles.stepCircle, { borderColor: palette.mutedForeground }]} />
                )}
                <Text style={[styles.flex, step.key === next && { color: palette.primary }]} tone={done ? 'muted' : 'default'} variant={done ? 'meta' : 'metaStrong'}>{label}</Text>
                {!done ? <Icon color={palette.mutedForeground} name="arrow-up-right" /> : null}
              </Pressable>
            )
          })}
        </View>
      ) : null}
    </Card>
  )
}

// ── This month (web ThisMonthSection) ─────────────────────────────────────

export type BudgetMonthRow = Readonly<{
  id: number
  name: string
  href: string
  /** The budget's own current month, which its start day decides. */
  year: number
  month: number
  /** The days that month covers; null from a server that does not send them. */
  period: BudgetPeriodDays | null
  state: SectionState<{ summary: MonthSummary; currency: string }>
  onRetry: () => void
}>

export function ThisMonthSection({ state, today, locale, onNavigate, onRetry }: {
  state: SectionState<readonly BudgetMonthRow[]>
  today: Date
  locale: string
  onNavigate: Navigate
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const title = t('home.month.title')
  if (state.status === 'loading') {
    return <Section title={title} variant="open"><RowsSkeleton label={title} rows={2} /></Section>
  }
  if (state.status === 'error') {
    return <Section title={title} variant="open"><SectionError onRetry={onRetry} /></Section>
  }
  if (state.data.length === 0) {
    return (
      <Section title={title} variant="open">
        <SectionEmpty
          action={<Button label={t('home.month.emptyAction')} onPress={() => onNavigate('/budgets')} variant="secondary" />}
          body={t('home.month.emptyBody')}
          title={t('home.month.emptyTitle')}
        />
      </Section>
    )
  }
  // Budgets that start on different days are in different months, so each row says its own days
  // left; when all agree the section says it once.
  const daysLeft = state.data.map((row) => {
    const days = daysLeftInBudgetPeriod(row.period ?? calendarMonthDays(row.year, row.month), today)
    const month = formatMonthName(new Date(Date.UTC(row.year, row.month - 1, 1)), locale, { utc: true })
    return days === 0 ? t('home.month.lastDay', { month }) : t('home.month.daysLeft', { count: days, month })
  })
  const aside = new Set(daysLeft).size === 1 ? daysLeft[0] : undefined
  return (
    <Section aside={aside} title={title} variant="open" testID="home-this-month">
      <View>
        {state.data.map((row, index) => (
          <BudgetMonthItem key={row.id} daysLeft={aside === undefined ? daysLeft[index] : undefined} first={index === 0} locale={locale} onNavigate={onNavigate} row={row} />
        ))}
      </View>
    </Section>
  )
}

function BudgetMonthItem({ row, daysLeft, first, locale, onNavigate }: { row: BudgetMonthRow; /** Said here only when the section does not say it for all. */ daysLeft?: string; first: boolean; locale: string; onNavigate: Navigate }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const palette = usePalette()
  const name = (
    <Pressable accessibilityRole="link" hitSlop={8} onPress={() => onNavigate(row.href)} style={styles.budgetName}>
      <Text numberOfLines={2} variant="bodyStrong">{row.name}</Text>
    </Pressable>
  )
  const itemStyle = [styles.budgetItem, first && styles.firstItem, { borderBottomColor: palette.border }]

  if (row.state.status === 'loading') {
    return <View style={itemStyle}>{name}<RowsSkeleton label={row.name} rows={1} /></View>
  }
  if (row.state.status === 'error') {
    return (
      <View style={itemStyle}>
        {name}
        <View style={styles.inlineError}>
          <Text tone="muted" variant="meta">{t('home.month.rowError')}</Text>
          <Button label={t('home.tryAgain')} onPress={row.onRetry} size="sm" variant="secondary" />
        </View>
      </View>
    )
  }

  const { summary, currency } = row.state.data
  const geometry = measureGeometry(summary.spent, summary.planned)
  const money = (value: number) => formatMoney(value, { locale, currency })
  return (
    <View style={itemStyle} testID={`home-budget-${row.id}`}>
      <View style={styles.budgetHead}>
        {name}
        <View style={styles.budgetLeft}>
          {/* Web's `threshold` tone: a level, red only once it goes negative. */}
          <Amount currency={currency} delta={summary.left < 0} locale={locale} size="amountLarge" value={summary.left} />
          <Text tone="muted" variant="meta">{summary.isOverspent ? t('home.month.overspent') : t('home.month.left')}</Text>
        </View>
      </View>
      <View
        accessible
        accessibilityLabel={t('home.month.measureLabel', { name: row.name, spent: money(summary.spent), planned: money(summary.planned) })}
        accessibilityRole="image"
        style={styles.measure}
      >
        <View style={[styles.measurePlan, { width: `${geometry.plan}%`, backgroundColor: palette.border }]} />
        <View style={[styles.measureFill, { width: `${geometry.fill}%`, backgroundColor: palette.chart1 }]} />
        {geometry.over > 0 ? (
          <View style={[styles.measureOver, { left: `${geometry.plan}%`, width: `${geometry.over}%`, borderColor: palette.destructiveText, backgroundColor: palette.destructiveText }]} />
        ) : null}
        {geometry.plan > 0 ? <View style={[styles.measureMark, { left: `${geometry.plan}%`, backgroundColor: palette.foreground }]} /> : null}
      </View>
      <View style={styles.budgetFoot}>
        <View style={styles.inlineFigures}>
          <Amount currency={currency} locale={locale} size="amountSmall" value={summary.spent} />
          <Text tone="muted" variant="meta">{t('home.month.spentOf')}</Text>
          <Amount currency={currency} locale={locale} size="amountSmall" value={summary.planned} />
          <Text tone="muted" variant="meta">{t('home.month.planned')}</Text>
        </View>
        {daysLeft ? <Text tone="muted" variant="meta">{daysLeft}</Text> : null}
        {summary.overPlanCount > 0 ? (
          <Text tone="destructive" variant="meta">{t('home.month.overPlan', { count: summary.overPlanCount })}</Text>
        ) : null}
      </View>
    </View>
  )
}

// ── Balance sheet (web BalanceSheetSection) ───────────────────────────────

export function BalanceSheetSection({ sheet, currency, locale, accountMarks, portfolioMarks, notice }: {
  sheet: BalanceSheet
  currency: string
  locale: string
  /** Each account's mark (institution logo or type glyph), by account key. */
  accountMarks?: ReadonlyMap<number, EntityMarkSource>
  /** Each portfolio's mark (its broker's letters), by portfolio key. */
  portfolioMarks?: ReadonlyMap<number, EntityMarkSource>
  /** Shown above the sheet, as web shows "Is this the same money?" there. */
  notice?: ReactNode
}) {
  const { t } = useTranslation()
  if (sheet.own.length === 0 && sheet.owe.length === 0) return null
  // A portfolio row already inside an account's balance names that account.
  const accountNames = new Map([...sheet.own, ...sheet.owe]
    .filter((group) => group.type === 'accounts')
    .flatMap((group) => group.rows.flatMap((row) => (row.id === undefined ? [] : [[row.id, sheetRowLabel(row, group.type, t)] as const]))))
  return (
    <Section title={t('home.sheet.title')} variant="open" testID="home-balance-sheet">
      {notice ? <View style={styles.sheetNotice}>{notice}</View> : null}
      <View>
        <SheetSide accountMarks={accountMarks} accountNames={accountNames} portfolioMarks={portfolioMarks} currency={currency} groups={sheet.own} locale={locale} title={t('home.sheet.own')} total={sheet.ownTotal} />
        <View style={styles.sheetSplit}>
          <SheetSide accountMarks={accountMarks} portfolioMarks={portfolioMarks} currency={currency} groups={sheet.owe} liability locale={locale} title={t('home.sheet.owe')} total={sheet.oweTotal} />
        </View>
      </View>
    </Section>
  )
}

/**
 * A row's name. An account the server sends without one (a bank can send none) reads "Unnamed
 * account"; the other rows always have a name, so theirs falls back to a dash.
 */
function sheetRowLabel(row: BalanceSheetRow, type: BalanceSheetGroup['type'], t: TFunction): string {
  return row.label.trim() || (type === 'accounts' ? t('accounts.unnamed') : '—')
}

function SheetSide({ title, groups, total, currency, locale, liability = false, accountMarks, accountNames, portfolioMarks }: {
  title: string
  groups: readonly BalanceSheetGroup[]
  total: number | null
  currency: string
  locale: string
  liability?: boolean
  accountMarks?: ReadonlyMap<number, EntityMarkSource>
  accountNames?: ReadonlyMap<number, string>
  portfolioMarks?: ReadonlyMap<number, EntityMarkSource>
}) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const palette = usePalette()
  const markFor = (type: BalanceSheetGroup['type'], id: number | undefined): EntityMarkSource => {
    if (type === 'portfolios') return (id !== undefined ? portfolioMarks?.get(id) : undefined) ?? portfolioMark()
    if (type === 'manualAssets') return { glyph: 'home' }
    if (type === 'loans') return { glyph: 'receipt-text' }
    return (id !== undefined ? accountMarks?.get(id) : undefined) ?? { glyph: 'landmark' }
  }
  return (
    <View>
      <Text accessibilityRole="header" style={styles.sideTitle} variant="bodyStrong">{title}</Text>
      {/* With an unknown total there is something here, only without a value. */}
      {groups.length === 0 ? total === null ? null : (
        <Text style={styles.sideEmpty} tone="muted" variant="meta">{t('home.sheet.sideEmpty')}</Text>
      ) : groups.map((group) => (
        <View key={group.type}>
          <Text style={styles.groupHeading} tone="muted" variant="metaStrong">{t(`home.sheet.groups.${group.type}`)}</Text>
          {group.rows.map((row) => {
            const label = sheetRowLabel(row, group.type, t)
            const formatted = row.amount === null ? t('common.unavailable') : formatMoney(row.amount, { locale, currency })
            // Already inside the account's balance: shown, never added to a total.
            const countedIn = row.countedInAccountId === undefined ? null : t('home.sheet.countedIn', { account: accountNames?.get(row.countedInAccountId) ?? '' })
            // One member's figure: their part of an account split between members (read-only here; set on the web).
            const share = row.sharePercent === undefined ? null : t('home.sheet.shareOfAccount', { percent: formatNumber(row.sharePercent / 100, locale, { style: 'percent', maximumFractionDigits: 2 }) })
            return (
              <View
                key={row.key}
                accessible
                accessibilityLabel={`${label}, ${formatted}, ${currency}${share ? `, ${share}` : ''}${countedIn ? `, ${countedIn}` : ''}${liability ? `, ${t('netWorth.liabilityCue')}` : ''}`}
                style={[styles.sheetRow, { borderBottomColor: palette.border }]}
              >
                <View style={styles.sheetLabel}>
                  <EntityMark {...markFor(group.type, row.id)} size="sm" testID="balance-sheet-mark" />
                  <View style={styles.flex}>
                    <Text numberOfLines={1} variant="body">{label}</Text>
                    {share ? <Text numberOfLines={1} tone="muted" variant="meta">{share}</Text> : null}
                    {countedIn ? <Text numberOfLines={1} tone="muted" variant="meta">{countedIn}</Text> : null}
                  </View>
                </View>
                <Amount currency={currency} locale={locale} value={row.amount} />
              </View>
            )
          })}
        </View>
      ))}
      <View style={styles.sheetTotal}>
        <Text variant="metaStrong">{t('home.sheet.total')}</Text>
        <Amount currency={currency} locale={locale} value={total} />
      </View>
    </View>
  )
}

// ── Next loan payments (web LoansSection) ─────────────────────────────────

export function LoansSection({ state, locale, onNavigate, onRetry }: {
  state: SectionState<{ upcoming: readonly LoanDto[]; hasLoans: boolean }>
  locale: string
  onNavigate: Navigate
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const title = t('home.loans.title')
  if (state.status === 'loading') return <Section title={title} variant="open"><RowsSkeleton label={title} rows={3} /></Section>
  if (state.status === 'error') return <Section title={title} variant="open"><SectionError onRetry={onRetry} /></Section>
  const { upcoming, hasLoans } = state.data
  if (upcoming.length === 0) {
    return (
      <Section title={title} variant="open">
        <SectionEmpty
          action={<Button label={t('home.loans.action')} onPress={() => onNavigate('/loans')} variant="secondary" />}
          body={hasLoans ? t('home.loans.noneDueBody') : t('home.loans.emptyBody')}
          title={hasLoans ? t('home.loans.noneDueTitle') : t('home.loans.emptyTitle')}
        />
      </Section>
    )
  }
  const percent = (bps: number) => {
    try {
      return formatNumber(bps / 10_000, locale, { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 })
    } catch {
      return `${(bps / 100).toFixed(2)}%`
    }
  }
  return (
    <Section title={title} variant="open" testID="home-loans">
      <View>
        {upcoming.map((loan) => (
          <Pressable
            key={loan.loanKey}
            accessibilityLabel={loan.name}
            accessibilityRole="link"
            onPress={() => onNavigate(`/loans/${loan.loanKey}`)}
            style={({ pressed }) => [styles.loanRow, { borderBottomColor: palette.border }, pressed && { backgroundColor: palette.muted }]}
          >
            <DateBlock date={calendarDay(loan.nextPaymentDate ?? '')} />
            <View style={styles.loanMain}>
              <View style={styles.loanTitle}>
                <Text numberOfLines={2} style={styles.flex} variant="bodyStrong">{loan.name}</Text>
                <Amount currency={loan.currency.code} locale={locale} value={loan.regularPaymentAmount ?? null} />
              </View>
              <View style={styles.inlineFigures}>
                <Amount currency={loan.currency.code} locale={locale} size="amountSmall" value={loan.outstandingPrincipal} />
                <Text tone="muted" variant="meta">
                  {[
                    t('home.loans.left'),
                    typeof loan.annualInterestRateBps === 'number' ? t('home.loans.rate', { rate: percent(loan.annualInterestRateBps) }) : null,
                  ].filter(Boolean).join(' ')}
                  {loan.providerName ? `, ${loan.providerName}` : ''}
                </Text>
              </View>
            </View>
          </Pressable>
        ))}
      </View>
    </Section>
  )
}

// ── Credit cards (web CreditCardsSection) ─────────────────────────────────

/**
 * Each credit card's month at a glance: what its open statement owes so far, when it closes and is
 * due, the installments in it, and what its closed statements still owe (overdue in words, not by
 * colour alone). A row opens the card, whose page carries its statements. The route passes no
 * state (and nothing renders) while the viewer sees no card.
 */
export function CreditCardsSection({ state, locale, accountMarks, onNavigate, onRetry }: {
  state: SectionState<readonly CreditCardSummaryDto[]>
  locale: string
  accountMarks?: ReadonlyMap<number, EntityMarkSource>
  onNavigate: Navigate
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const formatMoney = useFormatMoney()
  const moneyLabel = useMoneyLabel()
  const title = t('home.creditCards.title')
  if (state.status === 'loading') return <Section title={title} variant="open"><RowsSkeleton label={title} rows={2} /></Section>
  if (state.status === 'error') return <Section title={title} variant="open"><SectionError onRetry={onRetry} /></Section>
  if (state.data.length === 0) return null
  const date = (iso: string) => formatShortDate(calendarDay(iso), locale)
  return (
    <Section title={title} variant="open" testID="home-credit-cards">
      <View>
        {state.data.map((card) => {
          const name = card.accountName ?? t('home.creditCards.unnamed')
          const money = (value: number) => formatMoney(value, { locale, currency: card.currency })
          const { openStatement, installments, unpaid } = card
          const open = t('home.creditCards.open', { close: date(openStatement.periodEnd), due: date(openStatement.dueDate) })
          const installmentLine = installments.count > 0
            ? t('home.creditCards.installments', { count: installments.count, amount: money(installments.amount) })
            : null
          const unpaidLine = unpaid
            ? t(unpaid.status === 'overdue' ? 'home.creditCards.overdue' : 'home.creditCards.unpaid', { amount: money(unpaid.balance), due: date(unpaid.dueDate) })
            : null
          const mark = accountMarks?.get(card.accountKey) ?? { glyph: 'credit-card' as const }
          return (
            <Pressable
              key={card.accountKey}
              accessibilityHint={t('home.creditCards.view', { name })}
              accessibilityLabel={[name, moneyLabel(openStatement.balance, { locale, currency: card.currency }), open, installmentLine, unpaidLine].filter(Boolean).join(', ')}
              accessibilityRole="link"
              onPress={() => onNavigate(`/accounts/${card.accountKey}`)}
              style={({ pressed }) => [styles.cardRow, { borderBottomColor: palette.border }, pressed && { backgroundColor: palette.muted }]}
              testID={`home-credit-card-${card.accountKey}`}
            >
              <EntityMark {...mark} size="sm" />
              <View style={styles.loanMain}>
                <View style={styles.loanTitle}>
                  <Text numberOfLines={2} style={styles.flex} variant="bodyStrong">{name}</Text>
                  <Amount currency={card.currency} locale={locale} value={openStatement.balance} />
                </View>
                <Text tone="muted" variant="meta">{open}</Text>
                {installmentLine ? <Text tone="muted" variant="meta">{installmentLine}</Text> : null}
                {unpaidLine ? (
                  unpaid?.status === 'overdue' ? (
                    <View style={styles.overdueLine}>
                      <Icon color={palette.destructiveText} name="alert-circle" size={14} />
                      <Text style={styles.flex} tone="destructive" variant="meta">{unpaidLine}</Text>
                    </View>
                  ) : <Text tone="muted" variant="meta">{unpaidLine}</Text>
                ) : null}
              </View>
            </Pressable>
          )
        })}
      </View>
    </Section>
  )
}

/**
 * The home's deterministic insights, in the same words and figures as web. "Spent most on" stays
 * as the fallback when no insight fires, so the section is never empty on an ordinary month.
 */
export type InsightsState =
  | { status: 'hidden' }
  | SectionState<{
      fallback: { amount: number; currency: string | null; isSystemCategory?: boolean; name: string } | null
      insights: readonly InsightDto[]
    }>

export function InsightsSection({ state, fallbackCurrency, locale, onNavigate }: {
  state: InsightsState
  fallbackCurrency: string | null
  locale: string
  onNavigate: Navigate
}) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  useTrackNudgeShown('home_insights', state.status === 'loaded' && state.data.insights.length > 0)
  if (state.status === 'hidden') return null
  const title = t('netWorth.insights.title')
  if (state.status === 'loading') return <Section title={title} variant="open"><RowsSkeleton label={t('netWorth.insights.loading')} rows={2} /></Section>
  if (state.status === 'error') {
    return <Section title={title} variant="open"><Text tone="muted" variant="meta">{t('netWorth.insights.error')}</Text></Section>
  }
  const { fallback, insights } = state.data
  if (insights.length === 0) {
    if (!fallback) return null
    const amount = formatMoney(fallback.amount, { locale, currency: fallback.currency ?? fallbackCurrency })
    return (
      <Section title={title} variant="open">
        <Text variant="meta">{t('netWorth.insights.topCategory', { name: insightCategoryName({ categoryName: fallback.name, isSystemCategory: fallback.isSystemCategory }, t), amount })}</Text>
      </Section>
    )
  }
  return (
    <Section title={title} variant="open" testID="home-insights">
      <View>
        {insights.map((insight) => (
          <InsightRow insight={insight} key={insight.id} locale={locale} onNavigate={onNavigate} />
        ))}
      </View>
    </Section>
  )
}

function InsightHead({ title, severity, tone }: { title: string; severity: string; tone: 'destructive' | 'warning' | 'success' }) {
  const line = useFigureRow(title, 'bodyStrong')
  return (
    <View style={[styles.insightHead, line.row]}>
      <Text style={line.name} variant="bodyStrong">{title}</Text>
      <Text style={line.figure} tone={tone} variant="label">{severity}</Text>
    </View>
  )
}

function InsightRow({ insight, locale, onNavigate }: { insight: InsightDto; locale: string; onNavigate: Navigate }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const palette = usePalette()
  const severity = t(`netWorth.insights.severity.${insight.severity}`)
  const tone = insight.severity === 'critical' ? 'destructive' : insight.severity === 'warning' ? 'warning' : 'success'
  const rowStyle = [styles.insightRow, { borderBottomColor: palette.border }]

  if (insight.type === 'spending_vs_normal') {
    const facts = insight.facts
    const percent = Math.round(Math.abs(Number(facts.deviationPercent)))
    const money = (value: string) => formatMoney(Number(value), { locale, currency: facts.currency })
    return (
      <View style={rowStyle} testID={`home-insight-${insight.id}`}>
        <InsightHead severity={severity} title={t(`netWorth.insights.spending.${facts.direction}`, { category: insightCategoryName(facts, t), percent })} tone={tone} />
        <Text tone="muted" variant="meta">
          {t('netWorth.insights.spending.figures', { baseline: money(facts.baselineAmount), current: money(facts.currentAmount) })}
        </Text>
        <View style={styles.insightAction}>
          <Button
            label={t('netWorth.insights.spending.link')}
            onPress={() => {
              captureAnalyticsEvent('in_app_nudge_interacted', { action: 'clicked', nudge: 'home_insights' })
              onNavigate(spendingInsightHref(facts))
            }}
            trailingIcon="chevron-right"
            variant="link"
          />
        </View>
      </View>
    )
  }

  const facts = insight.facts
  const [year, month] = insight.period.split('-')
  const money = (value: string) => formatMoney(Number(value), { locale, currency: facts.currencyCode })
  return (
    <View style={rowStyle} testID={`home-insight-${insight.id}`}>
      <InsightHead severity={severity} title={t('netWorth.insights.budget.pace', { category: insightCategoryName(facts, t) })} tone={tone} />
      <Text tone="muted" variant="meta">
        {t('netWorth.insights.budget.figures', { budgeted: money(facts.amountBudgeted), projected: money(facts.projectedAmount) })}
      </Text>
      <View style={styles.insightAction}>
        <Button
          label={t('netWorth.insights.budget.link')}
          onPress={() => {
            captureAnalyticsEvent('in_app_nudge_interacted', { action: 'clicked', nudge: 'home_insights' })
            onNavigate(`/budgets/${facts.budgetKey}/${year}/${Number(month)}`)
          }}
          trailingIcon="chevron-right"
          variant="link"
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  skeletonRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3], borderBottomWidth: 1 },
  skeletonBar: { height: 16, borderRadius: themeTokens.radius.sm },
  errorBody: { gap: themeTokens.spacing[2] },
  errorAction: { marginTop: themeTokens.spacing[4], alignItems: 'flex-start' },
  empty: { alignItems: 'flex-start', gap: themeTokens.spacing[2], paddingBottom: themeTokens.spacing[6], borderBottomWidth: 1 },
  emptyAction: { marginTop: themeTokens.spacing[2] },

  setupHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  setupCopy: { flex: 1, minWidth: 0, gap: 6 },
  flipped: { transform: [{ rotate: '180deg' }] },
  setupControls: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  progressTrack: { height: 6, borderRadius: themeTokens.radius.pill, overflow: 'hidden', marginTop: themeTokens.spacing[3] },
  progressFill: { height: '100%', borderRadius: themeTokens.radius.pill },
  setupSteps: { marginTop: themeTokens.spacing[4], paddingTop: themeTokens.spacing[3], borderTopWidth: 1, gap: themeTokens.spacing[1] },
  setupStep: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingHorizontal: themeTokens.spacing[2], borderRadius: themeTokens.radius.md },
  stepCircle: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, marginHorizontal: 1 },

  budgetItem: { gap: themeTokens.spacing[2], paddingVertical: themeTokens.spacing[4], borderBottomWidth: 1 },
  firstItem: { paddingTop: 0 },
  budgetHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: themeTokens.spacing[6] },
  budgetName: { flexShrink: 1, minHeight: themeTokens.touchTarget.minimum, justifyContent: 'center' },
  budgetLeft: { flexDirection: 'row', alignItems: 'baseline', gap: themeTokens.spacing[2], flexShrink: 0 },
  inlineError: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: themeTokens.spacing[4] },
  measure: { height: 10, position: 'relative', marginVertical: themeTokens.spacing[1] },
  measurePlan: { position: 'absolute', top: 0, bottom: 0, left: 0, borderRadius: 2 },
  measureFill: { position: 'absolute', top: 0, bottom: 0, left: 0, borderTopLeftRadius: 2, borderBottomLeftRadius: 2 },
  measureOver: { position: 'absolute', top: 0, bottom: 0, borderWidth: 1, opacity: 0.55, borderTopRightRadius: 2, borderBottomRightRadius: 2 },
  measureMark: { position: 'absolute', top: -4, bottom: -4, width: 2, marginLeft: -1 },
  budgetFoot: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: themeTokens.spacing[6], rowGap: themeTokens.spacing[1] },
  inlineFigures: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: themeTokens.spacing[1] },

  // The owed side starts after space, not a rule.
  sheetSplit: { marginTop: themeTokens.spacing[8] },
  sheetNotice: { marginBottom: themeTokens.spacing[6] },
  sideTitle: { fontWeight: '600', marginBottom: themeTokens.spacing[2] },
  sideEmpty: { paddingVertical: themeTokens.spacing[2] },
  groupHeading: { marginTop: themeTokens.spacing[4], marginBottom: themeTokens.spacing[1] },
  sheetRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[2], borderBottomWidth: 1 },
  sheetLabel: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  sheetTotal: { flexDirection: 'row', justifyContent: 'space-between', gap: themeTokens.spacing[4], paddingTop: themeTokens.spacing[3] },



  cardRow: { flexDirection: 'row', alignItems: 'flex-start', gap: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[3], borderBottomWidth: 1 },
  overdueLine: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[1] },
  loanRow: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[3], borderBottomWidth: 1 },
  loanMain: { flex: 1, minWidth: 0, gap: themeTokens.spacing[1] },
  loanTitle: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: themeTokens.spacing[4] },

  insightRow: { gap: themeTokens.spacing[2], paddingVertical: themeTokens.spacing[3], borderBottomWidth: 1 },
  insightHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  insightAction: { alignItems: 'flex-start' },

})
