import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { pageColumn } from '@/components/ui/content-column'
import { EntityMark } from '@/components/ui/entity-mark'
import { FormGroup, FormSwitchRow } from '@/components/ui/form-row'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { IconButton } from '@/components/ui/icon-button'
import { CaptionFigure, LeadProgress } from '@/components/ui/lead-progress'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { Notice } from '@/components/ui/notice'
import { PageHeader } from '@/components/ui/page-header'
import { PreviewCard } from '@/components/ui/preview-card'
import { ProgressBar } from '@/components/ui/progress-bar'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Divider, Section } from '@/components/ui/section'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { MilestoneNotice } from '@/features/milestones/milestone-notice'
import { useSampleMoney } from '@/features/accounts/use-sample-money'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { PlanningViewport, planningViewport } from '@/lib/telemetry/use-planning-review'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { goalsTotal, type GoalListItemViewModel } from './goals-view-model'

export type GoalsData = { goals: readonly GoalListItemViewModel[] }
export type GoalsViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; data: GoalsData; refreshing?: boolean }
  | { status: 'refresh-error'; data: GoalsData; refreshing?: boolean }

export type GoalsScreenProps = {
  state: GoalsViewState
  contribution?: React.ReactNode
  onRefresh: () => void | Promise<void>
  onLogout: () => void | Promise<void>
  onViewGoal: (goalId: number) => void
  onCreateGoal?: () => void
  onViewDebtStrategy: () => void
  /** A goal got no answer and the list has not been read since: none can be created. */
  createBlocked: boolean
  /** The list was read after a goal got no answer, and the person should look whether it is there. */
  checkForLost?: boolean
  onRestoreGoal?: (goalId: number) => void
  restorePending: (goalId: number) => boolean
}

/**
 * Web's Goals page (`app/[locale]/(full-layout)/goals/goals-client.tsx`) at phone width: the money
 * set aside against the targets together, then the goals as flat rows and the debt payoff
 * strategy. Achieved and archived goals are hidden until the title row's filters ask for them.
 * Creating a goal is a title action.
 */
