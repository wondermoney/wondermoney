import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, BackHandler, Platform, Pressable, RefreshControl, StyleSheet, View } from 'react-native'

import { useBudgetMove } from './budget-move'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Icon } from '@/components/ui/icon'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useRefusal } from '@/components/ui/scroll-into-view'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import type { GoalListItemViewModel } from '@/features/goals/goals-view-model'
import { FormNotice } from '@/features/transactions/form-field'
import type { AmountsCompleteness } from '@/lib/api/completeness'
import { PlanningViewport, planningViewport } from '@/lib/telemetry/use-planning-review'
import { useDiscardBefore } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { BudgetCategoryEditor } from './budget-category-editor'
import { BudgetDetailHeader, BudgetLine, MeasureKey, MonthNavigator, UnplannedCategories, type BudgetView } from './budget-parts'
import { BudgetIncomeSection, OverIncomeWarning } from './budget-income-section'
import { BudgetLead } from './budget-lead'
import { BudgetGoalsSection, BudgetYearSummary, type YearSummaryTotals } from './budget-sections'
import type { BudgetCategoryWrite, BudgetRecurrence, BudgetSuggestionDto } from './budgets-contract'
import { budgetMonthTitle, budgetPeriodLabel, overPlanLineCount, setUnplannedAside, type BudgetCategoryChildViewModel, type BudgetCategoryGroupViewModel, type BudgetViewModel } from './budgets-view-model'
import { BudgetFailure, BudgetLoading, StaleBanner } from './budgets-screen'
import { classifyBudgetCategoryDeleteFailure, type BudgetCategoryDeleteFailure, type BudgetCategoryRemovalScope } from './use-budget-category-delete-mutation'

export type BudgetMonthViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'not-found' }
  | { status: 'invalid-route' }
  | { status: 'access-transition' }
  | { status: 'loaded'; budget: BudgetViewModel; hasPrevious: boolean; hasNext: boolean; refreshing?: boolean }
  | { status: 'refresh-error'; budget: BudgetViewModel; hasPrevious: boolean; hasNext: boolean; refreshing?: boolean }

export type BudgetMonthScreenProps = {
  pushOffer?: React.ReactNode
  overrunReview?: React.ReactNode
  state: BudgetMonthViewState
  onBack: () => void
  onRetry: () => void | Promise<void>
  onPrevious: () => void
  onNext: () => void
  onEdit?: () => void
  onAddCategory?: () => void
  categoryPending?: boolean
  /** The person may only look: no edit is offered, and one that is open stays. */
  categoriesReadOnly?: boolean
  onSaveCategory?: (categoryId: number, value: BudgetCategoryWrite) => Promise<void>
  onRemoveCategory?: (categoryId: number, scope: BudgetCategoryRemovalScope) => Promise<void>
  accountsReadOnly?: boolean
  onManageAccounts?: () => void
  /** Opens one of the budget's incomes, or a new one with null. */
  onOpenIncome?: (incomeId: number | null) => void
  onViewYear?: () => void
  /** The budget's full-year totals, for web's "All of 2026" section. Omitted until loaded. */
  yearTotals?: YearSummaryTotals | null
  /** What the year before carried in may be too high. */
  yearRolloverIncomplete?: boolean
  /** What the month's and the year's figures leave out for want of an exchange rate. */
  completeness?: AmountsCompleteness
  yearCompleteness?: AmountsCompleteness
  goals?: readonly GoalListItemViewModel[]
  onOpenGoal?: (goalId: number) => void
  onOpenGoals?: () => void
  /** Suggested amounts from the household's spending, by category key. */
  suggestions?: ReadonlyMap<number, BudgetSuggestionDto>
}