export function GoalsScreen({ state, contribution, onRefresh, onLogout, onViewGoal, onCreateGoal, onViewDebtStrategy, createBlocked, checkForLost = false, onRestoreGoal, restorePending }: GoalsScreenProps) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const [viewport] = useState(planningViewport)
  const [showAchieved, setShowAchieved] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'

  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <LoadingState label={t('goals.loading')} />
  if (state.status === 'error' || state.status === 'invalid-response') {
    const invalid = state.status === 'invalid-response'
    return (
      <FailureState
        title={t(invalid ? 'goals.invalidTitle' : 'goals.errorTitle')}
        message={t(invalid ? 'goals.invalidMessage' : 'goals.errorMessage')}
        onRefresh={onRefresh}
        onLogout={onLogout}
      />
    )
  }

  const allGoals = state.data.goals
  const current = allGoals.filter((goal) => goal.lifecycleStatus !== 'archived')
  const archived = allGoals.filter((goal) => goal.lifecycleStatus === 'archived')
  const active = current.filter((goal) => goal.lifecycleStatus !== 'completed')
  const goals = showAchieved ? current : active
  // With no goals yet the empty state's own button is the one add, not the same label twice.
  const empty = allGoals.length === 0
  const debtGoals = active.filter((goal) => goal.isDebt).length

  return (
    <View style={styles.safeArea}>
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView
        onLayout={viewport.onLayout}
        onScroll={contribution ? viewport.onScroll : undefined}
        scrollEventThrottle={100}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={(
          <RefreshControl refreshing={Boolean(state.refreshing)} onRefresh={() => void onRefresh()} tintColor={palette.primary} />
        )}
      >
        <View style={styles.page}>
          <View style={styles.lead}>
            <PageHeader
              primaryAction={!empty && onCreateGoal ? <Button icon="plus" label={t('goals.create')} disabled={createBlocked} onPress={onCreateGoal} testID="goals-create" /> : null}
              action={empty ? undefined : <IconButton accessibilityLabel={t('transactions.filtersTitle')} icon="filter" onPress={() => setFiltersOpen(true)} testID="goals-filters" />}
              title={t('goals.title')}
            />
            {createBlocked ? <Notice tone="destructive" title={t('goals.createUnknownTitle')} message={t('goals.createUnknownMessage')} />
              : checkForLost ? <Notice title={t('goals.createUnknownTitle')} message={t('goals.createCheckMessage')} /> : null}
            {state.status === 'refresh-error' ? <Notice title={t('goals.stale')} /> : null}
            <GoalsLead goals={active} locale={locale} />
            <PlanningViewport.Provider value={viewport}>{contribution}</PlanningViewport.Provider>
          </View>

          {empty ? (
            <GoalsEmptyState createBlocked={createBlocked} locale={locale} onCreateGoal={onCreateGoal} />
          ) : goals.length === 0 ? (
            <Text tone="muted" variant="meta">{t('goals.noActive')}</Text>
          ) : (
            <View>
              {goals.map((goal, index) => (
                <View key={goal.goalId}>
                  {index > 0 ? <Divider /> : null}
                  <GoalRow goal={goal} locale={locale} onView={() => onViewGoal(goal.goalId)} />
                  {state.status === 'loaded' && goal.lifecycleStatus === 'active' && goal.displayProgress === 100 ? <MilestoneNotice milestone="goal_reached" /> : null}
                </View>
              ))}
            </View>
          )}

          {debtGoals >= 2 ? (
            <Section title={t('goals.debtStrategy.title')} variant="open">
              <View style={styles.strategy}>
                <Text tone="muted" variant="meta">{t('goals.debtStrategy.subtitle')}</Text>
                <Button
                  accessibilityLabel={t('goals.debtStrategy.linkLabel')}
                  label={t('goals.debtStrategy.linkLabel')}
                  onPress={onViewDebtStrategy}
                  trailingIcon="chevron-right"
                  variant="outline"
                  style={styles.hug}
                />
              </View>
            </Section>
          ) : null}

          {showArchived && !empty ? (
            <Section testID="goals-archived" title={t('goals.tabArchived')} variant="open">
              {archived.length === 0 ? <Text tone="muted" variant="meta">{t('goals.archivedEmpty')}</Text> : (
                <View style={styles.archivedList}>
                  {archived.map((goal) => {
                    const pending = restorePending(goal.goalId)
                    return (
                      <View key={goal.goalId} style={styles.archivedItem}>
                        <View style={styles.dimmed} testID="goal-row-dimmed">
                          <GoalRow goal={goal} locale={locale} onView={() => onViewGoal(goal.goalId)} />
                        </View>
                        {onRestoreGoal ? <Button
                          disabled={pending}
                          icon="rotate-ccw"
                          label={pending ? t('goals.restoring') : t('goals.restore')}
                          onPress={() => onRestoreGoal(goal.goalId)}
                          size="sm"
                          variant="outline"
                          style={styles.hug}
                        /> : null}
                      </View>
                    )
                  })}
                </View>
              )}
            </Section>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
    <Sheet closeLabel={t('transactions.close')} onClose={() => setFiltersOpen(false)} title={t('transactions.filtersTitle')} visible={filtersOpen}>
      <FormGroup>
        <FormSwitchRow label={t('goals.showAchieved')} onValueChange={setShowAchieved} value={showAchieved} />
        <FormSwitchRow label={t('goals.showArchived')} onValueChange={setShowArchived} value={showArchived} />
      </FormGroup>
    </Sheet>
    </View>
  )
}

/** Web's `GoalsLead`. Goals in several currencies have no honest sum, so the list opens the page. */
function GoalsLead({ goals, locale }: { goals: readonly GoalListItemViewModel[]; locale: string }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const total = goalsTotal(goals)
  if (!total) return null
  const { currency } = total
  return (
    <View style={styles.summary} testID="goals-summary">
      <View style={styles.figure}>
        <HeadlineFigure currency={currency} locale={locale} value={total.available} />
        <Text tone="muted" variant="meta">{t('goals.available')}</Text>
      </View>
      <LeadStats>
        <LeadStat currency={currency} label={t('goals.assignedThisMonth')} locale={locale} value={total.assignedThisMonth} />
        <LeadStat currency={currency} label={t('goals.neededThisMonth')} locale={locale} value={total.neededThisMonth} />
      </LeadStats>
      <LeadProgress
        end={<>{t('goals.target')} <CaptionFigure>{formatMoney(total.target, { locale, currency })}</CaptionFigure></>}
        start={<CaptionFigure>{formatPercent(total.percent, locale)}</CaptionFigure>}
        testID="goals-progress"
        value={total.percent}
      />
    </View>
  )
}

/** Web `GoalStatusBadge`: the goal's lifecycle status as a chip. */
export function goalStatusTone(status: GoalListItemViewModel['lifecycleStatus']): BadgeTone {
  if (status === 'completed') return 'success'
  if (status === 'paused' || status === 'archived') return 'muted'
  return 'outline'
}

export function goalStatusLabelKey(status: GoalListItemViewModel['lifecycleStatus']): string {
  return `goals.status.${status}`
}

function formatPercent(value: number | null, locale: string): string {
  if (value === null) return '—'
  return formatNumber(value / 100, locale, { style: 'percent' })
}

export function formatGoalDate(value: string, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone, year: 'numeric' }).format(new Date(value))
}