export function BudgetMonthScreen({ state, pushOffer, overrunReview, onBack, onRetry, onPrevious, onNext, onEdit, onAddCategory, categoryPending = false, categoriesReadOnly = false, onSaveCategory, onRemoveCategory, accountsReadOnly, onManageAccounts, onOpenIncome, onViewYear, yearTotals, completeness, yearCompleteness, yearRolloverIncomplete = false, goals = [], onOpenGoal, onOpenGoals, suggestions }: BudgetMonthScreenProps) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const [viewport] = useState(planningViewport)
  const [showUnplanned, setShowUnplanned] = useState(false)
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  useEffect(() => {
    if (!categoryPending) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true)
    return () => subscription.remove()
  }, [categoryPending])
  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <BudgetLoading label={t('budgetMonth.loading')} palette={palette} />
  if (state.status === 'error' || state.status === 'invalid-response' || state.status === 'not-found' || state.status === 'invalid-route') {
    const copyKey = state.status === 'invalid-response' ? 'invalid' : state.status === 'not-found' ? 'notFound' : state.status === 'invalid-route' ? 'invalidRoute' : 'error'
    return <BudgetFailure title={t(`budgetMonth.${copyKey}Title`)} message={t(`budgetMonth.${copyKey}Message`)} onRetry={state.status === 'invalid-route' ? undefined : onRetry} onBack={onBack} backLabel={t('budgetMonth.back')} palette={palette} />
  }
  const { budget } = state
  const date = new Date(Date.UTC(budget.year, budget.month - 1, 15))
  const monthName = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(date)
  const period = budgetMonthTitle(budget.year, budget.month, locale)
  const { unplanned, visible } = setUnplannedAside(budget.categories, showUnplanned)
  const hasOver = budget.categories.some((category) => category.overspent || category.children.some((child) => child.overspent))
  const onChangeView = onViewYear ? (view: BudgetView) => { if (view === 'year') onViewYear() } : undefined
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <FormScrollView onLayout={viewport.onLayout} onScroll={overrunReview ? viewport.onScroll : undefined} contentContainerStyle={styles.content} refreshControl={<RefreshControl enabled={!categoryPending} refreshing={Boolean(state.refreshing)} onRefresh={() => { if (!categoryPending) void onRetry() }} tintColor={palette.primary} />}>
        <View style={styles.page}>
          <BudgetDetailHeader
            primaryAction={onAddCategory ? <Button icon="plus" label={t('budgetMonth.addCategory')} disabled={categoryPending} onPress={onAddCategory} testID="budget-add-category" /> : null}
            accountCount={accountsReadOnly ? null : budget.accounts.length}
            disabled={categoryPending}
            description={budget.description}
            figure={(
              <>
                {state.status === 'refresh-error' ? <StaleBanner label={t('budgetMonth.stale')} palette={palette} /> : null}
                <BudgetLead
                  available={budget.totals.planned}
                  currency={budget.currencyCode}
                  locale={locale}
                  name={monthName}
                  overPlanCount={overPlanLineCount(budget.categories)}
                  period={budget.period}
                  planned={budget.totals.budgeted}
                  spent={budget.totals.spent}
                >
                  <OverIncomeWarning currency={budget.currencyCode} goals={budget.goalContributions} incomes={budget.incomes} locale={locale} planned={budget.totals.budgeted} />
                  <UnconvertedAmountsNote completeness={completeness} />
                  {budget.rolloverIncomplete ? <Text tone="muted" variant="meta">{t('budgetPage.rolloverIncomplete')}</Text> : null}
                </BudgetLead>
              </>
            )}
            lead={<MonthNavigator period={period} range={budgetPeriodLabel(budget, locale)} onPrevious={onPrevious} onNext={onNext} previousDisabled={categoryPending || !state.hasPrevious} nextDisabled={categoryPending || !state.hasNext} />}
            name={budget.name}
            onBack={onBack}
            onChangeView={onChangeView}
            onEdit={onEdit}
            onManageAccounts={onManageAccounts}
            period={period}
            personal={budget.visibility === 'personal'}
            view="month"
          />
          {pushOffer}
          <PlanningViewport.Provider value={viewport}>{overrunReview}</PlanningViewport.Provider>
          <Section title={t('budgetMonth.categories')} variant="open">
            <View>
              {budget.categories.length === 0 ? (
                <View style={styles.empty}>
                  <Text accessibilityRole="header" variant="subheading">{t('budgetMonth.noCategoriesTitle')}</Text>
                  <Text tone="muted" variant="meta">{t('budgetMonth.noCategories')}</Text>
                </View>
              ) : visible.map((category, index) => (
                <CategoryGroup key={category.id} separated={index > 0} category={category} year={budget.year} month={budget.month} currency={budget.currencyCode} locale={locale} pending={categoryPending} suggestions={suggestions} readOnly={categoriesReadOnly} onSaveCategory={onSaveCategory} onRemoveCategory={onRemoveCategory} />
              ))}
              {hasOver ? <View style={styles.key}><MeasureKey /></View> : null}
              {unplanned.length > 0 ? <UnplannedCategories categories={unplanned} onToggle={() => setShowUnplanned((shown) => !shown)} shown={showUnplanned} /> : null}
            </View>
          </Section>
          <BudgetIncomeSection currency={budget.currencyCode} disabled={categoryPending} goals={budget.goalContributions} incomes={budget.incomes} locale={locale} onOpenIncome={onOpenIncome} planned={budget.totals.budgeted} />
          {yearTotals ? (
            <BudgetYearSummary currency={budget.currencyCode} locale={locale} totals={yearTotals} year={budget.year}>
              <UnconvertedAmountsNote completeness={yearCompleteness} testID="budget-year-unconverted" />
              {yearRolloverIncomplete ? <Text tone="muted" variant="meta">{t('budgetPage.rolloverIncomplete')}</Text> : null}
            </BudgetYearSummary>
          ) : null}
          {onOpenGoal && onOpenGoals ? <BudgetGoalsSection goals={goals} locale={locale} onOpenGoal={onOpenGoal} onOpenGoals={onOpenGoals} /> : null}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