/**
 * Web `GoalCard`: what the goal is, its figure ("Remaining" for a debt, "Available" otherwise) and
 * how far along it is. Active is what a goal in the list is, so only the exceptions carry a chip.
 * The whole row opens the goal.
 */
export function GoalRow({ goal, locale, onView }: { goal: GoalListItemViewModel; locale: string; onView: () => void }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const palette = usePalette()
  const type = t(goal.isDebt ? 'goals.typeDebt' : 'goals.typeSaveUp')
  const status = goal.lifecycleStatus === 'active' ? null : t(goalStatusLabelKey(goal.lifecycleStatus))
  const figure = goal.isDebt ? goal.debtBalance : goal.availableAmount
  const figureLabel = goal.isDebt ? t('goals.debtRemaining') : t('goals.available')
  const money = (value: number) => formatMoney(value, { locale, currency: goal.currencyCode })
  const footnote = goal.isDebt
    ? goal.payoff?.paysOff && goal.payoff.payoffDate
      ? t('goals.payoffBy', { date: formatGoalDate(goal.payoff.payoffDate, locale, 'UTC') })
      : goal.payoff && !goal.payoff.paysOff
        ? t('goals.payoffTooLow')
        : t('goals.payoffTimeline')
    : t('goals.ofAmount', { amount: money(goal.targetAmount) })
  const percent = formatPercent(goal.displayProgress, locale)
  const accessibilityLabel = [
    goal.name,
    type,
    status,
    `${figureLabel}, ${figure === null ? '—' : money(figure)}`,
    footnote,
    `${t('goalDetail.progress')} ${percent}`,
  ].filter(Boolean).join(', ')

  return (
    <Pressable
      accessibilityHint={t('goals.viewGoal')}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onView}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: palette.muted }]}
      testID="goal-row"
    >
      <View style={styles.rowTop}>
        <EntityMark glyph={goal.isDebt ? 'landmark' : 'target'} />
        <View style={styles.rowIdentity}>
          <View style={styles.name}>
            <Text numberOfLines={1} style={styles.shrink} variant="bodyStrong">{goal.name}</Text>
            {status ? <Badge label={status} tone={goalStatusTone(goal.lifecycleStatus)} /> : null}
          </View>
          <Text tone="muted" variant="meta">{type}</Text>
        </View>
        <View style={styles.rowFigure}>
          <Amount currency={goal.currencyCode} locale={locale} size="amountBase" value={figure} />
          <Text tone="muted" variant="meta">{figureLabel}</Text>
        </View>
      </View>
      <View style={styles.rowProgress}>
        {goal.displayProgress !== null ? <ProgressBar track="border" testID={`goal-progress-fill-${goal.goalId}`} value={goal.displayProgress} /> : null}
        <View style={styles.rowFoot}>
          <Text tone="muted" variant="amount">{percent}</Text>
          <Text align="right" style={styles.shrink} tone="muted" variant="meta">{footnote}</Text>
        </View>
      </View>
    </Pressable>
  )
}