/** A category and its subcategories; read-only without `onSaveCategory` and `onRemoveCategory`. With `readOnly` an editor that is open stays. */
export function CategoryGroup({ category, separated, year, month, currency, locale, pending, suggestions, readOnly = false, onSaveCategory, onRemoveCategory }: { category: BudgetCategoryGroupViewModel; separated: boolean; readOnly?: boolean; year: number; month: number; currency: string; locale: string; pending: boolean; suggestions?: ReadonlyMap<number, BudgetSuggestionDto>; onSaveCategory?: (categoryId: number, value: BudgetCategoryWrite) => Promise<void>; onRemoveCategory?: (categoryId: number, scope: BudgetCategoryRemovalScope) => Promise<void> }) {
  const [editingId, setEditingId] = useState<number | null>(null)
  const [changed, setChanged] = useState(false)
  const discardBefore = useDiscardBefore({ dirty: changed })
  return (
    <>
      <BudgetLine category={category} currency={currency} locale={locale} separated={separated} view="month" />
      {category.children.map((child) => <ChildCategory key={child.id} child={child} year={year} month={month} currency={currency} locale={locale} editing={editingId === child.id} pending={pending} suggestion={suggestions?.get(child.id)} onEdit={onSaveCategory && !readOnly ? () => void discardBefore(() => setEditingId(child.id)) : undefined} onCancel={() => setEditingId(null)} onDirtyChange={setChanged} onSave={onSaveCategory ? (value) => onSaveCategory(child.id, value) : undefined} onRemove={onRemoveCategory ? (scope) => onRemoveCategory(child.id, scope) : undefined} />)}
    </>
  )
}

const OCCURRENCES: Readonly<Record<BudgetRecurrence, number>> = { MONTHLY_14: 14, MONTHLY: 12, QUARTERLY: 4, BI_ANNUALLY: 2, ANNUALLY: 1 }

/** A subcategory line, indented under its parent, with its recurrence and the "…" menu. */
function ChildCategory({ child, year, month, currency, locale, editing, pending, suggestion, onEdit, onCancel, onDirtyChange, onSave, onRemove }: { child: BudgetCategoryChildViewModel; year: number; month: number; currency: string; locale: string; editing: boolean; pending: boolean; suggestion?: BudgetSuggestionDto; onEdit?: () => void; onCancel: () => void; onDirtyChange: (dirty: boolean) => void; onSave?: (value: BudgetCategoryWrite) => Promise<void>; onRemove?: (scope: BudgetCategoryRemovalScope) => Promise<void> }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const move = useBudgetMove(child.id)
  const [removing, setRemoving] = useState(false)
  const [removeFailure, setRemoveFailure, turn] = useRefusal<BudgetCategoryDeleteFailure>()

  const confirmRemoval = () => new Promise<BudgetCategoryRemovalScope | null>((resolve) => {
    Alert.alert(
      t('budgetMonth.removeCategory.confirmTitle', { name: child.name }),
      t('budgetMonth.removeCategory.confirmMessage'),
      [
        { text: t('common.cancel'), style: 'cancel', onPress: () => resolve(null) },
        { text: t('budgetMonth.removeCategory.thisMonth'), style: 'destructive', onPress: () => resolve('month') },
        { text: t('budgetMonth.removeCategory.forward'), style: 'destructive', onPress: () => resolve('forward') },
      ],
      { cancelable: true, onDismiss: () => resolve(null) },
    )
  })

  const removeCategory = async () => {
    if (!onRemove || pending || removing) return
    const scope = await confirmRemoval()
    if (!scope) return
    setRemoving(true)
    setRemoveFailure(null)
    try {
      await onRemove(scope)
    } catch (error) {
      setRemoveFailure(classifyBudgetCategoryDeleteFailure(error))
    } finally {
      setRemoving(false)
    }
  }

  // Web's `BudgetCategoryActionsMenu` behind the row's "…": edit, then remove.
  const openActions = () => {
    if (pending || removing) return
    const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = []
    if (onEdit && !editing) buttons.push({ text: t('budgetCategory.edit', { name: child.name }), onPress: onEdit })
    if (move && !editing) buttons.push({ text: t('budgetMove.title'), onPress: move })
    if (onRemove) buttons.push({ text: t('budgetMonth.removeCategory.action', { name: child.name }), style: 'destructive', onPress: () => { void removeCategory() } })
    // Android permits three actions. Its Back button and outside tap cancel the alert.
    if (Platform.OS !== 'android' || buttons.length < 3) buttons.push({ text: t('common.cancel'), style: 'cancel' })
    Alert.alert(child.name, undefined, buttons, { cancelable: true })
  }
  const hasActions = Boolean((onEdit && !editing) || onRemove)
  // Monthly is the rule, so only another rhythm is said.
  const recurrence = !child.recurrence ? t('budgetMonth.recurrenceUnavailable') : child.recurrence === 'MONTHLY' ? undefined : t('budgetMonth.timesPerYear', { count: OCCURRENCES[child.recurrence] })

  return (
    <BudgetLine
      category={child}
      currency={currency}
      extraMeta={recurrence}
      indented
      locale={locale}
      measureTestID={`budget-child-progress-${child.id}`}
      trailing={hasActions ? (
        <Pressable
          accessibilityLabel={t('budgetMonth.categoryActions', { name: child.name })}
          accessibilityRole="button"
          accessibilityState={{ disabled: pending || removing, busy: removing }}
          disabled={pending || removing}
          hitSlop={6}
          onPress={openActions}
          style={({ pressed }) => [styles.more, pressed && { backgroundColor: palette.accent }, (pending || removing) && styles.disabled]}
        >
          <Icon color={palette.mutedForeground} name="more-horizontal" />
        </Pressable>
      ) : undefined}
      view="month"
    >
      {removing ? <Text tone="muted" variant="label">{t('budgetMonth.removeCategory.removing')}</Text> : null}
      {removeFailure ? <FormNotice key={turn} tone="destructive">{t(`budgetMonth.removeCategory.failures.${removeFailure}`)}</FormNotice> : null}
      {editing && onSave ? <BudgetCategoryEditor child={child} currency={currency} year={year} month={month} locale={locale} pending={pending} palette={palette} suggestion={suggestion} onSave={onSave} onCancel={onCancel} onDirtyChange={onDirtyChange} /> : null}
    </BudgetLine>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  key: { paddingTop: themeTokens.spacing[3] },
  empty: { gap: themeTokens.spacing[1], paddingVertical: themeTokens.spacing[6] },
  more: { width: 32, height: 32, marginTop: -4, alignItems: 'center', justifyContent: 'center', borderRadius: themeTokens.radius.md },
  disabled: { opacity: 0.5 },
})