/** Web `GoalsEmptyState`: what a goal is, the one create button, then a preview of the list. */
function GoalsEmptyState({ createBlocked, locale, onCreateGoal }: { createBlocked: boolean; locale: string; onCreateGoal?: () => void }) {
  const { t } = useTranslation()
  const money = useSampleMoney(locale)
  const samples = [
    { name: t('goals.previewEmergency'), available: 2400, target: 6000, progress: 40 },
    { name: t('goals.previewVacation'), available: 850, target: 2000, progress: 43 },
    { name: t('goals.previewTaxes'), available: 1200, target: 3000, progress: 40 },
  ]
  return (
    <View style={styles.empty}>
      <View style={styles.emptyCopy}>
        <Text accessibilityRole="header" variant="title">{t('goals.emptyTitle')}</Text>
        <Text tone="muted" variant="meta">{t('goals.empty')}</Text>
      </View>
      {onCreateGoal ? <Button disabled={createBlocked} icon="plus" label={t('goals.create')} onPress={onCreateGoal} style={styles.hug} /> : null}
      <PreviewCard title={t('goals.title')}>
        {samples.map((goal) => (
          <View key={goal.name} style={styles.previewGoal}>
            <View style={styles.previewTop}>
              <View style={styles.previewIdentity}>
                <Text variant="metaStrong">{goal.name}</Text>
                <Text tone="muted" variant="label">{t('goals.available')} / {t('goals.target')}</Text>
              </View>
              <View style={[styles.rowFigure, styles.shrink]}>
                <Text variant="amount">{money(goal.available)}</Text>
                <Text tone="muted" variant="amountSmall">{money(goal.target)}</Text>
              </View>
            </View>
            <ProgressBar track="border" value={goal.progress} />
            <Text tone="muted" variant="amountSmall">{formatPercent(goal.progress, locale)}</Text>
          </View>
        ))}
      </PreviewCard>
    </View>
  )
}

function LoadingState({ label }: { label: string }) {
  const palette = usePalette()
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <View accessible accessibilityLabel={label} accessibilityRole="progressbar" style={styles.loading}>
        <View style={[styles.skeleton, styles.skeletonTitle, { backgroundColor: palette.muted }]} />
        {[0, 1, 2].map((key) => <View key={key} style={[styles.skeleton, { backgroundColor: palette.muted }]} />)}
      </View>
    </SafeAreaView>
  )
}

function FailureState({ title, message, onRefresh, onLogout }: { title: string; message: string; onRefresh: GoalsScreenProps['onRefresh']; onLogout: GoalsScreenProps['onLogout'] }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Card density="standalone">
          <View style={styles.failure}>
            <Text accessibilityRole="header" variant="section">{title}</Text>
            <Text tone="muted" variant="meta">{message}</Text>
            <View style={styles.failureActions}>
              <Button label={t('common.retry')} onPress={onRefresh} />
              <Button label={t('common.signOut')} onPress={onLogout} variant="secondary" />
            </View>
          </View>
        </Card>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  lead: { gap: themeTokens.spacing[4] },
  figure: { gap: themeTokens.spacing[1] },
  hug: { alignSelf: 'flex-start' },
  row: { paddingVertical: themeTokens.spacing[4], gap: themeTokens.spacing[3], borderRadius: themeTokens.radius.md },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  rowIdentity: { flex: 1, minWidth: 0, gap: 2 },
  name: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  rowFigure: { alignItems: 'flex-end', gap: 2 },
  rowProgress: { gap: themeTokens.spacing[2] },
  summary: { gap: themeTokens.spacing[4] },
  rowFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  shrink: { flexShrink: 1 },
  strategy: { gap: themeTokens.spacing[3] },
  archivedList: { gap: themeTokens.spacing[4] },
  archivedItem: { gap: themeTokens.spacing[3] },
  dimmed: { opacity: 0.6 },
  empty: { gap: themeTokens.spacing[6] },
  emptyCopy: { gap: themeTokens.spacing[2] },
  previewTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', columnGap: themeTokens.spacing[3], rowGap: themeTokens.spacing[1] },
  previewIdentity: { flexShrink: 1, gap: 2 },
  previewGoal: { gap: themeTokens.spacing[2] },
  loading: { flex: 1, padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[4] },
  skeleton: { height: 72, borderRadius: themeTokens.radius.lg },
  skeletonTitle: { width: 160, height: 32 },
  failure: { gap: themeTokens.spacing[3] },
  failureActions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
